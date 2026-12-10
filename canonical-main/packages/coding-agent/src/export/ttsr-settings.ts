/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { combine, register, type SettingValueOf } from "../config/registry";

// TTSR
export const cfgTtsrEnabled = register({
	id: "ttsr.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "TTSR",
		description: "当输出匹配规则模式时在流中打断代理（TTSR 时移流规则）",
	},
});

export const cfgTtsrJudge = register({
	id: "ttsr.judge",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "auto",
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "Judged Rules",
		description:
			"就完成的回复、推理与工具调用，用 judge 模型角色评估每条 `question` 规则；命中则以警告注入该规则",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "仅当 judge 角色解析为原生 TypeSafe jev 模型时判定",
			},
			{ value: "on", label: "On", description: "总是判定，无论 judge 角色解析到哪个模型" },
			{ value: "off", label: "Off", description: "从不判定；question 规则保持停用" },
		],
	},
});

export const cfgTtsrContextMode = register({
	id: "ttsr.contextMode",
	type: "enum",
	values: ["discard", "keep"] as const,
	default: "discard",
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "TTSR Context Mode",
		description: "TTSR 触发时如何处理部分输出",
	},
});

export const cfgTtsrInterruptMode = register({
	id: "ttsr.interruptMode",
	type: "enum",
	values: ["never", "prose-only", "tool-only", "always"] as const,
	default: "always",
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "TTSR Interrupt Mode",
		description: "何时在流中途中断，而非完成后注入警告",
		options: [
			{ value: "always", label: "always", description: "在正文与工具流上中断" },
			{ value: "prose-only", label: "prose-only", description: "仅在回复/思考匹配时中断" },
			{ value: "tool-only", label: "tool-only", description: "仅在工具调用参数匹配时中断" },
			{ value: "never", label: "never", description: "从不中断；完成后注入警告" },
		],
	},
});

export const cfgTtsrRepeatMode = register({
	id: "ttsr.repeatMode",
	type: "enum",
	values: ["once", "after-gap"] as const,
	default: "once",
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "TTSR Repeat Mode",
		description: "规则如何重复：每会话一次或隔若干条消息后",
	},
});

export const cfgTtsrRepeatGap = register({
	id: "ttsr.repeatGap",
	type: "number",
	default: 10,
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "TTSR Repeat Gap",
		description: "规则可再次触发前所需的消息数",
		options: [
			{ value: "5", label: "5 messages" },
			{ value: "10", label: "10 messages" },
			{ value: "15", label: "15 messages" },
			{ value: "20", label: "20 messages" },
			{ value: "30", label: "30 messages" },
		],
	},
});

export const cfgTtsrBuiltinRules = register({
	id: "ttsr.builtinRules",
	type: "boolean",
	default: true,
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "Built-in Rules",
		description: "加载 agent 自带的默认规则（可用 ttsr.disabledRules 单独覆盖）",
	},
});

export const cfgTtsrDisabledRules = register({
	id: "ttsr.disabledRules",
	type: "array",
	default: [] as string[],
	ui: {
		tab: "context",
		group: "Rules (TTSR)",
		label: "Disabled Rules",
		description: "完全忽略的规则名（对内置默认与自定义规则都生效）",
	},
});

/** Time-traveling stream rules configuration (`ttsr.*`). */
export const cfgTtsr = combine({
	enabled: cfgTtsrEnabled,
	judge: cfgTtsrJudge,
	contextMode: cfgTtsrContextMode,
	interruptMode: cfgTtsrInterruptMode,
	repeatMode: cfgTtsrRepeatMode,
	repeatGap: cfgTtsrRepeatGap,
	builtinRules: cfgTtsrBuiltinRules,
	disabledRules: cfgTtsrDisabledRules,
});

/** Time-traveling stream rules configuration ({@link cfgTtsr}). */
export type TtsrSettings = SettingValueOf<typeof cfgTtsr>;
