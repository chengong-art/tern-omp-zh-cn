/**
 * The two-tool protocol behind `omp compress`.
 *
 * The agent sees exactly two tools. `rewrite` submits a complete draft plus every
 * loss the agent chose to accept; `approve` accepts the newest draft and ends the
 * run. Approval is gated on a review turn: the command replies to each draft with
 * its measured size and its declared losses and asks for a verdict, so the agent
 * judges its own work with the losses in front of it instead of self-certifying
 * inside the turn that produced them.
 *
 * @example
 * const protocol = new CompressProtocol(source);
 * const tools = [protocol.rewriteTool(), protocol.approveTool()];
 * // …drive a session, then read protocol.latest / protocol.approved
 */
import { type } from "@oh-my-pi/omptype";
import { Tokenizer } from "@oh-my-pi/pi-agent-core";
import type { ToolDefinition } from "../extensibility/extensions";
import approveDescription from "../prompts/tools/approve.md" with { type: "text" };
import rewriteDescription from "../prompts/tools/rewrite.md" with { type: "text" };
import type { CompressDraft, CompressLoss, CompressMetrics } from "./types";

const lossSchema = type({
	content: type("string > 0").describe("被丢弃的源内容，精确引用或描述"),
	reason: type("string > 0").describe("为什么没有它压缩后的文本仍然正确"),
});

const rewriteSchema = type({
	text: type("string > 0").describe("完整的压缩文本，可直接使用"),
	losses: lossSchema
		.array()
		.describe(
			"每一处被有意丢弃的论断、限定、示例、默认值或原文；仅当草稿毫无丢失时才为空数组",
		),
	"+": "reject",
}).describe("提交一份压缩草稿，并附上它丢弃的所有内容");

const approveSchema = type({
	verdict: type("string > 0").describe("为什么最新草稿可作为最终输出"),
	"+": "reject",
}).describe("接受最新草稿作为最终输出");

/** Transcript details for one `rewrite` call. */
export interface RewriteDetails {
	round: number;
	draftTokens: number;
	losses: number;
}

/** Transcript details for one `approve` call. */
export interface ApproveDetails {
	round: number;
}

// Both tools are plain `ToolDefinition`s rather than concretely parameterized ones:
// `renderCall`/`renderResult` are contravariant function properties, so a tool carrying
// a concrete schema or details type is not assignable to the `customTools` element type.
// Executors therefore validate their arguments through the schema and type the details
// object they build, instead of asserting either across the boundary.

/** Words in `text`. Guards the `"".split(/\s+/).length === 1` trap. */
function words(text: string): number {
	const trimmed = text.trim();
	return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

/** Draft ledger shared by the protocol tools and the command loop. */
export class CompressProtocol {
	readonly #tokenizer: Tokenizer;
	readonly #sourceWords: number;
	readonly #sourceTokens: number;
	readonly #drafts: CompressDraft[] = [];
	/** Metrics per draft object, keyed on the text they measured: tokenizing a draft is the costly part. */
	readonly #metrics = new WeakMap<CompressDraft, { text: string; metrics: CompressMetrics }>();
	#reviewed = 0;
	#approved = false;
	#verdict: string | undefined;

	/**
	 * Metrics measure source-vs-draft ratios with the default estimate. The
	 * compress session resolves its model after this ledger is constructed, so
	 * no catalog model is available here.
	 */
	constructor(source: string) {
		this.#tokenizer = new Tokenizer();
		this.#sourceWords = words(source);
		this.#sourceTokens = this.#tokenizer.countTokens(source);
	}

	/** Newest submitted draft, or undefined before the first `rewrite`. */
	get latest(): CompressDraft | undefined {
		return this.#drafts.at(-1);
	}

	/** True once `approve` accepted the newest draft. */
	get approved(): boolean {
		return this.#approved;
	}

	/** The agent's stated reason for accepting the final draft. */
	get verdict(): string | undefined {
		return this.#verdict;
	}

	/** Number of drafts submitted so far. */
	get rounds(): number {
		return this.#drafts.length;
	}

	/** Words in the source text. */
	get sourceWords(): number {
		return this.#sourceWords;
	}

	/** Tokens in the source text. */
	get sourceTokens(): number {
		return this.#sourceTokens;
	}

	/** Size of `draft` against the source; measured once per draft text. */
	metrics(draft: CompressDraft): CompressMetrics {
		const cached = this.#metrics.get(draft);
		if (cached?.text === draft.text) return cached.metrics;
		const draftTokens = this.#tokenizer.countTokens(draft.text);
		const metrics: CompressMetrics = {
			sourceWords: this.#sourceWords,
			draftWords: words(draft.text),
			sourceTokens: this.#sourceTokens,
			draftTokens,
			ratio: this.#sourceTokens === 0 ? 0 : (this.#sourceTokens - draftTokens) / this.#sourceTokens,
		};
		this.#metrics.set(draft, { text: draft.text, metrics });
		return metrics;
	}

	/** Record that the command has shown `round` back to the agent for a verdict. */
	markReviewed(round: number): void {
		this.#reviewed = Math.max(this.#reviewed, round);
	}

	/**
	 * Record a draft and return it. Supersedes any prior approval, so an accepted
	 * draft cannot be silently replaced by a later one.
	 */
	submit(text: string, losses: readonly CompressLoss[]): CompressDraft {
		const draft: CompressDraft = {
			round: this.#drafts.length + 1,
			text,
			losses: losses.map(loss => ({ content: loss.content, reason: loss.reason })),
		};
		this.#drafts.push(draft);
		this.#approved = false;
		this.#verdict = undefined;
		return draft;
	}

	/**
	 * Accept the newest draft and return it.
	 *
	 * Throws when no draft exists, or when the newest draft has not been shown back
	 * to the agent for a verdict — approval is only meaningful after that review.
	 */
	accept(verdict: string): CompressDraft {
		const draft = this.latest;
		if (!draft) throw new Error("先调用 rewrite 再 approve：没有可接受的草稿");
		if (draft.round > this.#reviewed) {
			throw new Error(
				`草稿 ${draft.round} 尚未经过审查。结束本轮；审查轮次随后到来，在那里 approve。`,
			);
		}
		this.#approved = true;
		this.#verdict = verdict;
		return draft;
	}

	/** Tool that records a draft. Thin adapter over {@link submit}. */
	rewriteTool(): ToolDefinition {
		return {
			name: "rewrite",
			label: "Rewrite",
			description: rewriteDescription.trim(),
			parameters: rewriteSchema,
			approval: "read",
			strict: true,
			execute: async (_toolCallId, rawParams) => {
				const params = rewriteSchema(rawParams);
				if (params instanceof type.errors) throw new Error(`rewrite 收到无效参数：${params.summary}`);
				const draft = this.submit(params.text, params.losses);
				const metrics = this.metrics(draft);
				const percent = (metrics.ratio * 100).toFixed(1);
				const summary = `草稿 ${draft.round} 已记录：${metrics.sourceTokens} → ${metrics.draftTokens} 词元（缩小 ${percent}%），声明丢失 ${draft.losses.length} 处。随后是审查轮次。`;
				const details: RewriteDetails = {
					round: draft.round,
					draftTokens: metrics.draftTokens,
					losses: draft.losses.length,
				};
				return { content: [{ type: "text", text: summary }], details };
			},
		};
	}

	/** Tool that accepts the newest reviewed draft. Thin adapter over {@link accept}. */
	approveTool(): ToolDefinition {
		return {
			name: "approve",
			label: "Approve",
			description: approveDescription.trim(),
			parameters: approveSchema,
			approval: "read",
			strict: true,
			execute: async (_toolCallId, rawParams) => {
				const params = approveSchema(rawParams);
				if (params instanceof type.errors) throw new Error(`approve 收到无效参数：${params.summary}`);
				const draft = this.accept(params.verdict);
				const details: ApproveDetails = { round: draft.round };
				return {
					content: [{ type: "text", text: `草稿 ${draft.round} 已批准。运行到此结束。` }],
					details,
				};
			},
		};
	}
}
