/**
 * The three request shapes the cascade sends to the judge, as `state` plus
 * one noul question per entry. Nouls give absolute probabilities, so entries
 * are thresholded independently and batches are comparable with each other.
 *
 * State objects are built with alphabetically ordered keys, so the wire bytes
 * are deterministic.
 */
import { type JsonValue, judgeQuestions, type NoulQuestion, renderQuestion } from "@oh-my-pi/pi-ai";
import { countTokens, Encoding } from "@oh-my-pi/pi-natives";
import { prompt } from "@oh-my-pi/pi-utils";
import { MAX_SPOTLIGHT_BODY_BYTES } from "@oh-my-pi/pi-wire";
import questionFile from "../../prompts/judge/find.json" with { type: "json" };
import spotlightProbe from "../../prompts/tools/find-spotlight-probe.md" with { type: "text" };
import spotlightTask from "../../prompts/tools/find-spotlight-task.md" with { type: "text" };
import type { SpotlightRequest } from "../../spotlight/client";
import type { SpotlightThinking } from "../../spotlight/types";
import { type Passage, plainContent } from "./passages";
import { type FileEntry, renderTree } from "./tree";

/** One template per request shape; its rubric rides in the state's `criteria`. */
const QUESTIONS = judgeQuestions(questionFile);

/** Spotlight appends each path right after the probe, so trailing whitespace (an editor's final newline) is trimmed. */
const SPOTLIGHT_PROBE = spotlightProbe.trimEnd();

/** A judgment request: JSON state plus noul questions keyed by entry. */
export interface Request {
	state: { readonly [key: string]: JsonValue };
	questions: Record<string, NoulQuestion>;
}

const TASK =
	"对源码树做语义 grep：定位内容与搜索描述匹配的文件。条目按名称、大小、在树中的位置，以及（对文件夹）其内容样本进行判断。";

const TREE_FORMAT =
	"`tree` 是目录列表。以 # 开头的行是标题：`# dir/` 表示文件夹；# 越多表示在上一个标题下嵌套越深；一个标题可折叠多层）（`# a/b/c/`）。每个可判断的条目在 # 之后都带有类似 e017 的标签：文件形如 `e017 name (size)`，文件夹形如 `e017 name/ — N entries: sample of names`。不带标签的标题行仅表示结构。";

const FILE_CRITERIA = {
	// Generated implementation is still implementation. File provenance must
	// not itself be negative evidence for source-code searches.
	no: "该文件在名称和位置上都不相关；但生成的可执行实现仍可能相关。",
	yes: "此路径下的文件很可能包含与搜索匹配的代码、文本或数据。",
};

const FOLDER_CRITERIA = {
	no: "该文件夹的名称、位置或抽样内容都看不出其中含有匹配。",
	yes: "该文件夹在任意深度上很可能至少包含一个与搜索匹配的文件。",
};

const SKETCH_CRITERIA = {
	no: "无关代码；仅提及、声明、调用点、测试或配置，没有实现。",
	yes: "很可能是所请求行为的某一部分的实质性实现、定义或说明。为其中一步提供匹配的辅助函数也算。摘录省略了大部分源码：偏向召回。",
};

const PASSAGE_CRITERIA = {
	no: "此段落仅提及、调用、导入、测试或配置该主题，或含有共享关键词的无关代码。",
	yes: "此段落包含搜索中重要部分的实现、定义或实质性说明。实现所请求某一步的辅助函数也算，即使其他步骤在别处。",
};

/** Question key of the `i`th entry in a filename batch. */
export function entryKey(i: number): string {
	return `e${String(i).padStart(3, "0")}`;
}

/** Question key of the `k`th passage in a sketch or verification batch. */
export function passageKey(k: number): string {
	return `p${String(k).padStart(2, "0")}`;
}

/** Copy of `record` with keys in lexicographic order. */
function sorted<T extends JsonValue>(record: Record<string, T>): Record<string, T> {
	const out: Record<string, T> = {};
	for (const key of Object.keys(record).sort()) out[key] = record[key]!;
	return out;
}

/** One noul per file over a shared tree-rendered listing of the batch. */
export function nameBatch(project: string, query: string, entries: readonly FileEntry[]): Request {
	const questions: Record<string, NoulQuestion> = {};
	entries.forEach((entry, i) => {
		const key = entryKey(i);
		const name = entry.rel.slice(entry.rel.lastIndexOf("/") + 1);
		questions[key] = renderQuestion(QUESTIONS.name, { key, name, query });
	});
	return {
		state: {
			criteria: { file: FILE_CRITERIA, folder: FOLDER_CRITERIA },
			format: TREE_FORMAT,
			project,
			search: query,
			task: TASK,
			tree: renderTree(entries, entryKey),
		},
		questions,
	};
}

/** Question id of the single Spotlight question in {@link spotlightNames}. */
export const SPOTLIGHT_FILES = "files";

/** Per-question rendered context, including the state, chat template and probe. */
const SPOTLIGHT_CONTEXT_TOKENS = 1_048_576;
/** Room for the system/tool template and, on the wire, the model and protocol wrappers. */
const FRAME_HEADROOM = 4096;

/**
 * Largest lexical prefix that fits one filename ranking. For normal trees a byte per token is
 * already safe (even 6x JSON escaping stays under 32 MiB), so don't load the tokenizer.
 * For larger listings count Whiskers' Qwen3 tokens, allowing one newline between paths.
 */
export function spotlightNameCount(
	request: SpotlightRequest,
	ranked: readonly { node: number }[],
	entries: readonly FileEntry[],
): number {
	const frameBytes = Buffer.byteLength(JSON.stringify(request));
	let safeBytes = SPOTLIGHT_CONTEXT_TOKENS - FRAME_HEADROOM - frameBytes;
	for (let i = 0; i < ranked.length; i++) {
		safeBytes -= Buffer.byteLength(entries[ranked[i]!.node]!.rel) + 1;
		if (safeBytes < 0) break;
	}
	if (safeBytes >= 0) return ranked.length;

	const encoding = Encoding.Qwen3;
	const stateTokens = countTokens(
		[request.state.task!, request.state.intent!, request.source, request.questions[SPOTLIGHT_FILES]!],
		encoding,
	);
	let tokens = SPOTLIGHT_CONTEXT_TOKENS - FRAME_HEADROOM - stateTokens;
	let bytes = MAX_SPOTLIGHT_BODY_BYTES - FRAME_HEADROOM - frameBytes;
	// Batch the native counts, stopping at the first full budget without encoding the rest of the tree.
	for (let start = 0; start < ranked.length; start += 256) {
		const paths: string[] = [];
		const end = Math.min(ranked.length, start + 256);
		for (let i = start; i < end; i++) paths.push(entries[ranked[i]!.node]!.rel);
		const pathTokens = countTokens(paths, encoding) + paths.length;
		const pathBytes = Buffer.byteLength(JSON.stringify(paths)) - 1; // JSON strings and their separators
		if (pathTokens > tokens || pathBytes > bytes) {
			for (let i = 0; i < paths.length; i++) {
				tokens -= countTokens(paths[i]!, encoding) + 1;
				bytes -= Buffer.byteLength(JSON.stringify(paths[i]!)) + 1;
				if (tokens < 0 || bytes < 0) return start + i;
			}
		} else {
			tokens -= pathTokens;
			bytes -= pathBytes;
		}
	}
	return ranked.length;
}

/**
 * Spotlight's filename ranking: the candidate paths as a `git ls-files`
 * listing, each scored in one request for its relevance to the query.
 */
export function spotlightNames(query: string, paths: readonly string[], thinking: SpotlightThinking): SpotlightRequest {
	return {
		state: { task: prompt.render(spotlightTask, { query }), intent: query },
		source: "git ls-files",
		items: paths,
		questions: { [SPOTLIGHT_FILES]: SPOTLIGHT_PROBE },
		thinking,
	};
}

/** One sketch card: the file it came from and its budgeted verbatim lines. */
export interface SketchCard {
	fileKey: string;
	rel: string;
	sketch: string;
}

/**
 * Mixed-file packing of sketch cards: one state ingestion pays for many
 * independent small cards instead of rereading a whole file to discover its
 * useful spans.
 */
export function sketchBatch(query: string, cards: readonly SketchCard[]): Request {
	const files: Record<string, string> = {};
	const passages: Record<string, [string, string]> = {};
	const questions: Record<string, NoulQuestion> = {};
	cards.forEach((card, k) => {
		const key = passageKey(k);
		files[card.fileKey] = card.rel;
		passages[key] = [card.fileKey, card.sketch];
		questions[key] = renderQuestion(QUESTIONS.sketch, { key });
	});
	return {
		state: { criteria: SKETCH_CRITERIA, files: sorted(files), passages, search: query },
		questions,
	};
}

/** Verification of complete passages from one file, judged independently. */
export function passageBatch(query: string, rel: string, passages: readonly Passage[]): Request {
	const entries: Record<string, string> = {};
	const questions: Record<string, NoulQuestion> = {};
	passages.forEach((passage, k) => {
		const key = passageKey(k);
		entries[key] = plainContent(passage);
		questions[key] = renderQuestion(QUESTIONS.passage, { key, query });
	});
	return {
		state: { criteria: PASSAGE_CRITERIA, file: rel, passages: entries, search: query },
		questions,
	};
}
