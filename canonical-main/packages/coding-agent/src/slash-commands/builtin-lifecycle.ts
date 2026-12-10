import { clearSubmittedText, refuseImages, restoreDetachedDraft, runWithDetachedDraft } from "./helpers/draft";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ImageContent } from "@oh-my-pi/pi-ai";
import { CompactionCancelledError } from "@oh-my-pi/pi-agent-core/compaction";
import { errorMessage, logger, setProjectDir } from "@oh-my-pi/pi-utils";
import { type CwdRescopeOptions, rescopeSessionToCwd } from "../session/cwd-rescope";
import { memoryStatsUnavailableMessage, resolveMemoryBackend } from "../memory-backend";
import type { InteractiveModeContext } from "../modes/types";
import { continuesConversation } from "../modes/utils/conversation-position";
import {
	COMPACT_MODES,
	findCompactMode,
	formatShakeSummary,
	type ParsedCompactArgs,
	parseCompactArgs,
	type ShakeMode,
} from "../session/compaction";
import { isInterruptReason, USER_INTERRUPT_LABEL } from "../session/messages";
import { resolveResumableSession, resolveResumeTarget } from "../session/session-listing";
import { announceSessionMove } from "../session/session-move-notice";
import { toggleSessionPin, unpinSession } from "../session/session-pins";
import {
	cleanSourceCheckoutIfConfigured,
	createSessionWorktree,
	defaultSessionWorktreeBranch,
	formatSessionWorktreeSummary,
	runSessionWorktreeHook,
} from "../session/session-worktree";
import type { SessionWorktree } from "../worktree/backend";
import { resolveToCwd } from "../tools/path-utils";
import { commandConsumed, usage } from "./helpers/parse";
import { clearThen, subcommands, thenClear } from "./helpers/spec-handlers";
import { handleSshAcp } from "./helpers/ssh";
import { DEBUG_TOOLS } from "../debug/menu";
import type {
	ParsedSlashCommand,
	SlashCommandResult,
	SlashCommandRuntime,
	SlashCommandSpec,
	TuiSlashCommandRuntime,
} from "./types";

function parseCompactionCommand(command: ParsedSlashCommand): ParsedCompactArgs | { error: string } {
	return command.name === "handoff"
		? { mode: "handoff", instructions: command.args || undefined }
		: parseCompactArgs(command.args);
}

async function handleCompact(command: ParsedSlashCommand, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const parsed = parseCompactionCommand(command);
	if ("error" in parsed) return usage(parsed.error, runtime);
	let failed = false;
	const run = async (): Promise<void> => {
		const before = runtime.session.getContextUsage?.()?.tokens;
		try {
			const { mode, instructions } = parsed;
			await runtime.session.compact(
				instructions,
				runtime.signal ? { mode, signal: runtime.signal } : mode ? { mode } : undefined,
			);
		} catch (err) {
			// Don't append an out-of-turn notice after the host already reported its interrupt.
			if (err instanceof CompactionCancelledError && (isInterruptReason(err.cause) || runtime.signal?.aborted)) {
				return;
			}
			const message = errorMessage(err);
			logger.error("压缩失败", { error: message });
			failed = true;
			await runtime.output(`压缩失败：${message}`);
			return;
		}
		const after = runtime.session.getContextUsage?.()?.tokens;
		await runtime.output(
			before == null || after == null
				? "压缩完成。"
				: `压缩完成。词元：${before} -> ${after}（节省 ${before - after}）.`,
		);
	};
	if (runtime.runCommandInBackground) {
		runtime.runCommandInBackground(run);
		return;
	}
	await run();
	return commandConsumed({ failed });
}

async function handleCompactTui(command: ParsedSlashCommand, runtime: TuiSlashCommandRuntime): Promise<void> {
	const parsed = parseCompactionCommand(command);
	if (!("error" in parsed) && parsed.mode === "handoff" && refuseImages(command, runtime)) return;
	clearSubmittedText(runtime);
	if ("error" in parsed) {
		runtime.ctx.showWarning(parsed.error);
		return;
	}
	const { ctx } = runtime;
	const origin = runtime.followUp;
	// A switch still applying (or rolling back) decides which conversation is live.
	if (origin && ctx.session.isSessionTransitioning) await ctx.session.waitForSessionTransition();
	if (origin && !continuesConversation(ctx.sessionManager, origin)) {
		restoreDetachedDraft(
			ctx.composer,
			runtime.input?.richText ?? command.text,
			runtime.input?.images,
			runtime.input?.imageLinks,
		);
		ctx.showWarning(`会话在 /${command.name} 运行前已变更；已将其交还编辑器`);
		return;
	}
	if (parsed.mode && findCompactMode(parsed.mode)?.background) {
		// Background compaction doesn't hold the submission slot or its follow-ups.
		void ctx.handleCompactCommand(parsed.instructions, parsed.mode);
	} else if (origin && ctx.session.isStreaming) {
		ctx.yieldCompaction = {
			...origin,
			text: command.text,
			...runtime.input,
			instructions: parsed.instructions,
			mode: parsed.mode,
		};
		ctx.updatePendingMessagesDisplay();
		ctx.showStatus("已排队压缩，将在代理让出时执行");
		ctx.runYieldCompaction();
	} else {
		await ctx.handleCompactCommand(parsed.instructions, parsed.mode);
	}
}

export const shutdownHandlerTui = (
	_command: ParsedSlashCommand,
	runtime: TuiSlashCommandRuntime,
): SlashCommandResult => {
	clearSubmittedText(runtime);
	void runtime.ctx.shutdown();
	return commandConsumed();
};

/** Text after the command name, verbatim (unlike `args`, which a `:` separator may have split). */
function commandText(command: ParsedSlashCommand): string {
	return command.text.slice(`/${command.name}`.length).trim();
}

/** TUI handler for a command that takes its whole draft, images included; an unsent draft returns to the editor. */
function wholeDraftHandler(
	run: (ctx: InteractiveModeContext, text: string, images: ImageContent[] | undefined) => Promise<boolean>,
): SlashCommandSpec["handleTui"] {
	return (command, runtime) =>
		runWithDetachedDraft(command, runtime, () => run(runtime.ctx, commandText(command), runtime.input?.images), {
			restoreText: true,
		});
}

/** TUI handler for a text-only command: a draft with images is refused and returned to the editor. */
function textOnlyHandler(
	run: (ctx: InteractiveModeContext, text: string) => Promise<void>,
): SlashCommandSpec["handleTui"] {
	return async (command, runtime) => {
		if (refuseImages(command, runtime)) return;
		const text = commandText(command);
		clearSubmittedText(runtime);
		await run(runtime.ctx, text);
	};
}

/** TUI handler for a relocation command: record it in history, then hand the path to `run`. */
function relocateHandler(
	run: (ctx: InteractiveModeContext, arg: string | undefined) => Promise<unknown>,
): SlashCommandSpec["handleTui"] {
	return async (command, runtime) => {
		runtime.ctx.composer.addToHistory(command.text, runtime.input?.richText);
		clearSubmittedText(runtime);
		await run(runtime.ctx, command.args || undefined);
	};
}

/** Parse the `/shake` subcommand into a {@link ShakeMode}; empty defaults to elide. */
function parseShakeMode(args: string): ShakeMode | { error: string } {
	const verb = args.trim().toLowerCase();
	if (verb === "" || verb === "elide") return "elide";
	if (verb === "images" || verb === "thinking") return verb;
	return { error: `未知的 /shake 模式「${verb}」。请使用 elide、images 或 thinking。` };
}

/** The session's workspace directories, the working directory first and marked as such. */
function workspaceDirectoryLines(runtime: SlashCommandRuntime): string[] {
	return [
		`${runtime.sessionManager.getCwd()}（工作目录）`,
		...runtime.sessionManager.getAdditionalDirectories(),
	];
}

/** Format the session's workspace directories (cwd + additional) for display. */
function formatWorkspaceDirectories(runtime: SlashCommandRuntime, note?: string): string {
	const lines = ["工作区目录：", ...workspaceDirectoryLines(runtime).map(d => `  ${d}`)];
	return note ? `${note}\n${lines.join("\n")}` : lines.join("\n");
}

/** Fail unless `resolved` is an existing directory. */
async function requireDirectory(resolved: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult | false> {
	try {
		if (!(await fs.stat(resolved)).isDirectory()) return usage(`不是目录：${resolved}`, runtime);
	} catch {
		return usage(`目录不存在：${resolved}`, runtime);
	}
	return false;
}

/** `/add-dir` and `/remove-dir`: change the session's additional workspace directories and refresh the prompt. */
function workspaceDirectoryHandler(verb: "add" | "remove"): SlashCommandSpec["handle"] {
	const add = verb === "add";
	return async (command, runtime) => {
		const { session, sessionManager } = runtime;
		if (session.isStreaming) return usage(`流式输出期间无法${verb}目录。`, runtime);
		if (!command.args) {
			return usage(
				add ? formatWorkspaceDirectories(runtime, "用法：/add-dir <path>") : "用法：/remove-dir <path>",
				runtime,
			);
		}
		const resolved = resolveToCwd(command.args, runtime.cwd);
		if (add) {
			const missing = await requireDirectory(resolved, runtime);
			if (missing) return missing;
		} else if (resolved === path.resolve(runtime.cwd)) {
			return usage("无法移除工作目录；用 /move 更改它。", runtime);
		}
		let changed: string | null;
		try {
			changed = add
				? await sessionManager.addWorkspaceDirectory(resolved)
				: await sessionManager.removeWorkspaceDirectory(resolved);
		} catch (err) {
			return usage(errorMessage(err), runtime);
		}
		if (changed === null) {
			await runtime.output(add ? `已在工作区中：${resolved}` : `不是工作区目录：${resolved}`);
			return;
		}
		await session.refreshBaseSystemPrompt();
		await runtime.output(formatWorkspaceDirectories(runtime, `${add ? "Added" : "Removed"} ${changed}.`));
	};
}

/** Re-scope the process to `cwd`; returns the memory warning for the caller to report once the move settled. */
async function rescopeHeadlessToCwd(
	runtime: SlashCommandRuntime,
	cwd: string,
	options?: CwdRescopeOptions,
): Promise<string | undefined> {
	setProjectDir(cwd);
	const memoryWarning = await rescopeSessionToCwd(runtime.session, runtime.settings, cwd, options);
	await runtime.refreshCommands?.();
	return memoryWarning;
}

/** A move rollback failed: re-align the workspace to wherever the session ended up and report it. */
async function reportFailedRollback(runtime: SlashCommandRuntime, rollbackError: unknown): Promise<SlashCommandResult> {
	const actual = runtime.sessionManager.getCwd();
	let memoryWarning: string | undefined;
	try {
		memoryWarning = await rescopeHeadlessToCwd(runtime, actual, { restore: true });
	} catch {
		await runtime.output(
			`移动失败且回滚失败：${errorMessage(rollbackError)}（无法将工作区重新对齐到 ${actual}；进程仍在源位置而会话在 ${actual}）`,
		);
		await runtime.session.dispose();
		return commandConsumed();
	}
	const result = await usage(
		`移动失败且回滚失败：${errorMessage(rollbackError)}（工作区仍在 ${actual}）`,
		runtime,
	);
	if (memoryWarning) await runtime.output(memoryWarning);
	return result;
}

/**
 * Relocate the headless session to the existing directory `resolvedPath`, rolling back on failure;
 * returns a result only when the move did not complete. The memory warning is reported once the
 * move or its rollback settled, so a failed delivery cannot roll back a committed move.
 */
async function relocateHeadlessSession(
	runtime: SlashCommandRuntime,
	resolvedPath: string,
): Promise<SlashCommandResult | undefined> {
	try {
		await runtime.settings.flush();
	} catch (err) {
		return usage(`保存待生效设置失败：${errorMessage(err)}`, runtime);
	}
	const previousState = runtime.sessionManager.captureState();
	try {
		await runtime.session.moveSession(resolvedPath);
	} catch (err) {
		return usage(`Move 失败：${errorMessage(err)}`, runtime);
	}
	try {
		setProjectDir(resolvedPath);
	} catch (err) {
		try {
			await runtime.sessionManager.rollbackMove(previousState);
		} catch (rollbackError) {
			return reportFailedRollback(runtime, rollbackError);
		}
		return usage(`Move 失败：${errorMessage(err)}`, runtime);
	}
	let memoryWarning: string | undefined;
	let failure: SlashCommandResult | undefined;
	try {
		memoryWarning = await rescopeHeadlessToCwd(runtime, resolvedPath);
	} catch (err) {
		try {
			await runtime.sessionManager.rollbackMove(previousState);
			memoryWarning = await rescopeHeadlessToCwd(runtime, previousState.cwd, { restore: true });
		} catch (rollbackError) {
			return reportFailedRollback(runtime, rollbackError);
		}
		failure = await usage(`Move 失败：${errorMessage(err)}`, runtime);
	}
	if (!failure) {
		await runtime.notifyConfigChanged?.();
		await runtime.notifyTitleChanged?.();
	}
	if (memoryWarning) await runtime.output(memoryWarning);
	return failure;
}

/** Session id `/pin` and `/unpin` act on (the argument's match, else the active session), or the usage result. */
async function resolvePinTarget(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
	verb: "pin" | "unpin",
): Promise<string | SlashCommandResult> {
	const sessionArg = command.args.trim();
	if (sessionArg) {
		const match = await resolveResumableSession(sessionArg, runtime.cwd, runtime.sessionManager.getSessionDir(), {
			allowGlobalFallback: true,
		});
		return match ? match.session.id : usage(`未找到会话 "${sessionArg}"。`, runtime);
	}
	return runtime.sessionManager.getSessionId() || usage(`没有可${verb}的活动会话。`, runtime);
}

/** `/memory` in ACP mode; the TUI has its own controller. */
async function handleMemory(command: ParsedSlashCommand, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const { session, settings, cwd } = runtime;
	const verb = (command.args.trim().split(/\s+/)[0] ?? "").toLowerCase() || "view";
	const backend = await resolveMemoryBackend(settings);
	const agentDir = settings.getAgentDir();
	switch (verb) {
		case "view": {
			const payload = await backend.buildDeveloperInstructions(agentDir, cwd, settings, session);
			await runtime.output(payload || "记忆载荷为空。");
			return;
		}
		case "clear":
		case "reset":
			await backend.clear(agentDir, cwd, session);
			await session.refreshBaseSystemPrompt();
			await runtime.output("记忆已清除。");
			return;
		case "enqueue":
		case "rebuild":
		case "sync":
			await backend.enqueue(agentDir, cwd, session);
			await runtime.output(verb === "sync" ? "记忆整理已运行。" : "记忆整理已入队。");
			return;
		case "queue": {
			const payload = await backend.queuePreview?.({ agentDir, cwd, session });
			await runtime.output(payload ?? `Memory queue is not available for the ${backend.id} 后端没有可用的记忆队列。`);
			return;
		}
		case "stats":
		case "diagnose": {
			const hook = verb === "stats" ? backend.stats : backend.diagnose;
			const payload = await hook?.(agentDir, cwd, session);
			await runtime.output(payload ?? memoryStatsUnavailableMessage(backend.id, verb));
			return;
		}
		case "mm":
			return usage(
				"ACP 模式下不支持经 /memory mm 的心智模型维护；请直接用 hindsight HTTP API。",
				runtime,
			);
		default:
			return usage("用法：/memory <view|stats|diagnose|clear|reset|enqueue|rebuild|queue|sync>", runtime);
	}
}

/** `/rename [title]` in ACP mode: set the typed title, or generate one (in the background when the host supports it). */
async function handleRename(command: ParsedSlashCommand, runtime: SlashCommandRuntime): Promise<void> {
	const { session, sessionManager } = runtime;
	const runRename = async (): Promise<void> => {
		const sessionId = sessionManager.getSessionId();
		const titleSignal = session.titleGenerationSignal;
		let titleRevision = sessionManager.titleRevision;
		const isCurrent = () =>
			runtime.session === session &&
			runtime.sessionManager === sessionManager &&
			!runtime.signal?.aborted &&
			// An interrupt cancels a generated title; a typed one applies regardless.
			!(titleSignal.aborted && !command.args) &&
			sessionManager.getSessionId() === sessionId &&
			sessionManager.titleRevision === titleRevision;
		try {
			const generation = session.renameTitle(command.args, runtime.signal);
			titleRevision = sessionManager.titleRevision;
			const title = await generation;
			if (!isCurrent() || title === undefined) return;
			if (!title) {
				await runtime.output("无法生成会话标题。请用 /rename <title> 设置。");
				return;
			}
			const persistence = sessionManager.setSessionName(title, "user");
			titleRevision = sessionManager.titleRevision;
			const ok = await persistence;
			if (!isCurrent()) return;
			if (!ok) {
				await runtime.output("会话名未变（用户设置的名称优先）。");
				return;
			}
			await runtime.notifyTitleChanged?.();
			if (!isCurrent()) return;
			await runtime.output(`会话已重命名为 ${title}。`);
		} catch (err) {
			if (!isCurrent()) return;
			if (command.args || !runtime.runCommandInBackground) throw err;
			await runtime.output(`重命名失败：${errorMessage(err)}`);
		}
	};
	if (!command.args && runtime.runCommandInBackground) runtime.runCommandInBackground(runRename);
	else await runRename();
}

export const BUILTIN_LIFECYCLE_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "ssh",
		icon: "host",
		description: "管理 SSH 主机（添加、列出、移除）",
		acpDescription: "管理 SSH 连接",
		inlineHint: "<subcommand>",
		subcommands: subcommands({
			add: [
				"添加 SSH 主机",
				"<name> --host <host> [--user <user>] [--port <port>] [--key <keyPath>] [--scope project|user]",
			],
			list: "列出所有已配置的 SSH 主机",
			remove: ["移除 SSH 主机", "<name> [--scope project|user]"],
			help: "显示帮助信息",
		}),
		allowArgs: true,
		handle: handleSshAcp,
		handleTui: clearThen((ctx, command) => ctx.handleSSHCommand(command.text)),
	},
	{
		name: "new",
		icon: "plus",
		description: "开始新会话",
		handleTui: clearThen(ctx => ctx.handleNewCommand()),
	},
	{
		name: "fresh",
		icon: "restart",
		description: "重置服务商流状态而不改变本地记录",
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.session.isStreaming ? "Fresh：流式输出时不可用" : "Fresh：就绪",
		handle: async (_command, runtime) => {
			const result = runtime.session.freshSession();
			const pruned = result?.closedProviderSessions;
			await runtime.output(
				result
					? `全新的 provider 会话已开始（${pruned} ${pruned === 1 ? "服务商状态" : "服务商状态（复数）"} 已被修剪）。`
					: "等待当前响应完成或中止后再刷新服务商状态。",
			);
		},
		handleTui: clearThen(ctx => ctx.handleFreshCommand()),
	},
	{
		name: "clear",
		icon: "eraser",
		description: "就地清空对话上下文，保留会话",
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.session.isStreaming ? "Clear：流式输出时不可用" : "Clear：丢弃上下文，保留会话",
		handleTui: clearThen(ctx => ctx.handleResetContextCommand()),
	},
	{
		name: "delete",
		icon: "trash",
		description: "删除当前会话并开始新会话",
		handleTui: clearThen(ctx => ctx.handleDeleteCommand()),
	},
	{
		name: "compact",
		icon: "compress",
		description: "手动压缩会话上下文",
		acpDescription: "压缩会话",
		subcommands: COMPACT_MODES.map(mode => ({
			name: mode.name,
			description: mode.description,
			usage: mode.rejectsFocus ? undefined : "[focus]",
		})),
		acpInputHint: `[${COMPACT_MODES.map(mode => mode.name).join("|")}] [focus]`,
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const usage = runtime.ctx.session.getContextUsage();
			return usage ? `压缩：上下文已用 ${Math.round(usage.percent)}%` : "Compact：上下文不可用";
		},
		handle: handleCompact,
		handleTui: handleCompactTui,
	},
	{
		name: "shake",
		icon: "vibrate",
		description: "从上下文中丢弃重型内容（工具结果、大块）",
		acpDescription: "把大型内容从会话上下文中抖出",
		subcommands: subcommands({
			elide: "剥除工具结果 + 大块（默认）",
			images: "剥除图片块",
			thinking: "丢弃所有思考块",
		}),
		acpInputHint: "[elide|images|thinking]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const mode = parseShakeMode(command.args);
			if (typeof mode !== "string") return usage(mode.error, runtime);
			await runtime.output(formatShakeSummary(await runtime.session.shake(mode)));
		},
		handleTui: clearThen(async (ctx, command) => {
			const mode = parseShakeMode(command.args);
			if (typeof mode === "string") await ctx.handleShakeCommand(mode);
			else ctx.showWarning(mode.error);
		}),
	},
	{
		name: "handoff",
		icon: "handoff",
		description: "在后台用 handoff 摘要压缩（/compact handoff 的别名）",
		inlineHint: "[focus instructions]",
		allowArgs: true,
		handle: handleCompact,
		handleTui: handleCompactTui,
	},
	{
		name: "resume",
		icon: "history",
		description: "恢复另一个会话",
		inlineHint: "[session id|@claude|@codex|@agy]",
		allowArgs: true,
		handleTui: clearThen(async (ctx, command) => {
			const sessionArg = command.args.trim();
			if (sessionArg === "@claude" || sessionArg === "@codex" || sessionArg === "@agy") {
				ctx.showSessionSelector(sessionArg === "@claude" ? "claude" : sessionArg === "@codex" ? "codex" : "agy");
				return;
			}
			if (!sessionArg) {
				ctx.showSessionSelector();
				return;
			}
			const target = await resolveResumeTarget(
				sessionArg,
				ctx.sessionManager.getCwd(),
				ctx.sessionManager.getSessionDir(),
				{ allowGlobalFallback: true },
			);
			if (!target) {
				ctx.showError(`未找到会话「${sessionArg}」`);
				return;
			}
			try {
				await ctx.handleResumeSession(target.session.path, { continuation: target.continuation });
			} catch (error) {
				// The picker reports a failed switch itself; `/resume <id>` has no picker.
				ctx.showError(error instanceof Error ? error.message : String(error));
			}
		}),
	},
	{
		name: "pin",
		icon: "pin",
		description: "把会话置顶或取消置顶于恢复列表",
		inlineHint: "[session id]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const sessionId = await resolvePinTarget(command, runtime, "pin");
			if (typeof sessionId !== "string") return sessionId;
			const pinned = await toggleSessionPin(sessionId);
			await runtime.notifySessionPinChanged?.(sessionId, pinned);
			await runtime.output(pinned ? "会话已置顶到恢复列表顶部。" : "会话已取消置顶。");
		},
	},
	{
		name: "unpin",
		icon: "pin",
		description: "把会话从恢复列表顶部取消置顶",
		inlineHint: "[session id]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const sessionId = await resolvePinTarget(command, runtime, "unpin");
			if (typeof sessionId !== "string") return sessionId;
			const wasPinned = await unpinSession(sessionId);
			await runtime.notifySessionPinChanged?.(sessionId, false);
			await runtime.output(wasPinned ? "会话已取消置顶。" : "会话未被置顶。");
		},
	},
	{
		name: "btw",
		icon: "question",
		description: "问一个旁路问题，或浏览本会话的 BTW 历史",
		inlineHint: "[question]",
		allowArgs: true,
		handleTui: wholeDraftHandler((ctx, question, images) => ctx.handleBtwCommand(question, images)),
	},
	{
		name: "tan",
		icon: "rocket",
		description: "对旁支工作运行完整后台代理",
		inlineHint: "<work>",
		allowArgs: true,
		handleTui: wholeDraftHandler((ctx, work, images) => ctx.handleTanCommand(work, images)),
	},
	{
		name: "omfg",
		icon: "rule",
		description: "从抱怨锻造 TTSR 规则以阻止重复行为",
		inlineHint: "<complaint>",
		allowArgs: true,
		handleTui: textOnlyHandler((ctx, complaint) => ctx.handleOmfgCommand(complaint)),
	},
	{
		name: "cleanse",
		icon: "stethoscope",
		description: "用加权并行子代理检测并修复项目诊断",
		inlineHint: "[request] [--all]",
		allowArgs: true,
		handleTui: textOnlyHandler((ctx, args) => ctx.handleCleanseCommand(args)),
	},
	{
		name: "retry",
		icon: "redo",
		description: "重试上一轮失败的代理轮次",
		handle: async (_command, runtime) => {
			if (runtime.session.isStreaming) {
				return usage("等待当前响应完成或中止后再重试。", runtime);
			}
			if (!(await runtime.session.retry())) return usage("没有可重试的内容。", runtime);
			await runtime.output("正在重试上一轮失败的轮次。");
			// `retry()` only schedules the continuation as a post-prompt task. ACP's prompt
			// turn owns the event subscription, so it must stay open across the retried turn
			// or the whole turn is swallowed; RPC and TUI omit the hook (they stream through
			// their own subscription, and blocking their queue would strand an `abort`).
			await runtime.keepTurnOpenUntilIdle?.();
			// A real agent turn is now scheduled: RPC hosts must not treat this as local-only work.
			return commandConsumed({ agentInvoked: true });
		},
		// The viewed session, like Alt+R: a focused subagent retries its own failed turn.
		handleTui: thenClear(async ctx => {
			if (!(await ctx.viewSession.retry())) ctx.showStatus("没有可重试的内容");
		}),
	},
	{
		name: "debug",
		icon: "bug",
		description: "打开调试工具选择器",
		subcommands: DEBUG_TOOLS.map(tool => ({ name: tool.id, description: tool.detail })),
		allowArgs: true,
		// `/debug <tool>` runs that tool; bare `/debug` opens the menu.
		handleTui: thenClear((ctx, command) => {
			const tool = command.args.trim();
			return tool ? ctx.runDebugTool(tool) : ctx.showDebugSelector();
		}),
	},
	{
		name: "memory",
		icon: "memory",
		description: "检查并操作记忆维护",
		acpDescription: "管理记忆",
		acpInputHint: "<subcommand>",
		subcommands: subcommands({
			view: "显示当前记忆注入负载",
			stats: "显示记忆后端统计",
			diagnose: "运行记忆后端诊断",
			queue: "显示等待整合的待处理记忆增量",
			sync: "立即运行记忆整理",
			clear: "清除已持久化的记忆数据与产物",
			reset: "clear 的别名",
			enqueue: "将记忆整理维护入队",
			rebuild: "enqueue 的别名",
			"mm list": "列出当前存储库上的心智模型",
			"mm show": "显示一个心智模型（需 id）",
			"mm refresh": "全库刷新自动更新的模型，或按 id 刷新单个",
			"mm history": "对比某心智模型的变更历史",
			"mm seed": "创建缺失的内置心智模型",
			"mm delete": "从 bank 删除心智模型（需要 id）",
			"mm reload": "重新拉取缓存的 <mental_models> 块",
		}),
		allowArgs: true,
		handle: handleMemory,
		handleTui: clearThen((ctx, command) => ctx.handleMemoryCommand(command.text)),
	},
	{
		name: "rename",
		icon: "pencil",
		description: "重命名当前会话（省略标题则自动生成）",
		inlineHint: "[title]",
		allowArgs: true,
		handle: handleRename,
		handleTui: clearThen(async (ctx, command) => {
			const { session, sessionManager } = ctx;
			const sessionId = sessionManager.getSessionId();
			// `renameTitle` resolves undefined for a generated title an interrupt cancelled.
			const generation = session.renameTitle(command.args.trim());
			const titleRevision = sessionManager.titleRevision;
			const title = await generation;
			if (
				ctx.session !== session ||
				ctx.sessionManager !== sessionManager ||
				sessionManager.getSessionId() !== sessionId ||
				sessionManager.titleRevision !== titleRevision ||
				title === undefined
			)
				return;
			if (title) await ctx.handleRenameCommand(title);
			else ctx.showStatus("无法生成会话标题。请用 /rename <title> 设置。");
		}),
	},
	{
		name: "move",
		aliases: ["cd"],
		icon: "folderMove",
		description: "把当前会话移到另一个目录",
		acpDescription: "把当前会话移到另一个目录",
		inlineHint: "[<path>]",
		allowArgs: true,
		handle: async (command, runtime) => {
			if (!command.args) return usage("用法：/move <path>", runtime);
			const fromCwd = runtime.sessionManager.getCwd();
			const resolvedPath = resolveToCwd(command.args, runtime.cwd);
			const missing = await requireDirectory(resolvedPath, runtime);
			if (missing) return missing;
			// A turn still running would keep issuing tool calls against the directory
			// being left, so stop it first; the paused drain keeps its withdrawn
			// messages from restarting a turn in the old cwd while the move lands.
			if (runtime.session.isStreaming) {
				await runtime.session.withQueueDrainPaused(() => runtime.session.abort({ reason: USER_INTERRUPT_LABEL }));
			}
			const failure = await relocateHeadlessSession(runtime, resolvedPath);
			if (failure) return failure;
			const cwd = runtime.sessionManager.getCwd();
			// A move to the directory the session already ran in records no notice.
			if (cwd !== fromCwd) await announceSessionMove(runtime.session, { fromCwd, cwd });
			await runtime.output(`已移到 ${cwd}。`);
		},
		handleTui: relocateHandler((ctx, arg) => ctx.handleMoveCommand(arg)),
	},
	{
		name: "wt",
		aliases: ["worktree"],
		icon: "folderMove",
		description: "把本会话迁入新 worktree（工作树），含变更",
		acpDescription: "把本会话迁入新 worktree（工作树），含变更",
		inlineHint: "[<branch>]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const branch = command.args.trim() || defaultSessionWorktreeBranch();
			const sourceCwd = runtime.sessionManager.getCwd();
			// Creating the worktree and cleaning the source checkout rewrite the directory a
			// running turn works in, so stop it first; the paused drain keeps its withdrawn
			// messages from restarting a turn in the source checkout while the move lands.
			if (runtime.session.isStreaming) {
				await runtime.session.withQueueDrainPaused(() => runtime.session.abort({ reason: USER_INTERRUPT_LABEL }));
			}
			let worktree: SessionWorktree;
			try {
				worktree = await createSessionWorktree(sourceCwd, runtime.settings, branch, {
					session: runtime.sessionManager.getSessionId(),
				});
			} catch (err) {
				return usage(`Worktree 创建失败：${errorMessage(err)}`, runtime);
			}
			const failure = await relocateHeadlessSession(runtime, worktree.path);
			if (failure) return failure;
			const cwd = runtime.sessionManager.getCwd();
			if (cwd !== sourceCwd) await announceSessionMove(runtime.session, { fromCwd: sourceCwd, cwd });
			const cleanup = await cleanSourceCheckoutIfConfigured(sourceCwd, runtime.settings);
			if (cleanup.errorMessage !== undefined) {
				await runtime.output(
					`警告：工作树已创建，但清理源检出失败：${cleanup.errorMessage}`,
				);
			}
			await runtime.output(formatSessionWorktreeSummary(worktree, cleanup.cleaned));
			for (const warning of await runSessionWorktreeHook(worktree, runtime.session)) {
				// Cancelled while the hook ran: ACP has answered the prompt, and a late warning would land in the next turn.
				if (!runtime.signal?.aborted) await runtime.output(`警告：${warning}`);
			}
		},
		handleTui: relocateHandler((ctx, arg) => ctx.handleWorktreeCommand(arg)),
	},
	{
		name: "add-dir",
		icon: "folderPlus",
		description: "为本会话添加工作区目录（多根）",
		acpDescription: "为本会话添加工作区目录",
		inlineHint: "<path>",
		allowArgs: true,
		handle: workspaceDirectoryHandler("add"),
	},
	{
		name: "remove-dir",
		icon: "folderMinus",
		description: "从本会话移除工作区目录",
		acpDescription: "从本会话移除工作区目录",
		inlineHint: "<path>",
		allowArgs: true,
		handle: workspaceDirectoryHandler("remove"),
	},
	{
		name: "dirs",
		description: "列出本会话的工作区目录",
		acpDescription: "列出本会话的工作区目录",
		handle: async (_command, runtime) => {
			if (runtime.report) runtime.report("Workspace Directories", workspaceDirectoryLines(runtime).join("\n"));
			else await runtime.output(formatWorkspaceDirectories(runtime));
		},
	},
	{
		name: "exit",
		description: "退出应用",
		handleTui: shutdownHandlerTui,
	},
	{
		name: "restart",
		icon: "restart",
		description: "用相同的启动 flags 重启 omp，恢复本会话及其运行中的子代理",
		handleTui: clearThen(ctx => ctx.restart()),
	},
];
