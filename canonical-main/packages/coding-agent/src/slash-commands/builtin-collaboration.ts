import * as fs from "node:fs/promises";
import { clearSubmittedText } from "./helpers/draft";
import { APP_NAME, errorMessage, formatAge } from "@oh-my-pi/pi-utils";
import { formatKeyHint } from "../ui/keys/hints";
import { CollabGuestLink } from "../collab/guest";
import type { CollabHost } from "../collab/host";
import { type CollabHostSnapshot, listCollabHosts } from "../collab/registry";
import { settings } from "../config/settings";
import { parseExportArgs } from "../export/html/args";
import { shareSession } from "../export/share";
import type { InteractiveModeContext } from "../modes/types";
import type { AgentSession } from "../session/agent-session";
import { sanitizeDisplayLine } from "../extensibility/inventory/display-text";
import { extractLastCodeBlock, extractLastCommand, extractLastLink } from "../modes/view-model/overlays/copy-targets";
import { applyBrowserModeChange } from "../tools/browser";
import { sanitizeDisplayWarnings, shortenPath, TRUNCATE_LENGTHS } from "../utils/render-utils";
import { truncateToWidth } from "../utils/text-width";
import { openPath } from "../utils/open";
import { copyToClipboard } from "../utils/clipboard";
import { CollabQrCode } from "../ui/transcript/figures/collab";
import { parseSubcommand, usage } from "./helpers/parse";
import { clearThen, subcommands, thenClear } from "./helpers/spec-handlers";
import { formatDumpArchiveReport } from "../session/session-dump-format";
import type { SlashCommandSpec } from "./types";

import { cfgBrowserEnabled, cfgBrowserHeadless } from "../tools/browser/settings";
import { cfgShareRedactSecrets, cfgShareServerUrl, cfgShareStore } from "../commands/settings";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";

/** Scheme-less display form of a collab browser deep link, OSC 8 linked to it. */
function collabBrowserLink(webLink: string, label?: string): string {
	const display = currentTheme().fg("accent", `\x1b[4m${label ?? webLink.replace(/^https?:\/\//, "")}\x1b[24m`);
	if (/[\x00-\x1f\x7f]/.test(webLink)) return display;
	return `\x1b]8;;${webLink}\x07${display}\x1b]8;;\x07`;
}

function bullet(): string {
	return currentTheme().fg("accent", currentTheme().symbols.symbol("format.bullet"));
}

/** Show the join hint printed by /collab (compact terminal link + clickable browser deep link) and its QR code. */
function showCollabLink(ctx: InteractiveModeContext, host: CollabHost, heading: string, view: boolean): void {
	const theme = currentTheme();
	const link = view ? host.viewLink : host.link;
	const webLink = view ? host.webViewLink : host.webLink;
	const hint = [
		// Keep the URL on the first row: under transcript pressure the status
		// block is clipped to rendered[0], which used to drop the join link.
		`${collabBrowserLink(webLink, "在浏览器中加入")}  ${theme.fg("success", heading)}`,
		` ${bullet()} ${theme.fg("muted", view ? "在另一个终端观看：" : "在另一个终端加入：")} ${APP_NAME} join "${link}"`,
		` ${bullet()} ${theme.fg("muted", "或任意网页浏览器：")} ${collabBrowserLink(webLink)}`,
		theme.fg(
			"dim",
			view
				? "任何持有此链接的人可以观看会话，但不能向代理发送提示。"
				: "任何持有链接的人都可以读取会话并向代理发送提示。只读链接：/collab view",
		),
	].join("\n");
	ctx.showStatus(hint, { dim: false });
	try {
		ctx.present(() => CollabQrCode({ url: webLink }));
	} catch (err) {
		ctx.showError(`渲染协作二维码失败：${errorMessage(err)}`);
	}
}

/** `/collab list` rows: registry strings come from other processes, so each is sanitized and width-bounded. */
function formatCollabHosts(hosts: CollabHostSnapshot[]): string {
	const theme = currentTheme();
	const lines = [theme.fg("success", `${hosts.length} active local Collab host${hosts.length === 1 ? "" : "s"}`)];
	for (const host of hosts) {
		const name = host.sessionName ? sanitizeDisplayLine(host.sessionName) : "";
		const sessionId = sanitizeDisplayLine(host.sessionId);
		const session = truncateToWidth(name ? `${name} (${sessionId})` : sessionId, TRUNCATE_LENGTHS.LONG);
		const guests = host.participants - 1;
		const room = [
			`gen ${host.generation}`,
			host.model ? sanitizeDisplayLine(`${host.model.provider}/${host.model.id}`) : "no model",
			`启动于 ${formatAge(Math.round((Date.now() - host.startedAt) / 1000)) || "刚刚"}`,
		].join(", ");
		const detail = [
			`pid ${host.pid}`,
			`${guests} guest${guests === 1 ? "" : "s"}`,
			host.access,
			host.relayConnected ? "中继已连接" : "中继重连中",
			...(host.inputRequired ? ["需要输入"] : []),
			...(host.busy === null ? [] : [host.busy ? "working" : "idle"]),
			truncateToWidth(sanitizeDisplayLine(shortenPath(host.cwd)), TRUNCATE_LENGTHS.TITLE),
		].join(", ");
		lines.push(
			truncateToWidth(` ${bullet()} ${session} ${theme.fg("muted", `— ${room}`)}`, TRUNCATE_LENGTHS.LINE),
			truncateToWidth(`   ${theme.fg("muted", detail)}`, TRUNCATE_LENGTHS.LINE),
			`   ${theme.fg("dim", `${APP_NAME} collab link ${host.instanceId}${host.access === "view" ? " --view" : ""}`)}`,
		);
	}
	return lines.join("\n");
}

/** `/advisor`, bare/`toggle`/`on`/`off`: apply the switch and return the reply; `warn` receives config warnings. */
async function toggleAdvisor(
	verb: string,
	session: AgentSession,
	warn: (text: string) => Promise<void> | void,
): Promise<string> {
	if (verb === "off" || (verb !== "on" && session.isAdvisorEnabled())) {
		session.setAdvisorEnabled(false);
		return "Advisor 已禁用。";
	}
	let active: boolean;
	if (session.isAdvisorEnabled()) {
		active = session.setAdvisorEnabled(true);
	} else {
		const { warnings } = await session.reloadAdvisorConfigs();
		active = session.setAdvisorEnabled(true);
		if (warnings.length > 0) await warn(`WATCHDOG.yml: ${sanitizeDisplayWarnings(warnings).join("; ")}`);
	}
	return active ? "Advisor 已启用。" : "Advisor 设置已启用，但 'advisor' 角色未分配模型。";
}

const ADVISOR_TOGGLES = ["", "toggle", "on", "off"];
const ADVISOR_USAGE = "用法：/advisor [on|off|status|dump [raw]|configure]";

/** Next `browser.headless` value for a `/browser` argument, or `undefined` for an unknown one. */
function nextBrowserHeadless(arg: string, current: boolean): boolean | undefined {
	if (!arg) return !current;
	if (arg === "headless" || arg === "hidden") return true;
	if (arg === "visible" || arg === "show" || arg === "headful") return false;
}

/** What `/copy <arg>` copies from the conversation, a "nothing to copy" message, or `undefined` for an unknown target. */
function copyTarget(arg: string, ctx: InteractiveModeContext): { text: string; status: string } | string | undefined {
	const messages = ctx.viewSession.messages;
	switch (arg) {
		case "code": {
			const block = extractLastCodeBlock(messages);
			return block ? { text: block.code, status: "代码块已复制到剪贴板" } : "没有可复制的代码块。";
		}
		case "cmd":
		case "command": {
			const command = extractLastCommand(messages);
			if (!command) return "没有可复制的命令。";
			return {
				text: command.code,
				status: `Copied ${command.kind === "bash" ? "bash 命令" : "eval 代码"} to clipboard`,
			};
		}
		case "link":
		case "url": {
			const link = extractLastLink(messages);
			return link ? { text: link.href, status: "链接已复制到剪贴板" } : "没有可复制的链接。";
		}
	}
}

export const BUILTIN_COLLABORATION_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "advisor",
		icon: "advisor",
		description: "切换 Advisor（第二个模型，审查每轮并注入备注）",
		acpDescription: "切换顾问",
		acpInputHint: "[on|off|status|dump [raw]|configure]",
		subcommands: subcommands({
			on: "启用 Advisor",
			off: "禁用 Advisor",
			status: "显示 Advisor 状态",
			dump: ["把 Advisor 的记录复制到剪贴板", "[raw]"],
			configure: "打开 Advisor 配置编辑器（TUI）",
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const stats = runtime.ctx.session.getAdvisorStats();
			if (stats.active && stats.advisors.length > 1) return `顾问：开启（${stats.advisors.length} 个顾问）`;
			if (stats.active && stats.model) return `Advisor：开（${stats.model.provider}/${stats.model.id}）`;
			if (stats.configured) return "Advisor：已配置，无模型";
			return "Advisor：关";
		},
		handle: async (command, runtime) => {
			const { session } = runtime;
			const { verb, rest } = parseSubcommand(command.args);
			if (ADVISOR_TOGGLES.includes(verb)) {
				await runtime.output(await toggleAdvisor(verb, session, text => runtime.output(text)));
			} else if (verb === "status") await runtime.output(session.formatAdvisorStatus());
			else if (verb === "dump") {
				const text = session.formatAdvisorHistoryAsText({ compact: rest.toLowerCase() !== "raw" });
				await runtime.output(text ?? "顾问在本会话中未激活。");
			} else if (verb === "configure") {
				await runtime.output(
					"/advisor configure 打开交互编辑器，仅在交互式 TUI 可用。",
				);
			} else return usage(ADVISOR_USAGE, runtime);
		},
		handleTui: thenClear(async (ctx, command) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (ADVISOR_TOGGLES.includes(verb)) {
				ctx.showStatus(await toggleAdvisor(verb, ctx.session, text => ctx.showWarning(text)));
				ctx.statusLine.refresh();
			} else if (verb === "status") await ctx.handleAdvisorStatusCommand();
			else if (verb === "dump") ctx.handleAdvisorDumpCommand(rest.toLowerCase() === "raw");
			else if (verb === "configure") ctx.showAdvisorConfigure();
			else ctx.showStatus(ADVISOR_USAGE);
		}),
	},
	{
		name: "export",
		icon: "export",
		description: "导出会话到 HTML 文件",
		inlineHint: "[--themes] [path]",
		allowArgs: true,
		handle: async (command, runtime) => {
			try {
				const { outputPath, useUserThemes } = parseExportArgs(command.args);
				if (outputPath === "--copy" || outputPath === "clipboard" || outputPath === "copy") {
					return usage("用 /dump 把会话复制到剪贴板。", runtime);
				}
				const filePath = await runtime.session.exportToHtml(outputPath, useUserThemes);
				await runtime.output(`会话已导出到：${filePath}`);
			} catch (err) {
				return usage(`导出会话失败：${errorMessage(err)}`, runtime);
			}
		},
		handleTui: thenClear((ctx, command) => ctx.handleExportCommand(command.text)),
	},
	{
		name: "trace",
		icon: "stats",
		description: "在统计仪表板打开本会话的 trace",
		handle: async (_command, runtime) => {
			const sessionFile = runtime.session.sessionFile;
			if (!sessionFile) {
				await runtime.output("还没有会话文件——先发一条消息。");
				return;
			}
			try {
				// Lazy: the stats dashboard (server + sqlite) loads on demand only,
				// matching src/cli/stats-cli.ts, to keep CLI startup fast.
				const { formatStatsDashboardUrl, startServer } = await import("@oh-my-pi/omp-stats");
				const { hostname, port } = await startServer();
				await runtime.output(
					`${formatStatsDashboardUrl(hostname, port)}/#/traces?s=${encodeURIComponent(sessionFile)}`,
				);
			} catch (err) {
				return usage(`打开 trace 失败：${errorMessage(err)}`, runtime);
			}
		},
		handleTui: thenClear(ctx => ctx.handleTraceCommand()),
	},
	{
		name: "dump",
		icon: "clipboard",
		description: "把会话记录复制到剪贴板（并把 LLM 请求 JSON 写到 tmp）",
		acpDescription: "以纯文本返回完整记录，附 LLM 请求 JSON 路径",
		acpInputHint: "[all|anon]",
		subcommands: subcommands({
			all: "写一个 zip，含主记录、LLM 请求 JSON 和每个子代理一个文件",
			anon: "写一个匿名化会话 JSONL 的 zip（内容已脱敏，保留元数据）加子代理",
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const { session } = runtime;
			const { verb } = parseSubcommand(command.args);
			if (verb === "all" || verb === "anon") {
				const archive =
					verb === "all"
						? await session.dumpSessionArchiveToTmpDir()
						: await session.dumpAnonymizedArchiveToTmpDir();
				await runtime.output(archive ? formatDumpArchiveReport(archive).join("\n") : "还没有可导出的消息。");
				return;
			}
			if (verb) return usage("用法：/dump [all|anon]", runtime);
			const text = session.formatSessionAsText();
			if (!text) {
				await runtime.output("No messages to dump yet.");
				return;
			}
			// The sidecar is best-effort; the transcript is output regardless.
			const sidecarPath = await session.dumpLlmRequestToTmpDir().catch(() => undefined);
			const lines = [text];
			if (sidecarPath) {
				lines.push(
					"",
					`LLM 请求 JSON：${sidecarPath}`,
					"此文件持久保存在磁盘上，可能含原始上下文/密钥——请妥善对待。",
				);
			}
			await runtime.output(lines.join("\n"));
		},
		handleTui: thenClear(async (ctx, command) => {
			const { verb } = parseSubcommand(command.args);
			if (verb === "all") await ctx.handleDumpAllCommand();
			else if (verb === "anon") await ctx.handleDumpAnonCommand();
			else if (verb) ctx.showStatus("用法：/dump [all|anon]");
			else await ctx.handleDumpCommand();
		}),
	},
	{
		name: "share",
		icon: "share",
		description: "通过加密链接分享会话（分享服务器或 secret gist）",
		handle: async (_command, runtime) => {
			try {
				const result = await shareSession(runtime.sessionManager, {
					serverUrl: cfgShareServerUrl.get(runtime.settings),
					store: cfgShareStore.get(runtime.settings),
					state: runtime.session.state,
					obfuscator: cfgShareRedactSecrets.get(runtime.settings) ? runtime.session.obfuscator : undefined,
				});
				const lines = [`分享 URL：${result.url}`];
				if (result.gistUrl) lines.push(`Gist: ${result.gistUrl}`);
				if (result.truncated) lines.push("注：大内容已被裁剪以符合分享大小限制。");
				await runtime.output(lines.join("\n"));
			} catch (err) {
				return usage(`分享会话失败：${errorMessage(err)}`, runtime);
			}
		},
		handleTui: thenClear(ctx => ctx.handleShareCommand()),
	},
	{
		name: "collab",
		icon: "broadcast",
		description: "通过中继实时分享本会话",
		inlineHint: "[start|view|list|stop|status] [relayUrl]",
		subcommands: subcommands({
			view: "分享只读链接（访客可观看，不可提示）",
			list: "列出活跃的本地 Collab 主机（无链接；用 `omp collab link`）",
			status: "显示链接 + 参与者",
			stop: "停止共享",
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const host = runtime.ctx.collabController.host;
			if (host) return `协作：作为主机（${Math.max(0, host.participants.length - 1)} 位访客）`;
			if (runtime.ctx.collabGuest?.readOnly) return "协作：只读访客";
			if (runtime.ctx.collabGuest) return "协作：访客";
			return "协作：关闭";
		},
		handleTui: clearThen(async (ctx, command) => {
			const args = command.args.trim();
			const { verb, rest } = parseSubcommand(args);
			if (verb === "stop") {
				await ctx.collabController.stop("主机已停止");
				ctx.showStatus("协作已停止");
				return;
			}
			if (verb === "status") {
				const host = ctx.collabController.host;
				if (host) {
					const names = host.participants.map(p =>
						p.role === "host" ? `${p.name} (host)` : p.readOnly ? `${p.name}（仅查看）` : p.name,
					);
					const link = host.access === "view" ? host.webViewLink : host.webLink;
					ctx.showStatus(`Collab: ${names.join(", ")} — ${collabBrowserLink(link)}`);
				} else if (ctx.collabGuest) {
					ctx.showStatus(
						`正在以 ${ctx.collabGuest.readOnly ? "read-only " : ""}访客身份参与协作会话（/leave 退出）`,
					);
				} else {
					ctx.showStatus("不在协作会话中");
				}
				return;
			}
			if (verb === "list") {
				// Same registry as `omp collab list`: metadata only, never a link. A
				// link is a deliberate per-host act (`omp collab link <id> [--view]`),
				// so a listing can be shown or logged without granting anything.
				if (rest.trim()) {
					ctx.showError(`用法：/collab list — 需要链接或 JSON 请用 \`${APP_NAME} collab link|list\``);
					return;
				}
				let hosts: CollabHostSnapshot[];
				try {
					hosts = await listCollabHosts();
				} catch (err) {
					const message = sanitizeDisplayLine(`列出协作主机失败：${errorMessage(err)}`);
					ctx.showError(truncateToWidth(message, TRUNCATE_LENGTHS.LINE));
					return;
				}
				if (hosts.length === 0) ctx.showStatus("没有活跃的协作主机");
				else ctx.showStatus(formatCollabHosts(hosts), { dim: false });
				return;
			}
			if (ctx.collabGuest) {
				ctx.showError("已在协作会话中作为访客（先 /leave）");
				return;
			}
			const view = verb === "view";
			const existing = ctx.collabController.host;
			let host: CollabHost;
			try {
				host = await ctx.collabController.start({
					access: view ? "view" : "control",
					relay: verb === "start" || view ? rest : args,
				});
			} catch (err) {
				ctx.showError(`启动协作会话失败：${errorMessage(err)}`);
				return;
			}
			let heading = existing ? "协作会话已带控制权限重启" : "协作会话已开始！";
			if (host === existing) heading = view ? "只读协作会话已激活" : "协作会话已激活";
			showCollabLink(ctx, host, heading, view);
		}),
	},
	{
		name: "join",
		icon: "signIn",
		description: "加入一个共享协作会话",
		inlineHint: "<link>",
		allowArgs: true,
		handleTui: clearThen(async (ctx, command) => {
			const link = command.args.trim();
			if (!link) {
				ctx.showError("用法：/join <link>");
				return;
			}
			if (ctx.collabGuest) {
				ctx.showError("已在协作会话中（先 /leave）");
				return;
			}
			try {
				// Stop stale/ending ownership and cancel pending starts, not a live room.
				if (!ctx.collabController.host) await ctx.collabController.stop("正在加入另一个会话");
				// Recheck after teardown: a concurrent manual start may have won.
				if (ctx.collabController.host) {
					ctx.showError("先停止主持（/collab stop）");
					return;
				}
				await new CollabGuestLink(ctx).join(link);
			} catch (err) {
				ctx.showError(`加入协作会话失败：${errorMessage(err)}`);
			}
		}),
	},
	{
		name: "leave",
		icon: "signOut",
		description: "离开协作会话",
		getTuiAutocompleteDescription: runtime => {
			if (runtime.ctx.collabController.host) return "离开协作：主持中";
			if (runtime.ctx.collabGuest) return "离开 collab：访客";
			return "离开 collab：不在 collab 中";
		},
		handleTui: clearThen(async ctx => {
			if (ctx.collabGuest) {
				await ctx.collabGuest.leave("left");
				return;
			}
			const wasHosting = ctx.collabHost !== undefined;
			await ctx.collabController.stop("主机已停止");
			ctx.showStatus(wasHosting ? "协作已停止" : "不在协作会话中");
		}),
	},
	{
		name: "browser",
		icon: "globe",
		description: "切换浏览器 eval-prelude 无头 vs 可见模式",
		acpInputHint: "[headless|visible]",
		subcommands: subcommands({
			headless: "切换到无头模式",
			visible: "切换到可见模式",
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!cfgBrowserEnabled.get(runtime.ctx.settings)) return "浏览器：已禁用";
			return cfgBrowserHeadless.get(runtime.ctx.settings) ? "浏览器：无头" : "浏览器：可见";
		},
		handle: async (command, runtime) => {
			if (!cfgBrowserEnabled.get(runtime.settings)) {
				return usage("浏览器功能已禁用（在设置中启用）。", runtime);
			}
			const next = nextBrowserHeadless(command.args.toLowerCase(), cfgBrowserHeadless.get(runtime.settings));
			if (next === undefined) return usage("用法：/browser [headless|visible]", runtime);
			cfgBrowserHeadless.set(runtime.settings, next);
			try {
				await applyBrowserModeChange(next);
			} catch (err) {
				// Setting was already mutated; surface the failure so the
				// user knows the browser is in an inconsistent state.
				await runtime.output(
					`浏览器模式已设为 ${next ? "headless" : "visible"}，但应用失败：${errorMessage(err)}`,
				);
				return;
			}
			await runtime.output(`浏览器模式：${next ? "headless" : "visible"}`);
		},
		handleTui: thenClear(async (ctx, command) => {
			if (!cfgBrowserEnabled.get(settings)) {
				ctx.showWarning("浏览器功能已禁用（在设置中启用）");
				return;
			}
			const next = nextBrowserHeadless(command.args.toLowerCase(), cfgBrowserHeadless.get(settings));
			if (next === undefined) {
				ctx.showStatus("用法：/browser [headless|visible]");
				return;
			}
			cfgBrowserHeadless.set(settings, next);
			try {
				await applyBrowserModeChange(next);
			} catch (error) {
				ctx.showWarning(`应用浏览器模式失败：${errorMessage(error)}`);
				return;
			}
			ctx.showStatus(`浏览器模式：${next ? "headless" : "visible"}`);
		}),
	},
	{
		name: "copy",
		icon: "copy",
		description: "从对话中挑选文本或代码来复制",
		allowArgs: true,
		handleTui: async (command, runtime) => {
			const { ctx } = runtime;
			const arg = command.args.trim().toLowerCase();
			if (!arg) {
				clearSubmittedText(runtime);
				await ctx.showCopySelector();
				return;
			}
			if (arg === "local") {
				// Created first, so the copied path is one to cd into or drop files in.
				const localRoot = ctx.session.localRoot;
				await fs.mkdir(localRoot, { recursive: true });
				await copyToClipboard(localRoot);
				ctx.showStatus(`已复制 ${shortenPath(localRoot)} 到剪贴板`);
			} else {
				const target = copyTarget(arg, ctx);
				if (typeof target === "object") {
					await copyToClipboard(target.text);
					ctx.showStatus(target.status);
				} else ctx.showStatus(target ?? "用法：/copy [code|cmd|link|local]");
			}
			clearSubmittedText(runtime);
		},
	},
	{
		name: "open",
		icon: "globe",
		description: "在浏览器中打开对话中最后一个链接（或用 /copy 挑选一个）",
		allowArgs: true,
		handleTui: thenClear((ctx, command) => {
			const arg = command.args.trim().toLowerCase();
			if (arg && arg !== "link" && arg !== "url") {
				ctx.showStatus(
					`用法：/open [link]  （选择具体链接：/copy、${formatKeyHint("right")} 块、${formatKeyHint("o")}）`,
				);
				return;
			}
			const link = extractLastLink(ctx.session.messages);
			if (!link) {
				ctx.showStatus("没有可打开的链接。");
				return;
			}
			openPath(link.href);
			ctx.showStatus(`正在打开 ${link.href}`);
		}),
	},
];
