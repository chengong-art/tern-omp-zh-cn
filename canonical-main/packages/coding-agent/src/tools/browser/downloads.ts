import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { hasFsCode, isEnoent, isRecord, toError, untilAborted } from "@oh-my-pi/pi-utils";
import type { Browser, CDPSession, Connection, HTTPResponse, Page } from "puppeteer-core";
import { ToolError } from "../tool-errors";
import { replaceFileAcrossDevices, replaceFileAtomically } from "../../utils/atomic-file";
import { devtoolsFrameId } from "./frames";
import { browserConnection } from "./launch";
import type { AutomaticDownloadsSetting, RelayDownloadItem } from "./relay/protocol";

/** How a download ended: saved, stopped part way (Chrome's reason in `error`), or refused by Chrome or a policy. */
export type DownloadState = "complete" | "interrupted" | "blocked";

/** A finished download (or a file `tab.fetchFile()` saved), as the tab download helpers return it. */
export interface BrowserDownload {
	/** Where the file is; "" when it was not saved. */
	path: string;
	/** The name the site or Chrome suggested, before any rename or " (1)" suffix. */
	suggestedFilename: string;
	/** The saved file's name (the intended one when it was not saved). */
	filename: string;
	url: string;
	/** The URL after redirects. */
	finalUrl: string;
	/** "" when unknown. */
	mimeType: string;
	bytes: number;
	state: DownloadState;
	/** Chrome's interrupt reason, or why the download was blocked. */
	error?: string;
}

/** Where a caller wants a download: a local folder and file name, each defaulting to where and how it was saved. */
export interface DownloadPlacement {
	/** Absolute folder on this machine. */
	dir?: string;
	/** A plain file name. */
	filename?: string;
}

export interface DownloadWaitOptions extends DownloadPlacement {
	signal?: AbortSignal;
}

export interface DownloadManagerOptions {
	/**
	 * Give each tab its own folder by saving under download GUIDs and moving each tab's own files. Leave it off for a
	 * browser the user drives (connected, relay): there the folder also receives the user's own downloads, which would
	 * otherwise be saved under bare GUIDs nobody renames.
	 */
	perTab: boolean;
	/**
	 * The omp relay: Chrome's own download items (`chrome.downloads`), which the relay attributes to the tab that started
	 * each, are the source of truth; Chrome saves where its settings say.
	 */
	relay: boolean;
	/** Tell the user `text` now; false when no call is running to carry it (the manager keeps it for the next). */
	notice(text: string): boolean;
}

interface PendingDownload {
	guid: string;
	url: string;
	suggestedFilename: string;
	receivedBytes: number;
}

interface DownloadProgress {
	guid: string;
	state: "inProgress" | "completed" | "canceled";
	receivedBytes: number;
	/** Saved location on completion, in whichever folder Chromium was pointed at last. */
	filePath?: string;
}

interface DownloadWaiter {
	placement: DownloadPlacement;
	resolve(value: BrowserDownload): void;
	reject(error: unknown): void;
	/** Stop listening for the caller's abort. */
	release(): void;
}

/** Chromium names an `allowAndName` download after its GUID, a lowercase UUID. */
const DOWNLOAD_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chrome's interrupt reasons that mean it refused the file rather than failed to fetch it. */
const BLOCKED_REASONS: Record<string, true> = {
	FILE_BLOCKED: true,
	FILE_VIRUS_INFECTED: true,
	FILE_SECURITY_CHECK_FAILED: true,
};
/** Chrome's danger verdicts that let a download finish without the user. */
const SAFE_DANGER: Record<string, true> = { safe: true, accepted: true, allowlistedByPolicy: true, "": true };
/** How long after a PDF opens in the tab a download of it may still show up on its own before omp saves it itself. */
const PDF_DOWNLOAD_GRACE_MS = 1_500;
/** What a wait reports seeing; older notes are of no help. */
const MAX_NOTES = 20;

/** Owns tab-scoped download tracking: Chromium's download events, or the relay's view of Chrome's download items. */
export class DownloadManager {
	readonly #browser: Browser;
	readonly #page: Page;
	readonly #targetId: string;
	readonly #defaultDirectory: string;
	readonly #perTab: boolean;
	readonly #relay: boolean;
	readonly #notice: (text: string) => boolean;
	#directory?: string;
	#arming?: Promise<void>;
	#session?: CDPSession;
	#connection?: Connection;
	readonly #pending = new Map<string, PendingDownload>();
	/** Chrome's items the relay attributed to this tab, by id; `ended` once settled. */
	readonly #relayItems = new Map<number, { item: RelayDownloadItem; ended: boolean; dangerNoticed: boolean }>();
	readonly #completed: BrowserDownload[] = [];
	/** Ended downloads no wait has taken yet, and downloads whose saved file could not be found. */
	readonly #unclaimed: Array<BrowserDownload | ToolError> = [];
	readonly #waiters: DownloadWaiter[] = [];
	/** Ended downloads, settled one after another. */
	#settling: Promise<void> = Promise.resolve();
	/** What happened that a timed-out wait should name, with when. */
	readonly #notes: Array<{ at: number; text: string }> = [];
	/** Notices no call was running to carry, for the next. */
	readonly #heldNotices: string[] = [];
	/** Origins whose automatic-downloads setting this tab already told the user about. */
	readonly #toldOrigins = new Set<string>();
	/** Main-frame navigations Chrome turns into downloads (attachments, PDFs omp saves), by URL. */
	readonly #navigationDownloads = new Set<string>();
	#runActive = false;
	#closed = false;

	/** `targetId` names the tab to the relay and its default folder. */
	constructor(browser: Browser, page: Page, targetId: string, options: DownloadManagerOptions) {
		this.#browser = browser;
		this.#page = page;
		this.#targetId = targetId;
		this.#defaultDirectory = path.join(os.tmpdir(), `omp-downloads-${targetId}`);
		this.#perTab = options.perTab;
		this.#relay = options.relay;
		this.#notice = options.notice;
	}

	/**
	 * Start a new tab's downloads: point them at `directory` when the tab was opened with one. The relay hears
	 * Chrome's downloads from here, so a download clicked before any wait is listed.
	 */
	async start(directory?: string): Promise<void> {
		this.#page.on("response", this.#onResponse);
		if (this.#relay) {
			const connection = browserConnection(this.#browser);
			this.#connection = connection;
			connection.on("OMP.download", this.#onRelayDownload);
			connection.on("OMP.downloadSeen", this.#onRelaySeen);
			// Listening now: the relay hands over what came for the tab while no worker drove it (a PDF it saved).
			this.#rearm();
		} else if (directory) {
			await this.enable(directory);
		}
	}

	/**
	 * Point the browser's one download folder at this tab's folder. Per tab, files are saved under their download GUID
	 * so tabs never overwrite each other's, and each tab moves its own into its folder under the suggested name. The
	 * relay cannot point Chrome anywhere (the tab supervisor refuses a folder for it).
	 */
	async enable(directory?: string): Promise<void> {
		if (this.#relay) return;
		const resolved = path.resolve(directory ?? this.#defaultDirectory);
		await fs.mkdir(resolved, { recursive: true });
		if (!this.#session) {
			this.#session = await this.#browser.target().createCDPSession();
			this.#session.on("Browser.downloadWillBegin", this.#willBegin);
			this.#session.on("Browser.downloadProgress", this.#progress);
		}
		const context = this.#page.browserContext() as { id?: string };
		await this.#session.send("Browser.setDownloadBehavior", {
			behavior: this.#perTab ? "allowAndName" : "allow",
			downloadPath: resolved,
			eventsEnabled: true,
			...(context.id ? { browserContextId: context.id } : {}),
		});
		this.#directory = resolved;
	}

	/** Enabling started by a `wait()` that has not yet applied; settles once downloads are tracked. */
	get arming(): Promise<void> | undefined {
		return this.#arming;
	}

	/**
	 * The folder `tab.fetchFile()` saves to by default: the tab's download folder; for the relay, where Chrome last
	 * saved one of this tab's downloads on this machine, else a folder of the tab's own.
	 */
	folder(): string {
		if (this.#relay) {
			const saved = this.#completed.findLast(download => download.state === "complete" && download.path);
			return saved ? path.dirname(saved.path) : this.#defaultDirectory;
		}
		return this.#directory ?? this.#defaultDirectory;
	}

	/**
	 * Wait for the next ended download of this tab no wait took yet, then put it where `options` say. A relay wait first
	 * lets the tab's site download without Chrome's "download multiple files" prompt, and fails at once when Chrome's
	 * setting blocks the site.
	 */
	async wait(options: DownloadWaitOptions = {}): Promise<BrowserDownload> {
		const { signal } = options;
		const placement: DownloadPlacement = {
			...(options.dir === undefined ? {} : { dir: options.dir }),
			...(options.filename === undefined ? {} : { filename: plainFilename(options.filename) }),
		};
		if (this.#unclaimed.length === 0) {
			// A rejected `arming` nobody awaits would surface as an unhandled rejection.
			if (signal?.aborted) throw signal.reason;
			// The tab that pointed Chromium last resets it to the browser's default folder when it closes, so re-point it.
			const arming = (this.#arming ??= (
				this.#relay ? this.#armRelayWait(placement) : this.enable(this.#directory)
			).finally(() => {
				this.#arming = undefined;
			}));
			try {
				await untilAborted(signal, arming);
			} catch (error) {
				// Abort with the caller's reason, as the waits below do.
				if (signal?.aborted) throw signal.reason;
				throw error;
			}
		} else if (this.#relay) {
			// A download that finished before the wait still makes this a wait: the site may then start several
			// downloads without Chrome's prompt, as after any other. The one in hand is returned even if Chrome blocks more.
			try {
				await untilAborted(signal, this.#armRelayWait({}, false));
			} finally {
				// The download in hand ends the wait: the tab owns downloads again only while a wait or run says so.
				this.#rearm();
			}
		}
		const ready = this.#unclaimed.shift();
		if (ready instanceof ToolError) throw ready;
		if (ready) return { ...(await this.#place(ready, placement)) };
		if (signal?.aborted) throw signal.reason;
		const { promise, resolve, reject } = Promise.withResolvers<BrowserDownload>();
		const onAbort = () => {
			const index = this.#waiters.indexOf(waiter);
			if (index >= 0) this.#waiters.splice(index, 1);
			this.#rearm();
			reject(signal?.reason);
		};
		const waiter: DownloadWaiter = {
			placement,
			resolve,
			reject,
			release: () => signal?.removeEventListener("abort", onAbort),
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		this.#waiters.push(waiter);
		return await promise;
	}

	/** Every ended download of this tab, interrupted and blocked ones too, and the files `tab.fetchFile()` saved. */
	list(): BrowserDownload[] {
		return this.#completed.map(download => ({ ...download }));
	}

	/** Record a file saved for this tab (`tab.fetchFile()`); `claimable` also hands it to the next wait. */
	record(download: BrowserDownload, claimable: boolean): void {
		this.#completed.push(download);
		if (claimable) this.#settle(download);
	}

	/**
	 * What a wait started at `since` saw, for its timeout error: downloads that started elsewhere, a block, one still
	 * running, or none at all.
	 */
	timeoutNote(since: number): string {
		const seen = this.#notes.filter(note => note.at >= since).map(note => note.text);
		for (const { item, ended } of this.#relayItems.values()) {
			if (ended) continue;
			const total = item.totalBytes > 0 ? ` of ${item.totalBytes}` : "";
			seen.push(`a download of ${item.finalUrl || item.url} is still running (${item.bytesReceived}${total} bytes)`);
		}
		for (const pending of this.#pending.values()) {
			seen.push(`${pending.url} 的下载仍在进行（${pending.receivedBytes} 字节）`);
		}
		if (seen.length > 0) return seen.join("; ");
		return this.#relay
			? "此标签页未开始任何下载；若 Chrome 显示下载提示或气泡，它会在此处等待回答"
			: "此标签页未开始任何下载";
	}

	/**
	 * A run started or ended in this tab. Downloads Chrome starts while a run is in flight (and shortly after) are
	 * this tab's when they fit it, so the relay is told; notices held for lack of a call go out with the run.
	 */
	setRunActive(active: boolean): void {
		this.#runActive = active;
		if (active) {
			for (const text of this.#heldNotices.splice(0)) if (!this.#notice(text)) this.#heldNotices.push(text);
		}
		this.#rearm();
	}

	/** Detach event listeners and reject outstanding waits. */
	async close(): Promise<void> {
		this.#closed = true;
		this.#page.off("response", this.#onResponse);
		const connection = this.#connection;
		if (connection) {
			connection.off("OMP.download", this.#onRelayDownload);
			connection.off("OMP.downloadSeen", this.#onRelaySeen);
			this.#connection = undefined;
		}
		for (const waiter of this.#waiters.splice(0)) {
			waiter.release();
			waiter.reject(new ToolError("等待下载时标签页被关闭"));
		}
		const session = this.#session;
		if (!session) return;
		this.#session = undefined;
		session.off("Browser.downloadWillBegin", this.#willBegin);
		session.off("Browser.downloadProgress", this.#progress);
		await session.detach().catch(() => undefined);
	}

	#note(text: string): void {
		this.#notes.push({ at: Date.now(), text });
		if (this.#notes.length > MAX_NOTES) this.#notes.shift();
	}

	#tell(text: string): void {
		if (!this.#notice(text)) this.#heldNotices.push(text);
	}

	/** Send a relay-private command naming this tab: Puppeteer's protocol map cannot express it. */
	async #sendRelay(method: string, params: Record<string, unknown>): Promise<unknown> {
		const connection = this.#connection;
		if (!connection) throw new ToolError("中继连接已关闭");
		const send = connection.send as unknown as (
			this: Connection,
			method: string,
			params: Record<string, unknown>,
		) => Promise<unknown>;
		return await send.call(connection, method, { targetId: this.#targetId, ...params });
	}

	/** The tab's frame URLs, which a download from the tab may name as its referrer. */
	#frameUrls(): string[] {
		try {
			return this.#page.frames().map(frame => frame.url());
		} catch {
			return [];
		}
	}

	/**
	 * Arm the tab for a relay wait: the relay lets its site download freely and names the next download, and Chrome's
	 * setting for the site is checked. A site Chrome blocks fails the wait at once, unless `refuseBlocked` is false (the
	 * wait already holds a download).
	 */
	async #armRelayWait(placement: DownloadPlacement, refuseBlocked = true): Promise<void> {
		const reply = await this.#sendRelay("OMP.armDownloads", {
			armed: true,
			wait: true,
			frames: this.#frameUrls(),
			...(placement.filename === undefined ? {} : { filename: placement.filename }),
		});
		const setting = isRecord(reply) && isAutomaticDownloadsSetting(reply.setting) ? reply.setting : undefined;
		if (!setting) return;
		if (setting.setting === "block") {
			const error = `被 ${setting.origin} 的多文件下载设置拦截`;
			this.#note(error);
			if (!refuseBlocked) return;
			throw new ToolError(
				`下载 ${error}（状态：已拦截）：该站点首次下载之后，Chrome 不再允许它发起下载。此设置可能由策略锁定，或用户在 chrome://settings/content/automaticDownloads 中拦截了该站点。`,
			);
		}
		if (setting.changed && !this.#toldOrigins.has(setting.origin)) {
			this.#toldOrigins.add(setting.origin);
			this.#tell(
				`omp 让 ${setting.origin} 无需 Chrome 的“下载多个文件”提示即可下载多个文件（该站点的 Chrome 自动下载设置现为允许）。`,
			);
		}
	}

	/** Tell the relay whether this tab expects downloads now: a wait pending (with its name) or a run in flight. */
	#rearm(): void {
		if (!this.#relay || this.#closed) return;
		const head = this.#waiters[0];
		void this.#sendRelay("OMP.armDownloads", {
			armed: head !== undefined || this.#runActive,
			frames: this.#frameUrls(),
			...(head === undefined
				? {}
				: { wait: true, ...(head.placement.filename === undefined ? {} : { filename: head.placement.filename }) }),
		}).catch(() => {
			// The relay is gone or the tab with it; a later wait reports that.
		});
	}

	readonly #onRelaySeen = (event: unknown): void => {
		if (!isRecord(event) || event.targetId !== this.#targetId) return;
		if (typeof event.url !== "string" || typeof event.reason !== "string") return;
		this.#note(`${event.url} 的下载已开始，但不属于此标签页：${event.reason}`);
	};

	readonly #onRelayDownload = (event: unknown): void => {
		if (!isRecord(event) || event.targetId !== this.#targetId) return;
		const item = relayDownloadItem(event.download);
		if (!item) return;
		const known = this.#relayItems.get(item.id);
		if (known?.ended) return;
		const entry = { item, ended: item.state !== "in_progress", dangerNoticed: known?.dangerNoticed ?? false };
		this.#relayItems.set(item.id, entry);
		if (!entry.ended) {
			if (!Object.hasOwn(SAFE_DANGER, item.danger) && !entry.dangerNoticed) {
				entry.dangerNoticed = true;
				const text = `Chrome 将 ${item.finalUrl || item.url} 的下载视为危险（${item.danger}）：只有用户在 Chrome 的下载气泡中选择保留，它才会完成。`;
				this.#note(text);
				this.#tell(text);
			}
			return;
		}
		// Settle downloads in the order they ended: a later one must not take the waiter of one still being placed.
		this.#settling = this.#settling.then(() => this.#endRelay(item));
	};

	async #endRelay(item: RelayDownloadItem): Promise<void> {
		const filename = item.filename ? chromeBasename(item.filename) : "";
		const state: DownloadState =
			item.state === "complete"
				? "complete"
				: item.error && Object.hasOwn(BLOCKED_REASONS, item.error)
					? "blocked"
					: "interrupted";
		const download: BrowserDownload = {
			path: state === "complete" ? item.filename : "",
			suggestedFilename: item.suggestedFilename || filename,
			filename,
			url: item.url,
			finalUrl: item.finalUrl || item.url,
			mimeType: item.mime,
			bytes: state === "complete" && item.fileSize >= 0 ? item.fileSize : item.bytesReceived,
			state,
			...(item.error === undefined ? {} : { error: item.error }),
		};
		if (state !== "complete")
			this.#note(`the download of ${download.finalUrl} ended ${state}: ${item.error ?? "no reason given"}`);
		this.#completed.push(download);
		this.#settle(download);
	}

	readonly #willBegin = (event: Omit<PendingDownload, "receivedBytes"> & { frameId: string }): void => {
		// Every browser session hears every download in the browser; keep the ones this tab's frames started.
		if (!this.#page.frames().some(frame => devtoolsFrameId(frame) === event.frameId)) {
			this.#note(`${event.url} 的下载在另一个标签页中开始`);
			return;
		}
		this.#pending.set(event.guid, { ...event, receivedBytes: 0 });
	};

	readonly #progress = (event: DownloadProgress): void => {
		const pending = this.#pending.get(event.guid);
		if (!pending) return;
		pending.receivedBytes = event.receivedBytes;
		if (event.state === "inProgress") return;
		this.#pending.delete(event.guid);
		// Settle downloads in the order they ended: a later cancellation must not take the waiter of a completion
		// still being moved.
		this.#settling = this.#settling.then(async () => {
			if (event.state === "canceled") {
				const name = path.basename(pending.suggestedFilename);
				const download: BrowserDownload = {
					path: "",
					suggestedFilename: pending.suggestedFilename,
					filename: name,
					url: pending.url,
					finalUrl: pending.url,
					mimeType: "",
					bytes: pending.receivedBytes,
					state: "interrupted",
					error: "canceled",
				};
				this.#completed.push(download);
				this.#settle(download);
				return;
			}
			await this.#complete(pending, event.filePath).catch(error => {
				this.#settle(new ToolError(`Download failed: ${pending.url}: ${toError(error).message}`));
			});
		});
	};

	async #complete(pending: PendingDownload, filePath: string | undefined): Promise<void> {
		const directory = this.#directory ?? this.#defaultDirectory;
		const source = filePath ?? path.join(directory, this.#perTab ? pending.guid : pending.suggestedFilename);
		// Chromium saves on its own machine: a browser reached through an `app` CDP URL may run on another one.
		if (!(await savedFileAppears(source))) {
			this.#settle(
				new ToolError(
					`下载失败：${pending.url}：浏览器已完成下载，但本机 ${source} 处没有文件`,
				),
			);
			return;
		}
		const name = typeof pending.suggestedFilename === "string" ? path.basename(pending.suggestedFilename) : "";
		const target = path.join(directory, name);
		// Only the last segment of the suggested name is used; anything else, or a download that cannot be moved, is
		// reported where Chromium saved it.
		const movable =
			this.#perTab && !["", ".", ".."].includes(name) && (await canMoveDownload(source, pending.guid, target));
		const downloadPath = movable
			? await moveDownload(source, target).then(
					() => target,
					() => source,
				)
			: source;
		const download: BrowserDownload = {
			path: downloadPath,
			suggestedFilename: pending.suggestedFilename,
			filename: path.basename(downloadPath),
			url: pending.url,
			finalUrl: pending.url,
			mimeType: "",
			bytes: pending.receivedBytes,
			state: "complete",
		};
		this.#completed.push(download);
		this.#settle(download);
	}

	/** Hand `result` to the next wait; with none waiting, keep it for the next one and tell the user it ended. */
	#settle(result: BrowserDownload | ToolError): void {
		const waiter = this.#waiters.shift();
		if (!waiter) {
			this.#unclaimed.push(result);
			if (!(result instanceof ToolError))
				this.#tell(describeEnded(result, this.#navigationDownloads.has(result.finalUrl)));
			return;
		}
		waiter.release();
		this.#rearm();
		if (result instanceof ToolError) {
			waiter.reject(result);
			return;
		}
		this.#place(result, waiter.placement).then(download => waiter.resolve({ ...download }), waiter.reject);
	}

	/**
	 * Move a saved download where a wait asked for it. A file Chrome saved on another machine (WSL, a remote browser)
	 * stays where Chrome put it, and the user is told so.
	 */
	async #place(download: BrowserDownload, placement: DownloadPlacement): Promise<BrowserDownload> {
		if (download.state !== "complete" || (placement.dir === undefined && placement.filename === undefined)) {
			return download;
		}
		const name = placement.filename ?? download.filename;
		const target = path.join(placement.dir ?? chromeDirname(download.path), name);
		if (target === download.path) return download;
		if (!(await savedFileAppears(download.path))) {
			this.#tell(
				`Chrome saved ${download.filename} at ${download.path}, which is not on this machine, so omp could not move it to ${target}.`,
			);
			return download;
		}
		try {
			await moveDownload(download.path, target);
		} catch (error) {
			this.#tell(`omp could not move ${download.path} to ${target}: ${toError(error).message}`);
			return download;
		}
		// The listed entry is the same object: `downloads()` shows where the file is now.
		download.path = target;
		download.filename = name;
		return download;
	}

	/**
	 * The tab's main frame got a document response. An attachment becomes Chrome's own download, which this manager
	 * already follows; a PDF opens in Chrome's viewer, which omp cannot drive, so omp saves it as this tab's download.
	 */
	readonly #onResponse = (response: HTTPResponse): void => {
		const request = response.request();
		if (!request.isNavigationRequest() || response.frame() !== this.#page.mainFrame()) return;
		const headers = response.headers();
		const url = response.url();
		if (/^\s*attachment\b/i.test(headers["content-disposition"] ?? "")) {
			this.#navigationDownloads.add(url);
			return;
		}
		if (mimeTypeOf(headers["content-type"]) !== "application/pdf") return;
		this.#navigationDownloads.add(url);
		if (request.method() !== "GET") {
			this.#tell(
				`页面通过向 ${request.method()} 发起的 ${url} 请求打开了 PDF；omp 未保存它，因为再次请求可能重复该请求已做过的事。`,
			);
			return;
		}
		if (this.#relay) {
			// Chrome detaches omp from its PDF viewer; the relay has Chrome download the file as this tab's.
			this.#tell(
				`页面在 ${url} 打开了 PDF；omp 将其保存为此标签页的下载（tab.waitForDownload() 与 tab.downloads() 可获取）。`,
			);
			return;
		}
		setTimeout(() => void this.#savePdf(url), PDF_DOWNLOAD_GRACE_MS);
	};

	/** Save the PDF the tab shows at `url` from the page, unless Chromium downloaded it by itself meanwhile. */
	async #savePdf(url: string): Promise<void> {
		if (this.#closed) return;
		const downloaded =
			this.#completed.some(download => download.url === url || download.finalUrl === url) ||
			[...this.#pending.values()].some(pending => pending.url === url);
		// Only the document the tab now shows; a PDF that became a download never committed.
		if (downloaded || this.#page.url() !== url) return;
		try {
			const download = await fetchFileFromPage(this.#page, url, { directory: this.folder() });
			this.record(download, true);
		} catch (error) {
			this.#tell(`页面在 ${url} 打开了 PDF，但 omp 无法保存它：${toError(error).message}`);
		}
	}
}

/** What the user is told of a download nobody waited for. */
function describeEnded(download: BrowserDownload, navigation: boolean): string {
	const what = navigation
		? `页面在 ${download.mimeType === "application/pdf" ? "PDF" : "attachment"} 的 ${download.finalUrl}`
		: `A download of ${download.finalUrl}`;
	if (download.state === "complete") return `${what} 已保存到 ${download.path}（tab.downloads() 中列出了它）。`;
	return `${what} ended ${download.state}: ${download.error ?? "no reason given"}.`;
}

function isAutomaticDownloadsSetting(value: unknown): value is AutomaticDownloadsSetting {
	return (
		isRecord(value) &&
		typeof value.origin === "string" &&
		typeof value.changed === "boolean" &&
		(value.setting === null || value.setting === "allow" || value.setting === "block" || value.setting === "ask")
	);
}

/** A relay `OMP.download` item, checked field by field: it comes off a socket. */
function relayDownloadItem(value: unknown): RelayDownloadItem | undefined {
	if (!isRecord(value)) return undefined;
	const { id, url, finalUrl, referrer, filename, suggestedFilename, mime, totalBytes, fileSize, bytesReceived } =
		value;
	const { state, error, danger, startTime, endTime } = value;
	if (
		typeof id !== "number" ||
		typeof url !== "string" ||
		typeof finalUrl !== "string" ||
		typeof filename !== "string" ||
		typeof mime !== "string" ||
		typeof totalBytes !== "number" ||
		typeof fileSize !== "number" ||
		typeof bytesReceived !== "number" ||
		(state !== "in_progress" && state !== "interrupted" && state !== "complete")
	) {
		return undefined;
	}
	return {
		id,
		url,
		finalUrl,
		referrer: typeof referrer === "string" ? referrer : "",
		filename,
		...(typeof suggestedFilename === "string" ? { suggestedFilename } : {}),
		mime,
		totalBytes,
		fileSize,
		bytesReceived,
		state,
		...(typeof error === "string" ? { error } : {}),
		danger: typeof danger === "string" ? danger : "",
		startTime: typeof startTime === "string" ? startTime : "",
		...(typeof endTime === "string" ? { endTime } : {}),
	};
}

/** The last segment of a path on Chrome's machine, which may use either separator. */
function chromeBasename(file: string): string {
	return file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
}

/** The folder of a path on Chrome's machine, which may use either separator. */
function chromeDirname(file: string): string {
	return file.slice(0, Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"), 0));
}

/** `filename` when it is a plain file name; a caller's folder goes in `dir`. */
function plainFilename(filename: string): string {
	if (!filename || filename === "." || filename === ".." || /[/\\]/.test(filename) || /[\p{Cc}]/u.test(filename)) {
		throw new ToolError(`filename 必须是不含目录的纯文件名，得到 ${JSON.stringify(filename)}`);
	}
	return filename;
}

/** The media type of a `Content-Type` header, lowercased, without parameters. */
function mimeTypeOf(contentType: string | undefined | null): string {
	return (contentType ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

/**
 * The file name a response suggests: its `Content-Disposition` name (RFC 6266 `filename*` first), else the last
 * segment of its URL, else `download`; reduced to a plain file name.
 */
export function responseFilename(contentDisposition: string | undefined | null, url: string): string {
	let name = "";
	const disposition = contentDisposition ?? "";
	const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(disposition);
	if (extended) {
		try {
			name = decodeURIComponent(extended[2]!.trim().replace(/^"|"$/g, ""));
		} catch {
			name = "";
		}
	}
	if (!name) {
		const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition);
		if (plain) name = (plain[1]?.replace(/\\(.)/g, "$1") ?? plain[2] ?? "").trim();
	}
	if (!name) {
		try {
			const segment = new URL(url).pathname.split("/").at(-1) ?? "";
			name = decodeURIComponent(segment);
		} catch {
			name = "";
		}
	}
	name = chromeBasename(name)
		.replace(/[\p{Cc}]/gu, "")
		.trim();
	return !name || name === "." || name === ".." ? "download" : name;
}

/** A response body reader `fetchFileFromPage` keeps in the page between chunks. */
interface PageBodyReader {
	read(): Promise<{ done: boolean; value?: Uint8Array }>;
	cancel(): Promise<void>;
}

/** Bytes of a response body moved per page round trip by `fetchFileFromPage`. */
const FETCH_CHUNK_BYTES = 2 * 1024 * 1024;
/** Page global holding `fetchFileFromPage`'s open response readers, by fetch id. */
const FETCH_READERS = "omp.fetchFile";

/**
 * Request `url` from `page` with the user's session (cookies included) and save the body under `directory`, named
 * `filename` or as the response suggests. The body comes over in chunks, so a large file never travels as one string.
 */
export async function fetchFileFromPage(
	page: Page,
	url: string,
	options: { directory: string; filename?: string; signal?: AbortSignal },
): Promise<BrowserDownload> {
	const { signal } = options;
	// A page that stops answering must not outlast the caller's deadline.
	const head = await untilAborted(signal, () =>
		page.evaluate(
			async (url: string, key: string) => {
				const readers = ((globalThis as unknown as Record<symbol, Map<string, PageBodyReader> | undefined>)[
					Symbol.for(key)
				] ??= new Map());
				const response = await fetch(url, { credentials: "include" });
				const id = crypto.randomUUID();
				if (response.body) readers.set(id, response.body.getReader());
				return {
					id,
					ok: response.ok,
					status: response.status,
					statusText: response.statusText,
					url: response.url,
					contentType: response.headers.get("content-type"),
					disposition: response.headers.get("content-disposition"),
				};
			},
			url,
			FETCH_READERS,
		),
	);
	const release = () =>
		page
			.evaluate(
				async (id: string, key: string) => {
					const readers = (globalThis as unknown as Record<symbol, Map<string, PageBodyReader> | undefined>)[
						Symbol.for(key)
					];
					const reader = readers?.get(id);
					readers?.delete(id);
					await reader?.cancel().catch(() => undefined);
				},
				head.id,
				FETCH_READERS,
			)
			.catch(() => undefined);
	if (!head.ok) {
		void release();
		throw new ToolError(`tab.fetchFile(): ${head.url || url} answered ${head.status} ${head.statusText}`.trim());
	}
	const suggestedFilename = responseFilename(head.disposition, head.url || url);
	const filename = options.filename === undefined ? suggestedFilename : plainFilename(options.filename);
	await fs.mkdir(options.directory, { recursive: true });
	const target = path.join(options.directory, filename);
	const partial = `${target}.omp-${head.id}.part`;
	const file = await fs.open(partial, "w");
	let bytes = 0;
	let saved = false;
	try {
		for (;;) {
			if (signal?.aborted) throw signal.reason;
			const chunk = await untilAborted(signal, () =>
				page.evaluate(
					async (id: string, key: string, max: number) => {
						const reader = (globalThis as unknown as Record<symbol, Map<string, PageBodyReader> | undefined>)[
							Symbol.for(key)
						]?.get(id);
						if (!reader) return { data: "", done: true };
						const parts: Uint8Array[] = [];
						let size = 0;
						let done = false;
						while (size < max) {
							const next = await reader.read();
							if (next.done) {
								done = true;
								break;
							}
							if (!next.value) continue;
							parts.push(next.value);
							size += next.value.byteLength;
						}
						const bytes = new Uint8Array(size);
						let offset = 0;
						for (const part of parts) {
							bytes.set(part, offset);
							offset += part.byteLength;
						}
						// `btoa` takes a binary string; build it in slices a call's arguments can hold.
						let binary = "";
						for (let at = 0; at < bytes.length; at += 0x8000) {
							binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
						}
						return { data: btoa(binary), done };
					},
					head.id,
					FETCH_READERS,
					FETCH_CHUNK_BYTES,
				),
			);
			if (chunk.data) {
				const buffer = Buffer.from(chunk.data, "base64");
				await file.write(buffer);
				bytes += buffer.byteLength;
			}
			if (chunk.done) break;
		}
		await file.close();
		await moveDownload(partial, target);
		saved = true;
	} finally {
		if (!saved) {
			await file.close().catch(() => undefined);
			await fs.rm(partial, { force: true });
		}
		// Not awaited: a page that stopped answering must not hold the caller.
		void release();
	}
	return {
		path: target,
		suggestedFilename,
		filename,
		url,
		finalUrl: head.url || url,
		mimeType: mimeTypeOf(head.contentType),
		bytes,
		state: "complete",
	};
}

/**
 * Whether a regular file shows at `file` within about a second, the time Chromium's rename into place can take.
 * Anything else already there, such as a directory, is no download.
 */
async function savedFileAppears(file: string): Promise<boolean> {
	if (!file) return false;
	for (let attempt = 0; attempt < 100; attempt++) {
		try {
			return (await fs.stat(file)).isFile();
		} catch (error) {
			if (!isEnoent(error)) return false;
		}
		await Bun.sleep(10);
	}
	return false;
}

/**
 * Whether `source` is a regular file saved under a UUID-shaped download GUID, and `target` is free or a file it may
 * replace. The peer names the GUID, the saved path and the suggested name, so a symlink or directory stays where it is.
 */
async function canMoveDownload(source: string, guid: string, target: string): Promise<boolean> {
	if (!DOWNLOAD_GUID.test(guid) || path.basename(source) !== guid) return false;
	return (await entryKind(source)) === "file" && (await entryKind(target)) !== "other";
}

/** What a path names, without following a symlink there. */
async function entryKind(file: string): Promise<"file" | "missing" | "other"> {
	try {
		return (await fs.lstat(file)).isFile() ? "file" : "other";
	} catch (error) {
		return isEnoent(error) ? "missing" : "other";
	}
}

/** Move a saved file into place, replacing a same-named file as Chromium's own saves do. */
async function moveDownload(source: string, target: string): Promise<void> {
	await fs.mkdir(path.dirname(target), { recursive: true });
	try {
		await replaceFileAtomically(source, target);
	} catch (error) {
		if (!hasFsCode(error, "EXDEV")) throw error;
		await replaceFileAcrossDevices(source, target);
	}
}
