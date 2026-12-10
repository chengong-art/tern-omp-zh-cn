import { errorMessage, getMCPConfigPath, logger } from "@oh-my-pi/pi-utils";
import { connectToServer, disconnectServer, listPrompts, listResources, listTools } from "../../mcp/client";
import { isMcpServerEnabled, mcpServerOverrideLists } from "../../mcp/config";
import {
	addMCPServer,
	readDisabledServers,
	readEnabledServers,
	readMCPConfigFile,
	removeMCPServer,
	setMcpServerEnabled,
} from "../../mcp/config-writer";
import { cfgMcpEnableProjectConfig } from "../../mcp/settings";
import { MCPManager } from "../../mcp/manager";
import {
	findMcpServerForAuth,
	MCPOAuthCancelledError,
	McpReauthRefusalError,
	reauthorizeMcpServer,
} from "../../mcp/oauth-reauth";
import type { MCPServerConfig, MCPServerConnection } from "../../mcp/types";
import { parseCommandArgs } from "../../utils/command-args";
import { openPath } from "../../utils/open";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../types";
import { type ConfigScope, commandConsumed, parseNamedScopeArgs, parseSubcommand, usage } from "./parse";

interface ParsedMcpAddArgs {
	name?: string;
	scope: ConfigScope;
	url?: string;
	transport: "http" | "sse";
	authToken?: string;
	commandTokens?: string[];
}

const MCP_ADD_USAGE =
	"用法：/mcp add <name> [--scope project|user] [--url <url> --transport http|sse] [--token <token>] [-- <command...>]";
const INVALID_SCOPE = "无效的 --scope 值。用 project 或 user。";

interface McpConfigEntry {
	name: string;
	config: MCPServerConfig;
	scope: ConfigScope;
	enabled: boolean;
}

/** Configured servers, project first: a project entry (even a disabled one) shadows a same-named user entry. */
async function readMcpConfigEntries(runtime: SlashCommandRuntime): Promise<McpConfigEntry[]> {
	const [userConfig, projectConfig] = await Promise.all([
		readMCPConfigFile(getMCPConfigPath("user", runtime.cwd)),
		cfgMcpEnableProjectConfig.get(runtime.settings)
			? readMCPConfigFile(getMCPConfigPath("project", runtime.cwd))
			: Promise.resolve(null),
	]);
	const overrideLists = mcpServerOverrideLists(userConfig);
	const entries = new Map<string, McpConfigEntry>();
	const scopes = [
		["project", projectConfig?.mcpServers],
		["user", userConfig.mcpServers],
	] as const;
	for (const [scope, servers] of scopes) {
		for (const name in servers) {
			if (entries.has(name)) continue;
			const config = servers[name]!;
			entries.set(name, { name, config, scope, enabled: isMcpServerEnabled(name, config, overrideLists) });
		}
	}
	return [...entries.values()];
}

async function getMcpConfiguredServers(runtime: SlashCommandRuntime): Promise<McpConfigEntry[]> {
	return (await readMcpConfigEntries(runtime)).filter(entry => entry.enabled);
}

function parseMcpAddArgs(rest: string): ParsedMcpAddArgs | { error: string } {
	const tokens = parseCommandArgs(rest);
	const parsed: ParsedMcpAddArgs = { scope: "project", transport: "http" };
	if (tokens.length === 0) return parsed;
	let index = 0;
	if (!tokens[0]!.startsWith("-")) {
		parsed.name = tokens[0];
		index = 1;
	}
	for (; index < tokens.length; index += 2) {
		const arg = tokens[index]!;
		const value = tokens[index + 1];
		if (arg === "--") {
			parsed.commandTokens = tokens.slice(index + 1);
			break;
		}
		switch (arg) {
			case "--scope":
				if (value !== "project" && value !== "user") return { error: INVALID_SCOPE };
				parsed.scope = value;
				break;
			case "--url":
				if (!value) return { error: "缺少 --url 的值。" };
				parsed.url = value;
				break;
			case "--transport":
				if (value !== "http" && value !== "sse") return { error: "无效的 --transport 值。用 http 或 sse。" };
				parsed.transport = value;
				break;
			case "--token":
				if (!value) return { error: "缺少 --token 的值。" };
				parsed.authToken = value;
				break;
			default:
				return { error: `未知选项：${arg}` };
		}
	}
	const hasCommand = (parsed.commandTokens?.length ?? 0) > 0;
	if (!hasCommand && !parsed.url) {
		return { error: `非交互式添加需提供 --url 或 -- <command...>。${MCP_ADD_USAGE}` };
	}
	if (!parsed.name) return { error: "需要服务器名。用法：/mcp add <name> ..." };
	if (hasCommand && parsed.url) return { error: "--url 和 -- <command...> 只能用一个。" };
	if (parsed.authToken && !parsed.url) return { error: "--token 需要 --url（HTTP/SSE 传输）。" };
	return parsed;
}

function buildMcpServerConfig(parsed: ParsedMcpAddArgs): MCPServerConfig | undefined {
	if (parsed.commandTokens && parsed.commandTokens.length > 0) {
		const [command, ...args] = parsed.commandTokens;
		return { type: "stdio", command: command!, args: args.length > 0 ? args : undefined } as MCPServerConfig;
	}
	if (!parsed.url) return undefined;
	return {
		type: parsed.transport === "sse" ? "sse" : "http",
		url: /^https?:\/\//i.test(parsed.url) ? parsed.url : `https://${parsed.url}`,
		headers: parsed.authToken ? { Authorization: `Bearer ${parsed.authToken}` } : undefined,
	} as MCPServerConfig;
}

async function withPreparedMcpConnection<T>(
	runtime: SlashCommandRuntime,
	name: string,
	config: MCPServerConfig,
	fn: (connection: MCPServerConnection) => Promise<T>,
): Promise<T> {
	let connection: MCPServerConnection | undefined;
	try {
		const manager = new MCPManager(runtime.cwd);
		// Auth storage must be wired in before prepareConfig so OAuth-backed
		// servers can refresh credentials and inject Authorization headers.
		manager.setAuthStorage(runtime.session.modelRegistry.authStorage);
		const resolvedConfig = await manager.prepareConfig(config);
		// Live: these commands report what the server says now, not what the host's store remembers.
		connection = await connectToServer(name, resolvedConfig, { live: true, cwd: runtime.cwd });
		return await fn(connection);
	} finally {
		if (connection) {
			// Awaited so the stdio subprocess / HTTP DELETE is released before a later connect
			// attempt, and a close failure cannot surface as an unhandled rejection.
			try {
				await disconnectServer(connection);
			} catch (err) {
				logger.warn("临时连接失败后 MCP 已断开", { name, err });
			}
		}
	}
}

/** `/mcp resources|prompts`: one line per item from every reachable configured server. */
async function listFromServers(
	runtime: SlashCommandRuntime,
	noun: "resources" | "prompts",
	collect: (serverName: string, connection: MCPServerConnection) => Promise<string[]>,
): Promise<undefined> {
	const servers = await getMcpConfiguredServers(runtime);
	if (servers.length === 0) {
		await runtime.output("未配置 MCP 服务器。");
		return;
	}
	const lines: string[] = [];
	for (const { name, config } of servers) {
		try {
			lines.push(...(await withPreparedMcpConnection(runtime, name, config, c => collect(name, c))));
		} catch {
			// unreachable server: skip silently
		}
	}
	await runtime.output(lines.length > 0 ? lines.join("\n") : `已连接的服务端上没有可用的 ${noun}。`);
}

async function handleTestCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const name = rest.split(/\s+/)[0]?.trim() ?? "";
	if (!name) return usage("用法：/mcp test <name>", runtime);
	const server = (await getMcpConfiguredServers(runtime)).find(item => item.name === name);
	if (!server) return usage(`未找到服务端 "${name}"。运行 /mcp list 查看已配置的服务端。`, runtime);
	try {
		await withPreparedMcpConnection(runtime, name, server.config, async connection => {
			const tools = await listTools(connection);
			const lines = [
				`服务端 "${name}" 已连接（${tools.length} 个工具）。`,
				...tools.map(tool => `  - ${tool.name}`),
			];
			await runtime.output(lines.join("\n"));
		});
	} catch (err) {
		return usage(`连接 "${name}" 失败：${errorMessage(err)}`, runtime);
	}
}

async function handleAddCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	if (!rest) return usage(MCP_ADD_USAGE, runtime);
	const parsed = parseMcpAddArgs(rest);
	if ("error" in parsed) return usage(parsed.error, runtime);
	const config = buildMcpServerConfig(parsed);
	if (!parsed.name || !config) return usage(MCP_ADD_USAGE, runtime);
	try {
		await addMCPServer(getMCPConfigPath(parsed.scope, runtime.cwd), parsed.name, config);
		await runtime.output(`已添加 MCP 服务端 "${parsed.name}"（${parsed.scope}）。`);
	} catch (err) {
		return usage(`添加服务端失败：${errorMessage(err)}`, runtime);
	}
}

/** Where a configured server lives, without leaking credentials carried in a URL's query or userinfo. */
function describeServerLocation(config: MCPServerConfig): string | undefined {
	if (config.type !== "http" && config.type !== "sse") return config.command;
	const raw = config.url;
	// A missing URL falls back to `(unknown)`; `(hidden)` is reserved for unparseable values.
	if (!raw) return undefined;
	try {
		const parsed = new URL(raw);
		return `${parsed.origin}${parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : ""}`;
	} catch {
		return "(hidden)";
	}
}

async function handleListCommand(runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	try {
		const entries = await readMcpConfigEntries(runtime);
		await runtime.output(
			entries.length === 0
				? "未配置 MCP 服务器。"
				: entries
						.map(
							({ name, config, scope, enabled }) =>
								`${name} | ${config.type ?? "stdio"} | ${enabled ? "enabled" : "disabled"} | ${describeServerLocation(config) ?? "(unknown)"} [${scope}]`,
						)
						.join("\n"),
		);
	} catch (err) {
		return usage(`列出 MCP 服务端失败：${errorMessage(err)}`, runtime);
	}
}

async function handleEnableDisableCommand(
	verb: "enable" | "disable",
	rest: string,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const name = rest.split(/\s+/)[0] ?? "";
	if (!name) return usage(`用法：/mcp ${verb} <name>`, runtime);
	const enabled = verb === "enable";
	try {
		const entry = (await readMcpConfigEntries(runtime)).find(item => item.name === name);
		const userPath = getMCPConfigPath("user", runtime.cwd);
		if (!entry && enabled) {
			const [disabledList, enabledList] = await Promise.all([
				readDisabledServers(userPath),
				readEnabledServers(userPath),
			]);
			if (!disabledList.includes(name) && !enabledList.includes(name)) {
				return usage(`用户或项目配置中未找到服务端 "${name}"。`, runtime);
			}
		}
		await setMcpServerEnabled({
			userPath,
			projectPath: cfgMcpEnableProjectConfig.get(runtime.settings)
				? getMCPConfigPath("project", runtime.cwd)
				: undefined,
			sourcePath: entry ? getMCPConfigPath(entry.scope, runtime.cwd) : undefined,
			name,
			enabled,
		});
		await runtime.output(
			`未找到服务器 "${name}" ${enabled ? "enabled" : "disabled"}${entry ? ` (${entry.scope} config)` : ""}.`,
		);
	} catch (err) {
		return usage(`${verb} MCP 服务端失败：${errorMessage(err)}`, runtime);
	}
}

async function handleRemoveCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const parsed = parseNamedScopeArgs(rest.split(/\s+/).filter(Boolean));
	if (parsed.error) return usage(parsed.error, runtime);
	if (!parsed.name) return usage("用法：/mcp remove <name> [--scope project|user]", runtime);
	try {
		await removeMCPServer(getMCPConfigPath(parsed.scope, runtime.cwd), parsed.name);
		await runtime.output(`已从 ${parsed.name} 配置中移除服务端 "${parsed.scope}"。`);
	} catch (err) {
		return usage(`移除 MCP 服务端失败：${errorMessage(err)}`, runtime);
	}
}

const RECONNECT_SUFFIX = {
	connected: " 服务器已重连。",
	connecting: " 服务器重连中…",
	disconnected:
		" 服务器仍未连接；重启会话（或交互式重连）以使用新凭据。",
};

/**
 * `/mcp reauth <name>` for ACP/text/RPC mode: the shared engine in
 * `mcp/oauth-reauth.ts` (same browser flow, client-credential assembly, and
 * persistence policy as the TUI) presented as plain text.
 *
 * omp usually runs on the user's machine when driven over ACP, so opening the
 * browser works like the TUI. No clipboard copy (OSC 52 would corrupt the ACP
 * JSON-RPC stream on stdout) and no manual-code input (ACP has no composer), so
 * the redirect must reach this machine's local callback server.
 */
async function handleReauthCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	// `reauth` takes no flags: the whole rest is the name, which may contain spaces ("MaaS Slack").
	const name = rest.trim();
	if (!name) return usage("用法：/mcp reauth <name>", runtime);
	const found = await findMcpServerForAuth(name, runtime.cwd, runtime.mcpManager, {
		preferManager: true,
		// An opted-out project config must not be resurrected (or get bindings written).
		enableProjectConfig: cfgMcpEnableProjectConfig.get(runtime.settings),
	});
	if (!found) return usage(`未找到服务端 "${name}"。运行 /mcp list 查看已配置的服务端。`, runtime);

	const emit = (text: string): void => {
		void Promise.resolve(runtime.output(text)).catch(() => {});
	};
	const run = async (): Promise<SlashCommandResult> => {
		try {
			await reauthorizeMcpServer(name, found, {
				authStorage: runtime.session.modelRegistry.authStorage,
				signal: runtime.signal,
				cwd: runtime.cwd,
				onReauthorizing: () => emit(`正在重新授权 "${name}"… 打开浏览器（5 分钟超时）。`),
				onAuth: info => {
					openPath(info.url);
					emit(
						[
							"━━━ 需要 OAuth 授权 ━━━",
							"正在打开浏览器进行授权。如果未能打开：",
							info.url,
							...(info.instructions ? ["", info.instructions] : []),
						].join("\n"),
					);
				},
				onProgress: message => emit(message),
			});
			// Hosts with a live manager for this server (ACP) pick the credential up now;
			// RPC and print mode have none, so the guidance says what to do instead.
			const state = await runtime.reconnectMcpServer?.(name, found.config);
			const suffix = state
				? RECONNECT_SUFFIX[state]
				: " 凭据在下次连接时生效；若服务器一直未连，重启会话。";
			emit(`✓ Reauthorized "${name}" (${found.scope} config).${suffix}`);
		} catch (error) {
			if (error instanceof McpReauthRefusalError) return usage(error.message, runtime);
			if (error instanceof MCPOAuthCancelledError) {
				emit(`已取消 "${name}" 的重新授权。`);
				return;
			}
			return usage(`重新授权服务端 "${name}" 失败：${errorMessage(error)}`, runtime);
		}
	};
	// RPC's prompt API must return immediately and keep its command queue free for
	// `abort`; a browser wait would otherwise park it for up to five minutes.
	if (runtime.runCommandInBackground) {
		runtime.runCommandInBackground(() =>
			run().then(
				() => undefined,
				() => undefined,
			),
		);
		return;
	}
	return await run();
}

const MCP_HELP_TEXT = [
	"MCP 服务端管理（ACP 模式）",
	"  /mcp list                                               列出已配置的 server",
	"  /mcp enable <name>                                      启用一个 server",
	"  /mcp disable <name>                                     禁用一个 server",
	"  /mcp remove <name> [--scope project|user]               移除一个 server",
	"  /mcp reload                                             重新加载 MCP 运行时",
	"  /mcp resources                                          列出所有 server 的 resources",
	"  /mcp prompts                                            列出所有 server 的 prompts",
	"  /mcp test <name>                                        测试与 server 的连接",
	"  /mcp reauth <name>                                      为 server 重新授权 OAuth（打开浏览器）",
	"  /mcp add <name> [--scope project|user] [--url <url>]    添加一个 server（非交互）",
	"  /mcp add <name> [-- <command...>]                       添加一个 stdio server",
	"  /mcp help                                               显示此帮助",
].join("\n");

async function dispatchMcp(verb: string, rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	switch (verb) {
		case "":
		case "help":
			await runtime.output(MCP_HELP_TEXT);
			return;
		case "notifications":
			return usage(
				"MCP 通知需要 TUI 客户端（live MCPManager）。用 /mcp list 看服务器状态。",
				runtime,
			);
		case "unauth":
		case "reconnect":
			return usage(`/mcp ${verb} 需要仅在 TUI 客户端可用的 OAuth 或浏览器流程。`, runtime);
		case "resources":
			return listFromServers(runtime, "resources", async (name, connection) =>
				(await listResources(connection)).map(resource => `${name}/${resource.uri}`),
			);
		case "prompts":
			return listFromServers(runtime, "prompts", async (name, connection) =>
				(await listPrompts(connection)).map(
					prompt => `${name}/${prompt.name}${prompt.description ? ` — ${prompt.description}` : ""}`,
				),
			);
		case "test":
			return handleTestCommand(rest, runtime);
		case "reauth":
			return handleReauthCommand(rest, runtime);
		case "add":
			return handleAddCommand(rest, runtime);
		case "reload":
			await runtime.refreshCommands();
			await runtime.output("已请求 MCP 运行时重载。");
			return;
		case "list":
			return handleListCommand(runtime);
		case "enable":
		case "disable":
			return handleEnableDisableCommand(verb, rest, runtime);
		case "remove":
		case "rm":
			return handleRemoveCommand(rest, runtime);
		default:
			return usage(`未知的 /mcp 子命令：${verb}。用 /mcp help 查看可用子命令。`, runtime);
	}
}

/** ACP/text-mode `/mcp` handler. Shared by both dispatchers via the spec. */
export async function handleMcpAcp(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const { verb, rest } = parseSubcommand(command.args);
	return (await dispatchMcp(verb, rest, runtime)) ?? commandConsumed();
}
