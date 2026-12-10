/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

const HINDSIGHT_RECALL_TYPES_DEFAULT: string[] = ["world", "experience"];
const HINDSIGHT_CONVERSATION_TAGS_DEFAULT: string[] = [];

/** Integer `HINDSIGHT_*` variables: base-10 `parseInt` prefix (`5000ms` → 5000, `2.5` → 2); other text is unset. */
function parseEnvInteger(raw: string): number | undefined {
	const value = Number.parseInt(raw, 10);
	return Number.isFinite(value) ? value : undefined;
}

// Hindsight (https://hindsight.vectorize.io)
export const cfgHindsightApiUrl = register({
	id: "hindsight.apiUrl",
	env: "HINDSIGHT_API_URL",
	type: "string",
	default: "http://localhost:8888",
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight API URL",
		description: "Hindsight 服务器 URL（Cloud 或自托管）",
		condition: "hindsightActive",
	},
});

export const cfgHindsightApiToken = register({
	id: "hindsight.apiToken",
	env: "HINDSIGHT_API_TOKEN",
	type: "string",
	credential: true,
	default: undefined,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight API Token",
		description: "认证 Hindsight 服务器的 bearer token",
		condition: "hindsightActive",
	},
});

export const cfgHindsightBankId = register({
	id: "hindsight.bankId",
	env: "HINDSIGHT_BANK_ID",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Bank ID",
		description: "记忆 bank 标识符（默认：项目名）",
		condition: "hindsightActive",
	},
});

export const cfgHindsightBankIdPrefix = register({ id: "hindsight.bankIdPrefix", type: "string", default: undefined });

export const cfgHindsightScoping = register({
	id: "hindsight.scoping",
	env: "HINDSIGHT_SCOPING",
	type: "enum",
	values: ["global", "per-project", "per-project-tagged"] as const,
	default: "per-project-tagged",
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Scoping",
		description:
			"global = 一个共享 bank；per-project = 每 cwd 独立 bank；per-project-tagged = 共享 bank 加项目标签，召回时全局+项目记忆合并",
		options: [
			{
				value: "global",
				label: "Global",
				description: "一个共享 bank——所有项目看到相同记忆",
			},
			{
				value: "per-project",
				label: "Per project",
				description: "每 cwd 基名独立 bank——项目互不可见对方记忆",
			},
			{
				value: "per-project-tagged",
				label: "按项目（标签）",
				description:
					"共享 bank，记忆带 project:<cwd> 标签。召回时项目记忆与未标全局记忆一起出现",
			},
		],
		condition: "hindsightActive",
	},
});

export const cfgHindsightGlobalScope = register({
	id: "hindsight.globalScope",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Global Scope",
		description:
			"让 retain 与 learn 接受 scope: global，存储不带项目标签的记忆，使每个项目都能召回。需要 global 或 per-project-tagged 范围",
		condition: "hindsightActive",
	},
});

export const cfgHindsightBankMission = register({
	id: "hindsight.bankMission",
	env: "HINDSIGHT_BANK_MISSION",
	type: "string",
	default: undefined,
});

export const cfgHindsightRetainMission = register({
	id: "hindsight.retainMission",
	type: "string",
	default: undefined,
});

export const cfgHindsightAutoRecall = register({
	id: "hindsight.autoRecall",
	env: "HINDSIGHT_AUTO_RECALL",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Auto Recall",
		description: "每个会话第一轮召回记忆",
		condition: "hindsightActive",
	},
});

export const cfgHindsightAutoRetain = register({
	id: "hindsight.autoRetain",
	env: "HINDSIGHT_AUTO_RETAIN",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Auto Retain",
		description: "每 N 轮及会话边界留存记录",
		condition: "hindsightActive",
	},
});

export const cfgHindsightRetainMode = register({
	id: "hindsight.retainMode",
	env: "HINDSIGHT_RETAIN_MODE",
	type: "enum",
	values: ["full-session", "last-turn"] as const,
	default: "full-session",
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Retain Mode",
		description: "full-session = 每会话 upsert 一份文档，last-turn = 分块",
		options: [
			{
				value: "full-session",
				label: "Full session",
				description: "每会话 upsert 一份文档（推荐）",
			},
			{ value: "last-turn", label: "Last turn", description: "Chunked retention sliced by turn boundaries" },
		],
		condition: "hindsightActive",
	},
});

export const cfgHindsightRetainEveryNTurns = register({
	id: "hindsight.retainEveryNTurns",
	env: { name: "HINDSIGHT_RETAIN_EVERY_N_TURNS", parse: parseEnvInteger },
	type: "number",
	default: 3,
});

export const cfgHindsightRetainOverlapTurns = register({
	id: "hindsight.retainOverlapTurns",
	type: "number",
	default: 2,
});

export const cfgHindsightRetainContext = register({ id: "hindsight.retainContext", type: "string", default: "omp" });

export const cfgHindsightConversationTags = register({
	id: "hindsight.conversationTags",
	type: "array",
	default: HINDSIGHT_CONVERSATION_TAGS_DEFAULT,
});

export const cfgHindsightRecallBudget = register({
	id: "hindsight.recallBudget",
	env: "HINDSIGHT_RECALL_BUDGET",
	type: "enum",
	values: ["low", "mid", "high"] as const,
	default: "mid",
});

export const cfgHindsightRecallMaxTokens = register({
	id: "hindsight.recallMaxTokens",
	env: { name: "HINDSIGHT_RECALL_MAX_TOKENS", parse: parseEnvInteger },
	type: "number",
	default: 1024,
});

export const cfgHindsightRecallContextTurns = register({
	id: "hindsight.recallContextTurns",
	env: { name: "HINDSIGHT_RECALL_CONTEXT_TURNS", parse: parseEnvInteger },
	type: "number",
	default: 1,
});

export const cfgHindsightRecallMaxQueryChars = register({
	id: "hindsight.recallMaxQueryChars",
	env: { name: "HINDSIGHT_RECALL_MAX_QUERY_CHARS", parse: parseEnvInteger },
	type: "number",
	default: 800,
});

export const cfgHindsightRecallTypes = register({
	id: "hindsight.recallTypes",
	type: "array",
	default: HINDSIGHT_RECALL_TYPES_DEFAULT,
});

export const cfgHindsightDebug = register({
	id: "hindsight.debug",
	env: "HINDSIGHT_DEBUG",
	type: "boolean",
	default: false,
});

export const cfgHindsightRequestTimeoutMs = register({
	id: "hindsight.requestTimeoutMs",
	env: { name: "HINDSIGHT_REQUEST_TIMEOUT_MS", parse: parseEnvInteger },
	type: "number",
	default: 30_000,
});

export const cfgHindsightReflectTimeoutMs = register({
	id: "hindsight.reflectTimeoutMs",
	env: { name: "HINDSIGHT_REFLECT_TIMEOUT_MS", parse: parseEnvInteger },
	type: "number",
	default: 120_000,
});

export const cfgHindsightRecallTimeoutMs = register({
	id: "hindsight.recallTimeoutMs",
	env: { name: "HINDSIGHT_RECALL_TIMEOUT_MS", parse: parseEnvInteger },
	type: "number",
	default: 30_000,
});

export const cfgHindsightRetainTimeoutMs = register({
	id: "hindsight.retainTimeoutMs",
	env: { name: "HINDSIGHT_RETAIN_TIMEOUT_MS", parse: parseEnvInteger },
	type: "number",
	default: 60_000,
});

export const cfgHindsightMentalModelsEnabled = register({
	id: "hindsight.mentalModelsEnabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Mental Models",
		description:
			"启动时把精选的 reflect 摘要（心智模型）读入开发者指令。加载 bank 上现有模型——不写入。配合 hindsight.mentalModelAutoSeed 可同时自动创建内置种子集。",
		condition: "hindsightActive",
	},
});

export const cfgHindsightMentalModelAutoSeed = register({
	id: "hindsight.mentalModelAutoSeed",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Hindsight",
		label: "Hindsight Mental Model Auto-Seed",
		description:
			"会话开始时创建 bank 上尚不存在的内置心智模型（project-conventions、project-decisions、user-preferences）。",
		condition: "hindsightActive",
	},
});

/** Hindsight's accepted `max_tokens` range for mental-model create/update. */
const MENTAL_MODEL_MAX_TOKENS_MIN = 256;
const MENTAL_MODEL_MAX_TOKENS_MAX = 8192;

function isMentalModelMaxTokens(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= MENTAL_MODEL_MAX_TOKENS_MIN &&
		value <= MENTAL_MODEL_MAX_TOKENS_MAX
	);
}

/**
 * Server-side completion budget for reflect/refresh of auto-seeded mental models; overrides each
 * built-in seed's `max_tokens` when set. Applied only when a model is created (seeding is create-only).
 */
export const cfgHindsightMentalModelMaxTokens = register({
	id: "hindsight.mentalModelMaxTokens",
	env: {
		name: "HINDSIGHT_MENTAL_MODEL_MAX_TOKENS",
		parse: raw => {
			const value = parseEnvInteger(raw);
			return isMentalModelMaxTokens(value) ? value : undefined;
		},
	},
	type: "number",
	default: undefined,
	validate: raw => {
		if (raw === undefined || raw === null || isMentalModelMaxTokens(raw)) return;
		throw new Error(
			`Invalid hindsight.mentalModelMaxTokens: expected an integer from ${MENTAL_MODEL_MAX_TOKENS_MIN} to ${MENTAL_MODEL_MAX_TOKENS_MAX}, got ${Bun.inspect(raw)}.`,
		);
	},
});

export const cfgHindsightMentalModelMaxRenderChars = register({
	id: "hindsight.mentalModelMaxRenderChars",
	type: "number",
	default: 16_000,
});
