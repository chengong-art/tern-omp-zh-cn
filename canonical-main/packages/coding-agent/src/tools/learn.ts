import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolResult } from "@oh-my-pi/pi-agent-core";
import { errorMessage, prompt } from "@oh-my-pi/pi-utils";
import { sanitizeSkillName, writeManagedSkill } from "../autolearn/managed-skills";
import { cfgAutolearnEnabled } from "../autolearn/settings";
import { isNameClaimedByAuthoredSkill } from "../extensibility/skills";
import { isGlobalMemoryScopeAvailable } from "../memory-backend/global-scope";
import { localBackend } from "../memory-backend/local-backend";
import { cfgMemoryBackend } from "../memory-backend/settings";
import learnDescription from "../prompts/tools/learn.md" with { type: "text" };
import type { ToolSession } from ".";
import { hasRecallBackend, rememberToolFact, requireHindsight, requireMnemopi } from "./memory-tool-support";

const lessonFields = {
	memory: type("string").describe("要记住的持久且自包含的经验（是什么、何时、为何）"),
	"context?": type("string").describe("该经验的可选来源上下文"),
};

const skillField = {
	"skill?": type({
		action: "'create' | 'update'",
		name: type("string").describe("kebab-case skill name"),
		description: type("string").describe("一行说明何时使用该技能"),
		body: type("string").describe("SKILL.md 正文（markdown，不含 frontmatter）"),
	}).describe("在同一次调用中同时创建或增强受管技能"),
};

const learnSchemaBase = type({ ...lessonFields, ...skillField });

/** Offered only where every project recalls a global item; see {@link isGlobalMemoryScopeAvailable}. */
const learnSchemaWithScope = type({
	...lessonFields,
	"scope?": type("'project' | 'global'").describe(
		"存储范围；默认为 project，global 用于持久的跨项目知识",
	),
	...skillField,
});

type LearnSchema = typeof learnSchemaBase | typeof learnSchemaWithScope;

export type LearnParams = typeof learnSchemaWithScope.infer;

function textResult(text: string, details: Record<string, unknown>, isError?: true): AgentToolResult {
	return { content: [{ type: "text", text }], ...(isError && { isError }), details };
}

function isClaimedSkillName(name: string): boolean {
	let safeName: string;
	try {
		safeName = sanitizeSkillName(name);
	} catch {
		return false;
	}
	return isNameClaimedByAuthoredSkill(safeName);
}

/**
 * Persists a lesson to long-term memory and, given a `skill` payload, mints/enhances a managed skill.
 * Gated behind `autolearn.enabled` plus a `hindsight`, `mnemopi`, or `local` memory backend.
 */
export class LearnTool implements AgentTool<LearnSchema> {
	readonly name = "learn";
	/** A global lesson reaches every project's recall, so it needs the same approval as a file write. */
	readonly approval = (args: unknown) => {
		const params = args as Partial<LearnParams>;
		return params.skill || params.scope === "global" || cfgMemoryBackend.get(this.session.settings) === "local"
			? "write"
			: "read";
	};
	readonly label = "Learn";
	get description(): string {
		return prompt.render(learnDescription, { globalScope: isGlobalMemoryScopeAvailable(this.session) });
	}
	get parameters(): LearnSchema {
		return isGlobalMemoryScopeAvailable(this.session) ? learnSchemaWithScope : learnSchemaBase;
	}
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "将可复用的经验写入记忆（可选生成受管 skill）";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): LearnTool | null {
		if (!cfgAutolearnEnabled.get(session.settings)) return null;
		const stores = cfgMemoryBackend.get(session.settings) === "local" || hasRecallBackend(session);
		return stores ? new LearnTool(session) : null;
	}

	async execute(toolCallId: string, params: LearnParams): Promise<AgentToolResult> {
		const memoryMessage = await this.#storeLesson(toolCallId, params);
		const skill = params.skill;
		if (!skill) return textResult(`${memoryMessage}.`, { skill: null });

		// A managed skill resolves below an authored one of the same name, so minting it would never surface.
		if (skill.action === "create" && isClaimedSkillName(skill.name)) {
			return textResult(
				`${memoryMessage}。未创建受管技能 "${skill.name}"：已存在同名的自建技能，受管技能无法覆盖自建技能。请换个名称。`,
				{ skill: null, shadowed: true },
				true,
			);
		}
		try {
			await writeManagedSkill({
				...skill,
				origin: { generator: "learn", sessionId: this.session.getSessionId?.(), project: this.session.cwd },
			});
		} catch (err) {
			throw new Error(`${memoryMessage}，但受管技能无法写入：${errorMessage(err)}`);
		}
		const verb = skill.action === "create" ? "Created" : "Updated";
		try {
			await this.session.refreshSkills?.();
		} catch (err) {
			throw new Error(
				`${memoryMessage}. ${verb}受管 skill "${skill.name}"，但刷新会话 skill 失败：${errorMessage(err)}`,
			);
		}
		return textResult(`${memoryMessage}. ${verb} managed skill "${skill.name}".`, {
			skill: skill.name,
			action: skill.action,
		});
	}

	/** Stores (or queues) the lesson and returns how; throws when nothing was stored, so no skill is written. */
	async #storeLesson(toolCallId: string, params: LearnParams): Promise<string> {
		const backend = cfgMemoryBackend.get(this.session.settings);
		if (params.scope === "global" && backend !== "mnemopi" && backend !== "hindsight") {
			throw new Error(`当前 ${backend} 记忆后端不支持全局记忆范围。`);
		}
		if (backend === "mnemopi") {
			const state = requireMnemopi(this.session);
			// Resolved before writing, so an unsupported scoping mode is not reported as a storage failure.
			const target = params.scope === "global" ? state.getGlobalRetainTarget() : undefined;
			try {
				await rememberToolFact(
					state,
					params.memory,
					{ tool: "learn", importance: 0.8, context: params.context },
					target,
				);
			} catch (error) {
				throw new Error(`Mnemopi 未存储该经验：${errorMessage(error)}`, { cause: error });
			}
			return "Lesson stored";
		}
		if (backend === "local") {
			const result = await localBackend.save?.(
				{ agentDir: this.session.settings.getAgentDir(), cwd: this.session.cwd },
				{ content: params.memory, context: params.context, source: "coding-agent-learn", importance: 0.8 },
			);
			if (!result || result.stored === 0) throw new Error("教训净化后为空；未存储。");
			return "Lesson stored";
		}
		const state = requireHindsight(this.session);
		// Throws before queueing when global scope has no destination or the outbox cannot persist the lesson.
		await state.enqueueRetain(toolCallId, [{ content: params.memory, context: params.context, scope: params.scope }]);
		return "教训已排队等待保留";
	}
}
