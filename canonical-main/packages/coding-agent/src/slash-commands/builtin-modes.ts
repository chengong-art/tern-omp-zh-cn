import { clearSubmittedText, runWithDetachedDraft } from "./helpers/draft";
import { stripDraftPrefix } from "../modes/view-model/prompt/queue-input";
import * as path from "node:path";
import type { Api, Model } from "@oh-my-pi/pi-ai";
import { AgentBusyError } from "@oh-my-pi/pi-agent-core";
import { errorMessage, prompt } from "@oh-my-pi/pi-utils";
import {
	formatModelString,
	getModelMatchPreferences,
	type ResolveCliModelResult,
	resolveCliModel,
	splitCliModelSpeed,
} from "../config/model-resolver";
import { type ModelSpeed, modelSpeedError } from "../config/service-tier";
import type { Settings } from "../config/settings";
import {
	applyModelPreset,
	deleteModelPreset,
	findActiveModelPreset,
	formatModelPresetSwitch,
	getModelPresetNames,
	isCleanModelPresetSwitch,
	isValidModelPresetName,
	type ModelPresetSession,
	modelPresetSavedMessage,
	saveModelPreset,
} from "../config/model-presets";
import { describeLoopCondition } from "../modes/loop-condition";
import { describeLoopLimitRuntime } from "../modes/loop-limit";
import type { InteractiveModeContext } from "../modes/types";
import ratchetKickoffPrompt from "../prompts/ratchet-kickoff.md" with { type: "text" };
import type { AgentSession } from "../session/agent-session";
import { modelMentionSelector } from "../session/model-mention-syntax";
import type { SamplingParameter } from "../session/session-entries";
import { CLI_THINKING_LEVELS } from "../thinking/cli-levels";
import { getConfiguredThinkingLevelMetadata } from "../thinking/levels";
import { noThinkingMessage, resolveThinkingArgument } from "./helpers/effort";
import { parseSubcommand, usage } from "./helpers/parse";
import { handleSecurityCommand } from "./helpers/security";
import { replyHandlers, subcommands, thenClear, toggleTarget } from "./helpers/spec-handlers";
import type { SlashCommandResult, SlashCommandRuntime, SlashCommandSpec, TuiSlashCommandRuntime } from "./types";
import { cfgComputerEnabled, cfgRatchetEnabled } from "../tools/settings";
import { cfgPrewalkFrom, cfgPrewalkInto, cfgSkillful } from "../session/settings";
import { formatSlowModeResetClock } from "../session/anthropic-slow-mode";
import { cfgExtendedContext } from "../session/context-settings";
import { cfgGoalEnabled } from "../goals/settings";
import { cfgPlanEnabled } from "../plan-mode/settings";
import { formatKeyHint } from "../ui/keys/hints";

/**
 * Resolve a `/model` / `/switch` / `/prewalk` selector the way `omp bench` and
 * `--model` do: exact `provider/id`, fuzzy ids (`opus`), role aliases (`@smol`,
 * `smol`), and `:level` thinking suffixes. A leading `^` (the composer's model
 * mention completion) is accepted. Unqualified selectors prefer the session's
 * `--models` scope, else the authenticated set, before the full catalog.
 */
function resolveSessionModelSelector(
	selector: string,
	session: AgentSession,
	settings: Settings,
): ResolveCliModelResult {
	const scoped = session.scopedModels.map(entry => entry.model);
	return resolveCliModel({
		cliModel: modelMentionSelector(selector),
		modelRegistry: session.modelRegistry,
		availableModels: scoped.length > 0 ? scoped : undefined,
		settings,
		preferences: getModelMatchPreferences(settings),
	});
}

/** A `/model` or `/switch` selection: the resolved model plus its `:<speed>` suffix, if any. */
type ModelSwitch = ResolveCliModelResult & { speed?: ModelSpeed };

/** Resolve a `/model` / `/switch` selector, splitting a `:<speed>` suffix off it as `--model` does (`opus:high:fast`). */
function resolveModelSwitch(selector: string, session: AgentSession, settings: Settings): ModelSwitch {
	const { base, speed } = splitCliModelSpeed(modelMentionSelector(selector), session.modelRegistry.getAll());
	return { ...resolveSessionModelSelector(base, session, settings), speed };
}

/** TUI `/model <selector>` and `/switch <selector>`: a session-only switch, like a pick in either picker. */
async function switchModelTui(selector: string, ctx: InteractiveModeContext): Promise<void> {
	const { model, thinkingLevel, speed, warning } = resolveModelSwitch(selector, ctx.session, ctx.settings);
	if (!model) {
		ctx.showError(`未知模型：${selector}`);
		return;
	}
	const speedError = speed && modelSpeedError(model, speed);
	if (speedError) {
		ctx.showError(speedError);
		return;
	}
	if (warning) ctx.showStatus(warning);
	await ctx.switchSessionModel(model, thinkingLevel, speed);
}

type ResolvedModel = { model: Model<Api>; thinkingLevel: ResolveCliModelResult["thinkingLevel"] };

/** Resolve a `/prewalk` selector to a model with configured auth, or the reason it cannot be used. */
function resolveAuthedModel(selector: string, runtime: SlashCommandRuntime): ResolvedModel | string {
	const { model, thinkingLevel, error } = resolveSessionModelSelector(selector, runtime.session, runtime.settings);
	if (error || !model) return error ?? `未找到模型 "${selector}" not found`;
	if (!runtime.session.modelRegistry.hasConfiguredAuth(model)) return `没有 ${model.provider}/${model.id} 的 API key`;
	return { model, thinkingLevel };
}

async function outputCurrentModel(runtime: SlashCommandRuntime): Promise<void> {
	const model = runtime.session.model;
	await runtime.output(model ? `当前模型：${model.provider}/${model.id}` : "当前未选择模型。");
}

/** Apply a model change, report it, and notify the host; failures are reported as `<failure>: <error>`. */
async function changeModel(
	runtime: SlashCommandRuntime,
	failure: string,
	apply: () => Promise<string>,
): Promise<SlashCommandResult> {
	try {
		await runtime.output(await apply());
		await runtime.notifyTitleChanged?.();
		await runtime.notifyConfigChanged?.();
	} catch (err) {
		return usage(`${failure}: ${errorMessage(err)}`, runtime);
	}
}

function modelAutocompleteDescription(runtime: TuiSlashCommandRuntime): string {
	const model = runtime.ctx.viewSession.model;
	return model ? `模型：${model.provider}/${model.id}` : "模型：未选择";
}

/** TUI handler for a mode command that takes its whole draft as the mode's prompt. */
function draftModeHandler(
	run: (
		ctx: InteractiveModeContext,
		prompt: string | undefined,
		input: TuiSlashCommandRuntime["input"],
	) => Promise<boolean>,
): SlashCommandSpec["handleTui"] {
	return (command, runtime) =>
		runWithDetachedDraft(command, runtime, () => {
			const input = runtime.input;
			const richText = stripDraftPrefix(input?.richText, command.text.length - command.args.length);
			return run(runtime.ctx, command.args || undefined, input && { ...input, richText });
		});
}

/** Whether the session runs on the Ultrafast tier (`ultra`) or on Fast without Ultrafast, as `/fast` and `/ultrafast` report it. */
function speedTierEnabled(
	session: { isUltrafastModeEnabled(): boolean; isFastModeEnabled(): boolean },
	ultra: boolean,
): boolean {
	return ultra ? session.isUltrafastModeEnabled() : !session.isUltrafastModeEnabled() && session.isFastModeEnabled();
}

/** Fast and Ultrafast toggle their own tier; the legacy `/fast ultra` always enables Ultrafast. */
function speedToggle(name: "fast" | "ultrafast", description: string): SlashCommandSpec {
	return {
		name,
		icon: name === "ultrafast" ? "rocket" : "fast",
		description,
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const ultra = name === "ultrafast";
			return `${ultra ? "Ultrafast" : "Fast"}: ${speedTierEnabled(runtime.ctx.session, ultra) ? "on" : "off"}`;
		},
		...replyHandlers(`用法：/${name} [on|off]
用 /session info 查看状态。`, (args, session) => {
			const arg = args.toLowerCase();
			const legacyUltra = name === "fast" && arg === "ultra";
			const ultra = name === "ultrafast" || legacyUltra;
			const label = ultra ? "Ultrafast" : "Fast";
			const ultrafastEnabled = session.isUltrafastModeEnabled();
			const enabled = speedTierEnabled(session, ultra);
			const enable = toggleTarget(legacyUltra ? "on" : arg, enabled);
			if (enable === undefined) return undefined;
			const applied = ultra
				? (!enable && !ultrafastEnabled) || session.setUltrafastMode(enable)
				: session.setFastMode(enable);
			if (!applied) return `当前模型不支持 ${label} 模式。`;
			return `${label} mode ${enable ? "enabled" : "disabled"}.`;
		}),
	};
}

/**
 * `/slow [on|off]` for the active model: the `flex` service tier on
 * OpenAI/Google, subscription low priority (`providers.anthropic.slowMode`
 * `auto`/`off`) on Anthropic. Bare invocation toggles.
 */
function runSlowCommand(args: string, session: AgentSession): string | undefined {
	const enable = toggleTarget(args.toLowerCase(), session.isSlowModeEnabled());
	if (enable === undefined) return undefined;
	const anthropic = session.model?.provider === "anthropic";
	if (!session.setSlowMode(enable)) {
		return "当前模型没有 slow 模式：/slow 在 OpenAI/Google 模型上用 flex 层，在 Anthropic 订阅上用低优先级。";
	}
	if (!session.isSlowModeEnabled()) {
		return anthropic
			? "Slow 模式关闭：在你的 Claude 用量限额处，请求可能获得短的收尾额度，然后等待限额重置。"
			: "Slow 模式关闭。";
	}
	if (!anthropic) return "Slow 模式开启：请求使用 flex 层（更低成本，更高延迟）。";
	const resetsAtSec = session.getAnthropicSlowModeLane()?.activeResetsAtSec();
	return resetsAtSec !== undefined
		? `慢速模式已开启：将以低优先级继续，直到你的限额在 ${formatSlowModeResetClock(resetsAtSec)} 重置。每周限额仍然生效，等待空闲容量时响应可能会暂停。`
		: "Slow 模式开启：当你的 Claude 订阅达到会话限额且 Anthropic 提供低优先级时，请求在任何收尾额度后切换到它。";
}

/** Tools the ratchet loop needs: the eval kernel hosts `ratchet()`, `task` runs its analyzer. */
const RATCHET_REQUIRED_TOOLS = ["eval", "task"] as const;

/**
 * Arm `/ratchet`: enable the ratchet prelude for this session (override, never persisted) and
 * render the kickoff prompt carrying the user's request as data.
 */
function prepareRatchet(session: AgentSession, request: string): { kickoff: string } | { error: string } {
	const tools = session.getEnabledToolNames();
	const missing = RATCHET_REQUIRED_TOOLS.filter(tool => !tools.includes(tool));
	if (missing.length > 0) return { error: `/ratchet 需要 ${missing.join(" and ")} 工具处于激活状态。` };
	const previous = cfgRatchetEnabled.get(session.settings);
	if (!previous) cfgRatchetEnabled.override(session.settings, true);
	if (!session.getEvalPreludes().some(definition => definition.name === "ratchet")) {
		if (!previous) cfgRatchetEnabled.override(session.settings, previous);
		return { error: "本会话不可用 ratchet eval 前导。" };
	}
	return { kickoff: prompt.render(ratchetKickoffPrompt, { request: request.trim() || undefined, tools }).trim() };
}

function shortDetail(value: string, limit = 48): string {
	const singleLine = value.replace(/\s+/g, " ").trim();
	return singleLine.length <= limit ? singleLine : `${singleLine.slice(0, limit - 1)}…`;
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const SAMPLING_PARAMETERS = [
	{
		name: "temperature",
		key: "temperature",
		description: "一个有限的非负数",
		accepts: value => Number.isFinite(value) && value >= 0,
	},
	{ name: "top_p", key: "topP", description: "0 到 1 之间的数字", accepts: value => value >= 0 && value <= 1 },
	{
		name: "top_k",
		key: "topK",
		description: "非负整数",
		accepts: value => Number.isSafeInteger(value) && value >= 0,
	},
] satisfies ReadonlyArray<{
	name: string;
	key: SamplingParameter;
	description: string;
	accepts: (value: number) => boolean;
}>;

export const BUILTIN_MODE_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "security",
		icon: "shield",
		description: "规划、运行、检查、导入并对比 OMP 原生安全扫描",
		allowArgs: true,
		acpInputHint: "<plan|scan|status|cancel|scans|show|import|export|validate|compare|disposition>",
		subcommands: subcommands({
			plan: "创建不可变的安全扫描计划",
			scan: "启动已规划或新规划的原生扫描",
			status: "显示原生扫描操作状态",
			cancel: "取消运行中的原生扫描",
			scans: "列出已存的项目安全扫描",
			show: "渲染扫描或 security:// 资源",
			import: "导入 SARIF 或 Codex Security 包",
			export: "导出规范包、SARIF 或报告",
			validate: "用 OMP 原生工具验证一条发现",
			compare: "对比两次扫描间发现的谱系",
			disposition: "为发现设置处置结论并附理由",
		}),
		handle: handleSecurityCommand,
	},
	{
		name: "settings",
		icon: "settings",
		description: "打开设置菜单",
		handleTui: thenClear(ctx => ctx.showSettingsSelector()),
	},
	{
		name: "setup",
		aliases: ["providers"],
		icon: "gear",
		description: "打开服务商设置",
		allowArgs: true,
		subcommands: subcommands({
			providers: "配置登录与网络搜索服务商",
		}),
		handleTui: thenClear(async (ctx, command) => {
			const args = command.args.trim().toLowerCase();
			if (args === "" || args === "providers") await ctx.showProviderSetup();
			else ctx.showWarning(`用法：/${command.name} [providers]`);
		}),
	},
	{
		name: "plan",
		icon: "plan",
		description: "切换计划模式（智能体先规划再执行）",
		inlineHint: "[prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!cfgPlanEnabled.get(runtime.ctx.settings)) return "计划模式：已在设置中禁用";
			if (runtime.ctx.planModeEnabled) {
				const planFile = runtime.ctx.planModePlanFilePath;
				return `Plan: on${planFile ? ` (${path.basename(planFile)})` : ""}`;
			}
			if (runtime.ctx.goalModeEnabled) return "计划模式：被目标模式阻止";
			return "计划模式：关闭";
		},
		handleTui: draftModeHandler((ctx, prompt, input) => ctx.handlePlanModeCommand(prompt, input)),
	},
	{
		name: "plan-review",
		icon: "plan",
		description: "重新打开最新计划的评审（仅计划模式）",
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.planModeEnabled ? "计划评审：可用" : "计划评审：计划模式未激活",
		handleTui: thenClear(ctx => ctx.openPlanReview()),
	},
	{
		name: "vibe",
		icon: "wave",
		description: "切换 vibe 模式（直连持久化 fast/good 工作会话；只读工具集）",
		inlineHint: "[prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (runtime.ctx.vibeModeEnabled) return "Vibe：开启";
			if (runtime.ctx.planModeEnabled) return "Vibe：被计划模式阻止";
			if (runtime.ctx.goalModeEnabled) return "Vibe：被目标模式阻止";
			return "Vibe：关闭";
		},
		handleTui: draftModeHandler((ctx, prompt, input) => ctx.handleVibeModeCommand(prompt, input)),
	},
	{
		name: "goal",
		icon: "goal",
		description: "切换目标模式（本会话持久自主目标）",
		subcommands: subcommands({
			set: ["设置或替换目标", "<objective>"],
			show: "显示当前目标详情",
			pause: "暂停当前目标",
			resume: "恢复已暂停的目标",
			drop: "放弃当前目标",
			budget: ["调整词元预算", "<N|off>"],
		}),
		inlineHint: "[objective]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!cfgGoalEnabled.get(runtime.ctx.settings)) return "Goal：设置中已禁用";
			if (runtime.ctx.planModeEnabled) return "Goal：被计划模式阻止";
			const state = runtime.ctx.session.getGoalModeState();
			return state ? `Goal: ${state.goal.status} (${shortDetail(state.goal.objective)})` : "Goal：关";
		},
		handleTui: draftModeHandler((ctx, prompt, input) => ctx.handleGoalModeCommand(prompt, input)),
	},
	{
		name: "guided-goal",
		icon: "compass",
		description: "让代理在聊天中采访你，然后设置目标模式",
		inlineHint: "[粗略目标]",
		allowArgs: true,
		handleTui: draftModeHandler((ctx, prompt, input) => ctx.handleGuidedGoalCommand(prompt, input)),
	},
	{
		name: "loop",
		icon: "loop",
		get description() {
			return `切换循环模式。启用后，你发送的下一个提示会在每次产出后重新提交。用次数/时长限制它，或用 \`--until '<cmd>'\` / \`--while '<cmd>'\` 设闸——命令的退出状态决定是否运行下一次迭代。${formatKeyHint("escape")} 会暂停进行中的循环。循环运行时，输入的消息会引导它一次；/loop <prompt> 替换其提示，裸 /loop 则将其禁用。`;
		},
		inlineHint: "[count|duration] [--while|--until '<cmd>'] [prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			if (!runtime.ctx.loopModeEnabled) return "Loop：关";
			if (runtime.ctx.loopModePaused) return "Loop：已暂停";
			const bounds = [
				runtime.ctx.loopLimit ? describeLoopLimitRuntime(runtime.ctx.loopLimit) : undefined,
				runtime.ctx.loopCondition ? describeLoopCondition(runtime.ctx.loopCondition) : undefined,
			].filter((part): part is string => part !== undefined);
			if (bounds.length > 0) return `Loop：开（${bounds.join(", ")}）`;
			if (runtime.ctx.loopPrompt) return "Loop：开（重复提示词）";
			return "Loop：开（等待下一条提示词）";
		},
		handleTui: async (command, runtime) => {
			const prompt = await runtime.ctx.handleLoopCommand(command.args);
			clearSubmittedText(runtime);
			// Surface any inline prompt so the dispatcher returns it and the normal
			// submit flow runs the first loop iteration (recording it as the loop prompt).
			if (prompt) return { prompt };
		},
	},
	{
		name: "queue",
		icon: "inbox",
		description: "排队一条消息在代理让出后发送",
		inlineHint: "<message>",
		allowArgs: true,
		handleTui: async (command, runtime) => {
			await runtime.ctx.handleQueueCommand(
				command.args,
				runtime.draftDetached ? { ...runtime.input, text: command.text } : undefined,
			);
		},
	},
	{
		name: "model",
		aliases: ["models"],
		icon: "model",
		description: "为本会话切换模型",
		acpDescription: "显示当前模型选择",
		inlineHint: "[model]",
		allowArgs: true,
		modelArgument: true,
		getTuiAutocompleteDescription: modelAutocompleteDescription,
		handle: async (command, runtime) => {
			if (!command.args) {
				await outputCurrentModel(runtime);
				return;
			}
			const selector = command.args.trim();
			const { model: match, thinkingLevel, speed } = resolveModelSwitch(selector, runtime.session, runtime.settings);
			if (!match) {
				return usage(
					`未知模型：${selector}。用 ACP \`session/setModel\` 做选择器驱动的选择，或用 /model 列出可用模型。`,
					runtime,
				);
			}
			const speedError = speed && modelSpeedError(match, speed);
			if (speedError) return usage(speedError, runtime);
			return changeModel(runtime, "设置模型失败", async () => {
				await runtime.session.setModel(match);
				if (thinkingLevel !== undefined) runtime.session.setThinkingLevel(thinkingLevel);
				if (speed) runtime.session.setModelSpeed(speed);
				return `模型已设为 ${match.provider}/${match.id}。`;
			});
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const selector = command.args.trim();
			if (selector) await switchModelTui(selector, runtime.ctx);
			else runtime.ctx.showModelSelector();
		},
	},
	{
		name: "switch",
		icon: "swap",
		get description() {
			return `为本会话切换模型（同 ${formatKeyHint("alt+p")}）；接受模糊 id、provider/id、@role、:level、:speed`;
		},
		acpDescription: "仅切换本会话的模型",
		acpInputHint: "[model]",
		inlineHint: "[model]",
		allowArgs: true,
		modelArgument: true,
		getTuiAutocompleteDescription: modelAutocompleteDescription,
		handle: async (command, runtime) => {
			const selector = command.args.trim();
			if (!selector) {
				await outputCurrentModel(runtime);
				return;
			}
			const { model, thinkingLevel, speed } = resolveModelSwitch(selector, runtime.session, runtime.settings);
			if (!model) return usage(`未知模型：${selector}`, runtime);
			const speedError = speed && modelSpeedError(model, speed);
			if (speedError) return usage(speedError, runtime);
			return changeModel(runtime, "切换模型失败", async () => {
				await runtime.session.setModelTemporary(model, thinkingLevel);
				if (speed) runtime.session.setModelSpeed(speed);
				return `仅会话模型：${formatModelString(model)}。`;
			});
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const selector = command.args.trim();
			if (selector) await switchModelTui(selector, runtime.ctx);
			else runtime.ctx.showModelSelector({ temporaryOnly: true });
		},
	},
	speedToggle("fast", "切换快速服务（优先档）"),
	speedToggle("ultrafast", "在支持的 OpenAI 系列模型上切换 Ultrafast 服务"),
	{
		name: "slow",
		icon: "fast",
		description:
			"切换 slow 模式：OpenAI/Google 上为 flex 层；Anthropic 上为达到 Claude 会话限额后的低优先级",
		allowArgs: true,
		...replyHandlers("用法：/slow [on|off]\n用 /session info 查看状态。", runSlowCommand),
	},
	{
		name: "skillful",
		icon: "compass",
		description: "切换在系统提示词中列出可用 skills（仅本会话）",
		acpDescription: "切换技能列表显示",
		acpInputHint: "[on|off|status]",
		subcommands: subcommands({
			on: "为本会话在提示词中列出 skills",
			off: "本会话省略 skills 列表",
			status: "显示 skill 列表状态",
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			`Skill 列表：${cfgSkillful.get(runtime.ctx.session.settings) ? "on" : "off"}`,
		...replyHandlers("用法：/skillful [on|off|status]", async (args, session, _settings, tui) => {
			const arg = args.trim().toLowerCase();
			if (arg === "status") {
				const state = cfgSkillful.get(session.settings) ? "on" : "off";
				return `Skill listing: ${state}${tui ? "." : "（本会话覆盖；默认来自 skillful 设置）。"}`;
			}
			let enabled: boolean;
			if (arg === "on" || arg === "off") enabled = await session.setSkillful(arg === "on");
			else if (!arg || arg === "toggle") enabled = await session.toggleSkillful();
			else return undefined;
			return `本会话的技能清单 ${enabled ? "enabled" : "disabled"}。`;
		}),
	},
	{
		name: "extended-context",
		icon: "expand",
		description: "切换扩展上下文窗口",
		acpDescription: "切换扩展上下文",
		acpInputHint: "[on|off|status]",
		subcommands: subcommands({
			on: "启用更大上下文窗口",
			off: "使用默认或标准定价的上下文窗口",
			status: "显示扩展上下文状态",
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime =>
			`扩展上下文：${cfgExtendedContext.get(runtime.ctx.settings) ? "on" : "off"}`,
		...replyHandlers("用法：/extended-context [on|off|status]", (args, _session, settings) => {
			const arg = args.trim().toLowerCase();
			const current = cfgExtendedContext.get(settings);
			if (arg === "status") return `扩展上下文为 ${current ? "on" : "off"}。`;
			const enabled = toggleTarget(arg === "toggle" ? "" : arg, current);
			if (enabled === undefined) return undefined;
			cfgExtendedContext.set(settings, enabled);
			return `扩展上下文 ${enabled ? "enabled" : "disabled"}。`;
		}),
	},
	{
		name: "computer",
		icon: "computer",
		description: "为本会话切换计算机使用",
		allowArgs: true,
		// Session-scoped override, never persisted; the session's setting listener reconciles
		// the prompt without a mid-session cache-busting rebuild.
		handle: replyHandlers("用法：/computer [on|off]\n用 /session info 查看状态。", (args, session) => {
			const previous = cfgComputerEnabled.get(session.settings);
			const enable = toggleTarget(args.toLowerCase(), previous);
			if (enable === undefined) return undefined;
			cfgComputerEnabled.override(session.settings, enable);
			if (enable && !session.getEvalPreludes().some(definition => definition.name === "computer")) {
				cfgComputerEnabled.override(session.settings, previous);
				return "本会话不可用电脑操作功能。";
			}
			return `本会话的计算机使用已${enable ? "enabled" : "disabled"}。`;
		}).handle,
	},
	{
		name: "ratchet",
		icon: "loop",
		description: "为 LLM 流程构建（或复用）eval，然后无人值守地 hillclimb",
		inlineHint: "[流程与目标]",
		allowArgs: true,
		handle: (command, runtime) => {
			const armed = prepareRatchet(runtime.session, command.args);
			if ("error" in armed) return usage(armed.error, runtime);
			return { prompt: armed.kickoff };
		},
		handleTui: async (command, runtime) => {
			const { session } = runtime.ctx;
			const armed = prepareRatchet(session, command.args);
			clearSubmittedText(runtime);
			if ("error" in armed) {
				runtime.ctx.showWarning(armed.error);
				return;
			}
			// Same delivery as /guided-goal: the kickoff is a hidden developer message queued behind
			// any in-flight run; the agent's batched `ask` is the first thing the user sees.
			const images = runtime.input?.images?.length ? runtime.input.images : undefined;
			if (session.isStreaming) {
				await session.followUp(armed.kickoff, images, { synthetic: true });
				return;
			}
			try {
				await session.prompt(armed.kickoff, images ? { synthetic: true, images } : { synthetic: true });
			} catch (error) {
				if (!(error instanceof AgentBusyError)) throw error;
				await session.followUp(armed.kickoff, images, { synthetic: true });
			}
		},
	},
	{
		name: "prewalk",
		icon: "prewalk",
		description: "武装、重启或取消一次性模型交接",
		allowArgs: true,
		acpDescription: "启动、重启或取消预遍历",
		acpInputHint: "[into] | restart [from] [into] | off",
		subcommands: subcommands({
			restart: [
				"回到规划模型并重新武装交接（默认 prewalk.from → prewalk.into）",
				"[from] [into]",
			],
			off: "取消本会话的交接而不改变活动模型",
		}),
		handle: async (command, runtime) => {
			const [verb, ...rest] = command.args.trim().split(/\s+/).filter(Boolean);
			const keyword = verb?.toLowerCase();
			const restart = keyword === "restart";
			const off = keyword === "off";
			const args = restart || off ? rest : verb ? [verb, ...rest] : [];
			if (args.length > (restart ? 2 : off ? 0 : 1)) {
				return usage("用法：/prewalk [into] | restart [from] [into] | off", runtime);
			}
			const { session } = runtime;
			if (off) {
				const armed = session.getPrewalkState() !== undefined;
				session.disarmPrewalk();
				await runtime.output(
					armed
						? "Prewalk 关：已取消本会话待处理的交接；保持活动模型。"
						: "本会话 Prewalk 已关闭；保持活动模型。",
				);
				return;
			}
			const into = (restart ? args[1] : args[0]) ?? cfgPrewalkInto.get(runtime.settings);
			const target = resolveAuthedModel(into, runtime);
			if (typeof target === "string") return usage(target, runtime);
			if (!restart) {
				if (session.armPrewalk(target.model, target.thinkingLevel)) {
					await runtime.output(
						`Prewalk 已开启：下次编辑/写入时切换到 ${target.model.provider}/${target.model.id}（受待办清单门控）。`,
					);
				}
				return;
			}
			const from = args[0] ?? cfgPrewalkFrom.get(runtime.settings);
			const source = resolveAuthedModel(from, runtime);
			if (typeof source === "string") return usage(source, runtime);
			const result = await session.restartPrewalk(
				source.model,
				source.thinkingLevel,
				target.model,
				target.thinkingLevel,
			);
			if (result === "rejected") return;
			const sourceLabel = `${from} (${source.model.provider}/${source.model.id})`;
			const targetLabel = `${into} (${target.model.provider}/${target.model.id})`;
			await runtime.output(
				result === "armed"
					? `Prewalk 已重启：用 ${sourceLabel} 做规划，下次编辑/写入时切换到 ${targetLabel}（受待办清单门控）。`
					: `Prewalk 已重置：使用 ${sourceLabel}；${into} 解析为同一模型与思考级别，因此未装配交接。`,
			);
		},
	},
	{
		name: "modelpreset",
		icon: "model",
		description: "保存并切换模型预设（角色模型 + 思考等级）",
		acpDescription: "管理模型预设",
		acpInputHint: "[list|save|switch|delete] [name]",
		inlineHint: "[save|switch|delete|list] [name]",
		subcommands: subcommands({
			list: "列出已保存的预设",
			save: ["保存当前角色模型和思考等级", "<name>"],
			switch: ["应用已保存的预设", "<name>"],
			delete: ["删除已保存的预设", "<name>"],
		}),
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const count = getModelPresetNames(runtime.ctx.settings).length;
			return count > 0 ? `预设：已保存 ${count} 个` : "预设：无已保存";
		},
		handle: async (command, runtime) => {
			const outcome = await runPresetsCommand(command.args, runtime.settings, runtime.session);
			if (outcome.usage) return usage(outcome.message, runtime);
			await runtime.output(outcome.message);
			if (outcome.switched) await runtime.notifyTitleChanged?.();
			if (outcome.changedConfig) await runtime.notifyConfigChanged?.();
		},
		handleTui: async (command, runtime) => {
			clearSubmittedText(runtime);
			const { ctx } = runtime;
			let args = command.args;
			if (!args.trim()) {
				const names = getModelPresetNames(ctx.settings);
				if (names.length === 0) {
					ctx.showStatus(NO_PRESETS_MESSAGE);
					return;
				}
				const active = findActiveModelPreset(ctx.settings);
				// Opens on the preset in use; typing filters, as in the other pickers.
				const picked = await ctx.showHookSelector(
					"切换到模型预设",
					names,
					{
						initialIndex: active === undefined ? undefined : Math.max(0, names.indexOf(active)),
						searchable: true,
					},
					{ kind: "user" },
				);
				if (picked === undefined) return;
				args = `switch ${picked}`;
			}
			const outcome = await runPresetsCommand(args, ctx.settings, ctx.session);
			if (outcome.switched) {
				ctx.statusLine.refresh();
				ctx.updateEditorBorderColor();
			}
			if (outcome.failed || outcome.usage) ctx.showWarning(outcome.message);
			else ctx.showStatus(outcome.message);
		},
	},
	{
		name: "sampling",
		icon: "gauge",
		description: "查看或设置本会话的采样覆盖项（各服务商支持程度不同）",
		inlineHint: "[parameter] [value|default]",
		allowArgs: true,
		subcommandOptional: true,
		subcommands: SAMPLING_PARAMETERS.map(({ name, description }) => ({
			name,
			description,
			usage: "[value|default]",
		})),
		handle: async (command, runtime) => {
			const { verb, rest } = parseSubcommand(command.args);
			const { session } = runtime;
			if (!verb) {
				await runtime.output(
					SAMPLING_PARAMETERS.map(({ name, key }) => formatSamplingParameter(name, session.agent[key])).join(", "),
				);
				return;
			}
			const parameter = SAMPLING_PARAMETERS.find(({ name }) => name === verb);
			if (!parameter) return usage("用法：/sampling [temperature|top_p|top_k] [value|default]", runtime);

			if (rest) {
				if (rest.toLowerCase() === "default") {
					await session.setSamplingOverride(parameter.key, undefined);
				} else {
					const value = Number(rest);
					if (!DECIMAL.test(rest) || !parameter.accepts(value)) {
						return usage(`${parameter.name} 需要 ${parameter.description} 或 default。`, runtime);
					}
					await session.setSamplingOverride(parameter.key, value);
				}
			}
			await runtime.output(formatSamplingParameter(parameter.name, session.agent[parameter.key]));
		},
	},
	{
		name: "effort",
		icon: "gauge",
		get description() {
			return `设置本会话的推理投入（思考级别、智能程度）；${formatKeyHint("shift+tab")} 循环切换级别`;
		},
		acpDescription: "设置或显示推理强度（思考级别、智能程度）",
		acpInputHint: "[level]",
		inlineHint: "[level]",
		allowArgs: true,
		subcommands: CLI_THINKING_LEVELS.map(level => ({
			name: level,
			description: getConfiguredThinkingLevelMetadata(level).description,
		})),
		getTuiAutocompleteDescription: runtime =>
			`Thinking: ${runtime.ctx.viewSession.configuredThinkingLevel() ?? "模型默认"}`,
		handle: async (command, runtime) => {
			const session = runtime.session;
			if (!command.args.trim()) {
				await runtime.output(
					session.model?.reasoning
						? `Thinking: ${session.configuredThinkingLevel() ?? "model default"}\nAvailable: ${session.getAvailableEffortSelectors().join(", ")}`
						: noThinkingMessage(session),
				);
				return;
			}
			const resolved = resolveThinkingArgument(session, command.args);
			if ("error" in resolved) return usage(resolved.error, runtime);
			session.setThinkingLevel(resolved.level);
			await runtime.output(`思考级别已设为 ${resolved.level}。`);
			// `setThinkingLevel` emits `thinking_level_changed`, which hosts with a
			// session-lifetime subscription (ACP) already turn into a config push.
			await runtime.notifyConfigChanged?.({ handledBySessionEvent: true });
		},
		handleTui: (command, runtime) => {
			clearSubmittedText(runtime);
			const { ctx } = runtime;
			const session = ctx.viewSession;
			if (!command.args.trim()) {
				if (session.model?.reasoning) ctx.showThinkingSelector();
				else ctx.showStatus(noThinkingMessage(session));
				return;
			}
			const resolved = resolveThinkingArgument(session, command.args);
			if ("error" in resolved) {
				ctx.showError(resolved.error);
				return;
			}
			// thinking_level_changed refreshes the status line and editor border.
			session.setThinkingLevel(resolved.level);
			ctx.showStatus(`思考级别已设为 ${resolved.level}。`);
		},
	},
];

function formatSamplingParameter(name: string, value: number | undefined): string {
	return `${name}: ${value ?? "provider default"}`;
}

const NO_PRESETS_MESSAGE = "没有已保存的模型预设。用 /modelpreset save <name> 创建一个。";

interface PresetsCommandOutcome {
	message: string;
	usage?: boolean;
	failed?: boolean;
	switched?: boolean;
	changedConfig?: boolean;
}

/** Shared by the ACP and TUI handlers of `/modelpreset`; `args` is everything after the command name. */
async function runPresetsCommand(
	args: string,
	settings: Settings,
	session: ModelPresetSession,
): Promise<PresetsCommandOutcome> {
	const [sub = "list", ...rest] = args.trim().split(/\s+/).filter(Boolean);
	const name = rest.join(" ");
	if (sub === "list") {
		const names = getModelPresetNames(settings);
		return { message: names.length > 0 ? `模型预设：${names.join(", ")}` : NO_PRESETS_MESSAGE };
	}
	if (sub !== "save" && sub !== "switch" && sub !== "delete") {
		return { message: "用法：/modelpreset [list | save <name> | switch <name> | delete <name>]", usage: true };
	}
	if (!name) return { message: `用法：/modelpreset ${sub} <name>`, usage: true };
	if (sub === "save") {
		if (!isValidModelPresetName(name)) {
			return { message: `无效的预设名 "${name}"：以字母开头，后跟字母、数字、- 或 _`, usage: true };
		}
		saveModelPreset(settings, name);
		return { message: modelPresetSavedMessage(settings, name), changedConfig: true };
	}
	if (sub === "switch") {
		const result = await applyModelPreset(settings, session, name);
		return {
			message: formatModelPresetSwitch(name, result),
			failed: !isCleanModelPresetSwitch(result),
			switched: result.kind === "switched",
			changedConfig: result.kind === "switched" || result.kind === "failed",
		};
	}
	const result = deleteModelPreset(settings, name);
	if (result === "deleted") return { message: `已删除模型预设 "${name}"`, changedConfig: true };
	if (result === "project") {
		return { message: `预设 "${name}" 由项目或 --config 文件定义；请在那里删除`, failed: true };
	}
	return { message: `预设未找到：${name}`, failed: true };
}
