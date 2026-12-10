/** Local model the `tiny-models` CLI downloads when none is named. */
export const DEFAULT_TINY_TITLE_LOCAL_MODEL_KEY = "lfm2.5-230m";

export interface TinyTitleLocalModelSpec {
	key: string;
	/** ONNX export loaded by transformers.js on every platform. */
	repo: string;
	dtype: "q4";
	/** Pre-quantized MLX export loaded by mlx-lm when `PI_TINY_DEVICE=mlx`. */
	mlxRepo: string;
	label: string;
	description: string;
	contextNote: string;
	/** Model family emits hidden reasoning unless the chat template disables it. */
	reasoning?: boolean;
	/** Reason the ONNX backend refuses this model before loading the runtime; the MLX backend ignores it. */
	onnxUnsupportedReason?: string;
}

export const TINY_TITLE_LOCAL_MODELS = [
	{
		key: "lfm2.5-230m",
		repo: "LiquidAI/LFM2.5-230M-ONNX",
		dtype: "q4",
		mlxRepo: "LiquidAI/LFM2.5-230M-MLX-4bit",
		label: "LFM2.5 230M",
		description: "推荐本地模型；最快的 LFM2.5 选项，缓存约 214 MB。",
		contextNote: "当前紧凑型标题模型中最均衡的选择。",
	},
	{
		key: "lfm2.5-350m",
		repo: "onnx-community/LFM2.5-350M-ONNX",
		dtype: "q4",
		mlxRepo: "LiquidAI/LFM2.5-350M-MLX-4bit",
		label: "LFM2.5 350M",
		description: "更大的 LFM2.5 选项，缓存约 292 MB；标题倾向简短。",
		contextNote: "偏好简短标签而非描述性标题时使用。",
	},
	{
		key: "falcon-h1-90m",
		repo: "onnx-community/Falcon-H1-Tiny-90M-Instruct-ONNX",
		dtype: "q4",
		mlxRepo: "mlx-community/Falcon-H1-Tiny-90M-Instruct-4bit",
		label: "Falcon H1 Tiny 90M",
		description: "最小选项，缓存约 147 MB；复杂提示词上保真度较低。",
		contextNote: "用于受限机器，最看重下载体积。",
	},
] as const satisfies readonly TinyTitleLocalModelSpec[];

export type TinyTitleLocalModelKey = (typeof TINY_TITLE_LOCAL_MODELS)[number]["key"];

export function isTinyTitleLocalModelKey(value: string): value is TinyTitleLocalModelKey {
	return TINY_TITLE_LOCAL_MODELS.some(model => model.key === value);
}

/**
 * Local models for Mnemopi memory tasks (fact extraction + consolidation).
 * These are larger (1B-1.7B) than the title models: structured extraction and
 * faithful summarization need more capacity than 3-6 word titles. All q4.
 * Ranking/recipe rationale lives in docs/local-models.md.
 */
export const TINY_MEMORY_LOCAL_MODELS = [
	{
		key: "qwen3-1.7b",
		repo: "onnx-community/Qwen3-1.7B-ONNX",
		dtype: "q4",
		mlxRepo: "mlx-community/Qwen3-1.7B-4bit",
		label: "Qwen3 1.7B",
		description:
			"仅 MLX（providers.tinyModelDevice=mlx）：onnxruntime-node 无法运行此 ONNX 导出的 RotaryEmbedding 缓存更新。",
		contextNote: "在 ONNX 后端上屏蔽，以避开不支持的 RotaryEmbedding 运行路径。",
		reasoning: true,
		onnxUnsupportedReason:
			"onnxruntime-node 不支持 onnx-community/Qwen3-1.7B-ONNX 中 Qwen3 RotaryEmbedding 的缓存更新",
	},
	{
		key: "llama3.2:3b",
		repo: "onnx-community/Llama-3.2-3B-Instruct-ONNX",
		dtype: "q4",
		mlxRepo: "mlx-community/Llama-3.2-3B-Instruct-4bit",
		label: "Llama 3.2 3B",
		description:
			"更大的 Llama 3.2 选项，用于本地记忆/分类任务；更高质量潜力，代价是更高磁盘/RAM/延迟。",
		contextNote: "偏好更大模型容量而非更快加载时使用。",
	},
	{
		key: "gemma-3-1b",
		repo: "onnx-community/gemma-3-1b-it-ONNX",
		dtype: "q4",
		mlxRepo: "mlx-community/gemma-3-1b-it-4bit",
		label: "Gemma 3 1B",
		description: "整合/去重最佳；占用更轻，但提取时会漏进闲聊。",
		contextNote: "最看重整合质量与体积时使用。",
	},
	{
		key: "qwen2.5-1.5b",
		repo: "onnx-community/Qwen2.5-1.5B-Instruct",
		dtype: "q4",
		mlxRepo: "mlx-community/Qwen2.5-1.5B-Instruct-4bit",
		label: "Qwen2.5 1.5B",
		description: "提取粒度最佳（原子事实）；整合较弱。",
		contextNote: "细粒度、可去重的事实比摘要更重要时使用。",
	},
	{
		key: "lfm2-1.2b",
		repo: "onnx-community/LFM2-1.2B-ONNX",
		dtype: "q4",
		mlxRepo: "mlx-community/LFM2-1.2B-4bit",
		label: "LFM2 1.2B",
		description: "加载最快；稳健全能，提取标签略嘈杂。",
		contextNote: "本地启动成本优先时使用。",
	},
] as const satisfies readonly TinyTitleLocalModelSpec[];

export type TinyMemoryLocalModelKey = (typeof TINY_MEMORY_LOCAL_MODELS)[number]["key"];

/** Any local model key (title or memory), used by the shared inference worker. */
export type TinyLocalModelKey = TinyTitleLocalModelKey | TinyMemoryLocalModelKey;

/** Resolve a local model spec by key across both the title and memory registries. */
export function getTinyLocalModelSpec(key: string): TinyTitleLocalModelSpec | undefined {
	return (
		TINY_TITLE_LOCAL_MODELS.find(model => model.key === key) ??
		TINY_MEMORY_LOCAL_MODELS.find(model => model.key === key)
	);
}

export function isTinyLocalModelKey(value: string): value is TinyLocalModelKey {
	return getTinyLocalModelSpec(value) !== undefined;
}

/** Combined local model registry (title + memory) for the shared tiny-models CLI. */
export const TINY_LOCAL_MODELS = [
	...TINY_TITLE_LOCAL_MODELS,
	...TINY_MEMORY_LOCAL_MODELS,
] as const satisfies readonly TinyTitleLocalModelSpec[];
