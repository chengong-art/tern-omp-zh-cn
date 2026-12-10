import { errorMessage, getSSHConfigPath } from "@oh-my-pi/pi-utils";
import { reset as resetCapabilities } from "../../capability";
import { addSSHHost, readSSHConfigFile, removeSSHHost, type SSHHostConfig } from "../../ssh/config-writer";
import { parseCommandArgs } from "../../utils/command-args";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../types";
import { type ConfigScope, commandConsumed, parseNamedScopeArgs, parseSubcommand, usage } from "./parse";

interface ParsedSshAddArgs {
	name?: string;
	scope: ConfigScope;
	host?: SSHHostConfig;
}

const SSH_ADD_USAGE =
	"用法：/ssh add <name> --host <host> [--user <user>] [--port <port>] [--key <keyPath>] [--scope project|user]";
const INVALID_PORT = "无效的 --port 值。必须是 1–65535 的整数。";

function parseSshAddArgs(rest: string): ParsedSshAddArgs | { error: string } {
	const tokens = parseCommandArgs(rest);
	const parsed: ParsedSshAddArgs = { scope: "project" };
	const options: Partial<SSHHostConfig> = {};
	let index = 0;
	if (tokens.length > 0 && !tokens[0]!.startsWith("-")) {
		parsed.name = tokens[0];
		index = 1;
	}
	for (; index < tokens.length; index += 2) {
		const arg = tokens[index]!;
		const value = tokens[index + 1];
		if (arg === "--scope") {
			if (value !== "project" && value !== "user") return { error: "无效的 --scope 值。用 project 或 user。" };
			parsed.scope = value;
			continue;
		}
		const field = arg === "--host" ? "host" : arg === "--user" ? "username" : arg === "--key" ? "keyPath" : undefined;
		if (field) {
			if (!value) return { error: `缺少 ${arg} 的值。` };
			options[field] = value;
		} else if (arg === "--port") {
			if (!value) return { error: "缺少 --port 的值。" };
			// `parseInt` accepts trailing garbage ("22oops" → 22): require digits only.
			const port = /^\d+$/.test(value) ? Number.parseInt(value, 10) : 0;
			if (port < 1 || port > 65535) return { error: INVALID_PORT };
			options.port = port;
		} else {
			return { error: `Unknown option: ${arg}` };
		}
	}
	const { host, username, port, keyPath } = options;
	if (host) {
		parsed.host = {
			host,
			...(username ? { username } : {}),
			...(port ? { port } : {}),
			...(keyPath ? { keyPath } : {}),
		};
	}
	return parsed;
}

const SSH_HELP_TEXT = [
	"SSH 主机管理（ACP 模式）",
	"  /ssh add <name> --host <host> [--user <user>] [--port <port>] [--key <keyPath>] [--scope project|user]",
	"  /ssh list                                       List configured SSH hosts",
	"  /ssh remove <name> [--scope project|user]       Remove an SSH host",
	"  /ssh help                                        Show this help",
].join("\n");

async function handleListCommand(runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	try {
		const [userConfig, projectConfig] = await Promise.all([
			readSSHConfigFile(getSSHConfigPath("user", runtime.cwd)),
			readSSHConfigFile(getSSHConfigPath("project", runtime.cwd)),
		]);
		// The capability loader resolves project before user: list project hosts first and
		// skip shadowed user duplicates, so a shared host shows under the scope in effect.
		const rows = new Map<string, string>();
		const scopes = [
			["project", projectConfig.hosts],
			["user", userConfig.hosts],
		] as const;
		for (const [scope, hosts] of scopes) {
			for (const name in hosts) {
				if (rows.has(name)) continue;
				const config = hosts[name]!;
				rows.set(name, `${name} | ${config.host} | ${config.username ?? "-"} | ${config.port ?? 22} [${scope}]`);
			}
		}
		await runtime.output(rows.size === 0 ? "未配置 SSH 主机。" : [...rows.values()].join("\n"));
	} catch (err) {
		return usage(`列出 SSH 主机失败：${errorMessage(err)}`, runtime);
	}
}

async function handleRemoveCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const parsed = parseNamedScopeArgs(rest.split(/\s+/).filter(Boolean));
	if (parsed.error) return usage(parsed.error, runtime);
	if (!parsed.name) return usage("用法：/ssh remove <name> [--scope project|user]", runtime);
	try {
		await removeSSHHost(getSSHConfigPath(parsed.scope, runtime.cwd), parsed.name);
		resetCapabilities();
		await runtime.output(`已从 ${parsed.name} 配置中移除 SSH 主机 "${parsed.scope}"。`);
	} catch (err) {
		return usage(`移除 SSH 主机失败：${errorMessage(err)}`, runtime);
	}
}

async function handleAddCommand(rest: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	if (!rest) return usage(SSH_ADD_USAGE, runtime);
	const parsed = parseSshAddArgs(rest);
	if ("error" in parsed) return usage(parsed.error, runtime);
	if (!parsed.name) return usage("需要主机名。用法：/ssh add <name> --host <host> ...", runtime);
	if (!parsed.host) return usage("必须提供 --host。用法：/ssh add <name> --host <host> ...", runtime);
	try {
		await addSSHHost(getSSHConfigPath(parsed.scope, runtime.cwd), parsed.name, parsed.host);
		resetCapabilities();
		await runtime.output(`Added SSH host "${parsed.name}" (${parsed.scope}).`);
	} catch (err) {
		return usage(`添加 SSH 主机失败：${errorMessage(err)}`, runtime);
	}
}

/** ACP/text-mode `/ssh` handler. Shared by both dispatchers via the spec. */
export async function handleSshAcp(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const { verb, rest } = parseSubcommand(command.args);
	switch (verb) {
		case "":
		case "help":
			await runtime.output(SSH_HELP_TEXT);
			return commandConsumed();
		case "list":
			return (await handleListCommand(runtime)) ?? commandConsumed();
		case "remove":
		case "rm":
			return (await handleRemoveCommand(rest, runtime)) ?? commandConsumed();
		case "add":
			return (await handleAddCommand(rest, runtime)) ?? commandConsumed();
		default:
			return usage(`未知的 /ssh 子命令：${verb}。用 /ssh help 查看可用子命令。`, runtime);
	}
}
