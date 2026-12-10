import * as path from "node:path";
import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolResult } from "@oh-my-pi/pi-agent-core";
import {
	deleteManagedSkill,
	getManagedSkillsDir,
	sanitizeSkillName,
	writeManagedSkill,
} from "../autolearn/managed-skills";
import { isNameClaimedByAuthoredSkill } from "../extensibility/skills";
import { cfgAutolearnEnabled } from "../autolearn/settings";
import manageSkillDescription from "../prompts/tools/manage-skill.md" with { type: "text" };
import type { ToolSession } from ".";

const manageSkillSchema = type({
	action: "'create' | 'update' | 'delete'",
	name: type("string").describe("kebab-case skill name"),
	"description?": type("string").describe(
		"一句话说明何时使用该技能（create/update 时必填）",
	),
	"body?": type("string").describe("SKILL.md 的 markdown 正文，不含 frontmatter（create/update 时必填）"),
}).narrow(
	(p, ctx) =>
		p.action === "delete" ||
		(p.description !== undefined && p.body !== undefined) ||
		// A narrow, not a discriminated union: strict mode and Anthropic tool schemas need a single root object.
		ctx.mustBe('在 "create" 和 "update" 中须同时带 "description" 和 "body"'),
);

export type ManageSkillParams = typeof manageSkillSchema.infer;

/** Direct create/update/delete of isolated managed skills, gated behind `autolearn.enabled`. */
export class ManageSkillTool implements AgentTool<typeof manageSkillSchema> {
	readonly name = "manage_skill";
	readonly approval = "write" as const;
	readonly label = "Manage Skill";
	readonly description = manageSkillDescription;
	readonly parameters = manageSkillSchema;
	readonly strict = true;
	readonly loadMode = "essential" as const;
	readonly summary = "Create, update, or delete an isolated managed skill";

	constructor(private readonly session: ToolSession) {}

	static createIf(session: ToolSession): ManageSkillTool | null {
		if (!cfgAutolearnEnabled.get(session.settings)) return null;
		return new ManageSkillTool(session);
	}

	async execute(_id: string, params: ManageSkillParams): Promise<AgentToolResult> {
		if (params.action === "delete") {
			await deleteManagedSkill(params.name);
			await this.session.refreshSkills?.();
			return {
				content: [{ type: "text", text: `已删除受管技能 "${params.name}"。` }],
				details: { action: "delete", name: params.name },
			};
		}

		// Unreachable past the schema narrow; proves the strings to `writeManagedSkill`.
		if (!params.description || !params.body) {
			throw new Error(`"${params.action}" 需要同时提供 "description" 和 "body"。`);
		}
		// A managed skill resolves below an authored one of the same (sanitized) name, so it would never surface.
		if (params.action === "create" && isNameClaimedByAuthoredSkill(sanitizeSkillName(params.name))) {
			return {
				content: [
					{
						type: "text",
						text: `无法创建受管技能 "${params.name}"：已存在同名的手写技能，且受管技能不能覆盖手写技能。请换一个名称。`,
					},
				],
				isError: true,
				details: { action: "create", name: params.name, shadowed: true },
			};
		}
		const { path: skillPath } = await writeManagedSkill({
			action: params.action,
			name: params.name,
			description: params.description,
			body: params.body,
			origin: { generator: "manage_skill", sessionId: this.session.getSessionId?.(), project: this.session.cwd },
		});
		await this.session.refreshSkills?.();
		const relativePath = path.relative(getManagedSkillsDir(), skillPath);
		const verb = params.action === "create" ? "Created" : "Updated";
		return {
			content: [{ type: "text", text: `${verb}受管 skill "${params.name}"（managed-skills/${relativePath}）.` }],
			details: { action: params.action, name: params.name },
		};
	}
}
