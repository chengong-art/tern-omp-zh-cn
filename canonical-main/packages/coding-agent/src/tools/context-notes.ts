import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolResult, ToolApprovalDecision } from "@oh-my-pi/pi-agent-core";
import { prompt } from "@oh-my-pi/pi-utils";
import contextNotesDescription from "../prompts/tools/context-notes.md" with { type: "text" };
import contextNotesTextDescription from "../prompts/tools/context-notes-text.md" with { type: "text" };
import newContextDescription from "../prompts/tools/new-context.md" with { type: "text" };
import {
	CONTEXT_NOTES_ENTRY_TYPE,
	type ContextNotesEntry,
	getContextNotes,
	MAX_CONTEXT_NOTES_BYTES,
} from "../session/context-notes";
import { cfgCompactionExperimentalContextManagement } from "../session/context-settings";
import type { ToolSession } from ".";
import { ToolError, throwIfAborted } from "./tool-errors";

const contextNotesSchema = type({
	"text?": type("string").describe(prompt.render(contextNotesTextDescription, { maxBytes: MAX_CONTEXT_NOTES_BYTES })),
});

const newContextSchema = type({});

interface ContextNotesToolDetails {
	entryId?: string;
	text: string;
	bytes?: number;
}

type ExperimentalContextSessionManager = NonNullable<ToolSession["sessionManager"]>;

/** The session journal when experimental context management may use it, else why not. */
function resolveExperimentalContextSession(session: ToolSession): ExperimentalContextSessionManager | string {
	if (cfgCompactionExperimentalContextManagement.get(session.settings) !== true) {
		return "实验性上下文管理已禁用。";
	}
	if (session.isDisposed?.()) {
		return "实验性上下文管理不可用，因为此会话已销毁。";
	}
	const manager = session.sessionManager;
	const ownerId = session.getSessionId?.();
	if (!manager || !ownerId || manager.getSessionId?.() !== ownerId) {
		return "此会话的实验性上下文管理不可用。";
	}
	return manager;
}

/**
 * Resolves the live session journal only when experimental context management is enabled and owned
 * by this ToolSession; the identity check keeps advisor tools out of the parent agent's notebook and history.
 */
export function getExperimentalContextSession(session: ToolSession): ExperimentalContextSessionManager {
	const manager = resolveExperimentalContextSession(session);
	if (typeof manager === "string") throw new ToolError(manager);
	return manager;
}

/** Reads or replaces the current branch's durable experimental notebook. */
export class ContextNotesTool implements AgentTool<typeof contextNotesSchema, ContextNotesToolDetails> {
	readonly name = "context_notes";
	readonly approval = (args: unknown): ToolApprovalDecision =>
		args !== null && typeof args === "object" && Object.hasOwn(args, "text") ? "write" : "read";
	readonly label = "Context Notes";
	readonly description = contextNotesDescription;
	readonly parameters = contextNotesSchema;
	// Strict mode marks every property required, forcing `text: ""` (a clear) just to read.
	readonly strict = false;
	readonly loadMode = "essential" as const;
	readonly summary = "读取或替换持久化的实验性上下文笔记";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): ContextNotesTool | null {
		return typeof resolveExperimentalContextSession(session) === "string" ? null : new ContextNotesTool(session);
	}

	async execute(
		_id: string,
		params: typeof contextNotesSchema.infer,
		signal?: AbortSignal,
	): Promise<AgentToolResult<ContextNotesToolDetails>> {
		const manager = getExperimentalContextSession(this.session);
		throwIfAborted(signal);
		if (params.text === undefined) {
			const notes = getContextNotes(manager.getBranch());
			return {
				content: [{ type: "text", text: notes?.text ?? "此会话分支没有存储上下文笔记。" }],
				details: notes ? { entryId: notes.entryId, text: notes.text } : { entryId: undefined, text: "" },
			};
		}

		if (typeof params.text !== "string") throw new ToolError("context_notes 的 text 必须是字符串。");
		const bytes = Buffer.byteLength(params.text, "utf8");
		if (bytes > MAX_CONTEXT_NOTES_BYTES) {
			throw new ToolError(
				`上下文笔记为 ${bytes} 字节；上限为 ${MAX_CONTEXT_NOTES_BYTES} UTF-8 字节。请缩短笔记本，并用 history://current/full 找回原始细节。`,
			);
		}

		const ownerId = this.session.getSessionId?.();
		const navigationRevision = manager.branchNavigationRevision;
		if (navigationRevision === undefined) {
			throw new ToolError("保存实验性上下文笔记需要有记录分支导航的日志。");
		}
		const branchLeafId = manager.getBranch().at(-1)?.id;
		await manager.ensureOnDisk();
		throwIfAborted(signal);
		// Re-resolving also rejects a disposed session or a journal that changed owner while saving.
		if (
			getExperimentalContextSession(this.session) !== manager ||
			this.session.getSessionId?.() !== ownerId ||
			manager.branchNavigationRevision !== navigationRevision ||
			(branchLeafId !== undefined && !manager.getBranch().some(entry => entry.id === branchLeafId))
		) {
			throw new ToolError("实验性上下文笔记未保存，因为会话分支已变化。");
		}

		const data: ContextNotesEntry = { version: 1, text: params.text };
		const entryId = manager.appendCustomEntry(CONTEXT_NOTES_ENTRY_TYPE, data);
		await manager.flush();
		return {
			content: [{ type: "text", text: "上下文笔记已保存。" }],
			details: { entryId, text: params.text, bytes },
		};
	}
}

/** Requests a fresh context window; the owning lifecycle consumes this turn-local signal. */
export class NewContextTool implements AgentTool<typeof newContextSchema, { requested: true }> {
	readonly name = "new_context";
	readonly approval = "write" as const;
	readonly label = "New Context";
	readonly description = newContextDescription;
	readonly parameters = newContextSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "请求一个全新的上下文窗口";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): NewContextTool | null {
		return typeof resolveExperimentalContextSession(session) === "string" ? null : new NewContextTool(session);
	}

	async execute(_id: string, _params: unknown, signal?: AbortSignal): Promise<AgentToolResult<{ requested: true }>> {
		getExperimentalContextSession(this.session);
		throwIfAborted(signal);
		return {
			content: [{ type: "text", text: "已请求新的上下文窗口。" }],
			details: { requested: true },
		};
	}
}
