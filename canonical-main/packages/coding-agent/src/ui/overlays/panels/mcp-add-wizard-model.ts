/**
 * Adding an MCP server, step by step: name, transport, the command or URL,
 * a connection test that detects whether the server needs credentials
 * (OAuth sign-in with discovered or hand-entered endpoints, or an API key
 * in an env var or header), where to save it, and a review.
 *
 * Async steps (connection test, sign-in, health check) run while the
 * wizard shows them; stepping back makes a test that settles later stale.
 */
import * as path from "node:path";
import type { Accessor, TextEdit } from "@oh-my-pi/pi-tui";
import { signal } from "@oh-my-pi/pi-tui";
import { replaceTabs } from "@oh-my-pi/pi-tui/text/width";
import type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
import { getMCPConfigPath, getProjectDir } from "@oh-my-pi/pi-utils";
import type { TspText } from "@oh-my-pi/pi-wire";
import { shortenPath } from "../../../utils/render-utils";
import { listKeyId } from "../../../config/keybindings/matchers";
import { getKeybindings } from "../../../config/keybindings/keybindings";

type TransportType = "stdio" | "http" | "sse";
type AuthMethod = "none" | "oauth" | "manual";
type AuthLocation = "env" | "header";
export type MCPAddScope = "user" | "project";

/** Authentication fields the wizard produces. */
interface MCPAddWizardAuth {
	type: "oauth";
	credentialId: string;
	tokenUrl?: string;
	clientId?: string;
	clientSecret?: string;
	resource?: string;
}

interface MCPAddWizardConfigBase {
	timeout?: number;
	auth?: MCPAddWizardAuth;
}

interface MCPAddWizardStdioConfig extends MCPAddWizardConfigBase {
	type: "stdio";
	command: string;
	args?: string[];
	env?: Record<string, string>;
}

interface MCPAddWizardRemoteConfig extends MCPAddWizardConfigBase {
	type: "http" | "sse";
	url: string;
	headers?: Record<string, string>;
}

/** A server configuration, for the connection test and for saving. */
export type MCPAddWizardConfig = MCPAddWizardStdioConfig | MCPAddWizardRemoteConfig;

export interface MCPAddWizardOAuthEndpoints {
	authorizationUrl: string;
	tokenUrl: string;
	issuerUrl?: string;
	clientId?: string;
	registrationUrl?: string;
	scopes?: string;
	resource?: string;
}

export interface MCPAddWizardAuthDetection {
	requiresAuth: boolean;
	authType?: "oauth" | "apikey" | "unknown";
	oauth?: MCPAddWizardOAuthEndpoints;
	authServerUrl?: string;
	resourceMetadataUrl?: string;
	scopes?: string;
}

/** Host-owned validation and OAuth discovery. */
export interface MCPAddWizardDeps {
	validateServerName(name: string): string | undefined;
	analyzeAuthError(error: Error, serverUrl?: string): MCPAddWizardAuthDetection;
	discoverOAuthEndpoints(
		serverUrl: string,
		authServerUrl?: string,
		resourceMetadataUrl?: string,
		options?: { protectedScopes?: string },
	): Promise<MCPAddWizardOAuthEndpoints | null>;
	fetchResourceMetadataScopes(resourceMetadataUrl: string): Promise<string | undefined>;
}

/** What sign-in returns: the stored credential, and the client id when the provider registered one. */
export interface MCPAddWizardOAuthResult {
	credentialId: string;
	clientId?: string;
	resource?: string;
}

export interface MCPAddWizardOAuthOptions {
	serverUrl?: string;
	resource?: string;
	stripSameOriginResource?: boolean;
	registrationUrl?: string;
	issuerUrl?: string;
	/** Aborted when the user stops waiting. */
	abortSignal?: AbortSignal;
}

export interface MCPAddWizardCallbacks {
	onComplete(name: string, config: MCPAddWizardConfig, scope: MCPAddScope): void;
	onCancel(): void;
	onOAuth?(
		authUrl: string,
		tokenUrl: string,
		clientId: string,
		clientSecret: string,
		scopes: string,
		options?: MCPAddWizardOAuthOptions,
	): Promise<MCPAddWizardOAuthResult>;
	onTestConnection?(config: MCPAddWizardConfig): Promise<void>;
}

/** Timers the wizard waits on (tests make them immediate). */
export interface MCPAddWizardClock {
	/** Resolves after `ms`. */
	delay(ms: number): Promise<void>;
	/** Calls `tick` every `ms` until the returned stop runs. */
	every(ms: number, tick: () => void): () => void;
}

export interface MCPAddWizardOptions {
	readonly initialName?: string;
	readonly clock?: MCPAddWizardClock;
	/** Where each scope's config file is, as shown (default: relative in the project, else `~`-shortened). */
	readonly configPathLabel?: (scope: MCPAddScope) => string;
	/** Key id that steps back (default `escape`). */
	readonly cancelKey?: string;
}

export type WizardStepId =
	| "name"
	| "transport"
	| "command"
	| "args"
	| "url"
	| "auth-method"
	| "oauth-error"
	| "oauth-auth-url"
	| "oauth-token-url"
	| "oauth-client-id"
	| "oauth-client-secret"
	| "oauth-scopes"
	| "apikey"
	| "auth-location"
	| "env-var-name"
	| "header-name"
	| "scope"
	| "confirm";

/** The phases the progress strip shows. */
export const PHASES = ["Name", "Transport", "Connection", "Auth", "Scope", "Review"] as const;
export const PHASE_AUTH = 3;

const STEP_PHASE: Readonly<Record<WizardStepId, number>> = {
	name: 0,
	transport: 1,
	command: 2,
	args: 2,
	url: 2,
	"auth-method": 3,
	"oauth-error": 3,
	"oauth-auth-url": 3,
	"oauth-token-url": 3,
	"oauth-client-id": 3,
	"oauth-client-secret": 3,
	"oauth-scopes": 3,
	apikey: 3,
	"auth-location": 3,
	"env-var-name": 3,
	"header-name": 3,
	scope: 4,
	confirm: 5,
};

const TRANSPORTS: readonly TransportType[] = ["stdio", "http", "sse"];
export const TRANSPORT_CHOICES: Readonly<Record<TransportType, { icon: string; label: string; description: string }>> =
	{
		stdio: { icon: "terminal", label: "本地命令", description: "由 omp 在此机器上启动" },
		http: { icon: "globe", label: "远程服务器", description: "Streamable HTTP 端点" },
		sse: { icon: "broadcast", label: "Server-sent events（服务端推送事件）", description: "旧版 HTTP 服务器" },
	};
export const SCOPE_LABELS: Readonly<Record<MCPAddScope, string>> = { user: "Every project", project: "This project" };

/** A span of terminal-face text in a theme color (undefined: default). */
export type Tone = "accent" | "success" | "warning" | "error" | "muted";

/** One choice of a choice step. */
export interface WizardChoice {
	readonly label: string;
	readonly description?: string;
	/** Native detail when it differs from the description (a mono path). */
	readonly monoDetail?: boolean;
	readonly icon?: string;
	/** A short tag after the label (`stdio`). */
	readonly tag?: string;
}

/** A status line of an async step: busy (spinner) or a toned icon. */
export interface WizardStatus {
	readonly key: string;
	readonly state: "busy" | "ok" | "warn" | "error";
	/** Text, or [plain, mono, plain…] segments (odd ones mono). */
	readonly label: string | readonly string[];
}

/** What the terminal face shows of an async step: lines in a tone (`spinner` lines show the spinner frame first). */
export interface AsyncLine {
	readonly text: string;
	readonly tone?: Tone;
	readonly spinner?: boolean;
}

/** The mounted step, as both faces draw it. */
export type WizardStep =
	| {
			readonly kind: "input";
			readonly phase: number;
			readonly title: string;
			readonly lead: string;
			readonly placeholder?: string;
			readonly note?: string;
			/** What Escape does (undefined: an optional step that only skips). */
			readonly escape?: string;
			readonly optional: boolean;
			readonly secret: boolean;
			readonly error?: string;
	  }
	| {
			readonly kind: "choice";
			readonly phase: number;
			readonly title: string;
			readonly tone: Tone;
			readonly lead: string;
			/** Terminal lines above the choices (replace the lead there). */
			readonly intro?: readonly AsyncLine[];
			readonly failure?: { readonly message: string; readonly tip?: string; readonly cancelled: boolean };
			readonly choices: readonly WizardChoice[];
			readonly escape: string;
	  }
	| {
			readonly kind: "async";
			readonly phase: number;
			readonly title: string;
			readonly tone: Tone;
			readonly lead?: string;
			readonly lines: readonly AsyncLine[];
			readonly footer?: string;
			/** Native body: status rows (in a checks column when `checks`), then an error well. */
			readonly statuses: readonly WizardStatus[];
			readonly checks?: boolean;
			readonly error?: string;
			readonly back: string;
	  }
	| { readonly kind: "confirm"; readonly phase: number; readonly title: string };

interface WizardState {
	name: string;
	transport: TransportType | null;
	command: string;
	args: string;
	url: string;
	authMethod: AuthMethod;
	oauthAuthUrl: string;
	oauthTokenUrl: string;
	oauthRegistrationUrl: string;
	oauthIssuerUrl: string;
	oauthClientId: string;
	oauthClientSecret: string;
	oauthScopes: string;
	oauthResource: string;
	oauthResourceIsFallback: boolean;
	oauthCredentialId: string | null;
	apiKey: string;
	authLocation: AuthLocation | null;
	envVarName: string;
	headerName: string;
	scope: MCPAddScope | null;
}

/** Longest error/URL text the terminal face shows. */
const MAX_DISPLAY_WIDTH = 120;

/** Tabs expanded and cut to the display width. */
export function displayText(text: string): string {
	const expanded = replaceTabs(text);
	return Array.from(expanded).length > MAX_DISPLAY_WIDTH
		? `${Array.from(expanded)
				.slice(0, MAX_DISPLAY_WIDTH - 1)
				.join("")}…`
		: expanded;
}

function errorText(error: unknown): string {
	return replaceTabs(error instanceof Error ? error.message : String(error));
}

const REAL_CLOCK: MCPAddWizardClock = {
	delay: ms => Bun.sleep(ms),
	every(ms, tick) {
		const handle = setInterval(tick, ms);
		handle.unref?.();
		return () => clearInterval(handle);
	},
};

function defaultConfigPathLabel(scope: MCPAddScope): string {
	const cwd = getProjectDir();
	const file = getMCPConfigPath(scope, cwd);
	const relative = path.relative(cwd, file);
	return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : shortenPath(file);
}

export class MCPAddWizardModel {
	readonly rev = signal(0);
	step: WizardStepId = "name";
	view: WizardStep;
	state: WizardState = {
		name: "",
		transport: null,
		command: "",
		args: "",
		url: "",
		authMethod: "none",
		oauthAuthUrl: "",
		oauthTokenUrl: "",
		oauthRegistrationUrl: "",
		oauthIssuerUrl: "",
		oauthClientId: "",
		oauthClientSecret: "",
		oauthScopes: "",
		oauthResource: "",
		oauthResourceIsFallback: false,
		oauthCredentialId: null,
		apiKey: "",
		authLocation: null,
		envVarName: "API_KEY",
		headerName: "Authorization",
		scope: null,
	};
	/** The input step's field. */
	field = { text: "", cursor: 0 };
	selected = 0;
	/** Health-check spinner ticks (the terminal frame). */
	ticks = 0;
	readonly cancelKey: string;
	readonly configPathLabel: (scope: MCPAddScope) => string;
	#validationError: string | null = null;
	#failure: { cancelled: boolean; message: string; display: string; tip?: string } | null = null;
	/** Bumped when a test starts and on every step back: a test settling later is stale. */
	#attempt = 0;
	#oauthAbort: AbortController | null = null;
	#stopHealthSpinner: (() => void) | null = null;
	readonly #clock: MCPAddWizardClock;
	#rev = 0;

	constructor(
		readonly deps: MCPAddWizardDeps,
		readonly callbacks: MCPAddWizardCallbacks,
		readonly terminal: { readonly theme: Accessor<Theme> },
		options: MCPAddWizardOptions = {},
	) {
		this.#clock = options.clock ?? REAL_CLOCK;
		this.cancelKey = options.cancelKey ?? "escape";
		this.configPathLabel = options.configPathLabel ?? defaultConfigPathLabel;
		const name = options.initialName?.trim();
		if (name) {
			this.state.name = name;
			this.step = "transport";
		}
		this.view = this.#mount();
	}

	touch(): void {
		this.rev.set(++this.#rev);
	}

	/** The phase strip: whether Auth was skipped (no credentials needed). */
	authSkipped(phase: number): boolean {
		return phase > PHASE_AUTH && this.state.authMethod === "none";
	}

	// ─── Steps ──────────────────────────────────────────────────────────────

	#show(): void {
		this.view = this.#mount();
		this.touch();
	}

	#input(
		options: Omit<Extract<WizardStep, { kind: "input" }>, "kind" | "phase" | "secret"> & {
			initial: string;
			secret?: boolean;
		},
	): WizardStep {
		this.field = { text: options.initial, cursor: options.initial.length };
		const { initial: _initial, ...rest } = options;
		return { kind: "input", phase: STEP_PHASE[this.step], ...rest, secret: options.secret === true };
	}

	#choice(
		options: Omit<Extract<WizardStep, { kind: "choice" }>, "kind" | "phase" | "tone"> & { tone?: Tone },
	): WizardStep {
		return { kind: "choice", phase: STEP_PHASE[this.step], tone: options.tone ?? "accent", ...options } as WizardStep;
	}

	#mount(): WizardStep {
		const s = this.state;
		const error = this.#validationError ?? undefined;
		switch (this.step) {
			case "name":
				return this.#input({
					title: "为服务器命名",
					lead: "一个唯一名称：它在 /mcp 中标识该服务器并作其工具前缀。",
					initial: s.name,
					placeholder: "github",
					note: "字母、数字、连字符、下划线、点和冒号",
					escape: "cancel",
					optional: false,
					error,
				});
			case "transport":
				return this.#choice({
					title: "omp 如何连接它？",
					lead: `选择 ${s.name} 与 omp 的通信方式。`,
					choices: TRANSPORTS.map(transport => ({ ...TRANSPORT_CHOICES[transport], tag: transport })),
					escape: "go back",
				});
			case "command":
				return this.#input({
					title: "Command",
					lead: "omp 为该服务器启动的程序。",
					initial: s.command,
					placeholder: "npx",
					escape: "go back",
					optional: false,
				});
			case "args":
				return this.#input({
					title: "Arguments",
					lead: `传给 ${s.command}，以空格分隔。omp 随后会尝试连接。`,
					initial: s.args,
					placeholder: "-y @modelcontextprotocol/server-github",
					optional: true,
				});
			case "url":
				return this.#input({
					title: "服务器 URL",
					lead: `${s.name} 的监听地址。omp 随后会尝试连接。`,
					initial: s.url,
					placeholder: "https://mcp.example.com/mcp",
					note: "以 http:// 或 https:// 开头",
					escape: "go back",
					optional: false,
					error,
				});
			case "auth-method":
				return this.#choice({
					title: "它如何认证？",
					lead: `omp 使用 ${s.name} 前需要凭据。`,
					choices: [
						{ icon: "log-in", label: "使用 OAuth 登录", description: "打开你的浏览器" },
						{ icon: "key", label: "API key or token", description: "直接粘贴，或运行输出它的命令" },
					],
					escape: "go back",
				});
			case "oauth-error": {
				const failure = this.#failure;
				const cancelled = failure?.cancelled ?? false;
				const intro: AsyncLine[] = [];
				if (failure) {
					intro.push({ text: failure.display }, { text: "" });
					if (failure.tip) intro.push({ text: `提示：${failure.tip}`, tone: "muted" }, { text: "" });
				}
				intro.push({ text: "选择下一步操作：" });
				return this.#choice({
					title: cancelled ? "登录已取消" : "登录失败",
					tone: cancelled ? "muted" : "error",
					lead: cancelled
						? "浏览器登录在完成前中止。"
						: "服务商未完成你的登录。",
					intro,
					failure: failure ? { message: failure.message, tip: failure.tip, cancelled } : undefined,
					choices: [
						{ icon: "repeat", label: "Try again", description: "再次打开浏览器" },
						{ icon: "sliders", label: "编辑 OAuth 设置", description: "端点、客户端与权限范围" },
					],
					escape: "go back",
				});
			}
			case "oauth-auth-url":
				return this.#input({
					title: "授权 URL",
					lead: "服务商的 OAuth 授权端点。",
					initial: s.oauthAuthUrl,
					placeholder: "https://auth.example.com/oauth/authorize",
					escape: "go back",
					optional: false,
				});
			case "oauth-token-url":
				return this.#input({
					title: "令牌 URL",
					lead: "用授权码换取令牌（token）的端点。",
					initial: s.oauthTokenUrl,
					placeholder: "https://auth.example.com/oauth/token",
					escape: "go back",
					optional: false,
				});
			case "oauth-client-id":
				return this.#input({
					title: "Client ID（客户端 ID）",
					lead: "在服务商处注册的 OAuth 应用 ID。",
					initial: s.oauthClientId,
					escape: "go back",
					optional: false,
				});
			case "oauth-client-secret":
				return this.#input({
					title: "客户端密钥",
					lead: "仅 PKCE 流程时留空。",
					initial: s.oauthClientSecret,
					escape: "go back",
					optional: true,
					secret: true,
				});
			case "oauth-scopes":
				return this.#input({
					title: "Scopes",
					lead: "omp 可访问的范围，空格分隔。随后开始登录。",
					initial: s.oauthScopes,
					placeholder: "read write",
					escape: "go back",
					optional: true,
				});
			case "apikey":
				return this.#input({
					title: "API 密钥",
					lead: "粘贴密钥或令牌。以 ! 开头则运行一条输出它的命令，如密码管理器。",
					initial: s.apiKey,
					placeholder: "!op read op://dev/github/token",
					escape: "go back",
					optional: false,
				});
			case "auth-location":
				return this.#choice({
					title: "密钥放在哪里？",
					lead: "服务器期望的接收方式。",
					choices: [
						{ icon: "terminal", label: "环境变量", description: "服务器启动时设置" },
						{ icon: "globe", label: "HTTP 头", description: "随每个请求发送" },
					],
					escape: "go back",
				});
			case "env-var-name":
				return this.#input({
					title: "环境变量",
					lead: "服务器读取密钥的环境变量。",
					initial: s.envVarName,
					placeholder: "API_KEY",
					escape: "go back",
					optional: false,
				});
			case "header-name":
				return this.#input({
					title: "Header name",
					lead: "携带密钥的 HTTP 头。",
					initial: s.headerName,
					placeholder: "Authorization",
					escape: "go back",
					optional: false,
				});
			case "scope":
				return this.#choice({
					title: "它应保存在哪里？",
					lead: "为你全局保存，或只存进本项目的配置。",
					choices: (["user", "project"] as const).map(scope => ({
						icon: scope === "user" ? "home" : "folder",
						label: SCOPE_LABELS[scope],
						description: this.configPathLabel(scope),
						monoDetail: true,
					})),
					escape: "go back",
				});
			case "confirm":
				return { kind: "confirm", phase: STEP_PHASE.confirm, title: "Review" };
		}
	}

	/** The review's rows: label and value. */
	summary(): { key: string; value: string; native: TspText }[] {
		const s = this.state;
		const transport = s.transport ?? "stdio";
		const scope = s.scope ?? "user";
		const scopePath = this.configPathLabel(scope);
		const rows: { key: string; value: string; native: TspText }[] = [
			{ key: "Name", value: s.name, native: [{ s: "strong", t: s.name }] },
			{
				key: "Transport",
				value: transport,
				native: [{ t: `${TRANSPORT_CHOICES[transport].label}  ` }, { s: "mono muted", t: transport }],
			},
		];
		if (transport === "stdio") {
			rows.push({ key: "Command", value: s.command, native: [{ s: "mono", t: s.command }] });
			if (s.args) rows.push({ key: "Arguments", value: s.args, native: [{ s: "mono", t: s.args }] });
		} else {
			rows.push({ key: "URL", value: displayText(s.url), native: [{ s: "mono", t: replaceTabs(s.url) }] });
		}
		if (s.authMethod === "oauth")
			rows.push({ key: "Auth", value: "OAuth（已认证）", native: "OAuth，已登录" });
		else if (s.authMethod === "manual") {
			const [where, name] = s.authLocation === "env" ? ["env", s.envVarName] : ["header", s.headerName];
			rows.push({
				key: "Auth",
				value: `通过 ${where} 提供 API 密钥（${name}）`,
				native: [{ t: where === "env" ? "API 密钥位于 " : "API 密钥位于头 " }, { s: "mono", t: name }],
			});
		} else rows.push({ key: "Auth", value: "None", native: [{ s: "muted", t: "None" }] });
		rows.push({
			key: "Saved in",
			value: `${SCOPE_LABELS[scope]} (${scopePath})`,
			native: [{ t: `${SCOPE_LABELS[scope]}  ` }, { s: "mono muted", t: scopePath }],
		});
		return rows;
	}

	#async(step: Omit<Extract<WizardStep, { kind: "async" }>, "kind" | "back"> & { back?: string }): void {
		this.view = { kind: "async", ...step, back: step.back ?? "Back" };
		this.touch();
	}

	// ─── Input ──────────────────────────────────────────────────────────────

	/** A key; false when it belongs to the input step's field. */
	key(id: string): boolean {
		const handled = this.#key(id);
		this.touch();
		return handled;
	}

	#key(id: string): boolean {
		// While sign-in is awaited, Escape and Ctrl+C stop the wait (not the form).
		if (this.#oauthAbort && (id === "ctrl+c" || id === "escape")) {
			this.#oauthAbort.abort("MCP OAuth 流程被用户取消");
			return true;
		}
		if (id === "ctrl+c") {
			this.#cancelWizard();
			return true;
		}
		if (this.view.kind === "input") {
			if (getKeybindings().matchesId(id, "tui.input.submit")) this.#submitField();
			else if (id === this.cancelKey) this.#cancelInput();
			else return id === "tab";
			return true;
		}
		const nav = listKeyId(id);
		if (this.view.kind === "async" && nav !== "escape") return true;
		if (nav === "escape") {
			if (this.step === "name") this.#cancelWizard();
			else this.#goBack();
		} else if (nav === "enter") this.#choose();
		else if (nav === "up") this.#moveSelection(-1);
		else if (nav === "down") this.#moveSelection(1);
		return true;
	}

	/** An edit of the input step's field. */
	editField(edit: TextEdit): void {
		if (this.view.kind !== "input") return;
		const secret = this.view.secret;
		const chars = secret ? Array.from(this.field.text) : null;
		if (chars) {
			if (edit.len !== chars.length) return;
			chars.splice(edit.from, edit.to - edit.from, ...Array.from(edit.text));
			this.field = { text: chars.join(""), cursor: edit.cursor };
		} else {
			if (edit.len !== this.field.text.length) return;
			this.field = {
				text: `${this.field.text.slice(0, edit.from)}${edit.text}${this.field.text.slice(edit.to)}`,
				cursor: edit.cursor,
			};
		}
		this.touch();
	}

	/** Pasted text goes into the input step's field (tabs expanded, lines joined). */
	paste(text: string): void {
		if (this.view.kind !== "input") return;
		const clean = replaceTabs(text.replace(/\r?\n/g, ""));
		const { text: value, cursor } = this.field;
		const at = this.view.secret ? Array.from(value).slice(0, cursor).join("").length : cursor;
		this.field = {
			text: `${value.slice(0, at)}${clean}${value.slice(at)}`,
			cursor: cursor + (this.view.secret ? Array.from(clean).length : clean.length),
		};
		this.touch();
	}

	/** A footer button: Cancel, Back or Next. */
	action(act: string): void {
		switch (act) {
			case "cancel":
				this.#oauthAbort?.abort("MCP OAuth 流程被用户取消");
				this.#cancelWizard();
				return;
			case "back":
				if (this.#oauthAbort) this.#oauthAbort.abort("MCP OAuth 流程被用户取消");
				else if (this.view.kind === "input") this.#cancelInput();
				else if (this.step === "name") this.#cancelWizard();
				else this.#goBack();
				break;
			case "next":
				if (this.view.kind === "input") this.#submitField();
				else if (this.view.kind !== "async") this.#choose();
				break;
			default:
				return;
		}
		this.touch();
	}

	/** A click on a choice: Enter on it. */
	pick(list: string, item: string): void {
		if (list !== `choices-${this.step}`) return;
		if (this.view.kind === "input" || this.view.kind === "async" || this.#oauthAbort) return;
		const index = Number(item);
		if (!Number.isInteger(index) || index < 0 || index > this.#maxIndex()) return;
		this.selected = index;
		this.#choose();
		this.touch();
	}

	#cancelInput(): void {
		if (this.step === "name") this.#cancelWizard();
		else this.#goBack();
	}

	#submitField(): void {
		if (this.view.kind !== "input") return;
		const value = this.field.text.trim();
		// A required field rejects an empty value in place.
		if (!value && !this.view.optional) return;
		const s = this.state;
		switch (this.step) {
			case "name": {
				s.name = value;
				const error = this.deps.validateServerName(value);
				if (error) {
					this.#validationError = error;
					this.#show();
					return;
				}
				this.#validationError = null;
				this.step = "transport";
				this.selected = 0;
				break;
			}
			case "command":
				s.command = value;
				this.step = "args";
				break;
			case "args":
				s.args = value;
				void this.#testConnection();
				return;
			case "url": {
				s.url = value;
				let parsed: URL | null = null;
				try {
					parsed = new URL(value);
				} catch {
					this.#validationError = "URL 格式无效（必须以 http:// 或 https:// 开头）";
				}
				if (parsed && parsed.protocol !== "http:" && parsed.protocol !== "https:")
					this.#validationError = "URL 必须使用 http:// 或 https:// 协议";
				if (!parsed || this.#validationError) {
					this.#show();
					return;
				}
				void this.#testConnection();
				return;
			}
			case "oauth-auth-url":
				s.oauthAuthUrl = value;
				this.step = "oauth-token-url";
				break;
			case "oauth-token-url":
				s.oauthTokenUrl = value;
				this.step = "oauth-client-id";
				break;
			case "oauth-client-id":
				s.oauthClientId = value;
				this.step = "oauth-client-secret";
				break;
			case "oauth-client-secret":
				s.oauthClientSecret = value;
				this.step = "oauth-scopes";
				break;
			case "oauth-scopes":
				s.oauthScopes = value;
				void this.#signIn();
				return;
			case "apikey":
				s.apiKey = value;
				if (s.transport === "stdio") this.step = "env-var-name";
				else {
					this.step = "auth-location";
					this.selected = 0;
				}
				break;
			case "env-var-name":
				s.envVarName = value;
				s.authLocation = "env";
				this.step = "scope";
				this.selected = 0;
				break;
			case "header-name":
				s.headerName = value;
				s.authLocation = "header";
				this.step = "scope";
				this.selected = 0;
				break;
		}
		this.#show();
	}

	#choose(): void {
		const s = this.state;
		switch (this.step) {
			case "transport":
				s.transport = TRANSPORTS[this.selected] ?? "stdio";
				this.step = s.transport === "stdio" ? "command" : "url";
				break;
			case "auth-method":
				s.authMethod = this.selected === 0 ? "oauth" : "manual";
				this.step = s.authMethod === "oauth" ? "oauth-auth-url" : "apikey";
				break;
			case "oauth-error":
				if (this.selected === 0) {
					void this.#signIn();
					return;
				}
				this.step = "oauth-auth-url";
				break;
			case "auth-location":
				s.authLocation = this.selected === 0 ? "env" : "header";
				this.step = s.authLocation === "env" ? "env-var-name" : "header-name";
				break;
			case "scope":
				s.scope = this.selected === 0 ? "user" : "project";
				this.step = "confirm";
				this.selected = 0;
				break;
			case "confirm":
				if (s.scope) this.callbacks.onComplete(s.name, this.#config(true, false), s.scope);
				return;
		}
		this.#show();
	}

	#maxIndex(): number {
		switch (this.step) {
			case "transport":
				return 2;
			case "auth-method":
			case "oauth-error":
			case "auth-location":
			case "scope":
				return 1;
			default:
				return 0;
		}
	}

	#moveSelection(delta: number): void {
		const count = this.#maxIndex() + 1;
		this.selected = (this.selected + delta + count) % count;
		this.#show();
	}

	#goBack(): void {
		this.#attempt++;
		this.#cancelHealthCheck();
		this.#validationError = null;
		const s = this.state;
		const connection = s.transport === "stdio" ? "args" : "url";
		switch (this.step) {
			case "transport":
				this.step = "name";
				break;
			case "command":
			case "url":
				this.step = "transport";
				this.selected = s.transport === "stdio" ? 0 : s.transport === "http" ? 1 : 2;
				break;
			case "args":
				this.step = "command";
				break;
			case "auth-method":
			case "oauth-auth-url":
			case "apikey":
				this.step = connection;
				break;
			case "auth-location":
				this.step = "apikey";
				break;
			case "env-var-name":
			case "header-name":
				if (s.transport === "stdio") this.step = "apikey";
				else {
					this.step = "auth-location";
					this.selected = s.authLocation === "env" ? 0 : 1;
				}
				break;
			case "oauth-token-url":
				this.step = "oauth-auth-url";
				break;
			case "oauth-client-id":
				this.step = "oauth-token-url";
				break;
			case "oauth-client-secret":
				this.step = "oauth-client-id";
				break;
			case "oauth-scopes":
				this.step = "oauth-client-secret";
				break;
			case "scope":
				this.step =
					s.authMethod === "oauth" ? "oauth-scopes" : s.authLocation === "env" ? "env-var-name" : "header-name";
				break;
			case "oauth-error":
				this.step = "oauth-auth-url";
				break;
			case "confirm":
				this.step = "scope";
				this.selected = s.scope === "user" ? 0 : 1;
				break;
		}

		this.#show();
	}

	#cancelHealthCheck(): void {
		this.#stopHealthSpinner?.();
		this.#stopHealthSpinner = null;
	}

	#cancelWizard(): void {
		this.dispose();
		this.callbacks.onCancel();
	}

	dispose(): void {
		this.#attempt++;
		this.#cancelHealthCheck();
		this.#oauthAbort?.abort();
		this.#oauthAbort = null;
	}

	// ─── Async steps ────────────────────────────────────────────────────────

	#toScope(): void {
		this.step = "scope";
		this.selected = 0;
		this.#show();
	}

	/** Connect once (no credentials) to learn whether the server needs any. */
	async #testConnection(): Promise<void> {
		const test = this.callbacks.onTestConnection;
		const config = this.#config(false, true);
		if (!test) {
			this.#toScope();
			return;
		}
		const attempt = ++this.#attempt;
		const target = config.type === "stdio" ? [config.command, ...(config.args ?? [])].join(" ") : config.url;
		this.#async({
			phase: 2,
			title: "正在尝试连接",
			tone: "accent",
			lead: "omp 先连接一次以确认服务器是否需要凭据。",
			lines: [{ text: `正在连接 ${displayText(target)}…`, tone: "muted" }],
			statuses: [{ key: "status", state: "busy", label: ["正在连接 ", replaceTabs(target)] }],
		});
		const continueToScope = async (ms: number) => {
			await this.#clock.delay(ms);
			if (attempt !== this.#attempt) return;
			this.state.authMethod = "none";
			this.#toScope();
		};
		try {
			await test(config);
			if (attempt !== this.#attempt) return;
			this.#async({
				phase: 2,
				title: "Connected",
				tone: "success",
				lead: "接着选择保存到哪里。",
				lines: [{ text: "✓ 无需认证", tone: "success" }],
				statuses: [{ key: "status", state: "ok", label: "No sign-in needed" }],
			});
			await continueToScope(1000);
		} catch (error) {
			if (attempt !== this.#attempt) return;
			const detected = this.deps.analyzeAuthError(error as Error, this.state.url);
			if (!detected.requiresAuth) {
				this.#async({
					phase: 2,
					title: "无法连接",
					tone: "warning",
					lead: "omp 仍会保存该服务器；之后可用 /mcp 修正。",
					lines: [
						{ text: displayText(error instanceof Error ? error.message : String(error)) },
						{ text: "" },
						{ text: "仍然添加服务器……", tone: "muted" },
					],
					statuses: [{ key: "status", state: "busy", label: "仍然添加该服务器……" }],
					error: errorText(error),
				});
				await continueToScope(2000);
				return;
			}
			const s = this.state;
			let oauth = detected.authType === "oauth" ? (detected.oauth ?? null) : null;
			if (!oauth && s.transport !== "stdio" && s.url) {
				try {
					oauth = await this.deps.discoverOAuthEndpoints(
						s.url,
						detected.authServerUrl,
						detected.resourceMetadataUrl,
						{
							protectedScopes: detected.scopes,
						},
					);
				} catch {
					// Discovery failed: fall back to an API key.
				}
			}
			if (oauth && !oauth.scopes && detected.resourceMetadataUrl) {
				const scopes = await this.deps.fetchResourceMetadataScopes(detected.resourceMetadataUrl);
				if (scopes) oauth = { ...oauth, scopes };
			}
			if (attempt !== this.#attempt) return;
			if (oauth) {
				s.oauthAuthUrl = oauth.authorizationUrl;
				s.oauthTokenUrl = oauth.tokenUrl;
				s.oauthRegistrationUrl = oauth.registrationUrl || "";
				s.oauthIssuerUrl = oauth.issuerUrl || "";
				s.oauthClientId = oauth.clientId || "";
				s.oauthScopes = oauth.scopes || "";
				s.oauthResource = oauth.resource || (s.transport === "stdio" ? "" : s.url);
				s.oauthResourceIsFallback = !oauth.resource && s.transport !== "stdio";
				s.authMethod = "oauth";
				void this.#signIn();
				return;
			}
			this.step = "apikey";
			this.#show();
		}
	}

	/** The browser sign-in, then a health check with the new credentials. */
	async #signIn(): Promise<void> {
		const signIn = this.callbacks.onOAuth;
		const s = this.state;
		if (!signIn) {
			this.#async({
				phase: PHASE_AUTH,
				title: "登录不可用",
				tone: "error",
				lines: [{ text: "没有宿主 OAuth 处理器，无法启动 OAuth 登录。" }],
				statuses: [
					{ key: "status", state: "error", label: "没有宿主 OAuth 处理器，无法启动 OAuth 登录。" },
				],
			});
			return;
		}
		if (!s.oauthAuthUrl || !s.oauthTokenUrl) {
			this.#async({
				phase: PHASE_AUTH,
				title: "OAuth 设置不完整",
				tone: "error",
				lines: [{ text: "授权 URL 与令牌 URL 为必填项。" }],
				footer: "go back",
				statuses: [{ key: "status", state: "error", label: "授权 URL 与令牌 URL 为必填项。" }],
			});
			return;
		}
		const host = URL.parse(s.oauthAuthUrl)?.host;
		this.#async({
			phase: PHASE_AUTH,
			title: "登录以继续",
			tone: "accent",
			lead: "在浏览器中批准访问。若未打开，从会话里复制链接。",
			lines: [
				{ text: "正在启动 OAuth 流程……" },
				{ text: "浏览器将自动打开。", tone: "muted" },
				{ text: "" },
				{ text: "若浏览器未打开，请从对话中复制 URL。", tone: "warning" },
			],
			footer: "cancel",
			statuses: [
				{
					key: "status",
					state: "busy",
					label: host ? ["正在等待 ", host, "…"] : "正在等待浏览器……",
				},
			],
			back: "停止等待",
		});
		const abort = new AbortController();
		const attempt = ++this.#attempt;
		this.#oauthAbort = abort;
		try {
			const fallback = s.oauthResourceIsFallback || (!s.oauthResource && s.transport !== "stdio");
			s.oauthResourceIsFallback = fallback;
			const resource = s.oauthResource || (s.transport === "stdio" ? "" : s.url);
			const result = await signIn(
				s.oauthAuthUrl,
				s.oauthTokenUrl,
				s.oauthClientId,
				s.oauthClientSecret,
				s.oauthScopes,
				{
					serverUrl: s.url || undefined,
					registrationUrl: s.oauthRegistrationUrl || undefined,
					issuerUrl: s.oauthIssuerUrl || undefined,
					resource: resource || undefined,
					stripSameOriginResource: fallback,
					abortSignal: abort.signal,
				},
			);
			this.#oauthAbort = null;
			if (attempt !== this.#attempt) return;
			s.oauthCredentialId = result.credentialId;
			if (result.clientId) s.oauthClientId = result.clientId;
			s.oauthResource = result.resource ?? resource;
			await this.#healthCheck();
		} catch (error) {
			this.#oauthAbort = null;
			if (attempt !== this.#attempt) return;
			const cancelled = error instanceof Error && error.name === "MCPOAuthCancelledError";
			const display = displayText(error instanceof Error ? error.message : String(error));
			let tip: string | undefined;
			if (cancelled) tip = "重试会重新打开浏览器。";
			else if (display.includes("timeout") || display.includes("timed out"))
				tip = "下次请更快完成授权。";
			else if (display.includes("无效的 OAuth URL")) tip = "检查 OAuth URL 是否正确。";
			else if (display.includes("ECONNREFUSED")) tip = "确认 OAuth 服务器可访问。";
			this.#failure = { cancelled, message: errorText(error), display, tip };
			this.selected = 0;
			this.step = "oauth-error";
			this.#show();
		}
	}

	async #healthCheck(): Promise<void> {
		const attempt = ++this.#attempt;
		this.#cancelHealthCheck();
		const signedIn: WizardStatus = { key: "signed-in", state: "ok", label: "Signed in" };
		const checking = {
			phase: PHASE_AUTH,
			title: "正在检查服务器",
			tone: "success" as const,
			lead: "omp 保存前先试用新凭据。",
			checks: true,
		};
		this.ticks = 0;
		this.#async({
			...checking,
			lines: [
				{ text: "正在运行连接健康检查……", tone: "muted" },
				{ text: "正在检查服务器连接…", tone: "muted", spinner: true },
			],
			statuses: [signedIn, { key: "health", state: "busy", label: "等待服务器应答……" }],
		});
		const stop = this.#clock.every(80, () => {
			if (attempt !== this.#attempt) {
				stop();
				if (this.#stopHealthSpinner === stop) this.#stopHealthSpinner = null;
				return;
			}
			this.ticks++;
			this.touch();
		});
		this.#stopHealthSpinner = stop;
		let failure: unknown;
		let failed = false;
		try {
			const test = this.callbacks.onTestConnection;
			if (test) {
				try {
					const { promise: timeout, reject } = Promise.withResolvers<never>();
					const timer = setTimeout(() => reject(new Error("健康检查 10 秒后超时")), 10_000);
					timer.unref?.();
					try {
						await Promise.race([test(this.#config(true, true)), timeout]);
					} finally {
						clearTimeout(timer);
					}
				} catch (error) {
					failed = true;
					failure = error;
				}
			}
		} finally {
			stop();
			if (this.#stopHealthSpinner === stop) this.#stopHealthSpinner = null;
		}
		if (attempt !== this.#attempt) return;
		this.#async(
			failed
				? {
						...checking,
						lines: [
							{ text: "正在运行连接健康检查……", tone: "muted" },
							{
								text: `${this.terminal.theme().symbols.symbol("status.warning")} 健康检查失败（仍会保存配置）`,
								tone: "warning",
							},
							{ text: "" },
							{ text: displayText(failure instanceof Error ? failure.message : String(failure)), tone: "muted" },
						],
						statuses: [
							signedIn,
							{ key: "health", state: "warn", label: "服务器未应答；omp 仍会保存" },
						],
						error: errorText(failure),
					}
				: {
						...checking,
						lines: [
							{ text: "正在运行连接健康检查……", tone: "muted" },
							{ text: "✓ 健康检查通过", tone: "success" },
						],
						statuses: [signedIn, { key: "health", state: "ok", label: "The server answers" }],
					},
		);
		await this.#clock.delay(failed ? 2000 : 1000);
		if (attempt !== this.#attempt) return;
		this.#toScope();
	}

	/** The server config: with the credentials when `auth`, with the 5s test timeout when `testing`. */
	#config(auth: boolean, testing: boolean): MCPAddWizardConfig {
		const s = this.state;
		const oauth: MCPAddWizardAuth | undefined =
			auth && s.authMethod === "oauth" && s.oauthCredentialId
				? {
						type: "oauth",
						credentialId: s.oauthCredentialId,
						tokenUrl: s.oauthTokenUrl || undefined,
						resource: s.oauthResource || undefined,
						clientId: s.oauthClientId || undefined,
						clientSecret: s.oauthClientSecret || undefined,
					}
				: undefined;
		const key = auth && s.authMethod === "manual" && s.apiKey ? s.apiKey : undefined;
		const transport = s.transport ?? "stdio";
		if (transport === "stdio") {
			const config: MCPAddWizardStdioConfig = { type: "stdio", command: s.command };
			if (testing) config.timeout = 5000;
			if (s.args) config.args = s.args.split(/\s+/).filter(Boolean);
			if (oauth) config.auth = oauth;
			if (key) config.env = { [s.envVarName || "API_KEY"]: key };
			return config;
		}
		const config: MCPAddWizardRemoteConfig = { type: transport, url: s.url };
		if (testing) config.timeout = 5000;
		if (oauth) config.auth = oauth;
		// HTTP servers take the key in a header either way.
		if (key) config.headers = { [s.headerName || "Authorization"]: key };
		return config;
	}
}
