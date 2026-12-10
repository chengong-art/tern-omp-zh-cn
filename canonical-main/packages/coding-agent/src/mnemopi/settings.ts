/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

// Mnemopi local SQLite memory backend.
export const cfgMnemopiDbPath = register({
	id: "mnemopi.dbPath",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi DB 路径",
		description:
			"可选的 SQLite DB 路径；开头的 ~ 表示主目录。默认为 agent 记忆目录。",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiBank = register({
	id: "mnemopi.bank",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 记忆库",
		description: "可选的共享 bank 基名。按项目模式从它派生项目本地 bank。",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiScoping = register({
	id: "mnemopi.scoping",
	type: "enum",
	values: ["global", "per-project", "per-project-tagged"] as const,
	default: "per-project",
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 范围",
		description:
			"global = 一个共享 bank；per-project = 每 cwd 独立 bank；per-project-tagged = 项目本地写入 + 全局召回可见",
		options: [
			{
				value: "global",
				label: "Global",
				description: "所有项目共享一个 Mnemopi bank",
			},
			{
				value: "per-project",
				label: "Per project",
				description: "按工作目录名保存的项目本地 Mnemopi 记忆库",
			},
			{
				value: "per-project-tagged",
				label: "按项目（标签）",
				description: "写入项目本地 bank，但召回时合并项目 + 共享结果",
			},
		],
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingVariant = register({
	id: "mnemopi.embeddingVariant",
	type: "enum",
	values: ["en", "multilingual"] as const,
	default: "en",
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "嵌入模型变体",
		description:
			"本地嵌入模型系列。en = 更强的英文模型；multilingual = 跨语言模型。更改后下次启动会重建已有记忆的嵌入。",
		options: [
			{
				value: "en",
				label: "英文（bge-base-en-v1.5）",
				description: "BAAI/bge-base-en-v1.5（768 维），仅英文",
			},
			{
				value: "multilingual",
				label: "多语言（multilingual-e5-large）",
				description: "intfloat/multilingual-e5-large（1024 维），跨语言召回",
			},
		],
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiAutoRecall = register({
	id: "mnemopi.autoRecall",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 自动召回",
		description: "每次会话首轮自动召回本地记忆",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiRecallRelevance = register({
	id: "mnemopi.recallRelevance",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "off",
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 回忆相关性",
		description:
			"注入每条自动回忆的记忆前，问 judge 模型角色它是否与任务相关",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "仅在有原生 judge 后端时过滤；否则注入每条回忆到的记忆",
			},
			{
				value: "on",
				label: "On",
				description:
					"用 judge 角色解析到的模型过滤；设备端 judge 可能只来得及判定部分记忆",
			},
			{ value: "off", label: "Off", description: "从不过滤；注入每条回忆到的记忆" },
		],
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiAutoRetain = register({
	id: "mnemopi.autoRetain",
	type: "boolean",
	default: true,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 自动留存",
		description: "把完成的对话轮次留存到本地 Mnemopi 记忆",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiPolyphonicRecall = register({
	id: "mnemopi.polyphonicRecall",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 多声道召回",
		description:
			"融合图谱、事实、向量与时序多个维度的召回，使关联记忆无需关键词匹配即可浮现",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEnhancedRecall = register({
	id: "mnemopi.enhancedRecall",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 增强召回",
		description:
			"对相同选项的重复与相似查询缓存召回结果；任何记忆写入都会清空缓存",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiProactiveLinking = register({
	id: "mnemopi.proactiveLinking",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 主动关联",
		description:
			"新记忆存入时即纳入情景图谱，并关联到相关实体与记忆",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiNoEmbeddings = register({
	id: "mnemopi.noEmbeddings",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 禁用嵌入",
		description: "强制使用确定性的纯全文检索召回，不用向量嵌入",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingModel = register({
	id: "mnemopi.embeddingModel",
	type: "string",
	default: undefined,
	// Without the env term a variant default would silently shadow a user's configured env model.
	env: { name: "MNEMOPI_EMBEDDING_MODEL", fallback: "blank" },
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 嵌入模型",
		description:
			"高级：显式嵌入模型 ID，覆盖变体设置。留空使用 mnemopi.embeddingVariant。",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingApiUrl = register({
	id: "mnemopi.embeddingApiUrl",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 嵌入 API URL",
		description: "传给 Mnemopi 的可选 OpenAI 兼容嵌入端点",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingApiKey = register({
	id: "mnemopi.embeddingApiKey",
	type: "string",
	credential: true,
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 嵌入 API 密钥",
		description: "传给 Mnemopi 的可选嵌入 API 密钥",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingQueryPrefix = register({
	id: "mnemopi.embeddingQueryPrefix",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi Embedding 查询前缀",
		description:
			"embedding 前附加到回忆查询的文本，供指令微调 embedder 用（Qwen3-Embedding、E5）；存入的记忆不带前缀嵌入",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiEmbeddingInputType = register({
	id: "mnemopi.embeddingInputType",
	type: "boolean",
	default: false,
	// Without the env term the `false` default would mask Mnemopi's own `MNEMOPI_EMBEDDING_INPUT_TYPE` fallback.
	env: { name: "MNEMOPI_EMBEDDING_INPUT_TYPE", fallback: true },
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi 嵌入输入类型",
		description:
			"在 embedding API 请求中发送 input_type（recall 用 query，存入的记忆用 passage）；NVIDIA NIM 非对称 embedder 需要它",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiLlmMode = register({
	id: "mnemopi.llmMode",
	type: "enum",
	values: ["none", "smol", "remote"] as const,
	default: "smol",
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi LLM 模式",
		description:
			"不使用 LLM、使用在线模型（/models 的 MEMORY 角色，否则 TINY，否则 @smol）、或远程 OpenAI 兼容端点",
		condition: "mnemopiActive",
		options: [
			{ value: "none", label: "None", description: "Disable Mnemopi LLM-backed extraction" },
			{
				value: "smol",
				label: "Online (memory role)",
				description: "使用在线模型（/models 的 MEMORY 角色，否则 TINY，否则 @smol）",
			},
			{ value: "remote", label: "Remote", description: "使用下方的 Mnemopi 远程 LLM 设置" },
		],
	},
});

export const cfgMnemopiLlmBaseUrl = register({
	id: "mnemopi.llmBaseUrl",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi LLM Base URL",
		description: "Mnemopi 远程模式的可选 OpenAI 兼容 LLM 端点",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiLlmApiKey = register({
	id: "mnemopi.llmApiKey",
	type: "string",
	credential: true,
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi LLM API 密钥",
		description: "Mnemopi 远程模式的可选 LLM API 密钥",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiLlmModel = register({
	id: "mnemopi.llmModel",
	type: "string",
	default: undefined,
	ui: {
		tab: "memory",
		group: "Mnemopi",
		label: "Mnemopi LLM 模型",
		description: "Mnemopi 远程模式的可选 LLM 模型名",
		condition: "mnemopiActive",
	},
});

export const cfgMnemopiRetainEveryNTurns = register({ id: "mnemopi.retainEveryNTurns", type: "number", default: 4 });

export const cfgMnemopiRecallLimit = register({ id: "mnemopi.recallLimit", type: "number", default: 8 });

export const cfgMnemopiRecallContextTurns = register({ id: "mnemopi.recallContextTurns", type: "number", default: 3 });

export const cfgMnemopiRecallMaxQueryChars = register({
	id: "mnemopi.recallMaxQueryChars",
	type: "number",
	default: 4000,
});

export const cfgMnemopiInjectionTokenLimit = register({
	id: "mnemopi.injectionTokenLimit",
	type: "number",
	default: 5000,
});

export const cfgMnemopiDebug = register({ id: "mnemopi.debug", type: "boolean", default: false });
