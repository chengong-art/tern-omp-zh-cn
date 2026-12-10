/**
 * `find`: semantic grep over the workspace, driven by the session's judge
 * role. The exploration (lexical prior, filename ranking, sketch routing,
 * passage verification) lives in {@link runCascade}; this file is the tool
 * contract and the model-facing report.
 */
import * as path from "node:path";
import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolContext, AgentToolResult, AgentToolUpdateCallback } from "@oh-my-pi/pi-agent-core";
import type { FindToolDetails } from "../details/find";
import { earlierCalls, OBSERVED_BY } from "../earlier-calls";
import { ToolError } from "../tool-errors";
import { formatBytes, formatDuration, formatNumber } from "@oh-my-pi/pi-utils";
import { sessionResolveContext } from "../../internal-urls/context";
import { InternalUrlFilesystem } from "../../internal-urls/url-filesystem";
import {
	type JudgeDeps,
	judgeGateOpen,
	journalJudgmentUsage,
	nativeJudgeRejection,
	resolveJudge,
	sharedJudgmentCache,
} from "../../judgment";
import findDescription from "../../prompts/tools/find.md" with { type: "text" };
import { SPOTLIGHT_ENTRY } from "../../spotlight/types";
import type { ToolSession } from "..";
import { resolveToolTier } from "../approval";
import {
	formatPathRelativeToCwd,
	normalizePathLikeInput,
	resolveSearchResultPath,
	searchPathTier,
} from "../path-utils";
import { searchApprovalCacheTargets, searchApprovalDetails } from "../search-approval-targets";
import { cfgFindVerifyModel } from "../settings";
import { toolResult } from "../tool-result";
import { type CascadeResult, runCascade } from "./cascade";
import { rankedHeat } from "./passages";
import { resolveSearchRoot } from "./tree";

import { cfgFindEnabled, cfgFindHitThreshold, cfgFindTimeoutMs } from "../settings";

const findSchema = type({
	query: "string",
	grep_keywords: "string[]",
	"path?": "string",
});

export type FindToolInput = typeof findSchema.infer;

/** Line ranges shown per hit in the model-facing text, strongest first. */
const RANGES_SHOWN = 3;

/**
 * Resolve `find.enabled` for a session: `auto` enables `find` only when the
 * judge role is backed by a working native System One model ({@link hasNativeJudge})
 * rather than a prompted small model or a native route that rejected the account.
 * Gates tool creation and the `find` hints in sibling tool prompts.
 */
export function isFindEnabled(session: ToolSession): boolean {
	return judgeGateOpen(
		cfgFindEnabled.get(session.settings),
		session.settings,
		session.modelRegistry,
		session.getActiveModel?.(),
	);
}

/**
 * Whether sibling tool descriptions (`grep`, `glob`, `bash`) point at `find`:
 * the prompt-frozen {@link ToolSession.findHintVisible} in a managed session,
 * else the live roster, else the setting.
 */
export function findHintVisible(session: ToolSession): boolean {
	return session.findHintVisible ?? session.isToolActive?.("find") ?? isFindEnabled(session);
}

/** Semantic search tool: describe a behavior, get files and line ranges that implement it. */
export class FindTool implements AgentTool<typeof findSchema, FindToolDetails> {
	readonly name = "find";
	readonly approval = searchPathTier;
	/** `always-ask-cached` keys: the tree (or file) it searches, as `grep` reports one. */
	readonly approvalCacheTargets = (args: unknown): readonly string[] | undefined => {
		const root = (args as { path?: string } | null | undefined)?.path;
		return searchApprovalCacheTargets(root ? [root] : [], this.session.cwd, entry => entry);
	};
	readonly formatApprovalDetails = (args: unknown): string[] => {
		const a = args as { query?: unknown; path?: unknown } | null | undefined;
		const root = typeof a?.path === "string" ? [a.path] : [];
		return searchApprovalDetails(this.session.cwd, root, { label: "Query", value: a?.query });
	};
	readonly loadMode = "essential";
	readonly label = "Find";
	readonly summary = "语义 grep：通过描述功能来查找文件和行范围";
	readonly description = findDescription;
	readonly parameters = findSchema;
	readonly strict = true;

	constructor(private readonly session: ToolSession) {}

	async execute(
		toolCallId: string,
		params: FindToolInput,
		signal?: AbortSignal,
		onUpdate?: AgentToolUpdateCallback<FindToolDetails>,
		context?: AgentToolContext,
	): Promise<AgentToolResult<FindToolDetails>> {
		const earlier = earlierCalls(context, signal, OBSERVED_BY.read);
		if (earlier) await earlier;
		const query = params.query.trim();
		if (query.length === 0) throw new ToolError("`query` 必须是非空描述");
		const cwd = this.session.cwd;
		const rawScopeInput = params.path === undefined ? "" : normalizePathLikeInput(params.path);
		// Host paths stay native; internal URLs (`local://`, `omp://`, …) are
		// listed, scanned, and read in place through the URL filesystem.
		const filesystem = new InternalUrlFilesystem({
			context: sessionResolveContext(this.session, { signal, containSkillPaths: true }),
			tier: resolveToolTier(this, params),
		});
		const root = await resolveSearchRoot(filesystem, rawScopeInput, cwd);
		const scopePath =
			root.path === path.resolve(cwd)
				? undefined
				: formatPathRelativeToCwd(root.path, cwd, { trailingSlash: root.type === "directory" });
		const registry = this.session.modelRegistry;
		if (!registry) throw new ToolError("find 没有可用于解析 judge 的模型注册表");
		const sessionModel = this.session.getActiveModel?.();
		const rejected = nativeJudgeRejection(this.session.settings, registry, sessionModel);
		if (rejected) throw new ToolError(`本次会话中 find 已禁用：judge ${rejected}。请使用 grep。`);
		const judgeDeps: JudgeDeps = {
			settings: this.session.settings,
			registry,
			sessionModel,
			sessionId: this.session.getSessionId?.() ?? undefined,
			purpose: "find",
			onUsage: journalJudgmentUsage(this.session.sessionManager),
			telemetry: this.session.getTelemetry?.(),
			cache: sharedJudgmentCache(),
			costGate: this.session.costGate,
		};
		const judge = resolveJudge(judgeDeps);
		const verifyModel = cfgFindVerifyModel.get(this.session.settings)?.trim();
		const verifyJudge = verifyModel ? resolveJudge({ ...judgeDeps, leadModel: verifyModel }) : undefined;
		const experiment = this.session.spotlight;
		const started = performance.now();
		const timeoutMs = cfgFindTimeoutMs.get(this.session.settings);
		const deadline = AbortSignal.timeout(timeoutMs);
		// The phase the deadline interrupts, named when nothing was verified before it.
		let phase = "lexical scan";
		let result: CascadeResult | undefined;
		try {
			result = await runCascade({
				root,
				filesystem,
				query,
				extraKeywords: params.grep_keywords,
				judge,
				verifyJudge,
				spotlight: experiment ? { client: experiment.client, thinking: experiment.thinking } : undefined,
				includeHidden: false,
				signal,
				deadline,
				deadlineAt: started + timeoutMs,
				threshold: cfgFindHitThreshold.get(this.session.settings),
				onProgress: message => {
					// Keep the phase the deadline interrupted; the cascade still reads files after it.
					if (!deadline.aborted) phase = message;
					onUpdate?.({ content: [{ type: "text", text: message }] });
				},
			});
		} catch (error) {
			if (!deadline.aborted || signal?.aborted) throw error;
		}
		if (!result) {
			throw new ToolError(
				`find 在 ${formatDuration(timeoutMs)} 后于 "${phase}" 处超时，尚未判断任何文件。请将 \`path\` 缩小到更小的树，或使用 grep。`,
			);
		}
		const elapsedMs = performance.now() - started;
		const { stats, threshold, keywords, coverage, ranking, timeout } = result;
		experiment?.log(SPOTLIGHT_ENTRY.find, {
			toolCallId,
			ranker: ranking.ranker,
			candidates: ranking.candidates,
			read: ranking.read,
			hits: result.hits.length,
			spotlightMs: ranking.spotlight?.ms,
			spotlightTokens: ranking.spotlight?.inputTokens,
			spotlightCostUsd: ranking.spotlight?.costUsd,
			spotlightError: ranking.spotlight?.error,
			judgeRequests: stats.requests,
			judgeRequestsSaved: ranking.judgeRequestsSaved,
			judgeCostUsd: stats.cost - (ranking.spotlight?.costUsd ?? 0),
			elapsedMs: Math.round(elapsedMs),
		});
		// Cascade paths are root-relative; the model and renderer want paths
		// `read` resolves (cwd-relative files, URLs under URL scopes, including
		// with `:start-end` selectors) without knowing the scope.
		const hits = result.hits.map(hit => ({
			...hit,
			rel: formatPathRelativeToCwd(resolveSearchResultPath(root.path, hit.rel), cwd),
		}));
		const lexicalFallback = result.lexicalFallback.map(match => ({
			...match,
			rel: formatPathRelativeToCwd(resolveSearchResultPath(root.path, match.rel), cwd),
		}));
		const details: FindToolDetails = {
			query,
			keywords,
			threshold,
			hits,
			lexicalFallback,
			coverage,
			stats,
			timeout,
			elapsedMs,
			cwd,
			scopePath,
		};
		const where = scopePath === undefined ? "" : ` in ${scopePath}`;
		const out: string[] = [];
		const disabled =
			coverage === "unavailable" ? nativeJudgeRejection(this.session.settings, registry, sessionModel) : undefined;
		if (disabled) {
			out.push(
				`find is disabled for this session: judge ${disabled}. Nothing was judged for "${query}"${where}; use grep.`,
			);
		} else if (coverage === "unavailable") {
			out.push(
				`find 对 "${query}"${where} 不可用：全部 ${stats.requests} 个 judge 请求失败，没有判定。这不是不存在的证据；改用 grep。`,
			);
		} else if (timeout?.passages === 0) {
			out.push(
				`find 在 ${formatDuration(timeoutMs)} 后于 "${phase}" 处超时，尚未核实任何段落。这不能说明不存在；请缩小 \`path\`，或使用 grep。`,
			);
		} else if (stats.listed === 0) {
			out.push(
				`no eligible files${where || " 在工作区中"}: find skips gitignored, hidden, binary and credential files and build/vendor dirs (dist, build, out, target, node_modules, …). grep with \`gitignore: false\` searches them.`,
			);
		} else if (hits.length === 0) {
			out.push(`无匹配："${query}"${where} (τ ${threshold.toFixed(2)})`);
			if (stats.filesVerified < stats.listed) {
				out.push(
					`并非穷尽：仅在 ${stats.filesVerified} 个符合条件的文件中核实了段落（共 ${stats.listed} 个）；其余文件可能仍有匹配。请缩小 \`path\` 或使用 grep。`,
				);
			}
		} else {
			out.push(`${hits.length} 个命中（"${query}"${where} (τ ${threshold.toFixed(2)}），最强的在前`);
		}
		if (timeout && timeout.passages > 0) {
			out.push(
				`partial: timed out after ${formatDuration(timeoutMs)} with ${timeout.verified} of ${timeout.passages} passages verified; unverified files may still match. Narrow \`path\` for a complete search.`,
			);
		}
		if (coverage === "partial" && stats.failed > 0) {
			out.push(
				`部分完成：${stats.failed} / ${stats.requests} 个 judge 请求失败；未判断的文件可能仍有匹配`,
			);
		}
		if (hits.length > 0) out.push("");
		for (const hit of hits) {
			const seen = hit.truncated ? `已判断 ${hit.linesSeen} 行，部分完成` : `${hit.linesSeen} lines judged`;
			out.push(`${hit.rel}  ${hit.contentScore.toFixed(2)}  ${seen}`);
			for (const range of rankedHeat(hit.ranges, RANGES_SHOWN)) {
				const span = range.start === range.end ? String(range.start) : `${range.start}-${range.end}`;
				out.push(`  ${hit.rel}:${span}  ${range.p.toFixed(2)}  ${range.snippet}`);
			}
		}
		if (lexicalFallback.length > 0) {
			out.push("", "未排序的字面关键词匹配（未经语义判定）：");
			for (const match of lexicalFallback) out.push(`  ${match.rel}:${match.line}  ${match.snippet}`);
		}
		const unanswered = stats.unanswered > 0 ? ` · ${stats.unanswered} unanswered` : "";
		out.push(
			"",
			`listed ${stats.listed} · scored ${stats.judged} filenames · read ${stats.filesRead} files (${formatBytes(stats.fileBytes)}) · verified ${stats.windowsJudged} passages · ${stats.requests} requests${unanswered} · ${formatNumber(stats.inputTokens)} tokens · $${stats.cost.toFixed(4)} · ${formatDuration(elapsedMs)} wall / ${formatDuration(stats.apiMs)} api`,
		);
		if (stats.failures.length > 0) out.push("failures:", ...stats.failures.map(failure => `  ${failure}`));
		const builder = toolResult(details).text(out.join("\n"));
		if (coverage === "unavailable") builder.error();
		else if (hits.length === 0) builder.useless();
		return builder.done();
	}
}
