/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * `/debug`: the debug tools menu (profiling, report bundles, log and raw SSE
 * viewers, system/terminal state, the terminal protocol probe, the JS remote
 * debugger, cache maintenance).
 *
 * Everything runs against a {@link DebugHost}: the interactive session's
 * shell (overlays, driver), composer, status HUD and transcript, shaped after
 * the interactive mode context so the context passes as the host. Session
 * tools (transcript, artifacts, raw SSE viewer) read the viewed session;
 * `request` and the report bundles cover every agent of the process.
 */
import * as fs from "node:fs/promises";
import * as url from "node:url";
import { getWorkProfile } from "@oh-my-pi/pi-natives";
import { type JSXNode, nativeRendering, onCleanup, signal, untrack } from "@oh-my-pi/pi-tui";
import { isNotificationSuppressed, type TerminalNotification } from "@oh-my-pi/pi-tui/driver/notify";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { formatBytes, getSessionsDir } from "@oh-my-pi/pi-utils";
import { getKeybindings } from "../config/keybindings/keybindings";
import type { Settings } from "../config/settings";
import { buildSampleImage } from "../modes/view-model/apps/debug/protocol-probe";
import { collectTerminalState, formatTerminalState } from "../modes/view-model/apps/debug/terminal-info";
import { cfgTuiHyperlinks, cfgTuiTextSizing } from "../modes/settings";
import { type FullscreenShell, presentFullscreen } from "../ui/apps/fullscreen";
import { LogViewer, LogViewerModel } from "../ui/apps/log-viewer";
import { ProtocolProbe } from "../ui/apps/protocol-probe";
import { presentRawSseViewer } from "../ui/apps/raw-sse";
import type { Composer } from "../ui/composer";
import type { StatusHudModel } from "../ui/dock/status";
import { actionKey } from "../ui/keys/hints";
import { SelectCard } from "../ui/overlays/panels/select-card";
import { SelectSheet } from "../ui/overlays/pickers/select-sheet";
import { copyToClipboard } from "../utils/clipboard";
import { openPath } from "../utils/open";
import { liveAgents, snapshotAgents } from "./agents";
import { collectMemoryStats, type ProfilerSession, startCpuProfile } from "./profiler";
import { getRemoteDebugger, type RemoteDebuggerInfo, startRemoteDebuggerServer } from "./remote-debugger";
import {
	clearArtifactCache,
	createDebugLogSource,
	createReportBundle,
	type DebugLogSource,
	getArtifactCacheStats,
} from "./report-bundle";
import { collectSystemInfo, formatSystemInfo } from "./system-info";
import { ARTIFACT_CACHE_MAX_AGE_DAYS, DEBUG_TOOLS, type DebugTool, isDebugTool } from "./menu";
import type { AgentRef, AgentRegistryApi } from "../registry/agent-registry";
import type { AgentViewSession } from "../session/agent-session-handle";
import { type RequestRow, requestReportRows } from "../ui/transcript/messages/request-line";

/**
 * What the debug tools use from the interactive session (the C2 interactive
 * mode context satisfies it).
 */
export interface DebugHost {
	readonly shell: FullscreenShell;
	readonly composer: Pick<Composer, "addKeyHandler">;
	readonly hud: { readonly status: Pick<StatusHudModel, "row"> };
	/** The session the transcript shows (a focused subagent, else the main session); every session-scoped tool reads it. */
	readonly viewSession: AgentViewSession;
	readonly settings: Settings;
	readonly planModeEnabled: boolean;
	readonly toolOutputExpanded: boolean;
	readonly hideThinkingBlock: boolean;
	/** Append a block to the transcript. */
	present(factory: () => JSXNode): unknown;
	showStatus(message: string, options?: { dim?: boolean }): void;
	showWarning(message: string): void;
	showError(message: string): void;
	showHookConfirm(title: string, message: string): Promise<boolean>;
	handleDebugTranscriptCommand(): Promise<void>;
	/** Reopen the debug menu (a viewer closed). */
	showDebugSelector(): Promise<void>;
	/** Show a closable report panel (`/debug request`). */
	showCommandReport(options: { title: string; body: () => JSXNode }): void;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A transcript block of styled lines. */
function Lines(props: { readonly lines: readonly (readonly TspSpan[])[] }): JSXNode {
	return (
		<col>
			{props.lines.map((spans, index) => (
				<text key={String(index)} spans={[...spans]} />
			))}
		</col>
	);
}

/**
 * A transcript block of plain text between two border rules. Tern draws its
 * own chrome, so there the rules describe nothing and the text is one
 * wrapped block.
 */
function Framed(props: { readonly text: string }): JSXNode {
	return (
		<col>
			{() =>
				nativeRendering()
					? [
							<col key="top" hidden />,
							<text key="text" wrap="word" spans={[{ t: props.text }]} />,
							<col key="bottom" hidden />,
						]
					: [
							<rule key="top" />,
							...props.text
								.split("\n")
								.map((line, index) => <text key={String(index)} spans={[{ t: line || " " }]} />),
							<rule key="bottom" />,
						]
			}
		</col>
	);
}

/** Refresh cadence of `/debug request`. */
const REQUESTS_TICK_MS = 1_000;

/** An agent's heading in `/debug request`: its id, kind and status, and whether the transcript shows it. */
function agentHeading(ref: AgentRef, viewed: boolean): RequestRow {
	const name = ref.displayName === ref.id ? ref.id : `${ref.id} (${ref.displayName})`;
	return [
		{ t: name, s: "accent" },
		{ t: ` · ${ref.kind} · ${ref.status}${viewed ? " · viewing" : ""}`, s: "dim" },
	];
}

/**
 * `/debug request`: the latest provider request of every live agent (main,
 * subagents at any depth, advisors), every fact refreshed each second; agents
 * join and leave as their sessions open and close.
 */
export function AgentRequests(props: {
	readonly viewed: AgentViewSession;
	/** Defaults to the process-wide registry. */
	readonly registry?: AgentRegistryApi;
}): JSXNode {
	const tick = signal(0);
	const timer = setInterval(() => tick.set(untrack(tick) + 1), REQUESTS_TICK_MS);
	timer.unref?.();
	onCleanup(() => clearInterval(timer));
	return (
		<col role="omp.debug.request">
			{() => {
				tick();
				const now = Date.now();
				return liveAgents(props.registry).flatMap(({ ref, session }, index) => {
					const trace = session.requests.last;
					const rows: readonly RequestRow[] = trace
						? requestReportRows(trace, now)
						: [[{ t: "尚无请求：它发送的下一个请求会显示在这里。", s: "muted" }]];
					return [
						...(index > 0 ? [<spacer key={`${ref.id}:gap`} />] : []),
						<text key={`${ref.id}:head`} spans={agentHeading(ref, session === props.viewed)} />,
						...rows.map((row, line) => <text key={`${ref.id}:${line}`} spans={[...row]} />),
					];
				});
			}}
		</col>
	);
}

/** `+ <title>`, the bundle path (a file link) and its file count. */
function reportLines(title: string, result: { path: string; files: readonly string[] }): TspSpan[][] {
	return [
		[{ s: "success", t: `+ ${title}` }],
		[{ s: "dim", t: result.path, href: url.pathToFileURL(result.path).href }],
		[{ s: "dim", t: `Files: ${result.files.length}` }],
	];
}

/** The debug tools against one host. */
export class DebugTools {
	readonly #host: DebugHost;
	readonly #fromMenu: boolean;

	/** `fromMenu`: the tools run from the debug menu, so closing a viewer reopens it. */
	constructor(host: DebugHost, options: { fromMenu?: boolean } = {}) {
		this.#host = host;
		this.#fromMenu = options.fromMenu === true;
	}

	/** Run debug tool `tool` (a menu entry or a `/debug` subcommand). */
	async run(tool: DebugTool): Promise<void> {
		switch (tool) {
			case "open-artifacts":
				return this.#openArtifacts();
			case "performance":
				return this.#performanceReport();
			case "work":
				return this.#workReport();
			case "dump":
				return this.#dumpReport();
			case "memory":
				return this.#memoryReport();
			case "logs":
				return this.#viewLogs();
			case "request":
				return this.#viewRequest();
			case "raw-sse":
				return this.#viewRawSse();
			case "remote-debugger":
				return this.#startRemoteDebugger();
			case "system":
				return this.#viewSystemInfo();
			case "terminal":
				return this.#viewTerminalState();
			case "protocols":
				return this.#viewProtocols();
			case "transcript":
				return this.#host.handleDebugTranscriptCommand();
			case "clear-cache":
				return this.#clearCache();
		}
	}

	/** Show a working row with `label` while `work` runs; `setLabel` relabels it. */
	async #working<T>(label: string, work: (setLabel: (label: string) => void) => Promise<T>): Promise<T> {
		const text = signal(label);
		const row = this.#host.hud.status.row;
		row.set({ kind: "working", spec: { label: () => text(), startedAt: Date.now() } });
		try {
			return await work(next => text.set(next));
		} finally {
			row.set(undefined);
		}
	}

	#present(lines: readonly (readonly TspSpan[])[]): void {
		this.#host.present(() => <Lines lines={lines} />);
	}

	/** Resolves on the next submit or escape in the composer (the key is consumed). */
	#awaitSubmit(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>();
		const keybindings = getKeybindings();
		const remove = this.#host.composer.addKeyHandler(key => {
			if (key.kind === "release") return false;
			if (!keybindings.matches(key, "tui.input.submit") && key.id !== "escape") return false;
			remove();
			resolve();
			return true;
		});
		return promise;
	}

	async #performanceReport(): Promise<void> {
		let session: ProfilerSession;
		try {
			session = await startCpuProfile();
		} catch (err) {
			this.#host.showError(`Failed to start profiler: ${errorText(err)}`);
			return;
		}
		this.#host.present(() => (
			<col>
				<text spans={[{ s: "accent", t: "ⓘ CPU profiling started" }]} />
				<spacer />
				<text
					spans={[
						{
							s: "muted",
							t: `请复现性能问题，然后按 ${actionKey("tui.input.submit")} 停止性能分析。`,
						},
					]}
				/>
			</col>
		));
		await this.#awaitSubmit();
		try {
			const result = await this.#working("Generating report…", async () => {
				const cpuProfile = await session.stop();
				return createReportBundle({
					sessionFile: await this.#viewSessionFile(),
					settings: this.#resolvedSettings(),
					agents: await snapshotAgents(),
					cpuProfile,
					workProfile: getWorkProfile(30),
				});
			});
			this.#present(reportLines("Performance report saved", result));
		} catch (err) {
			this.#host.showError(`Failed to create report: ${errorText(err)}`);
		}
	}

	async #workReport(): Promise<void> {
		try {
			const workProfile = getWorkProfile(30);
			if (!workProfile.svg) {
				this.#host.showWarning(`没有任务分析数据（${workProfile.sampleCount} 个样本）`);
				return;
			}
			const tmpPath = `/tmp/work-profile-${Date.now()}.svg`;
			await Bun.write(tmpPath, workProfile.svg);
			openPath(tmpPath);
			this.#present([[{ s: "dim", t: `已打开火焰图（${workProfile.sampleCount} 个样本）` }]]);
		} catch (err) {
			this.#host.showError(`Failed to open profile: ${errorText(err)}`);
		}
	}

	async #dumpReport(): Promise<void> {
		try {
			const result = await this.#working("正在生成报告包…", async () =>
				createReportBundle({
					sessionFile: await this.#viewSessionFile(),
					settings: this.#resolvedSettings(),
					agents: await snapshotAgents(),
				}),
			);
			this.#present(reportLines("Report bundle saved", result));
		} catch (err) {
			this.#host.showError(`Failed to create report: ${errorText(err)}`);
		}
	}

	async #memoryReport(): Promise<void> {
		try {
			const result = await this.#working("正在收集内存统计…", async setLabel => {
				const memoryStats = collectMemoryStats();
				setLabel("正在生成报告包…");
				return createReportBundle({
					sessionFile: await this.#viewSessionFile(),
					settings: this.#resolvedSettings(),
					agents: await snapshotAgents(),
					memoryStats,
				});
			});
			this.#present([
				...reportLines("Memory report saved", result),
				[
					{
						s: "warning",
						t: "分享前请检查：会话数据、产物、日志和设置中可能包含机密信息。",
					},
				],
			]);
		} catch (err) {
			this.#host.showError(`Failed to create report: ${errorText(err)}`);
		}
	}

	async #viewLogs(): Promise<void> {
		let logs: string;
		let logSource: DebugLogSource;
		try {
			logSource = await createDebugLogSource();
			logs = await logSource.getInitialText();
		} catch (err) {
			this.#host.showError(`Failed to read logs: ${errorText(err)}`);
			return;
		}
		if (!logs && !logSource.hasOlderLogs()) {
			this.#host.showWarning("未找到今天的日志条目。");
			return;
		}
		await presentFullscreen(this.#host.shell, screen => {
			const done = Promise.withResolvers<void>();
			const model = new LogViewerModel({
				logs,
				terminalRows: screen.rows,
				onExit: () => done.resolve(),
				onStatus: message => this.#host.showStatus(message, { dim: true }),
				onError: message => this.#host.showError(message),
				deps: {
					copyToClipboard,
					hasOlderLogs: () => logSource.hasOlderLogs(),
					loadOlderLogs: () => logSource.loadOlderLogs(),
				},
			});
			return { view: () => <LogViewer model={model} />, done: done.promise };
		});
		if (this.#fromMenu) await this.#host.showDebugSelector();
	}

	async #viewRawSse(): Promise<void> {
		await presentRawSseViewer(this.#host.shell, this.#host.viewSession.rawSseDebugBuffer, message =>
			this.#host.showStatus(message, { dim: true }),
		);
		if (this.#fromMenu) await this.#host.showDebugSelector();
	}

	/** Every live agent's latest provider request, refreshed until the report closes. */
	#viewRequest(): void {
		const viewed = this.#host.viewSession;
		this.#host.showCommandReport({
			title: "Live provider requests",
			body: () => <AgentRequests viewed={viewed} />,
		});
	}

	async #startRemoteDebugger(): Promise<void> {
		const existing = getRemoteDebugger();
		let info: RemoteDebuggerInfo;
		try {
			info = existing ?? (await startRemoteDebuggerServer());
		} catch (err) {
			this.#host.showError(`Failed to start remote debugger: ${errorText(err)}`);
			return;
		}
		this.#present([
			[{ s: "success", t: `✓ JavaScriptCore remote inspector ${existing ? "already running" : "started"}` }],
			[{ s: "dim", t: `Listening on ${info.host}:${info.port}` }],
			[
				{
					s: "muted",
					t: "实验性的 WebKit RemoteInspectorServer（远程检查服务）套接字（Bun 标注其在 macOS 上未经测试）。对本进程是单向的——无法停止。请连接兼容的 WebKit/Safari Web Inspector（网页检查器）客户端。",
				},
			],
		]);
	}

	async #viewSystemInfo(): Promise<void> {
		try {
			const formatted = formatSystemInfo(await collectSystemInfo());
			this.#host.present(() => <Framed text={formatted} />);
		} catch (err) {
			this.#host.showError(`Failed to collect system info: ${errorText(err)}`);
		}
	}

	#viewTerminalState(): void {
		const driver = this.#host.shell.host?.driver;
		if (!driver) {
			this.#host.showWarning("未连接终端。");
			return;
		}
		const formatted = formatTerminalState(collectTerminalState(driver));
		this.#host.present(() => <Framed text={formatted} />);
	}

	#viewProtocols(): void {
		// Fire the desktop notification as a real side effect, then show a panel
		// sampling every other special protocol and the notification outcome.
		const driver = this.#host.shell.host?.driver;
		const suppressed = isNotificationSuppressed(Bun.env);
		if (!suppressed && driver) {
			const notification: TerminalNotification = {
				title: this.#host.viewSession.sessionManager.getSessionName() || "omp",
				body: "Terminal protocol test",
				type: "test",
				actions: "focus",
			};
			driver.notify(notification);
		}
		const caps = driver?.capabilities;
		const identity = driver?.identity;
		const notify = identity?.notify;
		const linkImage = cfgTuiHyperlinks.get(this.#host.settings) !== "off";
		// A terminal separates blocks by a blank row; Tern gets the panel's own spacer.
		this.#host.present(() => [
			() => (nativeRendering() ? <spacer size="sm" /> : null),
			<ProtocolProbe
				image={buildSampleImage()}
				capabilities={{
					hyperlinks: caps?.hyperlinks ?? false,
					textSizing: cfgTuiTextSizing.get(this.#host.settings) && identity?.id === "kitty",
					trueColor: caps?.truecolor ?? false,
					images: caps?.images === "iterm" ? "iterm2" : (caps?.images ?? null),
					...(notify ? { notify: notify === "bell" ? "bel" : notify } : {}),
				}}
				notificationSuppressed={suppressed}
				linkImage={linkImage}
			/>,
		]);
	}

	async #openArtifacts(): Promise<void> {
		const sessionFile = await this.#viewSessionFile();
		if (!sessionFile) {
			this.#host.showWarning("没有活动的会话文件。");
			return;
		}
		const artifactsDir = sessionFile.slice(0, -6);
		try {
			const stat = await fs.stat(artifactsDir);
			if (!stat.isDirectory()) {
				this.#host.showWarning("产物文件夹尚不存在。");
				return;
			}
		} catch {
			this.#host.showWarning("产物文件夹尚不存在。");
			return;
		}
		openPath(artifactsDir);
		this.#host.showStatus(`Opened: ${artifactsDir}`);
	}

	async #clearCache(): Promise<void> {
		const sessionsDir = getSessionsDir();
		const stats = await getArtifactCacheStats(sessionsDir);
		if (stats.count === 0) {
			this.#host.showStatus("产物缓存为空。");
			return;
		}
		const sizeStr = formatBytes(stats.totalSize);
		const oldestStr = stats.oldestDate ? stats.oldestDate.toLocaleDateString() : "unknown";
		const confirmed = await this.#host.showHookConfirm(
			"Clear Artifact Cache",
			`找到 ${stats.count} saved tool outputs (${sizeStr})
Oldest session use: ${oldestStr}

Remove saved tool outputs from sessions unused for ${ARTIFACT_CACHE_MAX_AGE_DAYS} days? Transcripts and other session files stay.`,
		);
		if (!confirmed) {
			this.#host.showStatus("已取消缓存清理。");
			return;
		}
		try {
			const result = await this.#working("正在清理构件缓存…", () =>
				clearArtifactCache(sessionsDir, ARTIFACT_CACHE_MAX_AGE_DAYS),
			);
			const line: TspSpan[] = [
				{
					s: "success",
					t: `- Removed ${result.removed} saved tool outputs from sessions unused for ${ARTIFACT_CACHE_MAX_AGE_DAYS} days; transcripts and other session files stay`,
				},
			];
			// A terminal separates blocks by a blank row; Tern gets the line's own spacer over a wrapped text.
			this.#host.present(
				() => () =>
					nativeRendering() ? [<spacer size="sm" />, <text wrap="word" spans={line} />] : <Lines lines={[line]} />,
			);
		} catch (err) {
			this.#host.showError(`Failed to clear cache: ${errorText(err)}`);
		}
	}

	/** The viewed session's file after its writer flushed (a worker-homed session buffers there). */
	async #viewSessionFile(): Promise<string | undefined> {
		const manager = this.#host.viewSession.sessionManager;
		await manager.flush();
		return manager.getSessionFile();
	}

	#resolvedSettings(): Record<string, unknown> {
		return {
			model: this.#host.viewSession.model?.id,
			thinkingLevel: this.#host.viewSession.thinkingLevel,
			planModeEnabled: this.#host.planModeEnabled,
			toolOutputExpanded: this.#host.toolOutputExpanded,
			hideThinkingBlock: this.#host.hideThinkingBlock,
		};
	}
}

/** Props of {@link DebugSelector}. */
export interface DebugSelectorProps {
	readonly host: DebugHost;
	/** The menu closed (a pick or a cancel); the picked tool runs after. */
	onDone(): void;
}

/**
 * The debug tools menu: in a Tern terminal a card in the composer's place (focus its `list`), on
 * terminal rows a select sheet (focus its `picker` child).
 */
export function DebugSelector(props: DebugSelectorProps): JSXNode {
	const tools = new DebugTools(props.host, { fromMenu: true });
	if (props.host.shell.native()) {
		return (
			<SelectCard
				title="Debug Tools"
				items={DEBUG_TOOLS.map(item => ({ value: item.id, label: item.label, description: item.detail }))}
				maxVisible={7}
				onPick={id => {
					props.onDone();
					if (isDebugTool(id)) void tools.run(id);
				}}
				onCancel={() => props.onDone()}
			/>
		);
	}
	return (
		<SelectSheet
			title="Debug Tools"
			icon="bug"
			noun="tools"
			items={DEBUG_TOOLS.map(item => ({ id: item.id, label: item.label, detail: item.detail }))}
			term={{ maxRows: 7 }}
			onPick={id => {
				props.onDone();
				if (isDebugTool(id)) void tools.run(id);
			}}
			onCancel={() => props.onDone()}
		/>
	);
}
