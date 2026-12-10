import * as path from "node:path";
import { isRecord } from "@oh-my-pi/pi-utils";
import { CACHE_RETENTION_SETTING_VALUES } from "../config/cache-retention";
import { combine, effect, register, type ScopeLike, type Setting, type SettingValueOf } from "../config/registry";
import {
	buildServiceTierByFamily,
	SERVICE_TIER_ANTHROPIC_OPTIONS,
	SERVICE_TIER_ANTHROPIC_VALUES,
	SERVICE_TIER_DEVIN_OPTIONS,
	SERVICE_TIER_DEVIN_VALUES,
	SERVICE_TIER_GOOGLE_OPTIONS,
	SERVICE_TIER_GOOGLE_VALUES,
	SERVICE_TIER_INHERIT_OPTIONS,
	SERVICE_TIER_INHERIT_SETTING_VALUES,
	SERVICE_TIER_OPENAI_OPTIONS,
	SERVICE_TIER_OPENAI_VALUES,
} from "../config/service-tier";
import { DaemonProviderSlots } from "../daemon/modules/provider-slots";
import {
	TINY_MODEL_DEVICE_DEFAULT,
	TINY_MODEL_DEVICE_SETTING_OPTIONS,
	TINY_MODEL_DEVICE_SETTING_VALUES,
} from "../tiny/device";
import {
	TINY_MODEL_DTYPE_DEFAULT,
	TINY_MODEL_DTYPE_SETTING_OPTIONS,
	TINY_MODEL_DTYPE_SETTING_VALUES,
} from "../tiny/dtype";
import { DEFAULT_WEB_SEARCH_TIMEOUT_SECONDS, MAX_WEB_SEARCH_TIMEOUT_SECONDS } from "../web/search/types";
import { compileModelPatterns } from "../utils/model-patterns";
import { DEFAULT_USAGE_RESERVE_PCT } from "@oh-my-pi/pi-ai/auth-storage";
import { configureProviderStoreResponses } from "@oh-my-pi/pi-ai/providers/openai-responses-state";
import { configureCodexAccessPrograms } from "@oh-my-pi/pi-ai/providers/openai-codex/access-programs";
import { configureProviderMaxInFlightRequests, configureProviderSlotBroker } from "@oh-my-pi/pi-ai/stream";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { formatKeyHint } from "../ui/keys/hints";
import { AUTO_THINKING, getConfiguredThinkingLevelMetadata, getThinkingLevelMetadata } from "../thinking/levels";

const EMPTY_NUMBER_RECORD: Record<string, number> = {};
const EMPTY_STRING_ARRAYS_RECORD: Record<string, string[]> = {};
const EMPTY_STRING_RECORD: Record<string, string> = {};
const DEFAULT_TOOL_CALL_LOOP_EXEMPT_TOOLS: string[] = ["wait", "vibe_wait"];

/** Scope of the resume picker's current-folder list. */
export const cfgSessionWorktreeScope = register({
	id: "session.worktreeScope",
	type: "enum",
	values: ["directory", "repo"] as const,
	default: "repo",
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "Resume Worktree Scope（续接范围）",
		description:
			"选择续接选择器的当前文件夹是否包含本仓库其他 worktree（工作树）的会话",
		options: [
			{ value: "directory", label: "This Directory", description: "仅此目录下保存的会话" },
			{ value: "repo", label: "仓库 Worktree", description: "同时包含同级 worktree 的会话" },
		],
	},
});

// Power assertions: macOS IOKit, Linux login1/ScreenSaver, Windows execution state.
export const cfgPowerSleepPrevention = register({
	id: "power.sleepPrevention",
	type: "enum",
	values: ["off", "idle", "display", "system"] as const,
	default: "idle",
	ui: {
		tab: "interaction",
		group: "Power",
		label: "Sleep Prevention",
		description:
			"代理执行轮次时防止系统睡眠；空闲会话（含等待后台任务的）不持有它。每级是累积的——加上所有更低级的标志。",
		options: [
			{
				value: "off",
				label: "Off",
				description: "不阻止任何睡眠",
			},
			{
				value: "idle",
				label: "防止空闲睡眠",
				description: "代理执行轮次时保持系统唤醒（macOS `caffeinate -i`）",
			},
			{
				value: "display",
				label: "防止显示器睡眠",
				description: "同时防止显示器空闲睡眠（macOS `caffeinate -i -d`）",
			},
			{
				value: "system",
				label: "防止系统睡眠",
				description:
					"同时在交流电下阻止所有系统睡眠并声明用户活跃（macOS `caffeinate -i -d -s -u`）",
			},
		],
	},
});

export const cfgPrewalkEnabled = register({
	id: "prewalk.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "启用 Prewalk",
		description:
			"先在活动模型上启动，计划提醒的 todo 列表存在后、首个 edit/write 处切换到快/便宜的模型（默认 'smol' 角色）——强模型做计划、提交 todo、开始实现后再交接。可用 --prewalk / --no-prewalk 逐会话覆盖。",
	},
});

export const cfgPrewalkFrom = register({
	id: "prewalk.from",
	type: "string",
	default: "@default",
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "Prewalk 计划模型",
		description:
			"用于规划的模型或角色（默认 '@default'）：/prewalk restart 返回它，Auto Prewalk 的 Escalate 模式在规划前把前置任务移交给它。",
	},
});

export const cfgPrewalkInto = register({
	id: "prewalk.into",
	type: "string",
	default: "@smol",
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "Prewalk 目标",
		description:
			"prewalk 在首个 edit/write 处交接给的模型或角色（默认 '@smol'）：/prewalk、/prewalk restart、启用 Prewalk 与 --prewalk。自动 prewalk 用自己的目标。",
	},
});

export const cfgPrewalkAuto = register({
	id: "prewalk.auto",
	type: "enum",
	values: ["off", "suggest", "on", "escalate"] as const,
	default: "off",
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "自动 Prewalk",
		description:
			"让通过 'judge' 角色解析的原生 judge 判断每个新的顶层用户任务是否前置其困难推理。需要原生 judge；没有则不分类。独立于启用 Prewalk。",
		options: [
			{ value: "off", label: "Off", description: "永不为 prewalk 分类提示词" },
			{
				value: "suggest",
				label: "Suggest",
				description:
					"对每个任务分类并报告决策，以及 Escalate 是否将换用其他模型规划，不启用 prewalk",
			},
			{
				value: "on",
				label: "On",
				description:
					"对确信前置的任务，武装一个从活动模型到自动目标的交接；下一个任务回到计划模型开始",
			},
			{
				value: "escalate",
				label: "Escalate",
				description:
					"类似开启，但先在 Prewalk 规划模型（prewalk.from）上规划：确信前置的任务在设置前移到那里并从那移交；下一个任务回到此任务开始处。当规划模型已激活时，这等同于开启，只是 '@initial' 届时无可回移交",
			},
		],
	},
});

export const cfgPrewalkAutoTarget = register({
	id: "prewalk.autoTarget",
	type: "string",
	default: "@smol",
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "Auto-prewalk target（预遍历目标）",
		description:
			"auto-prewalk 在首次编辑/写入时移交给的模型或角色（默认 '@smol'）。'@initial'（仅 Escalate）回移交到任务开始时的模型和思考档位。",
	},
});

/** `escalate` judge budget: every routed task waits for the judge before setup (measured p50 194 ms, p95 240 ms). */
export const cfgPrewalkEscalateTimeoutMs = register({
	id: "prewalk.escalateTimeoutMs",
	type: "number",
	default: 1_000,
	validate: raw => {
		if (raw === undefined || raw === null) return;
		if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) {
			throw new Error("prewalk.escalateTimeoutMs 必须为正的安全整数");
		}
	},
	ui: {
		tab: "model",
		group: "Prewalk",
		label: "升级评委超时",
		description:
			"毫秒（默认 1000）。Auto Prewalk 的 Escalate 模式在设置前等待评委的时间；作答更慢则任务留在活动模型上。若评委通常需超过一秒才作答，请调高此值。",
	},
});

/** `prewalk.autoTarget` value that hands an `escalate` task back to the model and effort it started on. */
export const PREWALK_INITIAL_TARGET = "@initial";

function isPositiveLimit(limit: unknown): limit is number {
	return typeof limit === "number" && Number.isFinite(limit) && limit > 0;
}

/** Per-provider request limits floored to whole numbers ≥ 1; non-positive or non-numeric entries are dropped. */
export function normalizeProviderMaxInFlightRequests(value: unknown): Record<string, number> {
	const normalized: Record<string, number> = {};
	if (!isRecord(value)) return normalized;
	for (const provider in value) {
		const limit = value[provider];
		if (isPositiveLimit(limit)) normalized[provider] = Math.max(1, Math.floor(limit));
	}
	return normalized;
}

/**
 * Per-provider request limits floored to whole numbers ≥ 1.
 *
 * @throws Error naming every provider whose limit is not a positive number.
 */
export function validateProviderMaxInFlightRequests(value: unknown): Record<string, number> {
	if (isRecord(value)) {
		const invalidProviders: string[] = [];
		for (const provider in value) if (!isPositiveLimit(value[provider])) invalidProviders.push(provider);
		if (invalidProviders.length > 0) {
			throw new Error(`服务商请求限制必须为正数：${invalidProviders.join(", ")}`);
		}
	}
	return normalizeProviderMaxInFlightRequests(value);
}

export const cfgProvidersMaxInFlightRequests = register({
	id: "providers.maxInFlightRequests",
	type: "record",
	default: EMPTY_NUMBER_RECORD,
	validate: validateProviderMaxInFlightRequests,
	normalize: validateProviderMaxInFlightRequests,
	ui: {
		tab: "providers",
		group: "Services",
		label: "最大在途请求数",
		description:
			'每个服务商 id（例如 "openai" 或 "anthropic"）的最大并发 LLM 请求数，在共享此配置根的本地 OMP 进程间共享。未列出的服务商不限。',
	},
});
effect(cfgProvidersMaxInFlightRequests, limits =>
	configureProviderMaxInFlightRequests(normalizeProviderMaxInFlightRequests(limits)),
);
// The limits bind every omp process of this config root, through the daemon.
configureProviderSlotBroker(new DaemonProviderSlots());

export const cfgImagesDescribeForTextModels = register({
	id: "images.describeForTextModels",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Vision",
		label: "为文本模型描述图片",
		description:
			"图片附加到不支持视觉的模型时，保存到 local:// 并注入视觉模型的描述，而非丢弃",
	},
});

// ────────────────────────────────────────────────────────────────────────
// Model
// ────────────────────────────────────────────────────────────────────────

// Reasoning and prompts
export const cfgDefaultThinkingLevel = register({
	id: "defaultThinkingLevel",
	type: "enum",
	values: [...THINKING_EFFORTS, AUTO_THINKING],
	default: "high",
	ui: {
		tab: "model",
		group: "Thinking",
		label: "思考等级",
		description: "具备思考能力的模型的推理深度",
		options: [getConfiguredThinkingLevelMetadata(AUTO_THINKING), ...THINKING_EFFORTS.map(getThinkingLevelMetadata)],
	},
});

export const cfgHideThinkingBlock = register({
	id: "hideThinkingBlock",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "隐藏思考块",
		description: "在助手响应中隐藏思考块",
	},
});

export const cfgExpandThinkingBlocks = register({
	id: "expandThinkingBlocks",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "展开思考块",
		description: "轮次结束时保持已完成的思考块展开，而非折叠",
		condition: "nativeRendering",
	},
});

export const cfgProseOnlyThinking = register({
	id: "proseOnlyThinking",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "仅散文思考",
		description: "在思考摘要中省略代码块并以省略号替代",
	},
});

export const cfgOmitThinking = register({
	id: "omitThinking",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "省略思考摘要",
		description: "指示上游服务商完全不在响应中包含思考摘要（支持时）",
	},
});

export const cfgThinkingProgressUpdates = register({
	id: "thinkingProgressUpdates",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "以进度更新代替摘要",
		description:
			"显示模型在工具调用之间写下的简短进度备注，而不是思考摘要（Claude Fable 5、Mythos 5.1+、Opus 5.5、Sonnet 5.5）",
	},
});

export const cfgRelocateForeignReasoning = register({
	id: "relocateForeignReasoning",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "将外部推理传给 Claude",
		description:
			"切换到 Claude 后，将其他模型推理中的代码块与技术备注保留在其工具结果中，而不是丢弃这些推理",
	},
});

export const cfgExternalThinking = register({
	id: "externalThinking",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "外部思考",
		description: "私有草稿区；不展示给用户。禁用支持的 GPT、Claude 与 Gemini 推理",
		warning: "后果自负：服务商已把这种请求形态标记为滥用，可至账号级处罚",
	},
});

export const cfgModelLoopGuardEnabled = register({
	id: "model.loopGuard.enabled",
	type: "boolean",
	default: true,
	// Kill switch shared with pi-ai's stream-level guard (`utils/thinking-loop.ts`); only `1` disables.
	env: { name: "PI_NO_THINKING_LOOP_GUARD", parse: raw => (raw === "1" ? false : undefined) },
	ui: {
		tab: "model",
		group: "Thinking",
		label: "循环守卫",
		description: "为模型推理与散文启用自动流式循环检测",
	},
});

export const cfgModelLoopGuardCheckAssistantContent = register({
	id: "model.loopGuard.checkAssistantContent",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "循环守卫扫描散文",
		description: "除思考日志外，对助手散文消息也应用循环守卫",
	},
});

export const cfgModelLoopGuardToolCallReminder = register({
	id: "model.loopGuard.toolCallReminder",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "循环守卫工具调用提醒",
		description:
			"当 Gemini 推理流连续输出大量计划标题却不调用工具时，截断推理并附加提醒要求发起工具调用（需启用 Loop Guard）",
	},
});

export const cfgModelToolCallLoopGuardEnabled = register({
	id: "model.toolCallLoopGuard.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "Tool-Call Loop Guard（循环防护）",
		description: "检测跨轮次重复的工具调用模式并注入纠正引导",
	},
});

export const cfgModelToolCallLoopGuardThreshold = register({
	id: "model.toolCallLoopGuard.threshold",
	type: "number",
	default: 5,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "Tool-Call Loop Threshold（循环阈值）",
		description: "注入纠正引导前所需的连续重复工具调用模式次数",
	},
});

export const cfgModelToolCallLoopGuardExemptTools = register({
	id: "model.toolCallLoopGuard.exemptTools",
	type: "array",
	default: DEFAULT_TOOL_CALL_LOOP_EXEMPT_TOOLS,
	ui: {
		tab: "model",
		group: "Thinking",
		label: "Tool-Call Loop Exempt Tools（循环豁免）",
		description:
			"允许连续重复而不触发跨轮循环守卫的工具名（包括经 bash 作为命令运行的工具，如 mcp__peers_wait）",
	},
});

export const cfgInlineToolDescriptors = register({
	id: "inlineToolDescriptors",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "auto",
	ui: {
		tab: "model",
		group: "Prompt",
		label: "行内工具描述符",
		description:
			"在系统提示词中渲染完整工具描述符，并从服务商工具 schema 中剥去顶层/嵌套描述，使描述符文本只发送一次。Auto 为 Gemini 模型启用、其他禁用",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "Gemini 模型行内描述符；其他保留在工具 schema 中",
			},
			{ value: "on", label: "On", description: "始终在系统提示词中行内描述符" },
			{ value: "off", label: "Off", description: "描述符仅保留在服务商工具 schema 中" },
		],
	},
});

export const cfgIncludeModelInPrompt = register({
	id: "includeModelInPrompt",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Prompt",
		label: "提示词中包含模型",
		description: "在系统提示词中暴露活动模型标识符，让代理知道自己是哪个模型",
	},
});

/** Template paths must not depend on the session cwd: absolute, or under the user's home via `~`. */
function isUserTemplatePath(templatePath: unknown): templatePath is string {
	if (typeof templatePath !== "string") return false;
	return templatePath.startsWith("~/") || templatePath.startsWith("~\\") || path.isAbsolute(templatePath);
}

/**
 * `systemPromptTemplates` entries, unchanged.
 *
 * @throws Error naming every blank model pattern (use SYSTEM.md / APPEND_SYSTEM.md for all models)
 * and every pattern whose template path is not absolute or `~/`-relative.
 */
export function validateSystemPromptTemplates(value: unknown): Record<string, string> {
	if (!isRecord(value)) return EMPTY_STRING_RECORD;
	const blankPatterns: string[] = [];
	const invalidPaths: string[] = [];
	for (const pattern in value) {
		if (!pattern.trim()) blankPatterns.push(JSON.stringify(pattern));
		else if (!isUserTemplatePath(value[pattern])) invalidPaths.push(pattern);
	}
	const problems: string[] = [];
	if (blankPatterns.length > 0) {
		problems.push(
			`模型模式不能为空（请为每个模型使用 SYSTEM.md 或 APPEND_SYSTEM.md）：${blankPatterns.join(", ")}`,
		);
	}
	if (invalidPaths.length > 0) {
		problems.push(`模板路径必须为绝对路径或以 ~/ 开头：${invalidPaths.join(", ")}`);
	}
	if (problems.length > 0) throw new Error(`systemPromptTemplates ${problems.join("; ")}`);
	return value as Record<string, string>;
}

/**
 * Per-model system prompt: model-selector substring (case-insensitive) → template path. Config-file only.
 * Templates should be copies of the bundled `src/prompts/system/system-prompt.md`; see docs/system-prompt-customization.md.
 */
export const cfgSystemPromptTemplates = register({
	id: "systemPromptTemplates",
	type: "record",
	default: EMPTY_STRING_RECORD,
	validate: validateSystemPromptTemplates,
	normalize: validateSystemPromptTemplates,
});

/** {@link cfgSystemPromptTemplates} compiled for `matchModelPattern`. */
export const systemPromptTemplatePatterns = cfgSystemPromptTemplates.map(templates =>
	compileModelPatterns(templates, (templatePath: string) => templatePath),
);

export const cfgIncludeWorkspaceTree = register({
	id: "includeWorkspaceTree",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Prompt",
		label: "包含工作区树",
		description:
			"在系统提示词中渲染工作区目录树。警告：文件被修改时可能破坏跨会话的提示词缓存。",
	},
});

export const cfgSkillful = register({
	id: "skillful",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Prompt",
		label: "在提示词中列出 Skill",
		description:
			"在系统提示词中列出可用 skill；关闭可省上下文，并用 /skillful 逐会话切换",
	},
});

/** Personality preset. */
export type Personality = SettingValueOf<typeof cfgPersonality>;

export const cfgPersonality = register({
	id: "personality",
	type: "enum",
	values: ["default", "friendly", "pragmatic", "none"] as const,
	default: "default",
	ui: {
		tab: "model",
		group: "Prompt",
		label: "Personality",
		description: "渲染进系统提示词人格块的沟通风格",
		options: [
			{
				value: "default",
				label: "Default",
				description: "简洁、证据优先的工程师；高密度、行动导向的回复",
			},
			{
				value: "friendly",
				label: "Friendly",
				description: "温暖、鼓励型的协作者，关注推进与士气",
			},
			{
				value: "pragmatic",
				label: "Pragmatic",
				description: "直接、高效的工程师，关注清晰与严谨",
			},
			{ value: "none", label: "None", description: "完全省略人格块" },
		],
	},
});

// Sampling
export const cfgTemperature = register({
	id: "temperature",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Temperature（温度）",
		description: "采样温度（0 = 确定性，1 = 创造性，-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "0", label: "0", description: "Deterministic" },
			{ value: "0.2", label: "0.2", description: "Focused" },
			{ value: "0.5", label: "0.5", description: "Balanced" },
			{ value: "0.7", label: "0.7", description: "Creative" },
			{ value: "1", label: "1", description: "Maximum variety" },
		],
	},
});

export const cfgTopP = register({
	id: "topP",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Top P",
		description: "核采样截断（0–1，-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "0.1", label: "0.1", description: "Very focused" },
			{ value: "0.3", label: "0.3", description: "Focused" },
			{ value: "0.5", label: "0.5", description: "Balanced" },
			{ value: "0.9", label: "0.9", description: "Broad" },
			{ value: "1", label: "1", description: "No nucleus filtering" },
		],
	},
});

export const cfgTopK = register({
	id: "topK",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Top K",
		description: "从 top-K 词元中采样（-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "1", label: "1", description: "Greedy top token" },
			{ value: "20", label: "20", description: "Focused" },
			{ value: "40", label: "40", description: "Balanced" },
			{ value: "100", label: "100", description: "Broad" },
		],
	},
});

export const cfgMinP = register({
	id: "minP",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Min P",
		description: "最小概率阈值（0–1，-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "0.01", label: "0.01", description: "非常宽松" },
			{ value: "0.05", label: "0.05", description: "Balanced" },
			{ value: "0.1", label: "0.1", description: "Strict" },
		],
	},
});

export const cfgPresencePenalty = register({
	id: "presencePenalty",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Presence Penalty（存在惩罚）",
		description: "对引入已存在词元的惩罚（-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "0", label: "0", description: "No penalty" },
			{ value: "0.5", label: "0.5", description: "Mild novelty" },
			{ value: "1", label: "1", description: "Encourage novelty" },
			{ value: "2", label: "2", description: "Strong novelty" },
		],
	},
});

export const cfgRepetitionPenalty = register({
	id: "repetitionPenalty",
	type: "number",
	default: -1,
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Repetition Penalty（重复惩罚）",
		description: "对重复词元的惩罚（-1 = 服务商默认）",
		options: [
			{ value: "-1", label: "Default", description: "Use provider default" },
			{ value: "0.8", label: "0.8", description: "Allow repetition" },
			{ value: "1", label: "1", description: "No penalty" },
			{ value: "1.1", label: "1.1", description: "Mild penalty" },
			{ value: "1.2", label: "1.2", description: "Balanced" },
			{ value: "1.5", label: "1.5", description: "Strong penalty" },
		],
	},
});

const providerDefaultWhenNegative = (value: number): number | undefined => (value >= 0 ? value : undefined);

/** Agent sampling options; a negative sampling setting means "provider default" (`undefined`). */
export const cfgSampling = combine(
	{
		temperature: cfgTemperature,
		topP: cfgTopP,
		topK: cfgTopK,
		minP: cfgMinP,
		presencePenalty: cfgPresencePenalty,
		repetitionPenalty: cfgRepetitionPenalty,
		hideThinkingSummary: cfgOmitThinking,
	},
	values => ({
		temperature: providerDefaultWhenNegative(values.temperature),
		topP: providerDefaultWhenNegative(values.topP),
		topK: providerDefaultWhenNegative(values.topK),
		minP: providerDefaultWhenNegative(values.minP),
		presencePenalty: providerDefaultWhenNegative(values.presencePenalty),
		repetitionPenalty: providerDefaultWhenNegative(values.repetitionPenalty),
		hideThinkingSummary: values.hideThinkingSummary,
	}),
);

export const cfgTextVerbosity = register({
	id: "textVerbosity",
	type: "enum",
	values: ["low", "medium", "high"] as const,
	default: "low",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Text Verbosity（文本详略）",
		description: "OpenAI Responses 与 Codex 的响应详略（low、medium 或 high）",
		options: [
			{ value: "low", label: "Low", description: "偏好简洁回答（默认）" },
			{ value: "medium", label: "Medium", description: "Balance brevity and detail" },
			{ value: "high", label: "High", description: "Prefer detailed responses" },
		],
	},
});

export const cfgTierOpenai = register({
	id: "tier.openai",
	type: "enum",
	values: SERVICE_TIER_OPENAI_VALUES,
	default: "none",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Service Tier（服务层级）— OpenAI",
		description:
			"OpenAI / OpenAI-Codex 请求及经 OpenRouter 路由的 OpenAI 系模型的处理层级（none = 不带）。以 `service_tier` 字段发送。",
		options: SERVICE_TIER_OPENAI_OPTIONS,
	},
});

export const cfgTierAnthropic = register({
	id: "tier.anthropic",
	type: "enum",
	values: SERVICE_TIER_ANTHROPIC_VALUES,
	default: "none",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Service Tier（服务层级）— Anthropic",
		description:
			'Claude 请求的处理层级。`priority` 在支持的 Anthropic 直连模型上实现快速模式）（`speed: "fast"`）；在 Bedrock/Vertex Claude 及经 OpenRouter 时被忽略。',
		options: SERVICE_TIER_ANTHROPIC_OPTIONS,
	},
});

export const cfgTierGoogle = register({
	id: "tier.google",
	type: "enum",
	values: SERVICE_TIER_GOOGLE_VALUES,
	default: "none",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Service Tier（服务层级）— Google",
		description:
			"Gemini（Google AI Studio + Vertex）请求及经 OpenRouter 路由的 Google 系模型的处理层级（none = 不带）。以顶层 `serviceTier` 字段发送。",
		options: SERVICE_TIER_GOOGLE_OPTIONS,
	},
});

export const cfgTierDevin = register({
	id: "tier.devin",
	type: "enum",
	values: SERVICE_TIER_DEVIN_VALUES,
	default: "none",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "服务层级 — Devin",
		description:
			"Devin 请求的处理层级。`priority` 会在模型支持时使用其快速通道）（`-fast`、`-priority`、`-lightning` 线缆 id）；与 Devin 模型上的 `/fast` 是同一开关。",
		options: SERVICE_TIER_DEVIN_OPTIONS,
	},
});

/** Per-family service tiers configured by the `tier.<family>` settings; the starting `/fast` state of a fresh session. */
export const cfgTiers = combine(
	{ openai: cfgTierOpenai, anthropic: cfgTierAnthropic, google: cfgTierGoogle, devin: cfgTierDevin },
	buildServiceTierByFamily,
);

export const cfgTierSubagent = register({
	id: "tier.subagent",
	type: "enum",
	values: SERVICE_TIER_INHERIT_SETTING_VALUES,
	default: "inherit",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Service Tier（服务层级）— Subagent（子代理）",
		description:
			"派生 task/eval 子代理的服务层级。Inherit = 跟随主代理当前各模型族的层级（随 /fast 变化）；选择具体值则应用到子代理模型所属族。",
		options: SERVICE_TIER_INHERIT_OPTIONS,
	},
});

export const cfgTierAdvisor = register({
	id: "tier.advisor",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: SERVICE_TIER_INHERIT_SETTING_VALUES,
	default: "none",
	ui: {
		tab: "model",
		group: "Sampling",
		label: "Service Tier（服务层级）— Advisor（顾问）",
		description:
			"顾问模型的服务层级。None = 标准处理；Inherit = 跟随主代理当前各模型族的层级；选择具体值则应用到顾问模型所属族。",
		options: SERVICE_TIER_INHERIT_OPTIONS,
		condition: "advisorEnabled",
	},
});

// Retries
export const cfgRetryEnabled = register({ id: "retry.enabled", type: "boolean", default: true });

export const cfgRetryMaxRetries = register({
	id: "retry.maxRetries",
	type: "number",
	default: 10,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Retry Attempts（重试次数）",
		description: "API 出错时的最大重试次数",
		options: [
			{ value: "1", label: "1 retry" },
			{ value: "2", label: "2 retries" },
			{ value: "3", label: "3 retries" },
			{ value: "5", label: "5 retries" },
			{ value: "10", label: "10 retries" },
		],
	},
});

export const cfgRetryBaseDelayMs = register({ id: "retry.baseDelayMs", type: "number", default: 500 });

export const cfgRetryMaxDelayMs = register({
	id: "retry.maxDelayMs",
	type: "number",
	default: 5 * 60 * 1000,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Max Retry Delay（最大重试延迟）",
		description:
			"重试之间的最大等待毫秒数。当重试需等待更久且凭据或模型回退都不成功时，请求快速失败而非继续睡眠（如 Anthropic 3 小时限流窗口）。0 取消上限。",
	},
});

export const cfgRetryWaitForUsageReset = register({
	id: "retry.waitForUsageReset",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Wait For Usage Reset（等待配额重置）",
		get description() {
			return `retry.maxDelayMs 内的用量限制等待本就允许。启用此项后，当服务商报告重置时间（如 5 小时或每周配额窗口）时，也可等待超过该上限。等待可中止（${formatKeyHint("escape")}），但也会阻塞子代理，故无人值守运行请保持关闭。`;
		},
	},
});

export const cfgRetryModelFallback = register({
	id: "retry.modelFallback",
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Retry Model Fallback（重试模型回退）",
		description:
			"允许在服务商出错后由重试恢复切换到 retry.fallbackChains 中的模型。与 Auto-Promote Context 相互独立",
	},
});

export const cfgRetryFallbackOn = register({
	id: "retry.fallbackOn",
	type: "enum",
	values: ["any", "usage-limit", "except-usage-limit"] as const,
	default: "any",
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Fallback Trigger（回退触发）",
		description: "哪些失败的请求可切换到已配置的回退模型",
		options: [
			{ value: "any", label: "Any error", description: "Every provider error may switch models" },
			{
				value: "usage-limit",
				label: "仅用量限额",
				description: "仅用量限额时切换；其他错误在同一模型上重试后再上报",
			},
			{
				value: "except-usage-limit",
				label: "除用量限额外全部",
				description: "用量限额等待或上报；其他错误时切换",
			},
		],
	},
});

export const cfgRetryRateLimitWalksChain = register({
	id: "retry.rateLimitWalksChain",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "限流走链",
		description:
			"限流时，对思考由失败模型签名的轮次不保留 retry.fallbackChains 走链。关闭（默认）时，这样的轮次会一直重试被限流的模型直到 retry.maxRetries 用尽才走链。",
	},
});

export const cfgRetryUsageAwareFallback = register({
	id: "retry.usageAwareFallback",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Usage-Aware Fallback（额度感知回退）",
		description:
			"用可靠的编程计划配额报告，在硬用量限额前优先选同服务商账号，再选已配置的回退模型。普通已配置 API key 不参与。",
	},
});

export const cfgRetryUsageReservePct = register({
	id: "retry.usageReservePct",
	type: "number",
	default: DEFAULT_USAGE_RESERVE_PCT,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "预留余量",
		description:
			"剩余百分比低于此值时，把编程计划模型视为接近限额。未知或未映射的用量保持主模型。",
		condition: "usageAwareFallbackEnabled",
		options: [
			{ value: "5", label: "5%", description: "Act only when nearly exhausted" },
			{ value: "10", label: "10%", description: "Balanced safety margin" },
			{ value: "15", label: "15%", description: "Conservative" },
			{ value: "20", label: "20%", description: "Early protection" },
			{ value: "25", label: "25%", description: "Very conservative" },
		],
	},
});

export const cfgRetryUsageReservePolicy = register({
	id: "retry.usageReservePolicy",
	type: "enum",
	values: ["confirm", "auto", "fail-closed"] as const,
	default: "confirm",
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "预留策略",
		description: "所有同服务商编程计划账号都进入预留余量时的行为。",
		condition: "usageAwareFallbackEnabled",
		options: [
			{
				value: "confirm",
				label: "交互确认",
				description: "交互会话保持主模型直到确认；后台代理自动回退",
			},
			{
				value: "auto",
				label: "Auto-fallback（自动回退）",
				description: "总是选择下一个符合条件的已配置回退",
			},
			{
				value: "fail-closed",
				label: "失败即关闭",
				description: "不消费预留配额，也不选择回退",
			},
		],
	},
});

export const cfgRetryFallbackChains = register({
	id: "retry.fallbackChains",
	type: "record",
	default: EMPTY_STRING_ARRAYS_RECORD,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "重试回退链",
		description:
			'JSON 对象，将模型角色、模型选择器（"provider/model-id"）或服务商通配符（"provider/*"）映射到有序的备用选择器，例如 {"default":["openai/gpt-4o-mini"],"google/*":["google-vertex/*"]}。面向模型的键在该模型/服务商活动时生效，与角色无关；"provider/*" 条目保留失败模型的 id 并替换服务商。带 id 前缀的通配符（"openrouter/google/*"）会为失败模型的裸 id 重新加前缀（google/gemini-x -> openrouter/google/gemini-x），作为键时仅匹配该前缀下该服务商的 id。备用条目可以带显式的思考后缀（"provider/model:low"、":high"、":max"、":off"）；裸条目继承失败轮次的力度，而 "provider/*" 条目始终继承。',
	},
});

export const cfgRetryFallbackRevertPolicy = register({
	id: "retry.fallbackRevertPolicy",
	type: "enum",
	values: ["cooldown-expiry", "never"] as const,
	default: "cooldown-expiry",
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "回退还原策略",
		description: "回退后何时回到主模型",
		options: [
			{
				value: "cooldown-expiry",
				label: "冷却到期",
				description: "抑制窗口结束后回到主模型",
			},
			{ value: "never", label: "Never", description: "留在回退模型直到手动更改" },
		],
	},
});

/** Retry/backoff and usage-aware fallback policy (`retry.*` except fallback chains/revert policy). */
export const cfgRetry = combine({
	enabled: cfgRetryEnabled,
	maxRetries: cfgRetryMaxRetries,
	baseDelayMs: cfgRetryBaseDelayMs,
	maxDelayMs: cfgRetryMaxDelayMs,
	waitForUsageReset: cfgRetryWaitForUsageReset,
	modelFallback: cfgRetryModelFallback,
	fallbackOn: cfgRetryFallbackOn,
	rateLimitWalksChain: cfgRetryRateLimitWalksChain,
	usageAwareFallback: cfgRetryUsageAwareFallback,
	usageReservePct: cfgRetryUsageReservePct,
	usageReservePolicy: cfgRetryUsageReservePolicy,
});

/** Retry/backoff policy ({@link cfgRetry}). */
export type RetrySettings = SettingValueOf<typeof cfgRetry>;

export const cfgProvidersAnthropicServerSideFallback = register({
	id: "providers.anthropic.serverSideFallback",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Anthropic 服务端回退（Fable 5）",
		description:
			"Claude Fable 5 / Mythos 5 请求被 Anthropic 安全分类器阻止时，在服务端用 Claude Opus 5 重试（Anthropic `server-side-fallback-2026-06-01` beta）。可选——关闭则每个请求保持回退前的行为。",
	},
});

export const cfgProvidersAnthropicCacheKeepalive = register({
	id: "providers.anthropic.cacheKeepalive",
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "重试与回退",
		label: "Anthropic 缓存保活",
		description:
			"在你活跃时保持 Claude 订阅会话的 1 小时提示词缓存保温，每 30 秒续期（Anthropic `cache-keepalive-2026-09-03` beta，仅当你的账号提供时）。续期期间，缓存从最后一次请求后 1 小时过期变为最后一次续期后约 5 分钟过期。",
	},
});

/**
 * Anthropic subscription slow mode (`off` | `auto`). Deliberately has no
 * `/settings` UI: `/slow on|off` on an Anthropic model is the only switch.
 * `auto` switches to low priority automatically when a Claude subscription
 * hits its 5-hour limit and Anthropic offers it. Wrap-up allowance tracking
 * runs either way; this only gates the low-priority lane.
 */
export const cfgProvidersAnthropicSlowMode = register({
	id: "providers.anthropic.slowMode",
	type: "enum",
	values: ["off", "auto"] as const,
	default: "off" as const,
});

// Provider selection
export const cfgProvidersOllamaCloudMaxConcurrency = register({
	id: "providers.ollama-cloud.maxConcurrency",
	type: "number",
	default: 3,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Ollama Cloud 最大并发",
		description: "每进程 Ollama Cloud 子代理最大并发运行数；0 禁用此服务商专属限制",
	},
});

export const cfgProvidersWebSearchTimeoutSeconds = register({
	id: "providers.webSearchTimeoutSeconds",
	type: "number",
	default: DEFAULT_WEB_SEARCH_TIMEOUT_SECONDS,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Web 搜索超时",
		description: `每个服务商搜索传输在 web_search 进入下一个备用方案前的硬超时，单位秒（最大 ${MAX_WEB_SEARCH_TIMEOUT_SECONDS}）`,
		options: [
			{ value: "30", label: "30 seconds" },
			{ value: "60", label: "1 minute" },
			{ value: "120", label: "2 minutes" },
			{ value: "180", label: "3 minutes" },
			{ value: "300", label: "5 minutes" },
		],
	},
});

/**
 * Whether OpenAI API web search may fetch live pages. Off sends
 * `external_web_access: false`, so search reads only OpenAI's cached index;
 * healthcare configurations then search only their clinical index.
 */
export const cfgProvidersOpenaiExternalWebAccess = register({
	id: "providers.openaiExternalWebAccess",
	type: "boolean",
	default: true,
	ui: {
		tab: "providers",
		group: "Services",
		label: "OpenAI 实时网络搜索",
		description:
			"允许 OpenAI API 网络搜索抓取实时页面。关闭时仅搜索 OpenAI 的缓存索引；医疗健康模型仅搜索其临床索引。",
	},
});

export const cfgProvidersFireworksTier = register({
	id: "providers.fireworksTier",
	type: "enum",
	values: ["standard", "priority"] as const,
	default: "standard",
	ui: {
		tab: "providers",
		group: "Fireworks",
		label: "Fireworks 层级",
		description:
			'Fireworks 请求的服务路径。Priority 发送 `service_tier: "priority"`，高峰时更可靠但价格更高；Standard 不发送。Fast）（`-fast`）模型忽略此项——Fast 是自己的服务路径。',
		options: [
			{ value: "standard", label: "Standard", description: "默认服务路径（无 service_tier）" },
			{
				value: "priority",
				label: "Priority",
				description: "优先服务路径：更可靠，词元溢价",
			},
		],
	},
});

export const cfgProvidersTinyModelDevice = register({
	id: "providers.tinyModelDevice",
	type: "enum",
	values: TINY_MODEL_DEVICE_SETTING_VALUES,
	default: TINY_MODEL_DEVICE_DEFAULT,
	env: {
		name: "PI_TINY_DEVICE",
		parse: raw => TINY_MODEL_DEVICE_SETTING_VALUES.find(value => value === raw.trim().toLowerCase()),
	},
	ui: {
		tab: "providers",
		group: "Tiny 模型",
		label: "Tiny 模型设备",
		description:
			"本地 tiny 模型的推理后端（标题+记忆）：ONNX 执行服务商，或 `mlx` 下载 MLX 权重并在 Apple silicon 上通过 mlx-lm 运行。默认只用 CPU ONNX。PI_TINY_DEVICE 环境变量覆盖此项。",
		options: TINY_MODEL_DEVICE_SETTING_OPTIONS,
	},
});

export const cfgProvidersTinyModelDtype = register({
	id: "providers.tinyModelDtype",
	type: "enum",
	values: TINY_MODEL_DTYPE_SETTING_VALUES,
	default: TINY_MODEL_DTYPE_DEFAULT,
	env: {
		name: "PI_TINY_DTYPE",
		parse: raw => TINY_MODEL_DTYPE_SETTING_VALUES.find(value => value === raw.trim().toLowerCase()),
	},
	ui: {
		tab: "providers",
		group: "Tiny 模型",
		label: "Tiny 模型精度",
		description:
			"本地 tiny 模型的 ONNX 量化/精度。默认用每个模型自带的 dtype（q4）；更低更快，更高更准。MLX 后端忽略此项（其仓库已预量化 4-bit）。PI_TINY_DTYPE 环境变量覆盖此项。",
		options: TINY_MODEL_DTYPE_SETTING_OPTIONS,
	},
});

export const cfgProvidersAutoThinkingMaxEffort = register({
	id: "providers.autoThinkingMaxEffort",
	type: "enum",
	values: ["xhigh", "max"] as const,
	default: "xhigh",
	ui: {
		tab: "model",
		group: "Thinking",
		label: "自动思考上限",
		description:
			"`auto` 分类器可解析的最高 effort。`xhigh` 让分类器停在顶下一级，只有显式 `ultrathink` 才到 `max`；`max` 允许分类器判定为特别的轮次在暴露顶级的模型上按顶级计费。",
		condition: "autoThinkingActive",
		options: [
			{ value: "xhigh", label: "xhigh", description: "分类器停在 xhigh（默认）" },
			{ value: "max", label: "max", description: "模型支持时分类器可解析为 max" },
		],
	},
});

export const cfgFeaturesUnexpectedStopDetection = register({
	id: "features.unexpectedStopDetection",
	type: "enum",
	values: ["none", "mechanical", "smart"] as const,
	default: "mechanical",
	ui: {
		tab: "interaction",
		group: "Agent",
		label: "意外停止",
		description:
			"助手无可见消息就停止时自动恢复。Smart 还会用小模型分类纯文本停止。",
		options: [
			{ value: "none", label: "None", description: "Disabled" },
			{
				value: "mechanical",
				label: "Mechanical",
				description: "重试无可见助手消息的停止；工具调用除外（默认）",
			},
			{
				value: "smart",
				label: "Smart",
				description: "机械 + 小模型分类纯文本停止",
			},
		],
	},
});

export const cfgProvidersKimiApiFormat = register({
	id: "providers.kimiApiFormat",
	type: "enum",
	values: ["auto", "openai", "anthropic"] as const,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "Kimi API 格式",
		description: "Kimi Code 服务商的 API 格式（auto 跟随实时模型元数据）",
		options: [
			{ value: "auto", label: "Auto", description: "使用模型服务端声明的协议" },
			{ value: "openai", label: "OpenAI", description: "api.kimi.com" },
			{ value: "anthropic", label: "Anthropic", description: "api.moonshot.ai" },
		],
	},
});

export const cfgProvidersOpenaiWebsockets = register({
	id: "providers.openaiWebsockets",
	type: "enum",
	values: ["auto", "off", "on"] as const,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "OpenAI Codex WebSockets",
		description: "仅 OpenAI Codex 模型的 WebSocket 策略",
		options: [
			{ value: "auto", label: "Auto", description: "Use Codex model defaults" },
			{ value: "off", label: "Off", description: "为 OpenAI Codex 模型禁用 WebSocket" },
			{ value: "on", label: "On", description: "为 OpenAI Codex 模型强制 WebSocket" },
		],
	},
});

export const cfgProvidersOpenaiResponsesWebsockets = register({
	id: "providers.openaiResponsesWebsockets",
	type: "boolean",
	default: false,
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "OpenAI Responses WebSockets",
		description: "为目录支持的标准 Responses 模型启用；模型或请求为 false 时禁用",
	},
});

export const cfgProvidersOpenaiLiveSteering = register({
	id: "providers.openaiLiveSteering",
	type: "boolean",
	default: false,
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "OpenAI 实时操纵",
		description:
			"GPT-6 响应流式输出期间输入的消息，经 Codex WebSocket 直接送达该响应，而非等到下一个工具边界",
	},
});

export const cfgProvidersMuseCodeStoreResponses = register({
	id: "providers.muse-code.storeResponses",
	type: "boolean",
	default: false,
	env: "PI_MUSE_STORE_RESPONSES",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "Muse Code 存储响应",
		description:
			"把 Muse Code 结果存在 Meta 服务器上，连接断开的轮次可恢复而非重跑。存储的运行会把提示词与输出留在 Meta 一侧。",
	},
});
// Process-wide too, so side requests that call `completeSimple`/`streamSimple`
// directly (titles, commit messages, memories) follow the setting.
effect(cfgProvidersMuseCodeStoreResponses, enabled => configureProviderStoreResponses({ "muse-code": enabled }));

export const cfgProvidersOpenaiCodexDaybreak = register({
	id: "providers.openai-codex.daybreak",
	type: "boolean",
	default: true,
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "Codex Daybreak Blue",
		description:
			"自动为有资格的 ChatGPT 账号请求 Daybreak Blue cyber 访问计划。OpenAI 可能用 Daybreak Blue 会话内容改进模型。不覆盖专属 Daybreak Blue 模型（gpt-daybreak-blue-*），它们仍可能作为 Daybreak 会话运行。",
	},
});
// Sessions pass their own value per request; this process-wide default covers
// callers without a session stream function (titles, commit messages, memories).
effect(cfgProvidersOpenaiCodexDaybreak, enabled => configureCodexAccessPrograms(enabled));

export const cfgProvidersCacheRetention = register({
	id: "providers.cacheRetention",
	type: "enum",
	values: CACHE_RETENTION_SETTING_VALUES,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "提示词缓存保留",
		description:
			"转发给支持方（Anthropic、Bedrock、OpenRouter、OpenAI）的提示词缓存保留策略",
		options: [
			{
				value: "auto",
				label: "Auto",
				description:
					"服务商默认——Anthropic OAuth 订阅会话默认 1h，API key 用 5m；PI_CACHE_RETENTION 仍生效",
			},
			{
				value: "short",
				label: "短（5m）",
				description: "最便宜的缓存写入；配合缓存预热让短条目在空闲时保活",
			},
			{
				value: "long",
				label: "长（1h+）",
				description:
					"支持处更长 TTL（Anthropic/Bedrock 1h，OpenAI GPT-5.6+ Responses 12h）；写入更贵，仅在活跃运行中预热",
			},
			{ value: "none", label: "Off", description: "Disable prompt caching and cache-affinity routing" },
		],
	},
});

export const cfgProvidersCacheWarming = register({
	id: "providers.cacheWarming",
	type: "enum",
	values: ["off", "streaming", "idle"] as const,
	default: "idle",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "缓存预热",
		description:
			"在上次请求的 prompt-cache 条目即将过期前刷新（Anthropic 用 max_tokens 0 预热，其他用一词元重放）",
		options: [
			{ value: "off", label: "Off", description: "Disable cache warming" },
			{
				value: "streaming",
				label: "Streaming",
				description: "在长工具执行期间保护昂贵前缀；代理稳定后停止",
			},
			{
				value: "idle",
				label: "Idle",
				description:
					"预期节省高于成本底线时，也在运行之间刷新 5 分钟条目",
			},
		],
	},
});

export const cfgProvidersCacheWarmingStrategy = register({
	id: "providers.cacheWarmingStrategy",
	type: "enum",
	values: ["auto", "keepalive", "compact"] as const,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "缓存预热策略",
		description:
			"刷新不再划算后长工具调用如何桥接：在缓存过期前压缩历史，或任其过期",
		options: [
			{
				value: "auto",
				label: "Auto",
				description:
					"刷新花费保持在更便宜的买断价内时刷新，然后压缩大 prompt 或让条目过期",
			},
			{ value: "keepalive", label: "保持存活", description: "从不压缩；刷新直到它不再划算" },
			{
				value: "compact",
				label: "Compact",
				description: "prompt 达到 bridge 压缩阈值后，在第一个决策点压缩",
			},
		],
	},
});

export const cfgProvidersCacheWarmingCompactPercent = register({
	id: "providers.cacheWarmingCompactPercent",
	type: "number",
	default: 60,
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "缓存桥接压缩百分比",
		description:
			"prompt 须达到上下文窗口的多少比例，长工具调用才可用压缩桥接；取它与词元上限中的较小者",
		options: [
			{ value: "40", label: "40%" },
			{ value: "50", label: "50%" },
			{ value: "60", label: "60%" },
			{ value: "70", label: "70%" },
			{ value: "80", label: "80%" },
		],
	},
});

export const cfgProvidersCacheWarmingCompactTokens = register({
	id: "providers.cacheWarmingCompactTokens",
	type: "number",
	default: 150_000,
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "缓存桥接压缩词元数",
		description:
			"长工具调用可用压缩桥接的起始 prompt 词元数；取它与窗口百分比中的较小者",
		options: [
			{ value: "50000", label: "50K 词元" },
			{ value: "100000", label: "100K 词元" },
			{ value: "150000", label: "150K 词元" },
			{ value: "200000", label: "200K 词元" },
			{ value: "300000", label: "300K 词元" },
		],
	},
});

export const cfgProvidersStreamFirstEventTimeoutSeconds = register({
	id: "providers.streamFirstEventTimeoutSeconds",
	type: "number",
	default: -1,
	ui: {
		tab: "providers",
		group: "Timeouts",
		label: "流首事件超时",
		description:
			"等待首个模型流事件的秒数；-1 用服务商/环境默认，0 禁用看门狗",
		options: [
			{ value: "-1", label: "Auto", description: "使用服务商默认与 PI_* 超时环境变量" },
			{ value: "0", label: "Off", description: "Disable first-event timeout" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
			{ value: "1800", label: "30 分钟" },
		],
	},
});

export const cfgProvidersStreamIdleTimeoutSeconds = register({
	id: "providers.streamIdleTimeoutSeconds",
	type: "number",
	default: -1,
	ui: {
		tab: "providers",
		group: "Timeouts",
		label: "流空闲超时",
		description:
			"模型流在事件之间可静默的秒数；-1 用服务商/环境默认，0 禁用看门狗",
		options: [
			{ value: "-1", label: "Auto", description: "使用服务商默认与 PI_* 超时环境变量" },
			{ value: "0", label: "Off", description: "Disable idle timeout" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
			{ value: "1800", label: "30 分钟" },
		],
	},
});

export const cfgProvidersOpenrouterVariant = register({
	id: "providers.openrouterVariant",
	type: "enum",
	values: ["default", "nitro", "floor", "online", "exacto"] as const,
	default: "default",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "OpenRouter Routing（路由）",
		description:
			"追加到 OpenRouter 模型 ID 的默认路由变体后缀（选择器已指定变体时被覆盖）",
		options: [
			{ value: "default", label: "Default", description: "不加后缀；使用 OpenRouter 默认路由" },
			{ value: "nitro", label: ":nitro", description: "优先吞吐 / 最低延迟" },
			{ value: "floor", label: ":floor", description: "优先最便宜的服务商" },
			{ value: "online", label: ":online", description: "启用 OpenRouter 的网络搜索插件" },
			{
				value: "exacto",
				label: ":exacto",
				description: "精选的高质量服务商（仅部分模型定义了）",
			},
		],
	},
});

export const cfgProvidersFetch = register({
	id: "providers.fetch",
	type: "enum",
	values: ["auto", "local", "parallel", "firecrawl", "jina"] as const,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Services",
		label: "Fetch Provider（抓取后端）",
		description: "fetch/read URL 工具的读取后端优先级",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "优先级：local > parallel > firecrawl > jina",
			},
			{ value: "local", label: "Local", description: "进程内读取引擎（始终可用）" },
			{ value: "parallel", label: "Parallel", description: "需要 PARALLEL_API_KEY" },
			{ value: "firecrawl", label: "Firecrawl", description: "需要 FIRECRAWL_API_KEY" },
			{ value: "jina", label: "Jina", description: "使用 r.jina.ai 读取器（JINA_API_KEY 可选）" },
		],
	},
});

/**
 * Whether `web_search` and the URL reader may use third-party services the user
 * holds no credential for. Off, they stick to configured services; a per-request
 * `omp q --model` selector still runs.
 */
export const cfgProvidersWebKeyless = register({
	id: "providers.webKeyless",
	type: "boolean",
	default: true,
	ui: {
		tab: "providers",
		group: "Services",
		label: "免 Key Web 服务",
		description:
			"允许 web 搜索与 URL 读取使用无需凭据的第三方服务：keyless 的 Parallel、Exa、Firecrawl、Keenable、Perplexity、Jina reader 与被抓取的引擎（Startpage、DuckDuckGo、Ecosia、Google、Mojeek、Hacker News）。关闭时只运行你配置的服务。",
	},
});

/** A saved-reset window with its own auto-redeem consent. */
export type ResetWindow = "5h" | "weekly" | "fable";

function resetWindowSetting<const Id extends string>(id: Id, label: string, description: string) {
	return register({
		id,
		type: "enum",
		values: ["unset", "yes", "no"] as const,
		default: "unset" as const,
		ui: {
			tab: "providers",
			group: "Services",
			label,
			description: `${description} 未设置时在消耗前询问，且绝不会在没有提示的情况下消耗；yes 直接消耗不再询问；no 从不消耗。`,
			options: [
				{ value: "unset", label: "Unset", description: "支出前先询问；没有提示绝不支出。" },
				{ value: "yes", label: "Yes", description: "不问即用符合条件的已存重置额度。" },
				{ value: "no", label: "No", description: "本窗口永不支出已存重置额度。" },
			],
		},
	});
}

// Codex saved rate-limit resets (auto-redeem)
export const cfgCodexResetsAutoRedeem5h = resetWindowSetting(
	"codexResets.autoRedeem5h",
	"Codex Auto-Redeem Saved Resets（自动兑换已存重置·5小时）",
	"为仅限 5 小时的封锁和最快聊天窗口为 5h 的到期积分花费已存的 Codex 重置。",
);

export const cfgCodexResetsAutoRedeemWeekly = resetWindowSetting(
	"codexResets.autoRedeemWeekly",
	"Codex 自动兑换已存重置（周）",
	"为周级封锁和最快聊天窗口为周的到期积分花费已存的 Codex 重置。仅由短 429 等待得知的封锁需要 Codex 两个窗口。",
);

export const cfgCodexResetsMinBlockedMinutes = register({
	id: "codexResets.minBlockedMinutes",
	type: "number",
	default: 60,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Codex 自动兑换最小封锁",
		description:
			"仅当自然解除——耗尽的 5h/周窗口中最晚的重置——至少在这么多分钟后才自动兑换（别为省短等待花掉稀缺积分）。调大它（如 360）可忽略仅限 5 小时的封锁。",
	},
});

export const cfgCodexResetsKeepCredits = register({
	id: "codexResets.keepCredits",
	type: "number",
	default: 0,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Codex 自动兑换预留",
		description:
			"已存重置少于此数时绝不自动花费（0 = 最后一个积分可自动花掉）。即将过期的积分例外——过期的预留积分什么都保不住。",
	},
});

export const cfgCodexResetsSalvageHorizonHours = register({
	id: "codexResets.salvageHorizonHours",
	type: "number",
	default: 12,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Codex 重置挽救窗口",
		description:
			"启用自动兑换时，任一聊天窗口有可观察用量时，在到期前这么多小时内花掉一个已存 Codex 重置。0 禁用提前挽救；5 分钟内过期的积分无论用量如何仍会尝试。",
	},
});

export const cfgCodexResetsExpirySalvage = register({
	id: "codexResets.expirySalvage",
	type: "boolean",
	default: true,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Codex 重置过期抢救",
		description:
			"抢救即将过期的已保存 Codex 重置，即使没有聊天窗口耗尽（一次完整重置会作废剩余的任何每周余量并重开窗口）。关闭：自动兑换只恢复已耗尽、被阻塞的账号，即将过期的额度任其失效，包括最后 5 分钟的机会。",
	},
});

/** Codex saved-reset auto-redeem policy (`codexResets.*`). */
export const cfgCodexResets = combine({
	autoRedeem5h: cfgCodexResetsAutoRedeem5h,
	autoRedeemWeekly: cfgCodexResetsAutoRedeemWeekly,
	minBlockedMinutes: cfgCodexResetsMinBlockedMinutes,
	keepCredits: cfgCodexResetsKeepCredits,
	salvageHorizonHours: cfgCodexResetsSalvageHorizonHours,
	expirySalvage: cfgCodexResetsExpirySalvage,
});

/** Whether automatic reset redemption asks first, spends, or remains disabled. */
export type ResetAutoRedeemMode = SettingValueOf<typeof cfgCodexResetsAutoRedeem5h>;

// Claude Cedar/Juniper/Fable rate-limit resets (independent auto-redeem consent)
export const cfgClaudeResetsAutoRedeem5h = resetWindowSetting(
	"claudeResets.autoRedeem5h",
	"Claude 自动兑换已存重置（5h）",
	"为仅限 5 小时的封锁和覆盖上限为 5h 的到期授权花费 Claude Cedar 或 Juniper 重置。",
);

export const cfgClaudeResetsAutoRedeemWeekly = resetWindowSetting(
	"claudeResets.autoRedeemWeekly",
	"Claude 自动兑换已存重置（周）",
	"为周级或模型范围的封锁和覆盖上限为周的到期授权花费 Claude Cedar 重置。",
);

export const cfgClaudeResetsAutoRedeemFable = resetWindowSetting(
	"claudeResets.autoRedeemFable",
	"Claude 自动兑换 Fable 重置",
	"花费 Claude Fable 启动重置，它恢复 Fable 周用量加 5h 窗口。仅此设置管辖它们。",
);

export const cfgClaudeResetsMinBlockedMinutes = register({
	id: "claudeResets.minBlockedMinutes",
	type: "number",
	default: 60,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Claude 自动兑换最小封锁",
		description:
			"仅当自然解除——耗尽的被覆盖窗口中最晚的重置——至少在这么多分钟后才自动兑换。仅限 5 小时的重置绝不用于周级或模型范围的封锁。",
	},
});

export const cfgClaudeResetsKeepCredits = register({
	id: "claudeResets.keepCredits",
	type: "number",
	default: 0,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Claude 自动兑换预留",
		description:
			"至少保留这么多 Claude 重置（0 允许最后一个符合条件的重置被自动花掉）。预留适用于提前挽救，但不适用于 5 分钟内过期的符合条件的重置。",
	},
});

export const cfgClaudeResetsSalvageHorizonHours = register({
	id: "claudeResets.salvageHorizonHours",
	type: "number",
	default: 12,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Claude 重置挽救窗口",
		description:
			"启用自动兑换时，被覆盖窗口有可观察用量时，在到期前这么多小时内使用一个服务端选择的 Cedar 重置。0 禁用提前挽救；5 分钟内过期的符合条件的 Cedar 或 Juniper 重置无论用量或预留如何仍会尝试。服务商限额要求仍适用。",
	},
});

/** Claude reset auto-redeem policy (`claudeResets.*`), independent of {@link cfgCodexResets}. */
export const cfgClaudeResets = combine({
	autoRedeem5h: cfgClaudeResetsAutoRedeem5h,
	autoRedeemWeekly: cfgClaudeResetsAutoRedeemWeekly,
	autoRedeemFable: cfgClaudeResetsAutoRedeemFable,
	minBlockedMinutes: cfgClaudeResetsMinBlockedMinutes,
	keepCredits: cfgClaudeResetsKeepCredits,
	salvageHorizonHours: cfgClaudeResetsSalvageHorizonHours,
});

/** Each provider's saved-reset window settings: the only keys a consent answer is saved to. */
export const resetWindowSettings: Record<
	"openai-codex" | "anthropic",
	Partial<Record<ResetWindow, Setting<ResetAutoRedeemMode>>>
> = {
	"openai-codex": { "5h": cfgCodexResetsAutoRedeem5h, weekly: cfgCodexResetsAutoRedeemWeekly },
	anthropic: {
		"5h": cfgClaudeResetsAutoRedeem5h,
		weekly: cfgClaudeResetsAutoRedeemWeekly,
		fable: cfgClaudeResetsAutoRedeemFable,
	},
};

/** Each saved-reset window's consent; a window a provider lacks reads as `no`. */
export type ResetWindowModes = Partial<Record<ResetWindow, ResetAutoRedeemMode>>;

/** The current consent of every saved-reset window `provider` has. */
export function resetWindowModes(provider: "openai-codex" | "anthropic", scope: ScopeLike): ResetWindowModes {
	const modes: ResetWindowModes = {};
	for (const [window, setting] of Object.entries(resetWindowSettings[provider])) {
		modes[window as ResetWindow] = setting.get(scope);
	}
	return modes;
}

export const cfgProviderAppendOnlyContext = register({
	id: "provider.appendOnlyContext",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "auto",
	ui: {
		tab: "providers",
		group: "Protocol",
		label: "Append-Only Context（追加式上下文）",
		description:
			"缓存系统提示词 + 工具规格，并保持 append-only 消息日志，让服务商前缀缓存（DeepSeek、小米/SGLang、Anthropic）命中率最大化。Auto 为已知前缀缓存服务商启用。",
		options: [
			{ value: "auto", label: "Auto", description: "为已知前缀缓存服务商启用（推荐）" },
			{ value: "on", label: "On", description: "Always enable append-only context" },
			{ value: "off", label: "Off", description: "Disable append-only context" },
		],
	},
});

export const cfgThinkingBudgetsMinimal = register({ id: "thinkingBudgets.minimal", type: "number", default: 1024 });

export const cfgThinkingBudgetsLow = register({ id: "thinkingBudgets.low", type: "number", default: 2048 });

export const cfgThinkingBudgetsMedium = register({ id: "thinkingBudgets.medium", type: "number", default: 8192 });

export const cfgThinkingBudgetsHigh = register({ id: "thinkingBudgets.high", type: "number", default: 16384 });

export const cfgThinkingBudgetsXhigh = register({ id: "thinkingBudgets.xhigh", type: "number", default: 32768 });

export const cfgThinkingBudgetsMax = register({ id: "thinkingBudgets.max", type: "number", default: 32768 });

/** Token budget per thinking level (`thinkingBudgets.*`) on transports that accept reasoning token budgets. */
export const cfgThinkingBudgets = combine({
	minimal: cfgThinkingBudgetsMinimal,
	low: cfgThinkingBudgetsLow,
	medium: cfgThinkingBudgetsMedium,
	high: cfgThinkingBudgetsHigh,
	xhigh: cfgThinkingBudgetsXhigh,
	max: cfgThinkingBudgetsMax,
});

/** Rejects a cost threshold that is not a positive USD amount. */
function validateCostThreshold(id: string): (raw: unknown) => void {
	return raw => {
		if (raw === undefined || raw === null || (typeof raw === "number" && Number.isFinite(raw) && raw > 0)) return;
		throw new Error(`无效的 ${id}：应为正数美元金额，实际为 ${Bun.inspect(raw)}。`);
	};
}

/** Session-tree spend (USD) at which omp warns once; `--warn-cost` overrides it for one run. */
export const cfgSessionWarnCost = register({
	id: "session.warnCost",
	type: "number",
	default: undefined,
	validate: validateCostThreshold("session.warnCost"),
});

/** Session-tree spend (USD) at which omp stops sending model requests; `--max-cost` overrides it for one run. */
export const cfgSessionMaxCost = register({
	id: "session.maxCost",
	type: "number",
	default: undefined,
	validate: validateCostThreshold("session.maxCost"),
});
