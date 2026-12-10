/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

// MCP
export const cfgMcpEnableProjectConfig = register({
	id: "mcp.enableProjectConfig",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Project Config",
		description: "从项目根目录加载 .mcp.json/mcp.json",
	},
});

const NO_ALLOWED_SERVERS: readonly string[] = [];

/**
 * Session scope for MCP discovery: when non-empty, only the configured servers with these
 * names load; every other discovered server is skipped. `--only-mcp` sets it for one run.
 */
export const cfgMcpAllowedServers = register({
	id: "mcp.allowedServers",
	type: "array",
	default: NO_ALLOWED_SERVERS,
});

/**
 * ACP sessions skip on-disk MCP discovery: the host owns MCP through `session/new.mcpServers`.
 * Servers named here are still loaded from the on-disk configs into every ACP session, merged
 * with the host's list (a host server of the same name wins). Empty: ACP loads only host servers.
 */
export const cfgMcpAcpServers = register({
	id: "mcp.acpServers",
	type: "array",
	default: NO_ALLOWED_SERVERS,
});

export const cfgMcpStartupTimeoutMs = register({
	id: "mcp.startupTimeoutMs",
	type: "number",
	default: 250,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Startup Window",
		description: "为初始 MCP 工具发现等待此毫秒数；0 表示等到连接稳定",
	},
});

export const cfgMcpShared = register({
	id: "mcp.shared",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "Shared MCP Servers",
		description:
			"通过守护进程运行 MCP 服务器，使所有 omp 实例共享每服务器一个进程与缓存的工具目录。持有会话的服务器仍每实例一个进程（不可用时回退私有服务器）",
	},
});

export const cfgMcpIdleStopMinutes = register({
	id: "mcp.idleStopMinutes",
	type: "number",
	default: 5,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Idle Stop",
		description: "共享 MCP 服务器在此分钟数无使用后停止；下次请求时自动重启",
	},
});

export const cfgMcpEvalNamespaces = register({
	id: "mcp.evalNamespaces",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Eval Namespaces",
		description:
			"把每个 MCP 服务器暴露为 eval 全局对象（github.create_issue(...)），而非顶层工具或工具命令",
	},
});

export const cfgMcpBuiltinTransforms = register({
	id: "mcp.builtinTransforms",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Built-in Transforms",
		description:
			"跳过 omp 自带工具已覆盖的可识别 MCP 服务器（如 eval 已能跑 JavaScript 时的 Codex node_repl）",
	},
});

export const cfgMcpRenderMarkdownResults = register({
	id: "mcp.renderMarkdownResults",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Markdown Results",
		description: "在记录中把非 JSON 的 MCP 文本结果渲染为 Markdown",
	},
});

export const cfgMcpNotifications = register({
	id: "mcp.notifications",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Update Injection",
		description: "把 MCP 资源更新注入代理会话",
	},
});

export const cfgMcpNotificationDebounceMs = register({
	id: "mcp.notificationDebounceMs",
	type: "number",
	default: 500,
	ui: {
		tab: "tools",
		group: "Discovery & MCP",
		label: "MCP Notification Debounce",
		description:
			"MCP 资源更新注入会话前的防抖窗口（毫秒）",
	},
});
