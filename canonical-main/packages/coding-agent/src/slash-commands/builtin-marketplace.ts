import { errorMessage } from "@oh-my-pi/pi-utils";
import { reset as resetCapabilities } from "../capability";
import {
	clearPluginRootsAndCaches,
	resolveActiveProjectRegistryPath,
	resolveOrDefaultProjectRegistryPath,
} from "../discovery/helpers.js";
import type { MarketplaceManager } from "../extensibility/plugins/marketplace/manager";
import type { InteractiveModeContext } from "../modes/types";
import { commandConsumed, parseSubcommand, usage } from "./helpers/parse";
import { clearThen, subcommands, thenClear } from "./helpers/spec-handlers";
import { parseMarketplaceInstallArgs, parsePluginScopeArgs } from "./marketplace-install-parser";
import type { SlashCommandSpec } from "./types";

// Lazy loaders: keep marketplace/plugin/MCP-controller modules off interactive-mode startup
// until the user actually invokes `/marketplace`, `/plugins`, or `/reload-plugins`.
async function loadMarketplaceHelper() {
	return await import("./helpers/marketplace-manager");
}
async function loadPluginManager() {
	return (await import("../extensibility/plugins")).PluginManager;
}

/**
 * Reload the interactive session's plugin runtime: invalidate fs/plugin-root
 * caches, rediscover skills, file slash commands, and task agents, reset the
 * capability cache, and reconnect MCP servers (rebinding the session's MCP
 * tools). Shared by `/reload-plugins`'s TUI handler and the `handle`-adapter's
 * `reloadPlugins` hook so both honor the command's documented reload scope.
 * Extension hooks, tools, and modules are bound once at session creation and
 * are not rebuilt here; changing them requires restarting omp.
 */
export async function reloadTuiPluginState(ctx: InteractiveModeContext): Promise<void> {
	const projectPath = await resolveActiveProjectRegistryPath(ctx.sessionManager.getCwd());
	clearPluginRootsAndCaches(projectPath ? [projectPath] : undefined);
	const { refreshAgentDiscovery } = await import("../task");
	await refreshAgentDiscovery(ctx.sessionManager.getCwd(), ctx.session.effectiveExtensionRoots);
	await ctx.refreshSkillState();
	await ctx.refreshSlashCommandState();
	resetCapabilities();
	if (ctx.mcpManager) {
		const { MCPCommandController } = await import("../modes/controllers/mcp-command-controller");
		await new MCPCommandController(ctx).reloadServers();
	}
}

const QUICK_START = "/marketplace add anthropics/claude-plugins-official";

function marketplaceHelp(tui: boolean): string {
	return [
		"Marketplace 命令：",
		`  /marketplace                              ${tui ? "浏览并安装插件" : "列出已配置的 marketplace"}`,
		"  /marketplace add <source>                  添加 marketplace（例如 owner/repo）",
		"  /marketplace remove <name>                 移除 marketplace",
		"  /marketplace update [name]                 重新拉取目录",
		"  /marketplace list                          列出已配置的 marketplace",
		"  /marketplace discover [marketplace]        浏览可用插件",
		"  /marketplace install <name@marketplace>    安装插件",
		"  /marketplace uninstall <name@marketplace>  卸载插件",
		"  /marketplace installed                     列出已安装插件",
		"  /marketplace upgrade [name@marketplace]    升级插件",
		"",
		"Quick start:",
		`  ${QUICK_START}`,
		...(tui ? ["  /marketplace                               （打开交互式浏览器）"] : []),
	].join("\n");
}

/** Where a `/marketplace` subcommand reports, and how its output differs between the TUI and ACP. */
interface MarketplaceIo {
	tui: boolean;
	output: (text: string) => Promise<void> | void;
	/** Reload plugin state after install, uninstall, or upgrade (ACP only). */
	reload?: () => Promise<void> | undefined;
}

/** Run one `/marketplace` subcommand; returns false when it was rejected (the reason is already reported). */
async function runMarketplaceVerb(
	verb: string,
	rest: string,
	mgr: MarketplaceManager,
	io: MarketplaceIo,
): Promise<boolean> {
	const { output } = io;
	const reject = async (text: string) => {
		await output(text);
		return false;
	};
	const listMarketplaces = async (short: boolean) => {
		const marketplaces = await mgr.listMarketplaces();
		const lines = marketplaces.map(m => `  ${m.name}  ${m.sourceUri}`).join("\n");
		if (short) await output(marketplaces.length === 0 ? "未配置 marketplace。" : `Marketplaces:\n${lines}`);
		else if (marketplaces.length > 0) {
			await output(
				`Marketplace：
${lines}

用 /marketplace discover 浏览插件，或 /marketplace help 查看所有命令`,
			);
		} else {
			const browse = io.tui
				? "用 /marketplace 或 /marketplace discover 浏览插件"
				: "用 /marketplace discover 浏览";
			await output(`未配置任何 marketplace。

开始使用：
  ${QUICK_START}

然后 ${browse}`);
		}
		return true;
	};
	switch (verb) {
		case "add": {
			if (!rest) return reject("用法：/marketplace add <source>");
			const entry = await mgr.addMarketplace(rest);
			await output(`已添加 marketplace：${entry.name}`);
			return true;
		}
		case "remove":
		case "rm":
			if (!rest) return reject("用法：/marketplace remove <name>");
			await mgr.removeMarketplace(rest);
			await output(`已移除 marketplace：${rest}`);
			return true;
		case "update":
			if (rest) {
				await mgr.updateMarketplace(rest);
				await output(`已更新 marketplace：${rest}`);
			} else {
				await output(`已更新 ${(await mgr.updateAllMarketplaces()).length} 个 marketplace`);
			}
			return true;
		case "discover": {
			const plugins = await mgr.listAvailablePlugins(rest || undefined);
			if (plugins.length === 0) {
				const marketplaces = await mgr.listMarketplaces();
				await output(
					marketplaces.length === 0
						? `未配置插件市场。试试：
  ${QUICK_START}`
						: "已配置的 marketplace 中没有可用插件",
				);
				return true;
			}
			const lines = ["可用插件："];
			for (const plugin of plugins) {
				const name = `${plugin.name}${plugin.version ? `@${plugin.version}` : ""}`;
				if (io.tui) lines.push(`  ${name}${plugin.description ? ` - ${plugin.description}` : ""}`);
				else {
					lines.push(`  - ${name}`);
					if (plugin.description) lines.push(`      ${plugin.description}`);
				}
			}
			await output(lines.join("\n"));
			return true;
		}
		case "install": {
			const parsed = parseMarketplaceInstallArgs(rest);
			if ("error" in parsed) return reject(parsed.error);
			const atIndex = parsed.installSpec.lastIndexOf("@");
			const pluginName = parsed.installSpec.slice(0, atIndex);
			const marketplace = parsed.installSpec.slice(atIndex + 1);
			await mgr.installPlugin(pluginName, marketplace, { force: parsed.force, scope: parsed.scope });
			await io.reload?.();
			await output(`已安装 ${pluginName}（来自 ${marketplace}`);
			return true;
		}
		case "uninstall": {
			const parsed = parsePluginScopeArgs(
				rest,
				"用法：/marketplace uninstall [--scope user|project] <name@marketplace>",
			);
			if ("error" in parsed) return reject(parsed.error);
			await mgr.uninstallPlugin(parsed.pluginId, parsed.scope);
			await io.reload?.();
			await output(`已卸载 ${parsed.pluginId}`);
			return true;
		}
		case "installed": {
			const installed = await mgr.listInstalledPlugins();
			const lines = installed.map(
				p => `  ${p.id} [${p.scope}]${p.shadowedBy ? " [shadowed]" : ""} (${p.entries.length} entry)`,
			);
			await output(
				installed.length === 0 ? "No marketplace plugins installed" : `Installed plugins:\n${lines.join("\n")}`,
			);
			return true;
		}
		case "upgrade": {
			if (rest) {
				const parsed = parsePluginScopeArgs(
					rest,
					"用法：/marketplace upgrade [--scope user|project] <name@marketplace>",
				);
				if ("error" in parsed) return reject(parsed.error);
				const result = await mgr.upgradePlugin(parsed.pluginId, parsed.scope);
				await io.reload?.();
				await output(`已升级 ${parsed.pluginId} 到 ${result.version}`);
				return true;
			}
			const results = await mgr.upgradeAllPlugins();
			if (results.length === 0) {
				await output("所有 marketplace 插件已是最新");
				return true;
			}
			await io.reload?.();
			const lines = results.map(r => `  ${r.pluginId}: ${r.from} -> ${r.to}`);
			await output(`Upgraded ${results.length} plugin(s):\n${lines.join("\n")}`);
			return true;
		}
		case "help":
			await output(marketplaceHelp(io.tui));
			return true;
		case "list":
			return listMarketplaces(!io.tui);
		case "":
			return listMarketplaces(false);
		default:
			// The TUI lists marketplaces for anything it does not recognize.
			if (io.tui) return listMarketplaces(false);
			return reject(`未知的 /marketplace 子命令：${verb}。用 /marketplace help 查看可用命令。`);
	}
}

export const BUILTIN_MARKETPLACE_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "marketplace",
		icon: "cart",
		description: "管理 marketplace 插件源和已安装插件",
		acpDescription: "管理来自市场的插件",
		acpInputHint: "<subcommand>",
		subcommands: subcommands({
			add: ["添加 marketplace 源", "<source>"],
			remove: ["移除 marketplace 源", "<name>"],
			update: ["更新 marketplace 目录", "[name]"],
			list: "列出已配置的 marketplace",
			discover: ["浏览可用插件", "[marketplace]"],
			install: ["安装插件（无参数时交互浏览）", "[--force] [name@marketplace]"],
			uninstall: ["卸载插件（无参数时选择器）", "[name@marketplace]"],
			installed: "列出已安装的 marketplace 插件",
			upgrade: ["升级过期插件", "[name@marketplace]"],
			help: "显示使用指南",
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (verb === "help") {
				await runtime.output(marketplaceHelp(false));
				return;
			}
			if ((verb === "install" || verb === "uninstall") && !rest) {
				return usage(
					"交互式插件选择器仅限 TUI。传显式 name@marketplace 参数。",
					runtime,
				);
			}
			try {
				const { createMarketplaceManager } = await loadMarketplaceHelper();
				const io: MarketplaceIo = {
					tui: false,
					output: text => runtime.output(text),
					reload: () => runtime.reloadPlugins?.(),
				};
				const ok = await runMarketplaceVerb(verb, rest, await createMarketplaceManager(runtime), io);
				if (!ok) return commandConsumed({ failed: true });
			} catch (err) {
				return usage(`Marketplace 错误：${errorMessage(err)}`, runtime);
			}
		},
		handleTui: clearThen(async (ctx, command) => {
			const [verb = "", ...restTokens] = command.args.trim().split(/\s+/);
			const rest = restTokens.join(" ").trim();
			// Bare /marketplace or /marketplace install → interactive browser.
			if (!verb || (verb === "install" && !rest)) {
				try {
					await ctx.showPluginSelector("install");
				} catch (err) {
					ctx.showStatus(`Marketplace 错误：${errorMessage(err)}`);
				}
				return;
			}
			const {
				getInstalledPluginsRegistryPath,
				getMarketplacesCacheDir,
				getMarketplacesRegistryPath,
				getPluginsCacheDir,
				MarketplaceManager,
			} = await import("../extensibility/plugins/marketplace");
			const mgr = new MarketplaceManager({
				marketplacesRegistryPath: getMarketplacesRegistryPath(),
				installedRegistryPath: getInstalledPluginsRegistryPath(),
				projectInstalledRegistryPath: await resolveOrDefaultProjectRegistryPath(ctx.sessionManager.getCwd()),
				marketplacesCacheDir: getMarketplacesCacheDir(),
				pluginsCacheDir: getPluginsCacheDir(),
				clearPluginRootsCache: clearPluginRootsAndCaches,
			});
			try {
				if (verb === "uninstall" && !rest) await ctx.showPluginSelector("uninstall");
				else await runMarketplaceVerb(verb, rest, mgr, { tui: true, output: text => ctx.showStatus(text) });
			} catch (err) {
				ctx.showStatus(`Marketplace 错误：${errorMessage(err)}`);
			}
		}),
	},
	{
		name: "plugins",
		aliases: ["plugin"],
		icon: "package",
		description: "查看并管理已安装插件",
		acpDescription: "管理插件",
		acpInputHint: "[list|enable|disable]",
		subcommands: subcommands({
			list: "列出所有已安装插件（npm + marketplace）",
			enable: ["启用已安装的插件", "<plugin>"],
			disable: ["禁用已安装的插件", "<plugin>"],
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			try {
				const [{ createMarketplaceManager }, PluginManager] = await Promise.all([
					loadMarketplaceHelper(),
					loadPluginManager(),
				]);
				if (verb === "enable" || verb === "disable") {
					const parsed = parsePluginScopeArgs(rest, `用法：/plugins ${verb} [--scope user|project] <plugin>`);
					if ("error" in parsed) return usage(parsed.error, runtime);
					const { setInstalledPluginEnabled } = await import("../extensibility/plugins/toggle");
					const marketplace = await createMarketplaceManager(runtime);
					const marketplaceIds = new Set((await marketplace.listInstalledPlugins()).map(plugin => plugin.id));
					await setInstalledPluginEnabled(parsed.pluginId, {
						enabled: verb === "enable",
						scope: parsed.scope,
						marketplaceIds,
						marketplace,
						npm: new PluginManager(),
					});
					await runtime.reloadPlugins();
					await runtime.output(`${verb === "enable" ? "已启用" : "已禁用"} ${parsed.pluginId}`);
					return;
				}
				// Default: list
				const lines: string[] = [];
				const npmPlugins = await new PluginManager().list();
				if (npmPlugins.length > 0) {
					lines.push("npm 插件：");
					for (const plugin of npmPlugins) {
						lines.push(`  ${plugin.name}@${plugin.version}${plugin.enabled === false ? " (disabled)" : ""}`);
					}
				}
				const marketplacePlugins = await (await createMarketplaceManager(runtime)).listInstalledPlugins();
				if (marketplacePlugins.length > 0) {
					if (lines.length > 0) lines.push("");
					lines.push("marketplace 插件：");
					for (const plugin of marketplacePlugins) {
						const entry = plugin.entries[0];
						const status = entry?.enabled === false ? " (disabled)" : "";
						const shadowed = plugin.shadowedBy ? " [shadowed]" : "";
						lines.push(`  ${plugin.id} v${entry?.version ?? "?"}${status} [${plugin.scope}]${shadowed}`);
					}
				}
				if (lines.length === 0) await runtime.output("未安装插件");
				else if (runtime.report) runtime.report("Installed Plugins", lines.join("\n"));
				else await runtime.output(lines.join("\n"));
			} catch (err) {
				return usage(`插件错误：${errorMessage(err)}`, runtime);
			}
		},
	},
	{
		name: "reload-plugins",
		icon: "restart",
		description: "重新加载插件技能、命令、代理和 MCP（扩展钩子/工具需重启）",
		acpDescription: "重新加载插件技能和命令（扩展钩子/工具需重启）",
		handle: async (_command, runtime) => {
			await runtime.reloadPlugins();
			await runtime.output(
				"已重新加载插件技能和斜杠命令。扩展钩子和工具未变；重启 omp 以应用其更改。",
			);
		},
		handleTui: thenClear(async ctx => {
			await reloadTuiPluginState(ctx);
			ctx.showStatus(
				"已重新加载技能、斜杠命令、任务代理和 MCP 服务器。扩展钩子和工具未变；重启 omp 以应用其更改。",
			);
		}),
	},
];
