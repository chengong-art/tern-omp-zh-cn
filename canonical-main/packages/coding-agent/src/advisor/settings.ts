/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { ADVISOR_SEVERITIES } from "../session/transcript/messages";
import { ADVISOR_REVIEW_MODES, ADVISOR_SYNC_BACKLOG_MODES } from "./advisor-config-types";
import { register } from "../config/registry";
import { ADVISOR_DEFAULT_BUDGET_PER_UPDATE } from "./emission-guard";

// Advisor is interactive-session assistance: protocol hosts opt in explicitly instead of inheriting the
// user's local preference, and get the default tuning rather than the user's local tuning.
export const cfgAdvisorEnabled = register({
	id: "advisor.enabled",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: false,
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Enable Advisor",
		description:
			"配一个第二模型（指派给 'advisor' 角色），被动审查每一轮并注入备注。",
	},
});

export const cfgAdvisorSyncBacklog = register({
	id: "advisor.syncBacklog",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ADVISOR_SYNC_BACKLOG_MODES,
	default: "off",
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Sync Backlog",
		description:
			"主代理暂停直到 Advisor 积压低于阈值。数值上限 30 秒；strict 无限等待所有排期审查。关闭则不延迟追赶。中止、失败与销毁都会释放等待。",
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorImmuneTurns = register({
	id: "advisor.immuneTurns",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: 3,
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Immune Turns",
		description:
			"Advisor 的 concern/blocker 打断之后，接下来这么多主轮次内把后续 concern 改为不打断的旁注。blocker 不受冷却限制。",
		options: [
			{ value: "0", label: "0 steps", description: "No cooldown." },
			{ value: "1", label: "1 step" },
			{ value: "2", label: "2 steps" },
			{ value: "3", label: "3 steps", description: "Default." },
			{ value: "4", label: "4 steps" },
			{ value: "5", label: "5 steps" },
		],
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorContinueSeverity = register({
	id: "advisor.continueSeverity",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ADVISOR_SEVERITIES,
	default: "concern",
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Continue Severity",
		description:
			"能让已给出最终答复的代理被唤醒的 Advisor 备注最低严重级。更低级别的备注留在会话记录末尾的卡片里，随你的下一条消息送达代理。",
		options: [
			{ value: "nit", label: "Nit", description: "每条备注都继续运行。" },
			{ value: "concern", label: "Concern", description: "concern 与 blocker 会继续运行。默认。" },
			{ value: "blocker", label: "Blocker", description: "仅 blocker 继续运行。" },
		],
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorReviewMode = register({
	id: "advisor.reviewMode",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ADVISOR_REVIEW_MODES,
	default: "turn",
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Review Mode",
		description:
			"无 WATCHDOG.yml 花名册时的默认 Advisor 节奏。turn 审查每个主轮次；agent-end 仅审查最终让渡。",
		options: [
			{ value: "turn", label: "Every turn", description: "审查每个主更新（工具调用轮）。" },
			{ value: "agent-end", label: "Agent end", description: "仅在最终让渡时审查（每轮一次）。" },
		],
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorReviewInterval = register({
	id: "advisor.reviewInterval",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: 1,
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Review Interval",
		description:
			"无 WATCHDOG.yml 花名册时的默认 Advisor 节奏：每第 N 个合格主更新审查一次。1 = 每个更新。跳过的更新随下次排期审查一起送达。",
		options: [
			{ value: "1", label: "Every eligible update", description: "Default." },
			{ value: "2", label: "Every 2nd" },
			{ value: "3", label: "Every 3rd" },
			{ value: "5", label: "Every 5th" },
			{ value: "10", label: "Every 10th" },
		],
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorMaxNotesPerUpdate = register({
	id: "advisor.maxNotesPerUpdate",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: ADVISOR_DEFAULT_BUDGET_PER_UPDATE,
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Max Notes Per Update",
		description:
			"每次 Advisor 提示更新接受的非 blocker 建议条数上限（1–32；界面提供 1–5 快捷选项）。blocker 不受限。",
		options: [
			{ value: "1", label: "1 note", description: "Anti-flood (strict)." },
			{ value: "2", label: "2 notes" },
			{ value: "3", label: "3 notes" },
			{ value: "4", label: "4 notes", description: "前沿推理模型。默认。" },
			{ value: "5", label: "5 notes" },
		],
		condition: "advisorEnabled",
	},
});

export const cfgAdvisorEvictStaleResults = register({
	id: "advisor.evictStaleResults",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: true,
	ui: {
		tab: "model",
		group: "Advisor",
		label: "Advisor Evict Stale Results",
		description:
			"每次审查前，把 Advisor 更早审查中的 read/grep/glob 输出替换为短占位符。最新一次审查保留。",
		condition: "advisorEnabled",
	},
});
