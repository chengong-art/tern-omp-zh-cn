import { clearSubmittedText, refuseImages, restoreDetachedDraft } from "./helpers/draft";
import { markdownView, reportTextView } from "../modes/controllers/command-views";
import {
	emptyPerfReportText,
	PERF_REPORT_USAGE,
	parsePerfReportDays,
	perfSummaryLine,
	readPerfReport,
	renderPerfReportMarkdown,
} from "../perf/report";
import { cfgDevPerfSampling } from "../perf/settings";
import { PerfReportView } from "../ui/overlays/panels/perf-report";
import { nativeRendering } from "@oh-my-pi/pi-tui";
import { numberedChipLabel } from "../atoms/format";
import { isUnsafeSecretName } from "../secrets/detect";
import { normalizeSecretId } from "../secrets/id";
import { cfgSecretsEnabled, isSecretsPasteEnabled } from "../secrets/settings";
import {
	formatScheduledConfirmation,
	formatScheduledList,
	parseScheduleCommand,
	type PromptScheduler,
	resolveScheduleWhen,
} from "../session/scheduled-prompts";
import { getOAuthProviders } from "@oh-my-pi/pi-ai/oauth";
import { journalJudgmentUsage, resolveJudge, sharedJudgmentCache } from "../judgment";
import type { AgentSession } from "../session/agent-session";
import type { SessionOAuthAccountList } from "../session/agent-session-types";
import type { ResetUsageAccount } from "../modes/view-model/overlays/reset-usage-selector";
import {
	getChangelogPath,
	parseChangelog,
	parseChangelogView,
	renderChangelogEntries,
	selectChangelogEntries,
} from "../utils/changelog";
import { jobDisplayLabel } from "../async/job-label";
import { buildContextReportText } from "./helpers/context-report";
import { formatCoarseDuration } from "../modes/view-model/chrome/format";
import { shortenEmbeddedPaths } from "../utils/render-utils";
import { truncateToWidth } from "../utils/text-width";
import { buildJobTree, jobTreeGuide, jobTreeIndent } from "../modes/view-model/overlays/job-tree";
import { errorMessage, sanitizeText } from "@oh-my-pi/pi-utils";
import { handleMcpAcp } from "./helpers/mcp";
import { markdownFenceFor } from "@oh-my-pi/pi-utils/template";
import { openLocalFileInEditor } from "../modes/local-file-editor";
import { sessionModeRows } from "./helpers/session-modes";
import { commandConsumed, parseSubcommand, usage } from "./helpers/parse";
import {
	describeRedeemOutcome,
	formatResetUsageAccountLine,
	oneLine,
	resolveResetUsageTarget,
	toResetUsageAccounts,
} from "./helpers/reset-usage";
import { matchSessionPinAccounts, toSessionPinAccounts } from "./helpers/session-pin";
import { clearThen, subcommands, thenClear } from "./helpers/spec-handlers";
import { launchStatsDashboard, parseStatsDashboardArgs, type StatsDashboardArgs } from "./helpers/stats-dashboard";
import { handleTodoAcp } from "./helpers/todo";
import { buildUsageReportText } from "./helpers/usage-report";
import type { ParsedSlashCommand, SlashCommandRuntime, SlashCommandSpec, TuiSlashCommandRuntime } from "./types";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { StatsNotice } from "../ui/overlays/panels/stats-notice";

const SESSION_INPUT_HINT = "[info|delete|pin [account]|unpin]";
const SESSION_USAGE = `用法：/session ${SESSION_INPUT_HINT}`;
const SECRETS_USAGE =
	"用法：/secrets [list | add [name] | rm <name> | rm #<n>]。只在隐藏提示中输入值。";
const JOBS_USAGE = "用法：/jobs [full|kill <id>|kill all]";
const USAGE_USAGE = "用法：/usage [show|reset [provider/credential-id|provider/active]]";
const SCHEDULE_INPUT_HINT = "<2h30m|14:05|reset> <prompt>";
const SCHEDULE_USAGE = `用法：/schedule ${SCHEDULE_INPUT_HINT}、/schedule [list] 或 /schedule cancel <id>|all`;
/** Longest `/schedule reset` waits on a usage refresh before answering from what it already knows. */
const SCHEDULE_RESET_LOOKUP_MS = 10_000;

/** `/schedule cancel <id>|all`. */
function scheduleCancelReply(target: string, scheduler: PromptScheduler): string {
	if (target === "all") {
		const count = scheduler.cancelAll();
		return count === 0
			? "没有可取消的定时提示。"
			: `Cancelled ${count} scheduled prompt${count === 1 ? "" : "s"}.`;
	}
	const id = Number(target.replace(/^#/, ""));
	if (!target || !Number.isSafeInteger(id)) return "用法：/schedule cancel <id>|all";
	return scheduler.cancel(id)
		? `已取消定时提示 #${id}。`
		: `没有定时提示 #${id}；用 /schedule 列出它们。`;
}

/**
 * `/schedule`: list, cancel, or schedule the prompt written after the time. A prompt that
 * cannot be scheduled stays in the editor so a long draft is never lost to a typo in the time.
 */
async function handleScheduleTui(command: ParsedSlashCommand, runtime: TuiSlashCommandRuntime): Promise<void> {
	const { ctx } = runtime;
	const scheduler = ctx.session.scheduledPrompts;
	const parsed = parseScheduleCommand(command.args);
	if (parsed.kind === "list") {
		clearSubmittedText(runtime);
		const text = formatScheduledList(scheduler.prompts, Date.now());
		if (scheduler.prompts.length === 0) ctx.showStatus(text);
		else ctx.showCommandReport({ title: "Scheduled prompts", body: () => reportTextView(text) });
		return;
	}
	if (parsed.kind === "cancel") {
		clearSubmittedText(runtime);
		ctx.showStatus(scheduleCancelReply(parsed.target, scheduler));
		return;
	}
	if (refuseImages(command, runtime)) return;
	// Submitting already took the draft out of the editor; newer typing stays after it.
	const keepDraft = (message: string): void => {
		restoreDetachedDraft(ctx.composer, runtime.input?.richText ?? command.text);
		ctx.showWarning(message);
	};
	if (!parsed.text) {
		keepDraft(`把提示写在时间之后，同一行或后续行均可。${SCHEDULE_USAGE}`);
		return;
	}
	const when = await resolveScheduleWhen(parsed.when, Date.now(), () =>
		ctx.session.resolveRateLimitResetAt(AbortSignal.timeout(SCHEDULE_RESET_LOOKUP_MS)),
	);
	if ("message" in when) {
		keepDraft(when.message);
		return;
	}
	clearSubmittedText(runtime);
	const prompt = scheduler.add(parsed.text, when.dueAt);
	ctx.showStatus(formatScheduledConfirmation(prompt, Date.now()));
}

/** `/usage reset [target]`: list saved rate-limit resets, or spend the one `arg` names. */
async function usageResetReply(arg: string, session: AgentSession): Promise<string> {
	let accounts: ResetUsageAccount[];
	try {
		accounts = toResetUsageAccounts(await session.listResetCredits());
	} catch (error) {
		return `无法加载已存重置：${oneLine(errorMessage(error))}`;
	}
	if (accounts.length === 0) return "未找到服务商账号。用 /login 添加。";
	if (!arg.trim()) {
		return [
			"已存的限流重置：",
			...accounts.map(formatResetUsageAccountLine),
			"",
			"用 `/usage reset <provider>/<credential id>` 或 `/usage reset <provider>/active` 花费一个。",
		].join("\n");
	}
	const resolved = resolveResetUsageTarget(accounts, arg, "/usage reset");
	if ("error" in resolved) return resolved.error;
	const outcome = await session.redeemResetCredit(resolved.account.target);
	return oneLine(describeRedeemOutcome(outcome, resolved.account.label));
}

/**
 * `/jobs kill <id>|all`: cancel one running background job this session owns,
 * or every running one. Routes through the same owner-scoped
 * `AgentSession.cancelAsyncJob` the jobs sheet's `x`-to-cancel and
 * `proc://<id>/kill` use, so it can only touch jobs `/jobs` lists.
 */
function jobsKillReply(arg: string, session: AgentSession): string {
	const target = arg.trim();
	if (!target) return "用法：/jobs kill <id>|all";
	const snapshot = session.getAsyncJobSnapshot({ recentLimit: 0 });
	if (!snapshot) return "本会话不可用异步后台任务。";
	if (target === "all") {
		const cancelled = snapshot.running.filter(job => session.cancelAsyncJob(job.id)).length;
		return cancelled === 0
			? "没有可取消的运行中后台任务。"
			: `Cancelled ${cancelled} background job${cancelled === 1 ? "" : "s"}.`;
	}
	const safeTarget = truncateToWidth(sanitizeText(target).replace(/\s+/g, " ").trim(), 60);
	if (!snapshot.running.some(job => job.id === target)) return `没有 id 为 "${safeTarget}" 的运行中后台任务。`;
	return session.cancelAsyncJob(target)
		? `已取消后台任务 ${safeTarget}。`
		: `无法取消后台任务 ${safeTarget}。`;
}

/** `/session pin [account]`: list the current provider's stored OAuth accounts, or pin the one `arg` names. */
async function sessionPinReply(arg: string, session: AgentSession): Promise<string> {
	if (session.isStreaming) return "会话流式输出中无法固定账号。";
	let accountList: SessionOAuthAccountList | undefined;
	try {
		accountList = await session.listCurrentProviderOAuthAccounts();
	} catch (error) {
		return `无法加载服务商账户：${errorMessage(error)}`;
	}
	if (!accountList) return "固定服务商账户前请先选模型。";
	const { provider } = accountList;
	const providerName = getOAuthProviders().find(candidate => candidate.id === provider)?.name ?? provider;
	const accounts = toSessionPinAccounts(accountList.accounts);
	if (accounts.length === 0) {
		const source = session.modelRegistry.authStorage.keys.describe(provider, session.sessionId);
		return source
			? `没有 ${providerName} 的已存 OAuth 账号。当前认证来自 ${source}。`
			: `没有 ${providerName} 的已存 OAuth 账号。用 /login 添加。`;
	}
	const selector = arg.trim();
	if (!selector) {
		return [
			`OAuth accounts for ${providerName}:`,
			...accounts.map(account => `${account.position + 1}. ${account.label}${account.active ? " (active)" : ""}`),
			"",
			"用 `/session pin <number|email|account id>` 固定一个。",
		].join("\n");
	}
	const matches = matchSessionPinAccounts(accounts, selector);
	if (matches.length === 0) return `没有匹配 "${providerName}" 的 ${selector} 账户。`;
	if (matches.length > 1) {
		const listed = matches.map(account => `${account.position + 1}. ${account.label}`).join(", ");
		return `"${selector}" 匹配到多个 ${providerName} 账号：${listed}。请用账号序号。`;
	}
	const account = matches[0];
	if (!account || !session.pinCurrentProviderOAuthAccount(account.credentialId)) {
		return `${account?.label ?? selector} 已不可用于固定。`;
	}
	return `已把 ${account.label} 固定到本会话的 ${providerName}。`;
}

/** `/session unpin`: drop this session's pinned OAuth account so OMP picks the provider account again. */
async function sessionUnpinReply(session: AgentSession): Promise<string> {
	if (session.isStreaming) return "会话正在流式输出时无法取消固定账户。";
	let accountList: SessionOAuthAccountList | undefined;
	try {
		accountList = await session.listCurrentProviderOAuthAccounts();
	} catch (error) {
		return `无法加载服务商账户：${errorMessage(error)}`;
	}
	if (!accountList) return "取消固定服务商账户前请先选择模型。";
	const { provider } = accountList;
	const providerName = getOAuthProviders().find(candidate => candidate.id === provider)?.name ?? provider;
	const pinned = toSessionPinAccounts(accountList.accounts).find(account => account.active);
	if (!session.unpinCurrentProviderOAuthAccount()) return `本会话未固定任何 ${providerName} 账户。`;
	return pinned
		? `已取消固定 ${pinned.label}；${providerName} 账户选择恢复自动。`
		: `已取消固定 ${providerName} 账户；账户选择恢复自动。`;
}

/**
 * Start (or reuse) the stats dashboard for this session. The Frustration page
 * judges through this session's settings and registry; its cost lands on this
 * session's ledger.
 */
function launchSessionStatsDashboard(
	args: StatsDashboardArgs,
	owner: Pick<SlashCommandRuntime, "settings" | "session" | "sessionManager">,
) {
	const judge = resolveJudge({
		settings: owner.settings,
		registry: owner.session.modelRegistry,
		sessionModel: owner.session.model,
		sessionId: owner.session.sessionId,
		purpose: "stats_frustration",
		onUsage: journalJudgmentUsage(owner.sessionManager),
		telemetry: owner.session.agent.telemetry,
		cache: sharedJudgmentCache(),
	});
	return launchStatsDashboard(args, async () => judge);
}

/** `/jobs [full]` as plain text: one fenced block keeps the tree rails aligned. */
function renderJobsText(session: AgentSession, full: boolean): string {
	if (full) session.requestJobCaptions();
	const tree = session.getAsyncJobTree();
	if (!tree || (tree.running.length === 0 && tree.recent.length === 0)) {
		return "No background jobs running. (Background jobs run async tools — e.g. long-running bash, debug, or task subagents that would otherwise tie up a turn. They appear here while alive and briefly after (until their result is delivered; at most ~5 minutes).)";
	}
	const now = Date.now();
	const rows: string[] = [];
	for (const row of buildJobTree([...tree.running, ...tree.recent], tree.agents, tree.rootId)) {
		const guide = jobTreeGuide(row, currentTheme().symbols);
		if (row.kind === "agent") {
			rows.push(`${guide}${row.agent.id}`);
			continue;
		}
		const { job } = row;
		// A spawned subagent's task job takes the agent's id as its id and label: name it once.
		const agent = row.agent && row.agent.id !== job.id ? ` ${row.agent.id}` : "";
		rows.push(
			`${guide}[${job.id}] ${job.type} (${job.status}) — ${formatCoarseDuration((job.endTime ?? now) - job.startTime)}${agent}`,
		);
		// What the job is for leads; full mode follows it with what the command does and the whole command.
		const lines = full ? [job.intent, job.caption, job.command ?? job.label] : [jobDisplayLabel(job)];
		const indent = jobTreeIndent(row, currentTheme().symbols);
		for (const entry of lines) {
			if (!entry) continue;
			const text = shortenEmbeddedPaths(sanitizeText(entry));
			if (text === job.id) continue;
			for (const line of text.split("\n")) rows.push(`${indent}${line}`);
		}
	}
	// The fence outgrows any run inside a command.
	const body = rows.join("\n");
	const fence = markdownFenceFor(body);
	return ["后台任务", `Running: ${tree.running.length}`, "", `${fence}text`, body, fence].join("\n");
}

async function handleSecretsTui(command: ParsedSlashCommand, runtime: TuiSlashCommandRuntime): Promise<void> {
	const { ctx } = runtime;
	clearSubmittedText(runtime);
	const [action, name, extra] = command.args.trim().split(/\s+/, 3);
	if (
		extra !== undefined ||
		(action === "list" && name !== undefined) ||
		(action === "rm" && name === undefined) ||
		(action && action !== "list" && action !== "add" && action !== "rm")
	) {
		ctx.showWarning(SECRETS_USAGE);
		return;
	}

	try {
		if (!action || action === "list") {
			const store = await ctx.session.userSecretStore;
			const saved = store.listMeta().map(({ id }) => `  @s:${id}`);
			const lock = currentTheme().symbols.symbol("chip.secret");
			const ephemeral = (ctx.session.obfuscator?.getNamedSecrets() ?? [])
				.filter(entry => entry.ephemeral && entry.n !== undefined)
				.map(({ n }) => `  ${numberedChipLabel(lock, n)}`);
			const source = store.encrypted ? "OS keychain" : "agent.db（操作系统钥匙串不可用）";
			const text = [
				`Storage: ${source}`,
				"Saved secrets:",
				...(saved.length ? saved : ["  None"]),
				"仅本会话有效的密钥：",
				...(ephemeral.length ? ephemeral : ["  None"]),
			].join("\n");
			ctx.showCommandReport({ title: "Secrets", body: () => reportTextView(text) });
			return;
		}

		if (action === "rm") {
			// `#<n>` is how `list` and the prompt's chips show a session-only secret.
			const sessionOnly = /^#(\d+)$/.exec(name!);
			if (sessionOnly) {
				const n = Number(sessionOnly[1]);
				const obfuscator = ctx.session.obfuscator;
				const entry = obfuscator?.getNamedSecrets().find(secret => secret.ephemeral && secret.n === n);
				if (!obfuscator || !entry) {
					ctx.showWarning(`未找到仅会话密钥 #${n}。`);
					return;
				}
				obfuscator.removeNamedSecret(entry.id);
				ctx.invalidateSecretsAutocomplete();
				ctx.showStatus(`Removed ${numberedChipLabel(currentTheme().symbols.symbol("chip.secret"), n)}`);
				return;
			}
			const id = normalizeSecretId(name!);
			if (!id || isUnsafeSecretName(name!, "")) {
				ctx.showWarning("密钥名称无效或不安全。");
				return;
			}
			const store = await ctx.session.userSecretStore;
			if (!store.delete(id)) {
				ctx.showWarning("未找到已保存的密钥。");
				return;
			}
			ctx.session.obfuscator?.removeNamedSecret(id);
			ctx.invalidateSecretsAutocomplete();
			ctx.showStatus(`Removed @s:${id}`);
			return;
		}

		if (!isSecretsPasteEnabled(cfgSecretsEnabled.get(ctx.settings))) {
			ctx.showWarning("密钥保护已禁用。修改 secrets.enabled 以添加密钥。");
			return;
		}
		const rawName =
			name ??
			(await ctx.showHookInput("密钥名称", "例如 stripe-api-key", { secret: true }, { kind: "user" }));
		if (rawName === undefined) return;
		const id = normalizeSecretId(rawName);
		if (!id || isUnsafeSecretName(rawName, "")) {
			ctx.showWarning("密钥名称无效或不安全。");
			return;
		}
		const value = await ctx.showHookInput("Secret value", undefined, { secret: true }, { kind: "user" });
		if (value === undefined) return;
		if (!value) {
			ctx.showWarning("A secret value cannot be empty.");
			return;
		}
		if (id === normalizeSecretId(value) || isUnsafeSecretName(rawName, value)) {
			ctx.showWarning("该名称看起来像密钥值。请换个名称。");
			return;
		}
		const store = await ctx.session.userSecretStore;
		if (store.has(id) && store.get(id) !== value) {
			if (!(await ctx.showHookConfirm("Overwrite secret?", `替换 @s:${id} 的已保存值？`))) return;
		}
		store.set(id, value);
		ctx.invalidateSecretsAutocomplete();
		try {
			await ctx.session.registerNamedSecret(id, value);
		} catch {
			ctx.showWarning("密钥已保存，但无法在本会话中激活。");
			return;
		}
		if (!store.encrypted) ctx.showWarning("已保存在 agent.db（操作系统钥匙串不可用）。");
		ctx.showStatus(`Saved @s:${id}`);
	} catch {
		ctx.showWarning("无法访问已保存的密钥。");
	}
}

export const BUILTIN_SESSION_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "secrets",
		icon: "lock",
		description: "管理已保存与仅会话密钥（list、add、rm）",
		subcommands: subcommands({
			list: "列出已保存与仅会话密钥",
			add: "用隐藏输入保存密钥",
			rm: ["移除已保存密钥，或按编号移除仅会话密钥", "<name>|#<n>"],
		}),
		subcommandOptional: true,
		allowArgs: true,
		handleTui: handleSecretsTui,
	},
	{
		name: "schedule",
		icon: "history",
		description: "稍后发送提示：经过一段时长、指定时间，或速率限制重置时",
		subcommands: subcommands({
			list: "列出定时提示",
			cancel: ["取消定时提示", "<id>|all"],
		}),
		subcommandOptional: true,
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const count = runtime.ctx.session.scheduledPrompts.prompts.length;
			return count === 0 ? undefined : `Scheduled: ${count}`;
		},
		handleTui: handleScheduleTui,
	},
	{
		name: "todo",
		icon: "todo",
		description: "查看或修改智能体的 todo 列表",
		acpDescription: "管理 todo",
		acpInputHint: "<subcommand>",
		subcommands: subcommands({
			edit: "在 $EDITOR 中打开 todo（Markdown 往返）",
			copy: "把 todo 以 Markdown 复制到剪贴板",
			expand: "在 HUD 中显示每个阶段与任务",
			collapse: "恢复受限的 HUD 预览",
			export: ["把 todo 以 Markdown 写入文件（默认 TODO.md）", "[<path>]"],
			import: ["用 Markdown 文件替换 todo（默认 TODO.md）", "[<path>]"],
			append: ["追加任务；阶段按模糊匹配或自动创建", "[<phase>] <task...>"],
			start: ["把任务标为进行中（模糊匹配）", "<task>"],
			done: ["把任务/阶段/全部标为已完成（模糊匹配）", "[<task|phase>]"],
			drop: ["把任务/阶段/全部标为已放弃（模糊匹配）", "[<task|phase>]"],
			rm: ["移除任务/阶段/全部（模糊匹配）", "[<task|phase>]"],
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const tasks = runtime.ctx.todoPhases.flatMap(phase => phase.tasks);
			if (tasks.length === 0) return "Todo：无";
			const count = (status: string) => tasks.filter(task => task.status === status).length;
			const inProgress = count("in_progress");
			return `Todo：${count("pending") + inProgress} 项待办（${inProgress} 进行中，${count("completed")} 已完成）`;
		},
		handle: handleTodoAcp,
		handleTui: thenClear((ctx, command) => ctx.handleTodoCommand(command.args)),
	},
	{
		name: "session",
		icon: "session",
		description: "会话管理命令",
		acpDescription: "显示或配置当前会话",
		acpInputHint: SESSION_INPUT_HINT,
		subcommands: subcommands({
			info: "显示会话信息与统计",
			delete: "删除当前会话并返回选择器",
			pin: ["把一个已存 OAuth 账号固定到本会话的当前服务商", "[account]"],
			unpin: "取消固定当前服务商的账户，使其恢复自动选择",
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const { session, sessionManager } = runtime;
			const { verb, rest } = parseSubcommand(command.args);
			if (!verb || (verb === "info" && !rest)) {
				await runtime.output(
					[
						`会话：${session.sessionId}`,
						`Title: ${session.sessionName}`,
						`工作目录：${runtime.cwd}`,
						...sessionModeRows(session).map(([label, value]) => `${label}: ${value}`),
					].join("\n"),
				);
				return;
			}
			if (verb === "pin") {
				await runtime.output(await sessionPinReply(rest, session));
				return;
			}
			if (verb === "unpin" && !rest) {
				await runtime.output(await sessionUnpinReply(session));
				return;
			}
			if (verb !== "delete" || rest) return usage(SESSION_USAGE, runtime);
			if (session.isStreaming) return usage("流式输出中无法删除会话。", runtime);
			const sessionFile = sessionManager.getSessionFile();
			if (!sessionFile) return usage("没有可删除的会话文件（内存会话）。", runtime);
			// Detach the live agent before deleting its file; the next prompt must
			// belong to a fresh session with a valid header and no old history.
			// `drop` deletes the old file and keeps the successor lazy, so deleting
			// never leaves an empty session behind.
			try {
				if (!(await session.newSession({ drop: true }))) return usage("会话删除已取消。", runtime);
			} catch (err) {
				return usage(`启动新会话失败：${errorMessage(err)}`, runtime);
			}
			try {
				// `drop` only logs a failed delete; retry here to report it (ENOENT is success).
				await sessionManager.dropSession(sessionFile);
			} catch (err) {
				return usage(
					`已启动新会话 ${session.sessionId}，但删除 ${sessionFile}: ${errorMessage(err)}`,
					runtime,
				);
			}
			await runtime.output(
				`会话已删除：${sessionFile}。新会话：${session.sessionId} (${session.sessionFile}).`,
			);
		},
		handleTui: async (command, runtime) => {
			const { ctx } = runtime;
			const { verb, rest } = parseSubcommand(command.args);
			if (verb === "delete" && !rest) {
				clearSubmittedText(runtime);
				await ctx.handleSessionDeleteCommand();
				return;
			}
			if (verb === "pin" && rest) {
				ctx.showStatus(await sessionPinReply(rest, ctx.session));
				ctx.statusLine.refresh();
			} else if (verb === "pin") await ctx.showSessionPinSelector();
			else if (verb === "unpin" && !rest) {
				ctx.showStatus(await sessionUnpinReply(ctx.session));
				ctx.statusLine.refresh();
			} else if (!verb || (verb === "info" && !rest)) await ctx.handleSessionCommand();
			else ctx.showStatus(SESSION_USAGE);
			clearSubmittedText(runtime);
		},
	},
	{
		name: "jobs",
		icon: "jobs",
		description: "显示异步后台任务状态",
		acpDescription: "显示后台任务",
		acpInputHint: "[full|kill <id>|kill all]",
		subcommands: subcommands({
			full: "显示完整未截断的命令行",
			kill: ["取消运行中的后台任务", "<id>|all"],
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const snapshot = runtime.ctx.session.getAsyncJobSnapshot({ recentLimit: 5 });
			if (!snapshot || (snapshot.running.length === 0 && snapshot.recent.length === 0)) return "Jobs：无";
			return `后台任务：${snapshot.running.length} 个运行中，${snapshot.recent.length} 个最近`;
		},
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (verb === "kill") await runtime.output(jobsKillReply(rest, runtime.session));
			else if (rest || (verb && verb !== "full")) return usage(JOBS_USAGE, runtime);
			else await runtime.output(renderJobsText(runtime.session, verb === "full"));
		},
		handleTui: thenClear(async (ctx, command) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (verb === "kill") ctx.showStatus(jobsKillReply(rest, ctx.session));
			else if (rest || (verb && verb !== "full")) ctx.showStatus(JOBS_USAGE);
			else await ctx.handleJobsCommand({ full: verb === "full" });
		}),
	},
	{
		name: "usage",
		icon: "gauge",
		description: "显示服务商用量与限额",
		acpDescription: "显示词元用量",
		acpInputHint: "[show|reset [provider/credential-id|provider/active]]",
		subcommands: subcommands({
			show: "显示服务商用量与限额",
			reset: ["花费一个已存的服务商限流重置", "[provider/credential-id|provider/active]"],
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (!verb || (verb === "show" && !rest)) await runtime.output(await buildUsageReportText(runtime));
			else if (verb === "reset") await runtime.output(await usageResetReply(rest, runtime.session));
			else return usage(USAGE_USAGE, runtime);
		},
		handleTui: thenClear(async (ctx, command) => {
			const { verb, rest } = parseSubcommand(command.args);
			if (!verb || (verb === "show" && !rest)) await ctx.handleUsageCommand();
			else if (verb === "reset" && rest) ctx.showStatus(await usageResetReply(rest, ctx.session));
			else if (verb === "reset") await ctx.showResetUsageSelector();
			else ctx.showStatus(USAGE_USAGE);
		}),
	},
	{
		name: "stats",
		icon: "stats",
		description: "启动本地统计仪表板",
		inlineHint: "[--port <port>] [--host <host>]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const parsed = parseStatsDashboardArgs(command.args);
			if ("error" in parsed) return usage(parsed.error, runtime);
			await runtime.output("正在同步会话文件…");
			try {
				await runtime.output((await launchSessionStatsDashboard(parsed, runtime)).message);
			} catch (error) {
				await runtime.output(`统计面板失败：${errorMessage(error)}`);
				// Mark the failure like `usage()` does, for hosts that report a
				// failed builtin (print mode does not dispatch `/stats`).
				return commandConsumed({ failed: true });
			}
		},
		handleTui: async (command, runtime) => {
			const ctx = runtime.ctx;
			ctx.composer.setText("");
			const parsed = parseStatsDashboardArgs(command.args);
			if ("error" in parsed) {
				ctx.showStatus(parsed.error);
				return;
			}
			try {
				const result = await launchSessionStatsDashboard(parsed, ctx);
				ctx.presentCommandOutput(() => StatsNotice({ message: result.message, url: result.url }));
			} catch (error) {
				ctx.showError(`统计面板失败：${errorMessage(error)}`);
			}
		},
	},
	{
		name: "perf",
		icon: "gauge",
		description: "显示 CPU 采样报告：CPU 消耗最大的项与最严重的停顿",
		inlineHint: "[days]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const days = parsePerfReportDays(command.args);
			if (days === undefined) return usage(PERF_REPORT_USAGE, runtime);
			const report = await readPerfReport(days);
			await runtime.output(renderPerfReportMarkdown(report, cfgDevPerfSampling.get(runtime.settings)));
		},
		handleTui: thenClear(async (ctx, command) => {
			const days = parsePerfReportDays(command.args);
			if (days === undefined) {
				ctx.showStatus(PERF_REPORT_USAGE);
				return;
			}
			const report = await readPerfReport(days);
			if (!report) {
				ctx.showStatus(emptyPerfReportText(cfgDevPerfSampling.get(ctx.settings)));
				return;
			}
			const markdown = renderPerfReportMarkdown(report, true);
			ctx.showCommandReport({
				title: "CPU sampling",
				head: perfSummaryLine(report),
				body: () => () => (nativeRendering() ? PerfReportView({ report }) : markdownView(markdown)),
			});
		}),
	},
	{
		name: "changelog",
		icon: "news",
		description: "显示更新日志条目",
		acpDescription: "显示更新日志",
		acpInputHint: "[full|last [N]]",
		subcommands: subcommands({
			full: "显示完整更新日志",
			last: ["显示最近 N 个版本（默认 1）", "[N]"],
		}),
		allowArgs: true,
		handle: async (command, runtime) => {
			const view = parseChangelogView(command.args);
			if ("error" in view) return usage(view.error, runtime);
			const entries = selectChangelogEntries(await parseChangelog(getChangelogPath()), view);
			await runtime.output(
				entries.length === 0 ? "未找到更新日志条目。" : renderChangelogEntries(entries).markdown,
			);
		},
		handleTui: thenClear((ctx, command) => ctx.handleChangelogCommand(command.args)),
	},
	{
		name: "hotkeys",
		icon: "keyboard",
		description: "显示所有键盘快捷键",
		handleTui: thenClear(ctx => ctx.handleHotkeysCommand()),
	},
	{
		name: "tools",
		icon: "tools",
		description: "显示代理当前可见的工具",
		acpDescription: "显示可用工具",
		getTuiAutocompleteDescription: runtime => {
			const active = runtime.ctx.session.getActiveToolNames().length;
			const all = runtime.ctx.session.getAllToolNames().length;
			return all === 0 ? "工具：无可用" : `工具：${active} 个启用 / ${all} 个可用`;
		},
		handle: async (_command, runtime) => {
			const active = runtime.session.getActiveToolNames();
			const all = runtime.session.getAllToolNames();
			if (all.length === 0) {
				await runtime.output("没有可用工具。");
				return;
			}
			const lines = all.map(name => `${active.includes(name) ? "*" : "-"} ${name}`);
			for (const mounted of runtime.session.getToolCommandEntries()) lines.push(`~ ${mounted.name}`);
			await runtime.output(lines.join("\n"));
		},
		handleTui: thenClear(ctx => ctx.handleToolsCommand()),
	},
	{
		name: "context",
		icon: "context",
		description: "浏览上下文用量和详细内容",
		acpDescription: "显示上下文用量",
		getTuiAutocompleteDescription: runtime => {
			const usage = runtime.ctx.session.getContextUsage();
			if (!usage) return "上下文：不可用";
			return `上下文：${Math.round(usage.percent)}% (${usage.tokens.toLocaleString()}/${usage.contextWindow.toLocaleString()})`;
		},
		handle: async (_command, runtime) => {
			await runtime.output(await buildContextReportText(runtime));
		},
		handleTui: thenClear(ctx => ctx.handleContextCommand()),
	},
	{
		name: "extensions",
		aliases: ["status"],
		icon: "extension",
		description: "打开扩展控制中心仪表板",
		handleTui: thenClear(ctx => ctx.showExtensionsDashboard()),
	},
	{
		name: "agents",
		icon: "agents",
		description: "打开 agents 中心（每代理模型、prewalk 和 advisor）",
		handleTui: thenClear(ctx => ctx.showAgentsDashboard()),
	},
	{
		name: "git",
		icon: "branch",
		description: "打开 git UI（分屏 diff 查看器、暂存、提交编写器）",
		inlineHint: "[revision]",
		allowArgs: true,
		handleTui: thenClear((ctx, command) => ctx.showGitUi(command.args.trim() || undefined)),
	},
	{
		name: "local",
		icon: "pencil",
		description: "在 $EDITOR 中打开会话 local:// 文件（未给名字时用选择器）",
		inlineHint: "[name]",
		allowArgs: true,
		handleTui: clearThen((ctx, command) => openLocalFileInEditor(ctx, command.args)),
	},
	{
		name: "hub",
		aliases: ["subagents"],
		icon: "agents",
		description: "打开实时 Agent Hub（子代理，含已完成）",
		// A tray host shows the fleet over time on its Tape in place of the hub.
		handleTui: thenClear(ctx => {
			if (!ctx.openFleetTape()) ctx.showAgentHub({ initialSection: "activity" });
		}),
	},
	{
		name: "branch",
		aliases: ["rewind"],
		icon: "branch",
		description: "回退到之前的消息，把旧路径保留为分支",
		handleTui: clearThen(ctx => ctx.showUserMessageSelector()),
	},
	{
		name: "fork",
		icon: "branch",
		description: "分叉本会话，或在多路复用器窗格或窗口中打开",
		subcommands: subcommands({
			pane: "在新终端窗格中打开分叉",
			window: "在新多路复用器窗口中打开分叉",
			tab: "window 的别名",
		}),
		subcommandOptional: true,
		allowArgs: true,
		handleTui: clearThen(async (ctx, command) => {
			const args = command.args.trim().toLowerCase();
			if (!args) return ctx.handleForkCommand();
			const placement = args === "pane" ? "pane" : args === "window" || args === "tab" ? "window" : undefined;
			if (placement) await ctx.handleForkCommand(placement);
			else ctx.showError("用法：/fork [pane|window|tab]");
		}),
	},
	{
		name: "tree",
		icon: "tree",
		description: "浏览会话树（切换分支）",
		handleTui: clearThen(ctx => ctx.showTreeSelector()),
	},
	{
		name: "login",
		icon: "signIn",
		description: "用 OAuth 服务商登录",
		inlineHint: "[provider|redirect URL]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.oauthManualInput.hasPending()
				? `登录：等待 ${runtime.ctx.oauthManualInput.pendingProviderId ?? "OAuth"} 回调`
				: "登录：选择服务商",
		handleTui: thenClear((ctx, command) => {
			const manualInput = ctx.oauthManualInput;
			const args = command.args.trim();
			const provider = args ? getOAuthProviders().find(candidate => candidate.id === args) : undefined;
			if (args && !provider) {
				// Not a provider id: a pasted redirect URL for the pending login.
				if (manualInput.submit(args)) ctx.showStatus("已收到 OAuth 回调；正在完成登录…");
				else ctx.showWarning("没有等待手动回调的 OAuth 登录。");
				return;
			}
			if (manualInput.hasPending()) {
				const pending = manualInput.pendingProviderId;
				ctx.showWarning(
					`OAuth 登录已在进行中${pending ? ` for ${pending}` : ""}。用 /login <url> 粘贴重定向 URL。`,
				);
			} else if (provider) void ctx.showOAuthSelector("login", provider.id);
			else void ctx.showOAuthSelector("login");
		}),
	},
	{
		name: "logout",
		icon: "signOut",
		description: "从 OAuth 服务商登出",
		inlineHint: "[provider]",
		allowArgs: true,
		handleTui: thenClear((ctx, command) => {
			const providerId = command.args.trim();
			if (!providerId) void ctx.showOAuthSelector("logout");
			else if (getOAuthProviders().some(provider => provider.id === providerId)) {
				void ctx.showOAuthSelector("logout", providerId);
			} else ctx.showWarning(`未知的 OAuth 服务商：${providerId}`);
		}),
	},
	{
		name: "mcp",
		icon: "mcp",
		description: "管理 MCP 服务器（添加、列出、移除、测试）",
		acpDescription: "管理 MCP（模型上下文协议）服务器",
		inlineHint: "<subcommand>",
		subcommands: subcommands({
			add: ["添加新 MCP 服务器", "<name> [--scope project|user] [--url <url>] [-- <command...>]"],
			list: "列出所有已配置的 MCP 服务器",
			remove: ["移除 MCP 服务器", "<name> [--scope project|user]"],
			test: ["测试到服务器的连接", "<name>"],
			reauth: ["为服务器重新授权 OAuth", "<name>"],
			unauth: ["移除服务器的 OAuth 认证", "<name>"],
			enable: ["启用 MCP 服务器", "<name>"],
			disable: ["禁用 MCP 服务器", "<name>"],
			reconnect: ["重连指定的 MCP 服务器", "<name>"],
			reload: "强制重载 MCP 运行时工具",
			resources: "列出已连接服务器的可用资源",
			prompts: "列出已连接服务器的可用提示词",
			notifications: "显示通知功能与订阅",
			help: "显示帮助信息",
		}),
		allowArgs: true,
		handle: handleMcpAcp,
		handleTui: clearThen((ctx, command) => ctx.handleMCPCommand(command.text)),
	},
];
