import { transcriptEntryMessage } from "../../../../session/transcript/transcript-entry";
import { jsx } from "@oh-my-pi/pi-tui";
import { CopySelector } from "../../../../ui/overlays/pickers/copy-selector";
import { openPath } from "../../../../utils/open";
import { type CopyPickSource } from "../../../../modes/view-model/overlays/copy-selector";
import type { CustomCommandContext } from "../../../../extensibility/custom-commands/types";
import { isTranscriptEntry } from "../../../../session/session-context";
import type { TextReviewSource } from "./annotation-types";
import { latestAssistantEntry, latestAssistantTextReviewSource } from "./direct-source";

export type AnnotationSourceKind = "code-review" | "last" | "session" | "file" | "prompt" | "draft";

export const ANNOTATION_SOURCE_CHOICES = [
	{
		kind: "code-review",
		label: "Code review",
		description: "在审查前注释本地 diff",
	},
	{
		kind: "last",
		label: "Latest assistant reply",
		description: "注释此分支上最近的非空助手回复",
	},
	{
		kind: "session",
		label: "Session message or block",
		description: "从此会话中选消息、代码块、引用或命令",
	},
	{
		kind: "file",
		label: "File",
		description: "从当前工作目录读取普通文本文件",
	},
	{
		kind: "prompt",
		label: "Text prompt",
		description: "直接输入文本以注释",
	},
	{
		kind: "draft",
		label: "Saved draft",
		description: "恢复注释被关闭但未发送时保留的批注",
	},
] as const satisfies ReadonlyArray<{ kind: AnnotationSourceKind; label: string; description: string }>;

export async function selectAnnotationSourceKind(
	ui: Pick<CustomCommandContext["ui"], "select">,
): Promise<AnnotationSourceKind | undefined> {
	const selected = await ui.select(
		"Select content to annotate",
		ANNOTATION_SOURCE_CHOICES.map(choice => choice.label),
	);
	return ANNOTATION_SOURCE_CHOICES.find(choice => choice.label === selected)?.kind;
}

/** Exact picked content plus the transcript entry/block it came from. */
export interface SessionPick extends CopyPickSource {
	content: string;
	label: string;
}

function sourceKind(selection: SessionPick): TextReviewSource["kind"] {
	if (selection.block?.kind) return selection.block.kind;
	switch (transcriptEntryMessage(selection.entry)?.role) {
		case "toolResult":
			return "code";
		case "bashExecution":
		case "pythonExecution":
			return "command";
		default:
			return "message";
	}
}

function sourceFromSelection(
	ctx: CustomCommandContext,
	selection: SessionPick,
	latestAssistantId: string | undefined,
): TextReviewSource {
	const kind = sourceKind(selection);
	const entryId = selection.entry.id;
	const isLatestWholeAssistant =
		selection.block === undefined &&
		entryId === latestAssistantId &&
		transcriptEntryMessage(selection.entry)?.role === "assistant";
	return {
		id: `${kind}:${entryId}`,
		kind,
		label: selection.label,
		text: selection.content,
		...(selection.block?.language !== undefined && (kind === "code" || kind === "command")
			? { language: selection.block.language }
			: {}),
		provenance: isLatestWholeAssistant ? { kind: "latest-assistant", entryId } : { kind: "session", entryId },
		sessionId: ctx.sessionManager.getSessionId(),
	};
}

/** Choose exact content through the native copy selector without copying it. */
export async function selectSessionTextReviewSource(
	ctx: CustomCommandContext,
	options?: { autoSelect?: "latest-assistant" },
): Promise<TextReviewSource | undefined> {
	const branch = ctx.sessionManager.getBranch();
	if (options?.autoSelect === "latest-assistant") {
		const source = latestAssistantTextReviewSource(branch, ctx.sessionManager.getSessionId());
		if (!source) ctx.ui.notify("活动会话分支上没有非空的助手回复。", "warning");
		return source;
	}
	const latest = latestAssistantEntry(branch);

	const entries = branch.filter(isTranscriptEntry);
	if (entries.length === 0) {
		ctx.ui.notify("还没有可注释的消息。", "warning");
		return undefined;
	}
	const selection = await ctx.ui.custom<SessionPick | undefined>(
		(ui, _theme, _keybindings, done) =>
			jsx(CopySelector, {
				entries,
				terminalRows: () => ui.size().rows,
				title: "Select message to annotate",
				actionLabel: "select",
				onPick: (content: string, label: string, source: CopyPickSource) => done({ content, label, ...source }),
				onOpen: (href: string, label: string) => {
					done(undefined);
					openPath(href);
					ctx.ui.notify(`Opening ${label}: ${href}`, "info");
				},
				onCancel: () => done(undefined),
			}),
		{ overlay: true, fullscreen: true },
	);
	return selection ? sourceFromSelection(ctx, selection, latest?.id) : undefined;
}
