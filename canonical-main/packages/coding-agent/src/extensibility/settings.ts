/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { combine, register, type SettingValueOf } from "../config/registry";
import { DEFAULT_SKILLS_URL } from "@oh-my-pi/pi-wire/skillshare";

const EMPTY_STRING_ARRAY: string[] = [];

export const cfgExtensions = register({ id: "extensions", type: "array", default: EMPTY_STRING_ARRAY });

/**
 * `disabledExtensions` as configured: non-empty project and `--config` lists add to the global one.
 * Read {@link cfgDisabledExtensions} for the ids actually disabled.
 */
export const cfgDisabledExtensionList = register({
	id: "disabledExtensions",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	merge: "append",
});

/** Ids kept enabled although a `disabledExtensions` list names them (e.g. a project re-enabling a global disable). */
export const cfgEnabledExtensions = register({
	id: "enabledExtensions",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	merge: "append",
});

/** Extension ids in effect as disabled: `disabledExtensions` minus `enabledExtensions`. */
export const cfgDisabledExtensions = combine(
	{ disabled: cfgDisabledExtensionList, enabled: cfgEnabledExtensions },
	({ disabled, enabled }) => (enabled.length === 0 ? disabled : disabled.filter(id => !enabled.includes(id))),
);

// Skill registry (omp skill)
export const cfgSkillsRegistryUrl = register({
	id: "skills.registryUrl",
	type: "string",
	default: DEFAULT_SKILLS_URL,
	ui: {
		tab: "interaction",
		group: "Skills",
		label: "Skill Registry",
		description:
			"`omp skill` 安装、搜索、发布 skill 所用的 Skillshare registry（https://host[:port]）",
	},
});

// Skills
export const cfgSkillsEnabled = register({ id: "skills.enabled", type: "boolean", default: true });

export const cfgSkillsEnableSkillCommands = register({
	id: "skills.enableSkillCommands",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Commands & Skills",
		label: "Skill Commands",
		description: "把 skill 注册为 /skill:name 命令",
	},
});

export const cfgSkillsEnableClaudeProject = register({
	id: "skills.enableClaudeProject",
	type: "boolean",
	default: true,
});

export const cfgSkillsEnablePiUser = register({ id: "skills.enablePiUser", type: "boolean", default: true });

export const cfgSkillsEnablePiProject = register({ id: "skills.enablePiProject", type: "boolean", default: true });

export const cfgSkillsEnableAgentsUser = register({ id: "skills.enableAgentsUser", type: "boolean", default: true });

export const cfgSkillsEnableAgentsProject = register({
	id: "skills.enableAgentsProject",
	type: "boolean",
	default: true,
});

export const cfgSkillsCustomDirectories = register({
	id: "skills.customDirectories",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

export const cfgSkillsIgnoredSkills = register({
	id: "skills.ignoredSkills",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

export const cfgSkillsManualSkills = register({
	id: "skills.manualSkills",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

export const cfgSkillsIncludeSkills = register({
	id: "skills.includeSkills",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

/** Skill discovery options (`skills.*` except the `omp skill` registry URL). */
export const cfgSkills = combine({
	enabled: cfgSkillsEnabled,
	enableSkillCommands: cfgSkillsEnableSkillCommands,
	enableClaudeProject: cfgSkillsEnableClaudeProject,
	enablePiUser: cfgSkillsEnablePiUser,
	enablePiProject: cfgSkillsEnablePiProject,
	enableAgentsUser: cfgSkillsEnableAgentsUser,
	enableAgentsProject: cfgSkillsEnableAgentsProject,
	customDirectories: cfgSkillsCustomDirectories,
	ignoredSkills: cfgSkillsIgnoredSkills,
	manualSkills: cfgSkillsManualSkills,
	includeSkills: cfgSkillsIncludeSkills,
});

/** Skill discovery options ({@link cfgSkills}); omitted fields fall back to the setting defaults. */
export type SkillsSettings = Partial<SettingValueOf<typeof cfgSkills>>;

// Commands

export const cfgCommandsEnableClaudeProject = register({
	id: "commands.enableClaudeProject",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Commands & Skills",
		label: "Claude Project Commands",
		description: "从 .claude/commands/ 加载命令",
	},
});

export const cfgCommandsEnableOpencodeProject = register({
	id: "commands.enableOpencodeProject",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Commands & Skills",
		label: "OpenCode Project Commands",
		description: "从 .opencode/commands/ 加载命令",
	},
});

export const cfgExtensionHandlersToolCallTimeoutMs = register({
	id: "extensionHandlers.toolCallTimeoutMs",
	type: "number",
	default: 30_000,
	ui: {
		tab: "tools",
		group: "Extensions",
		label: "工具调用处理器超时（ms）",
		description:
			"扩展 tool_call 处理器的正有限活跃工作超时；无效值用 30000ms，等待 OMP 自有对话框的时间不计入",
	},
});

export const cfgExtensionHandlersModeControl = register({
	id: "extensionHandlers.modeControl",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Extensions",
		label: "Extension Mode Control",
		description:
			"允许扩展经 ctx.sessionModes.set() 进出 plan、vibe、goal、loop 模式；读取模式状态始终可用",
	},
});

export const cfgExtensionAssistantTextRenderers = register({
	id: "extensionRenderers.assistantText",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Extensions",
		label: "Extension Reply Renderers",
		description:
			"允许扩展改变助手回复的绘制方式、就地重绘回复，并接收自己链接上的点击；会话、导出与模型上下文保持回复原样",
	},
});

export const cfgExtensionTranscriptPresenters = register({
	id: "extensionRenderers.transcriptPresenters",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Extensions",
		label: "Extension Transcript Presenters",
		description:
			"允许扩展把工具调用等记录块绘制成完整、单行紧凑或隐藏；会话、导出与模型上下文不变",
	},
});
