import type { CustomCommandAPI, CustomCommandContext } from "../../../../extensibility/custom-commands/types";
import { parseCommandArgs } from "../../../../utils/command-args";
import type { AutocompleteItem } from "../../../../autocomplete/autocomplete";
import { CombinedAutocompleteProvider } from "../../../../autocomplete/autocomplete";
import type { CodeReviewOverlayResult, TextReviewSource } from "./annotation-types";
import {
	liveCommandCwd,
	resolvePrReviewTarget,
	ReviewCommand,
	type ReviewRequest,
	resolveReviewRequest,
	selectReviewChoice,
	type ReviewPrRef,
} from "../review";
import { buildCodeReviewFeedback } from "../review/prompt";
import {
	getReviewTargetIssue,
	type LocalReviewKind,
	type ResolvedReviewTarget,
	resolveLocalReviewTarget,
	type ReviewTargetUI,
	reviewRepository,
} from "../review/target";
import { acquireFileTextReviewSource, createPromptTextReviewSource } from "./direct-source";
import { type AnnotationDraft, loadAnnotationDrafts } from "./draft-store";
import { showCodeReviewOverlay, showTextReviewOverlay } from "./fullscreen";
import { selectAnnotationSourceKind, selectSessionTextReviewSource, type AnnotationSourceKind } from "./text-source";
import {
	buildTextReviewPrompt,
	normalizeTextReviewContextSummary,
	shouldSummarizeTextReviewSource,
} from "./text-review";
import { generateTextReviewContextSummary } from "./text-summary";

interface CodeReviewDependencies {
	resolveLocalReviewTarget(
		kind: LocalReviewKind,
		cwd: string,
		ui: ReviewTargetUI,
	): Promise<ResolvedReviewTarget | undefined>;
	resolvePrReviewTarget(
		cwd: string,
		ctx: CustomCommandContext,
		ref: ReviewPrRef,
	): Promise<ResolvedReviewTarget | undefined>;
	showCodeReviewOverlay(
		ctx: CustomCommandContext,
		target: ResolvedReviewTarget,
		focus?: string,
		resumed?: AnnotationDraft,
	): Promise<CodeReviewOverlayResult | undefined>;
}

interface TextAnnotationDependencies {
	selectAnnotationSourceKind: typeof selectAnnotationSourceKind;
	selectSessionTextReviewSource: typeof selectSessionTextReviewSource;
	acquireFileTextReviewSource: typeof acquireFileTextReviewSource;
	createPromptTextReviewSource: typeof createPromptTextReviewSource;
	showTextReviewOverlay: typeof showTextReviewOverlay;
	generateTextReviewContextSummary: typeof generateTextReviewContextSummary;
}

const defaultCodeReviewDependencies: CodeReviewDependencies = {
	resolveLocalReviewTarget,
	resolvePrReviewTarget,
	showCodeReviewOverlay,
};

const defaultTextAnnotationDependencies: TextAnnotationDependencies = {
	selectAnnotationSourceKind,
	selectSessionTextReviewSource,
	acquireFileTextReviewSource,
	createPromptTextReviewSource,
	showTextReviewOverlay,
	generateTextReviewContextSummary,
};

function parseCodeReviewFocus(args: string): string | undefined {
	const match = args.trim().match(/^code-review(?:\s+([\s\S]*))?$/);
	return match ? (match[1]?.trim() ?? "") : undefined;
}

function parseAnnotationSourceKind(args: string): AnnotationSourceKind | undefined {
	const trimmed = args.trim();
	if (trimmed === "last" || trimmed === "session") return trimmed;
	return undefined;
}

const ANNOTATE_MODE_COMPLETIONS: readonly AutocompleteItem[] = [
	{
		value: "last ",
		label: "last",
		description: "注释最近的助手回复",
	},
	{
		value: "session ",
		label: "session",
		description: "注释此会话中的消息或代码块",
	},
	{
		value: "code-review ",
		label: "code-review",
		description: "注释本地变更、GitHub pull request 或 GitLab merge request",
	},
];

const ANNOTATE_GUIDANCE_COMPLETIONS: readonly AutocompleteItem[] = [
	{
		value: "./",
		label: "<file path>",
		description: "按路径注释文件",
		hint: "注释文件；带空格路径无需引号",
	},
	{
		value: '"',
		label: '"prompt text"',
		description: "Annotate literal prompt text",
		hint: "用成对引号包住字面 prompt 文本",
	},
];

function buildUnclosedLiteralCompletion(argumentPrefix: string, quote: '"' | "'"): AutocompleteItem {
	const value = `${argumentPrefix}${quote}`;
	return {
		value,
		label: value,
		hint: "以配对引号收尾即可注释字面 prompt 文本",
	};
}

async function getAnnotateArgumentCompletions(
	argumentPrefix: string,
	fileProvider: CombinedAutocompleteProvider,
): Promise<AutocompleteItem[] | null> {
	const trimmed = argumentPrefix.trim();
	if (trimmed.length === 0) {
		return [...ANNOTATE_MODE_COMPLETIONS, ...ANNOTATE_GUIDANCE_COMPLETIONS];
	}

	const first = trimmed[0];
	if (first === '"' || first === "'") {
		if (trimmed.length < 2 || trimmed[trimmed.length - 1] !== first) {
			// Keep the generic provider from treating an unfinished literal as a
			// quoted filename and offer the matching closing quote instead.
			return [buildUnclosedLiteralCompletion(argumentPrefix, first)];
		}
		return null;
	}

	if (!/\s/.test(trimmed) && !/\s$/.test(argumentPrefix)) {
		const lower = trimmed.toLowerCase();
		const modes = ANNOTATE_MODE_COMPLETIONS.filter(item => item.label.toLowerCase().startsWith(lower));
		if (modes.length > 0) return modes;
	}

	if (/^(?:last|session|code-review)$/i.test(trimmed) && /\s$/.test(argumentPrefix)) return null;

	// Code-review's remainder is free-form focus/PR text, not a file path.
	if (/^code-review(?:\s|$)/i.test(trimmed)) return null;

	// Quote the synthetic path only while querying the shared provider. This
	// preserves spaces in the complete path token; returned values are unquoted
	// because annotate treats any user-entered quotes as literal prompt syntax.
	const syntheticLine = `/annotate "${trimmed}`;
	const result = await fileProvider.getForceFileSuggestions([syntheticLine], 0, syntheticLine.length);
	if (!result) return null;
	const items = result.items.map(item => ({
		...item,
		value: item.value.startsWith('"')
			? item.value.endsWith('"')
				? item.value.slice(1, -1)
				: item.value.slice(1)
			: item.value,
	}));
	return items.length > 0 ? items : null;
}

async function finishCodeReview(
	ctx: CustomCommandContext,
	target: ResolvedReviewTarget,
	focus: string | undefined,
	showOverlay: CodeReviewDependencies["showCodeReviewOverlay"],
	resumed?: AnnotationDraft,
): Promise<string | undefined> {
	const issue = getReviewTargetIssue(target);
	if (issue) {
		ctx.ui.notify(issue, "warning");
		return undefined;
	}
	const result = await showOverlay(ctx, target, focus, resumed);
	if (!result) return undefined;
	const review = result.action === "review";
	const feedback = buildCodeReviewFeedback(target, result.annotations, review, focus);
	if (review) return feedback;
	if (feedback) ctx.ui.pasteToEditor(feedback);
	return undefined;
}

/** Run `/annotate code-review`, freezing one target before the overlay opens. */
export async function runCodeReviewCommand(
	api: CustomCommandAPI,
	args: string,
	ctx: CustomCommandContext,
	dependencies: Partial<CodeReviewDependencies> = {},
): Promise<string | undefined> {
	if (!ctx.hasUI) {
		return new ReviewCommand(api).execute(parseCommandArgs(args), ctx);
	}
	const resolved = { ...defaultCodeReviewDependencies, ...dependencies };
	const sessionCwd = liveCommandCwd(api, ctx);
	let request: ReviewRequest;
	try {
		request = await resolveReviewRequest(parseCommandArgs(args), sessionCwd);
	} catch (error) {
		ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
		return undefined;
	}
	const focus = request.extraInstructions || undefined;
	const selection = request.prRef
		? { choice: { kind: "pr" as const, ref: request.prRef }, cwd: request.cwd }
		: await selectReviewChoice(ctx, request.cwd);
	if (!selection) return undefined;
	const { choice, cwd } = selection;
	if (choice.kind === "pr") {
		const target = await resolved.resolvePrReviewTarget(cwd, ctx, choice.ref);
		return target ? finishCodeReview(ctx, target, focus, resolved.showCodeReviewOverlay) : undefined;
	}
	const target = await resolved.resolveLocalReviewTarget(choice.kind, cwd, ctx.ui);
	const repository = reviewRepository(cwd, sessionCwd);
	return target ? finishCodeReview(ctx, { ...target, repository }, focus, resolved.showCodeReviewOverlay) : undefined;
}

/** Run `/annotate` text sources; all resulting feedback is pasted, never submitted. */
export async function runAnnotateCommand(
	api: CustomCommandAPI,
	args: string,
	ctx: CustomCommandContext,
	dependencies: Partial<TextAnnotationDependencies & CodeReviewDependencies> = {},
): Promise<string | undefined> {
	const codeReviewFocus = parseCodeReviewFocus(args);
	if (codeReviewFocus !== undefined) {
		return runCodeReviewCommand(api, codeReviewFocus, ctx, dependencies);
	}
	if (!ctx.hasUI) {
		ctx.ui.notify(
			"文本注释需要交互式 UI。在交互式会话中重跑 /annotate；没有消息被发送。",
			"error",
		);
		return undefined;
	}
	const textDependencies = { ...defaultTextAnnotationDependencies, ...dependencies };
	const trimmed = args.trim();
	let kind: AnnotationSourceKind | undefined;
	let source: TextReviewSource | undefined;
	let resumed: AnnotationDraft | undefined;
	if (trimmed.length === 0) {
		kind = await textDependencies.selectAnnotationSourceKind(ctx.ui);
	} else {
		const first = trimmed[0];
		const isQuoted = (first === '"' || first === "'") && trimmed.length >= 2 && trimmed[trimmed.length - 1] === first;
		if (isQuoted) {
			source = textDependencies.createPromptTextReviewSource(ctx, trimmed.slice(1, -1));
		} else {
			kind = parseAnnotationSourceKind(trimmed);
			if (!kind) source = await textDependencies.acquireFileTextReviewSource(ctx, trimmed);
		}
	}
	if (kind) {
		switch (kind) {
			case "code-review":
				return runCodeReviewCommand(api, "", ctx, dependencies);
			case "last":
				source = await textDependencies.selectSessionTextReviewSource(ctx, { autoSelect: "latest-assistant" });
				break;
			case "session":
				source = await textDependencies.selectSessionTextReviewSource(ctx);
				break;
			case "file": {
				const filePath = await ctx.ui.input("要注释的文件路径");
				if (filePath !== undefined) source = await textDependencies.acquireFileTextReviewSource(ctx, filePath);
				break;
			}
			case "prompt": {
				const text = await ctx.ui.editor("要注释的文本 prompt");
				if (text !== undefined) source = textDependencies.createPromptTextReviewSource(ctx, text);
				break;
			}
			case "draft": {
				const drafts = await loadAnnotationDrafts(ctx.sessionManager);
				if (drafts.length === 0) {
					ctx.ui.notify("此会话没有保存的注释草稿。", "info");
					return undefined;
				}
				const labels = drafts.map(
					({ source, state }, index) =>
						`${index + 1}. ${source.kind === "diff" ? source.target.mode : source.source.label} — ${state.annotations.length} note(s)${state.editor?.text ? " + unfinished note" : ""}`,
				);
				resumed = drafts[labels.indexOf((await ctx.ui.select("恢复一个注释草稿", labels)) ?? "")];
				if (!resumed) return undefined;
				if (resumed.source.kind === "diff") {
					const { target, focus } = resumed.source;
					const { showCodeReviewOverlay: show } = { ...defaultCodeReviewDependencies, ...dependencies };
					return finishCodeReview(ctx, target, focus, show, resumed);
				}
				source = resumed.source.source;
				break;
			}
		}
	}
	if (!source) return undefined;
	const result = await textDependencies.showTextReviewOverlay(ctx, source, resumed);
	if (!result || result.annotations.length === 0) return undefined;
	if (result.editedText !== undefined) source = { ...source, text: result.editedText };
	let contextSummary: string | undefined;
	if (shouldSummarizeTextReviewSource(source)) {
		ctx.ui.setStatus("annotate-summary", "正在用会话模型改写注释来源…");
		try {
			const generated = await textDependencies.generateTextReviewContextSummary(ctx, source.text);
			contextSummary =
				typeof generated === "string" ? normalizeTextReviewContextSummary(generated) || undefined : undefined;
			if (!contextSummary) {
				ctx.ui.notify(
					"来源摘要不可用；超出常规 999 字符上下文限制，逐字包含完整来源。",
					"warning",
				);
			}
		} catch {
			ctx.ui.notify(
				"来源摘要失败；超出常规 999 字符上下文限制，逐字包含完整来源。",
				"warning",
			);
		} finally {
			ctx.ui.setStatus("annotate-summary", undefined);
		}
	}
	const prompt = buildTextReviewPrompt(source, result.annotations, contextSummary);
	if (prompt) ctx.ui.pasteToEditor(prompt);
	return undefined;
}

/** Annotation command execution and argument completion, loaded on demand by the descriptor. */
export class AnnotationRuntime {
	#fileCompletionProvider: CombinedAutocompleteProvider | undefined;
	#fileCompletionCwd: string | undefined;

	constructor(private readonly api: CustomCommandAPI) {}

	getArgumentCompletions(argumentPrefix: string, cwd: string): Promise<AutocompleteItem[] | null> {
		if (!this.#fileCompletionProvider || this.#fileCompletionCwd !== cwd) {
			this.#fileCompletionProvider = new CombinedAutocompleteProvider([], cwd);
			this.#fileCompletionCwd = cwd;
		}
		return getAnnotateArgumentCompletions(argumentPrefix, this.#fileCompletionProvider);
	}

	execute(args: string[], ctx: CustomCommandContext, rawArgs?: string): Promise<string | undefined> {
		return runAnnotateCommand(this.api, rawArgs ?? args.join(" "), ctx);
	}
}
