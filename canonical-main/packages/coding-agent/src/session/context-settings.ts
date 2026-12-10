import {
	type AgentCompactionThresholdOverride,
	validateModelCompactionThresholds,
} from "../config/compaction-threshold";
import { combine, register, type SettingValueOf } from "../config/registry";
import {
	COMPACTION_METHOD_CHOICES,
	DEFAULT_COMPACTION_METHOD_ORDER,
	DEFAULT_IDLE_COMPACTION_METHOD_ORDER,
} from "./compaction/registry";
import { SHAPE_VARIANT_NAMES } from "@oh-my-pi/snapcompact";

const EMPTY_STRING_ARRAY: string[] = [];
const EMPTY_MODEL_COMPACTION_THRESHOLDS: Record<string, AgentCompactionThresholdOverride> = {};

export const cfgWorkspaceAdditionalDirectories = register({
	id: "workspace.additionalDirectories",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "context",
		group: "General",
		label: "额外工作区目录",
		description:
			"加入每个会话作为额外根的额外工作区目录（多根工作区）。通过 /add-dir 与 /remove-dir 实时管理。路径相对 cwd 解析；建议绝对路径。代理会被告知这些根存在并可 read/grep/glob。",
	},
});

/** Built-in context filenames. Listing them in `contextFiles.extra` would load a second copy or bypass one-per-depth shadowing. */
const BUILTIN_CONTEXT_FILE_NAMES: Record<string, true> = {
	"agents.md": true,
	"claude.md": true,
};

/** Why `entry` is not a valid `contextFiles.extra` name; undefined for a plain, non-built-in file name. */
function contextFileNameError(entry: unknown): string | undefined {
	if (typeof entry !== "string") return `contextFiles.extra 条目必须是字符串（${String(entry)}）`;
	const name = entry.trim();
	if (name === "") return "contextFiles.extra 条目不能为空";
	if (BUILTIN_CONTEXT_FILE_NAMES[name.toLowerCase()] === true) {
		return `contextFiles.extra 不能列出内置上下文文件（${name}）`;
	}
	if (name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")) {
		return `contextFiles.extra 条目必须是文件名而非路径（${name}）`;
	}
	return undefined;
}

/** Extra instruction filenames discovered in addition to AGENTS.md / CLAUDE.md. */
export const cfgContextFilesExtra = register({
	id: "contextFiles.extra",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "context",
		group: "General",
		label: "额外上下文文件",
		editor: "json",
		description:
			'随 AGENTS.md 一并加载的额外指令文件名。用名字（非路径）的 JSON 列表，如 ["AGENTS.local.md"]；[] 禁用额外文件。开始新会话以加载。',
		condition: "contextFilesExtraNotProject",
	},
	validate: raw => {
		if (raw === undefined) return;
		if (!Array.isArray(raw)) throw new Error("contextFiles.extra 必须是文件名列表");
		for (const entry of raw) {
			const error = contextFileNameError(entry);
			if (error !== undefined) throw new Error(error);
		}
	},
});

// ────────────────────────────────────────────────────────────────────────
// Context
// ────────────────────────────────────────────────────────────────────────

// Context promotion
export const cfgContextPromotionEnabled = register({
	id: "contextPromotion.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "General",
		label: "Auto-Promote Context（自动提升上下文）",
		description:
			"上下文溢出时提升到模型的 contextPromotionTarget 而非压缩。重试回退切换由\"重试模型回退\"控制",
	},
});

// Opt in to advertised maximum context windows and premium long-context
// tiers. Off preserves default windows and caps premium models before
// requests cross into their higher pricing tier.
export const cfgExtendedContext = register({
	id: "extendedContext",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "General",
		label: "扩展上下文",
		description:
			"在支持处使用更大的上下文窗口；可能产生溢价。关闭则保持默认或标准定价窗口",
	},
});

// Compaction
export const cfgCompactionEnabled = register({
	id: "compaction.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Auto-Compact（自动压缩）",
		description: "上下文过大时自动压缩",
	},
});

export const cfgCompactionExperimentalContextManagement = register({
	id: "compaction.experimentalContextManagement",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Notes-backed context windows（笔记支持的上下文窗·实验性）",
		description: "跨上下文窗口保留持久笔记与可搜索的原始历史。",
	},
});

export const cfgCompactionMidTurnEnabled = register({
	id: "compaction.midTurnEnabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Mid-Turn Compaction（轮中压缩）",
		description:
			"在下一次服务商请求前、于安全的轮中工具循环边界检查阈值；子代理总是检查，因其整个任务即一轮",
	},
});

export const cfgCompactionMethodOrder = register({
	id: "compaction.methodOrder",
	type: "array",
	default: [...DEFAULT_COMPACTION_METHOD_ORDER],
	ui: {
		tab: "context",
		group: "Compaction",
		label: "压缩方法顺序",
		description:
			"自动上下文维护的首选回退顺序；不可用或失败的方法推进到下一选择",
		options: COMPACTION_METHOD_CHOICES,
		ordered: true,
	},
});

export const cfgCompactionThresholdPercent = register({
	id: "compaction.thresholdPercent",
	type: "number",
	default: -1,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "压缩阈值",
		description: "上下文维护的百分比阈值；设为\"默认\"使用旧的基于预留的行为",
		options: [
			{ value: "default", label: "Default", description: "窗口减去保留量后，最多 690K 词元" },
			{ value: "10", label: "10%", description: "Extremely early maintenance" },
			{ value: "20", label: "20%", description: "Very early maintenance" },
			{ value: "30", label: "30%", description: "Early maintenance" },
			{ value: "40", label: "40%", description: "Moderately early maintenance" },
			{ value: "50", label: "50%", description: "Halfway point" },
			{ value: "60", label: "60%", description: "Moderate context usage" },
			{ value: "70", label: "70%", description: "Balanced" },
			{ value: "75", label: "75%", description: "Slightly aggressive" },
			{ value: "80", label: "80%", description: "Typical threshold" },
			{ value: "85", label: "85%", description: "Aggressive context usage" },
			{ value: "90", label: "90%", description: "Very aggressive" },
			{ value: "95", label: "95%", description: "Near context limit" },
		],
	},
});

export const cfgCompactionThresholdTokens = register({
	id: "compaction.thresholdTokens",
	type: "number",
	default: -1,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "压缩词元上限",
		description: "上下文维护的固定词元上限；设置后覆盖百分比",
		options: [
			{ value: "default", label: "Default", description: "Use percentage-based threshold" },
			{ value: "25000", label: "25K 词元", description: "200K 窗口的 1/8" },
			{ value: "50000", label: "50K 词元", description: "200K 窗口的 1/4" },
			{ value: "100000", label: "100K 词元", description: "200K 窗口的 1/2" },
			{ value: "150000", label: "150K 词元", description: "200K 窗口的 3/4" },
			{ value: "200000", label: "200K 词元", description: "完整标准上下文窗口" },
			{ value: "300000", label: "300K 词元", description: "大上下文窗口" },
			{ value: "500000", label: "500K 词元", description: "超大上下文窗口" },
		],
	},
});

/**
 * Per-model compaction limits for the models they match: `provider/model-id`
 * exactly, else the longest `…*` prefix. A token entry is the base the
 * threshold policy scales in place of the window (see
 * `applyModelCompactionThreshold`); a percentage entry replaces both
 * `compaction.threshold*` fields. Edited from the /models hub; a per-agent
 * `task.agentCompactionThresholdOverrides` entry still wins. A token base past a
 * model's standard window opts that model into its extended window
 * (`ModelRegistry.contextWindowTiers`).
 */
export const cfgCompactionModelThresholds = register({
	id: "compaction.modelThresholds",
	type: "record",
	default: EMPTY_MODEL_COMPACTION_THRESHOLDS,
	validate: validateModelCompactionThresholds,
});

/**
 * Whether `compaction.modelThresholds` applies. Subagent spawn turns it off for an
 * agent whose `task.agentCompactionThresholdOverrides` entry applies, so that entry
 * outranks every model entry, including ones added while the agent runs.
 */
export const cfgCompactionModelThresholdsEnabled = register({
	id: "compaction.modelThresholdsEnabled",
	type: "boolean",
	default: true,
});

export const cfgCompactionHandoffSaveToDisk = register({
	id: "compaction.handoffSaveToDisk",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "保存交接文档",
		description: "把生成的交接文档保存为 markdown 文件，供自动交接流程使用",
	},
});

/**
 * Wall-clock limit on one handoff generation. Off by default: a slow local
 * model can legitimately take many minutes, and the output cap already ends a
 * runaway stream. On expiry the handoff fails (not cancels), so automatic
 * maintenance tries its next method and `/handoff` reports the timeout.
 */
export const cfgCompactionHandoffTimeoutSeconds = register({
	id: "compaction.handoffTimeoutSeconds",
	type: "number",
	default: 0,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "交接超时",
		description:
			"移交文档生成可用的秒数，超时即失败并由自动压缩尝试下一种方式；0 表示不限制",
		options: [
			{ value: "0", label: "Off", description: "No time limit" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
			{ value: "1800", label: "30 分钟" },
		],
	},
});

export const cfgCompactionRemoteStreamingV2Enabled = register({
	id: "compaction.remoteStreamingV2Enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "远程压缩 V2",
		description: "对兼容的远程压缩模型使用 Responses 流式压缩",
	},
});

export const cfgCompactionAsyncEnabled = register({
	id: "compaction.asyncEnabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "异步压缩",
		description:
			"上下文接近压缩阈值时在后台推测性地摘要，阈值越过时拼接就绪的结果",
	},
});

// No default: an unset reserve tells the compaction layer the user never
// chose one, so small-window recovery may swap in the proportional reserve
// (see resolveBudgetReserveTokens). A materialized 16384 here would make
// every session look explicitly configured.
export const cfgCompactionReserveTokens = register({
	id: "compaction.reserveTokens",
	type: "number",
	default: undefined,
});

// No default: unset keeps the summary budget at min(0.8 × reserve, 16384),
// the ceiling that keeps large-window summaries compressing (#7008).
export const cfgCompactionSummaryMaxTokens = register({
	id: "compaction.summaryMaxTokens",
	type: "number",
	default: undefined,
});

export const cfgCompactionKeepRecentTokens = register({
	id: "compaction.keepRecentTokens",
	type: "number",
	default: 20000,
});

export const cfgCompactionAutoContinue = register({ id: "compaction.autoContinue", type: "boolean", default: true });

export const cfgCompactionRemoteEndpoint = register({
	id: "compaction.remoteEndpoint",
	type: "string",
	default: undefined,
});

export const cfgCompactionV2RetainedMessageBudget = register({
	id: "compaction.v2RetainedMessageBudget",
	type: "number",
	default: 64000,
});

// Idle compaction
export const cfgCompactionIdleEnabled = register({
	id: "compaction.idleEnabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Idle Compaction（空闲压缩）",
		description:
			"空闲超过阈值时压缩上下文（暖前缀方法在空闲计时器上运行；无前缀方法在冷恢复时运行）",
	},
});

export const cfgCompactionIdleMethodOrder = register({
	id: "compaction.idleMethodOrder",
	type: "array",
	default: [...DEFAULT_IDLE_COMPACTION_METHOD_ORDER],
	ui: {
		tab: "context",
		group: "Compaction",
		label: "空闲压缩方法顺序",
		description:
			"空闲压缩的首选回退顺序；无前缀方法（spotlight、shake、smolscan、snapcompact）让位于冷恢复，而热前缀方法（remote、handoff、soft）在空闲计时器上运行",
		options: COMPACTION_METHOD_CHOICES,
		ordered: true,
	},
});

export const cfgCompactionIdleThresholdTokens = register({
	id: "compaction.idleThresholdTokens",
	type: "number",
	default: 200000,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Idle Compaction Threshold（空闲压缩阈值）",
		description: "触发空闲压缩的词元数阈值",
		options: [
			{ value: "100000", label: "100K 词元" },
			{ value: "200000", label: "200K 词元" },
			{ value: "300000", label: "300K 词元" },
			{ value: "400000", label: "400K 词元" },
			{ value: "500000", label: "500K 词元" },
			{ value: "600000", label: "600K 词元" },
			{ value: "700000", label: "700K 词元" },
			{ value: "800000", label: "800K 词元" },
			{ value: "900000", label: "900K 词元" },
		],
	},
});

export const cfgCompactionIdleTimeoutSeconds = register({
	id: "compaction.idleTimeoutSeconds",
	type: "number",
	default: 300,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Idle Compaction Delay（空闲压缩延迟）",
		description:
			"压缩前的空闲等待秒数；若提示词缓存为 1 小时，压缩改为在缓存过期前运行",
		options: [
			{ value: "60", label: "1 minute" },
			{ value: "120", label: "2 minutes" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
			{ value: "1800", label: "30 分钟" },
			{ value: "3600", label: "1 小时" },
		],
	},
});

export const cfgCompactionSupersedeReads = register({
	id: "compaction.supersedeReads",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Supersede Stale Reads（取代过期读取）",
		description: "同一文件被再次读取时裁剪较旧的读取结果（感知缓存，每轮执行）",
	},
});

export const cfgCompactionDropUseless = register({
	id: "compaction.dropUseless",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Elide Uneventful Results（省略无效结果）",
		description:
			"裁剪被标记为上下文无用（无匹配、等待超时）的工具结果——一旦被消费即裁剪（感知缓存）",
	},
});

export const cfgCompactionSpotlightTargetTokens = register({
	id: "compaction.spotlightTargetTokens",
	type: "number",
	default: 64000,
	ui: {
		tab: "context",
		group: "Compaction",
		label: "Spotlight 目标词元数",
		description: "Spotlight 上下文压缩与逐步裁剪的目标词元预算",
		options: [
			{ value: "32000", label: "32K tokens" },
			{ value: "48000", label: "48K tokens" },
			{ value: "64000", label: "64K tokens" },
			{ value: "96000", label: "96K tokens" },
			{ value: "128000", label: "128K tokens" },
		],
	},
});

/** Every `compaction.*` setting as one memoized snapshot (the configured compaction policy). */
export const cfgCompaction = combine({
	enabled: cfgCompactionEnabled,
	experimentalContextManagement: cfgCompactionExperimentalContextManagement,
	methodOrder: cfgCompactionMethodOrder,
	thresholdPercent: cfgCompactionThresholdPercent,
	thresholdTokens: cfgCompactionThresholdTokens,
	reserveTokens: cfgCompactionReserveTokens,
	summaryMaxTokens: cfgCompactionSummaryMaxTokens,
	keepRecentTokens: cfgCompactionKeepRecentTokens,
	midTurnEnabled: cfgCompactionMidTurnEnabled,
	asyncEnabled: cfgCompactionAsyncEnabled,
	handoffSaveToDisk: cfgCompactionHandoffSaveToDisk,
	handoffTimeoutSeconds: cfgCompactionHandoffTimeoutSeconds,
	autoContinue: cfgCompactionAutoContinue,
	remoteEndpoint: cfgCompactionRemoteEndpoint,
	remoteStreamingV2Enabled: cfgCompactionRemoteStreamingV2Enabled,
	v2RetainedMessageBudget: cfgCompactionV2RetainedMessageBudget,
	idleEnabled: cfgCompactionIdleEnabled,
	idleMethodOrder: cfgCompactionIdleMethodOrder,
	idleThresholdTokens: cfgCompactionIdleThresholdTokens,
	idleTimeoutSeconds: cfgCompactionIdleTimeoutSeconds,
	supersedeReads: cfgCompactionSupersedeReads,
	dropUseless: cfgCompactionDropUseless,
	spotlightTargetTokens: cfgCompactionSpotlightTargetTokens,
});

/**
 * Configured compaction policy ({@link cfgCompaction}). `baseWindowTokens` is
 * never configured directly: a `compaction.modelThresholds` token entry sets it
 * for its model (see `applyModelCompactionThreshold`).
 */
export type CompactionSettings = SettingValueOf<typeof cfgCompaction> & { baseWindowTokens?: number };

// Experimental: snapcompact inline imaging (transient, per-request; never persisted)
export const cfgSnapcompactSystemPrompt = register({
	id: "snapcompact.systemPrompt",
	type: "enum",
	values: ["none", "agents-md", "all"] as const,
	default: "none",
	ui: {
		tab: "context",
		group: "Experimental",
		label: "Snapcompact System Prompt（快照压缩系统提示词）",
		description:
			"实验性：把选定的系统提示词文本渲染为致密 PNG 图并附加到首条用户消息（仅视觉模型）。省词元；但转成图的文本失去提示词缓存。",
		options: [
			{ value: "none", label: "None", description: "系统提示词保留为文本。" },
			{
				value: "agents-md",
				label: "AGENTS.md",
				description: "仅在省词元时把已加载的上下文文件指令转为图片。",
			},
			{
				value: "all",
				label: "All",
				description: "在省词元时把整个系统提示词转为图片。",
			},
		],
	},
});

export const cfgSnapcompactToolResults = register({
	id: "snapcompact.toolResults",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "Experimental",
		label: "Snapcompact Tool Results（快照压缩工具结果）",
		description:
			"实验性：把大型工具结果（含最新一条）渲染为致密 PNG 图替代文本（仅视觉模型）。对累积的搜索与命令输出省词元；除非已知模型能精确按图编辑，否则 read 结果仍为文本。",
	},
});

export const cfgToolsFormat = register({
	id: "tools.format",
	type: "enum",
	values: [
		"auto",
		"native",
		"glm",
		"hermes",
		"kimi",
		"xml",
		"anthropic",
		"deepseek",
		"harmony",
		"qwen3",
		"gemini",
		"gemma",
		"minimax",
	] as const,
	default: "auto",
	ui: {
		tab: "context",
		group: "Experimental",
		label: "Tool Calling Mode（工具调用模式）",
		description:
			"控制工具如何暴露给模型。Auto 用服务商原生工具调用，除非所选模型标记为不支持，则回退到 GLM 自有方言。Native 强制服务商原生工具；其他取值强制对应的自有方言。",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "使用原生工具调用，除非已知该模型不支持。",
			},
			{ value: "native", label: "Native（原生）", description: "使用服务商原生工具调用。" },
			{ value: "glm", label: "GLM", description: "使用 GLM 风格带内工具调用。" },
			{ value: "hermes", label: "Hermes", description: "使用 Hermes 风格带内工具调用。" },
			{ value: "kimi", label: "Kimi", description: "使用 Kimi 风格带内工具调用。" },
			{ value: "xml", label: "XML", description: "使用通用 XML 带内工具调用。" },
			{ value: "anthropic", label: "Anthropic", description: "使用 Anthropic 风格带内工具调用。" },
			{ value: "deepseek", label: "DeepSeek", description: "使用 DeepSeek 风格的带内工具调用。" },
			{ value: "harmony", label: "Harmony", description: "使用 Harmony 风格的带内工具调用。" },
			{ value: "qwen3", label: "Qwen3", description: "使用 Qwen3 自有方言。" },
			{ value: "gemini", label: "Gemini", description: "使用 Gemini 自有方言。" },
			{ value: "gemma", label: "Gemma", description: "使用 Gemma 自有方言。" },
			{ value: "minimax", label: "MiniMax", description: "使用 MiniMax 自有方言。" },
		],
	},
});

export const cfgSnapcompactShape = register({
	id: "snapcompact.shape",
	type: "enum",
	values: ["auto", ...SHAPE_VARIANT_NAMES] as const,
	default: "auto",
	ui: {
		tab: "context",
		group: "Experimental",
		label: "Snapcompact frame 布局",
		description:
			"压缩归档与内联图片的网格布局。Auto 会挑选为当前模型调优的布局。成像需要一个能覆盖文本的已安装字体。",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "为当前模型挑选调优过的形状，回退到其服务商族系。",
			},
			{
				value: "8x8r-bw",
				label: "8x8 平铺，黑字",
				description: "方形单元、黑色字迹；每行在浅色高亮带上重复。",
			},
			{
				value: "8x8r-sent",
				label: "8x8 平铺，按句着色",
				description: "重复网格，墨色在句界处循环六种色相。",
			},
			{
				value: "8x8u-bw",
				label: "8x8，黑字",
				description: "方形单元，单次印刷行，黑色字迹。",
			},
			{
				value: "8x8u-sent",
				label: "8x8，按句着色",
				description: "方形单元，句调色字迹。",
			},
			{
				value: "6x6u-bw",
				label: "6x6 致密，黑字",
				description: "密集 6x6 单元，每帧容纳更多字符，黑色字迹。",
			},
			{
				value: "6x6u-sent",
				label: "6x6 致密，按句着色",
				description: "最密单元，墨色按句着色。",
			},
			{
				value: "5x8-bw",
				label: "5x8 旧版，黑字",
				description: "2576px 画幅上的原本 5x8 网格，黑色字迹。",
			},
			{
				value: "5x8-sent",
				label: "5x8 旧版，按句着色",
				description: "最早的 snapcompact 形状（形状表之前的会话渲染的就是它）。",
			},
			{
				value: "6x12-dim",
				label: "6x12，停用词变淡",
				description: "6x12 cells, black ink, function words dimmed gray.",
			},
			{
				value: "8x13-bw",
				label: "8x13，黑字",
				description: "8x13 单元，黑色字迹。",
			},
			{
				value: "8on16-bw",
				label: "8x16, black",
				description: "8x16 单元，行距加大，黑色字迹。",
			},
			{
				value: "8on22-bw",
				label: "8x22，行距加大，黑色",
				description: "8x22 单元，行距加大以免行间拥挤。OpenAI/Google 的默认值。",
			},
			{
				value: "11on16-bw",
				label: "11x16，字距加大，黑色",
				description: "11x16 单元，字符间距加大。Anthropic 的默认值。",
			},
			{
				value: "cjk16-bw",
				label: "CJK 16x22, black",
				description: "16px 宽单元，行距加大。每个宽字符占一个单元。",
			},
			{
				value: "doc-8on16-bw",
				label: "Doc 8on16, 黑墨",
				description: "两列按词折行的 8x16 单元，黑色字迹。",
			},
			{
				value: "doc-8on16-sent",
				label: "Doc 8on16, 句着色",
				description: "双栏文档版式，按句着色墨迹。",
			},
			{
				value: "doc-8on16-sent-dim",
				label: "Doc 8on16, 句着色+弱化停用词",
				description: "双栏文档版式，按句着色墨迹，功能词变淡灰。",
			},
		],
	},
});

// Branch summaries
export const cfgBranchSummaryEnabled = register({
	id: "branchSummary.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "context",
		group: "General",
		label: "分支摘要",
		description: "离开分支时提示生成摘要",
	},
});

export const cfgBranchSummaryReserveTokens = register({
	id: "branchSummary.reserveTokens",
	type: "number",
	default: 16384,
});
