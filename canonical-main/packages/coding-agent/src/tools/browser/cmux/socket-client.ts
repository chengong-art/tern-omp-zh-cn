import { randomUUID } from "node:crypto";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { errorMessage, isRecord, tryParseJson } from "@oh-my-pi/pi-utils";
import { ToolError } from "../../tool-errors";

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

type RequestJob = {
	method: string;
	params: Record<string, unknown>;
	timeoutMs: number;
	signal?: AbortSignal;
	resolve: (value: Record<string, unknown>) => void;
	reject: (error: unknown) => void;
};

type LineWaiter = { resolve: (line: string) => void; reject: (error: unknown) => void };

type CmuxErrorPayload = { code?: unknown; message?: unknown; details?: unknown };

type RelayEndpoint = { host: string; port: number };

type RelayCredentials = { relayId: string; relayToken: Uint8Array<ArrayBuffer> };

function parseRelayCredentials(relayIdValue: unknown, relayTokenValue: unknown): RelayCredentials | null {
	if (typeof relayIdValue !== "string" || typeof relayTokenValue !== "string") return null;
	const relayId = relayIdValue.trim();
	const relayTokenHex = relayTokenValue.trim();
	if (relayId.length === 0 || !/^(?:[0-9a-f]{2})+$/i.test(relayTokenHex)) return null;
	return { relayId, relayToken: new Uint8Array(Buffer.from(relayTokenHex, "hex")) };
}

/** A `127.0.0.1:PORT` / `localhost:PORT` socket path names a cmux relay rather than a Unix socket. */
function parseRelayEndpoint(socketPath: string): RelayEndpoint | null {
	const match = /^(?:127\.0\.0\.1|localhost):([0-9]+)$/.exec(socketPath.trim());
	const port = match ? Number.parseInt(match[1]!, 10) : 0;
	return port >= 1 && port <= 65_535 ? { host: "127.0.0.1", port } : null;
}

function formatCmuxError(error: CmuxErrorPayload | undefined): string {
	const code = typeof error?.code === "string" && error.code.length > 0 ? error.code : "error";
	const message = typeof error?.message === "string" && error.message.length > 0 ? error.message : "cmux error";
	const details = error?.details === undefined ? "" : ` details=${JSON.stringify(error.details)}`;
	return `${code}: ${message}${details}`;
}

function parseResponse(line: string): Record<string, unknown> {
	if (line.startsWith("ERROR:")) throw new ToolError(line);
	let payload: unknown;
	try {
		payload = JSON.parse(line);
	} catch (err) {
		throw new ToolError(`cmux socket 的 JSON 响应无效：${errorMessage(err)}`);
	}
	if (!payload || typeof payload !== "object") throw new ToolError("cmux socket 响应无效：应为对象");
	const response = payload as { ok?: unknown; result?: unknown; error?: CmuxErrorPayload };
	if (response.ok === true) return (response.result ?? {}) as Record<string, unknown>;
	if (response.ok === false) throw new ToolError(formatCmuxError(response.error));
	throw new ToolError("cmux socket 响应无效：缺少 ok 标志");
}

export interface CmuxSocketClientOptions {
	socketPath: string;
	password?: string;
	relayId?: string;
	relayToken?: string;
}

export class CmuxSocketClient {
	readonly #socketPath: string;
	readonly #password: string | undefined;
	readonly #relayId: string | undefined;
	readonly #relayToken: string | undefined;
	#socket: net.Socket | null = null;
	#connectPromise: Promise<void> | null = null;
	#connected = false;
	#disposed = false;
	#buffer = "";
	readonly #lineWaiters: LineWaiter[] = [];
	readonly #queue: RequestJob[] = [];
	#activeJob: RequestJob | null = null;
	#pumping = false;

	constructor(opts: CmuxSocketClientOptions) {
		this.#socketPath = opts.socketPath;
		this.#password = opts.password;
		this.#relayId = opts.relayId ?? process.env.CMUX_RELAY_ID;
		this.#relayToken = opts.relayToken ?? process.env.CMUX_RELAY_TOKEN;
	}

	async connect(): Promise<void> {
		if (this.#disposed) throw new ToolError("cmux socket 已关闭");
		if (this.#connected && this.#socket && !this.#socket.destroyed) return;
		if (this.#connectPromise) return await this.#connectPromise;
		this.#connectPromise = this.#openSocket();
		try {
			await this.#connectPromise;
		} finally {
			this.#connectPromise = null;
		}
	}

	async request(
		method: string,
		params: Record<string, unknown>,
		opts?: { timeoutMs?: number; signal?: AbortSignal },
	): Promise<Record<string, unknown>> {
		if (this.#disposed) throw new ToolError("cmux socket 已关闭");
		const signal = opts?.signal;
		signal?.throwIfAborted();
		const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
		const timeoutMs = opts?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
		const job: RequestJob = { method, params, timeoutMs, signal, resolve, reject };
		const onAbort = () => {
			const index = this.#queue.indexOf(job);
			if (index >= 0) this.#queue.splice(index, 1);
			if (this.#activeJob === job && this.#connected) {
				// A late reply cannot be matched to a subsequent request on this serial socket.
				this.#dropSocket();
				for (const waiter of this.#lineWaiters.splice(0)) waiter.reject(signal?.reason);
			}
			reject(signal?.reason);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		this.#queue.push(job);
		this.#pump();
		try {
			return await promise;
		} finally {
			signal?.removeEventListener("abort", onAbort);
		}
	}

	close(): void {
		this.#disposed = true;
		this.#rejectAll(new ToolError("cmux socket 已关闭"));
		this.#socket?.end();
		this.#dropSocket();
	}

	async #openSocket(): Promise<void> {
		const relayEndpoint = parseRelayEndpoint(this.#socketPath);
		const relayCredentials = relayEndpoint ? await this.#loadRelayCredentials(relayEndpoint) : null;
		const socket = relayEndpoint
			? net.createConnection({ host: relayEndpoint.host, port: relayEndpoint.port })
			: net.createConnection({ path: this.#socketPath });
		this.#socket = socket;
		this.#buffer = "";
		socket.setEncoding("utf8");
		socket.on("data", chunk => {
			if (this.#socket !== socket) return;
			this.#buffer += String(chunk);
			this.#drainLines();
		});
		socket.on("error", err => {
			if (this.#socket === socket) this.#handleSocketFailure(err);
		});
		socket.on("close", () => {
			if (this.#socket !== socket) return;
			const hadPendingRead = this.#lineWaiters.length > 0;
			this.#dropSocket();
			if (!this.#disposed && hadPendingRead) this.#rejectAll(new ToolError("cmux socket 已关闭"));
		});

		try {
			await this.#waitForConnect(socket);
			if (relayEndpoint && relayCredentials) await this.#authenticateRelay(relayEndpoint, relayCredentials);
			if (this.#password) {
				const line = await this.#sendLine(`auth ${this.#password}`, DEFAULT_CONNECT_TIMEOUT_MS);
				if (line.startsWith("ERROR:") && !line.includes("未知命令 'auth'") && !line.includes("unknown command 'auth'")) throw new ToolError(line);
			}
			this.#connected = true;
		} catch (err) {
			this.#connected = false;
			socket.destroy();
			if (err instanceof ToolError) throw err;
			throw new ToolError(`无法连接到 ${this.#socketPath} 处的 cmux socket：${errorMessage(err)}`);
		}
	}

	async #loadRelayCredentials(endpoint: RelayEndpoint): Promise<RelayCredentials> {
		const environmentCredentials = parseRelayCredentials(this.#relayId, this.#relayToken);
		if (environmentCredentials) return environmentCredentials;
		const authPath = path.join(os.homedir(), ".cmux", "relay", `${endpoint.port}.auth`);
		let payload: unknown;
		try {
			payload = await Bun.file(authPath).json();
		} catch {
			throw new ToolError(
				`缺少 ${endpoint.host}:${endpoint.port} 的 cmux relay 认证元数据；设置 CMUX_RELAY_ID/CMUX_RELAY_TOKEN 或恢复 ~/.cmux/relay/${endpoint.port}.auth 中的 cmux relay 认证元数据无效`,
			);
		}
		const fileCredentials = isRecord(payload) ? parseRelayCredentials(payload.relay_id, payload.relay_token) : null;
		if (!fileCredentials) {
			throw new ToolError(`~/.cmux/relay/${endpoint.port}.auth 中的 cmux relay 认证元数据无效`);
		}
		return fileCredentials;
	}

	async #authenticateRelay(endpoint: RelayEndpoint, credentials: RelayCredentials): Promise<void> {
		const where = `${endpoint.host}:${endpoint.port}`;
		const challenge = tryParseJson(await this.#nextLine(DEFAULT_CONNECT_TIMEOUT_MS));
		if (
			!isRecord(challenge) ||
			challenge.protocol !== "cmux-relay-auth" ||
			!Number.isInteger(challenge.version) ||
			challenge.relay_id !== credentials.relayId ||
			typeof challenge.nonce !== "string" ||
			challenge.nonce.length === 0
		) {
			throw new ToolError(`来自 ${where} 的 cmux relay 认证挑战无效`);
		}
		const message = `relay_id=${challenge.relay_id}\nnonce=${challenge.nonce}\nversion=${challenge.version}`;
		const key = await crypto.subtle.importKey(
			"raw",
			credentials.relayToken,
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
		const authLine = JSON.stringify({ relay_id: credentials.relayId, mac: Buffer.from(mac).toString("hex") });
		const response = tryParseJson(await this.#sendLine(authLine, DEFAULT_CONNECT_TIMEOUT_MS));
		if (!isRecord(response) || response.ok !== true) {
			throw new ToolError(`${where} 的 Cmux relay 认证失败`);
		}
	}

	#waitForConnect(socket: net.Socket): Promise<void> {
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		const fail = (reason: string): void => {
			cleanup();
			reject(new ToolError(`无法连接到 ${this.#socketPath} 处的 cmux socket：${reason}`));
		};
		const timer = setTimeout(() => {
			socket.destroy();
			fail("timed out");
		}, DEFAULT_CONNECT_TIMEOUT_MS);
		const onConnect = (): void => {
			cleanup();
			resolve();
		};
		const onError = (err: Error): void => fail(err.message);
		const cleanup = (): void => {
			clearTimeout(timer);
			socket.off("connect", onConnect);
			socket.off("error", onError);
		};
		socket.once("connect", onConnect);
		socket.once("error", onError);
		return promise;
	}

	/** Run queued jobs one at a time: the socket is serial, replies match requests by order. */
	#pump(): void {
		if (this.#pumping) return;
		this.#pumping = true;
		void (async () => {
			try {
				while (this.#queue.length > 0 && !this.#disposed) {
					const job = this.#queue.shift()!;
					this.#activeJob = job;
					try {
						await this.connect();
						job.signal?.throwIfAborted();
						const request = JSON.stringify({ id: randomUUID(), method: job.method, params: job.params });
						job.resolve(parseResponse(await this.#sendLine(request, job.timeoutMs)));
					} catch (err) {
						job.reject(err instanceof Error ? err : new ToolError(String(err)));
					} finally {
						if (this.#activeJob === job) this.#activeJob = null;
					}
				}
			} finally {
				this.#pumping = false;
				if (this.#queue.length > 0 && !this.#disposed) this.#pump();
			}
		})();
	}

	#sendLine(line: string, timeoutMs: number): Promise<string> {
		const socket = this.#socket;
		if (!socket || socket.destroyed) throw new ToolError("cmux socket 未连接");
		const read = this.#nextLine(timeoutMs);
		socket.write(`${line}\n`, err => {
			if (err) this.#handleSocketFailure(err);
		});
		return read;
	}

	#nextLine(timeoutMs: number): Promise<string> {
		const { promise, resolve, reject } = Promise.withResolvers<string>();
		const waiter: LineWaiter = {
			resolve: line => {
				clearTimeout(timer);
				resolve(line);
			},
			reject: err => {
				clearTimeout(timer);
				reject(err);
			},
		};
		const timer = setTimeout(() => {
			const index = this.#lineWaiters.indexOf(waiter);
			if (index >= 0) this.#lineWaiters.splice(index, 1);
			reject(new ToolError("等待 cmux socket 响应超时"));
			this.#dropSocket();
		}, timeoutMs);
		this.#lineWaiters.push(waiter);
		this.#drainLines();
		return promise;
	}

	#drainLines(): void {
		while (this.#lineWaiters.length > 0) {
			const newlineIndex = this.#buffer.indexOf("\n");
			if (newlineIndex < 0) return;
			const line = this.#buffer.slice(0, newlineIndex);
			this.#buffer = this.#buffer.slice(newlineIndex + 1);
			this.#lineWaiters.shift()!.resolve(line.endsWith("\r") ? line.slice(0, -1) : line);
		}
	}

	#handleSocketFailure(err: Error): void {
		if (this.#disposed) return;
		this.#rejectAll(new ToolError(`cmux socket 错误：${err.message}`));
		this.#dropSocket();
	}

	#dropSocket(): void {
		this.#connected = false;
		this.#connectPromise = null;
		this.#socket?.destroy();
		this.#socket = null;
	}

	#rejectAll(err: ToolError): void {
		for (const waiter of this.#lineWaiters.splice(0)) waiter.reject(err);
		this.#activeJob?.reject(err);
		this.#activeJob = null;
		for (const job of this.#queue.splice(0)) job.reject(err);
	}
}
