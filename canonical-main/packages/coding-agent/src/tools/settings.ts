import { judgeQuestions } from "@oh-my-pi/pi-ai";
import { isRecord } from "@oh-my-pi/pi-utils";
import { combine, register } from "../config/registry";
import { cfgAutolearnEnabled } from "../autolearn/settings";
import { cfgBashEnabled } from "../exec/settings";
import { cfgEditMode } from "../edit/settings";
import { cfgCompactionExperimentalContextManagement } from "../session/context-settings";
import { cfgEvalJs, cfgEvalPy } from "../eval/settings";
import { cfgLspEnabled } from "../lsp/settings";
import toolInterceptorQuestionsFile from "../prompts/judge/tool-interceptor.json" with { type: "json" };
import { cfgTaskMaxRecursionDepth } from "../task/settings";

const EMPTY_STRING_ARRAY: string[] = [];
const TOOL_INTERCEPTOR_QUESTIONS = judgeQuestions(toolInterceptorQuestionsFile);

/**
 * One tool-interceptor rule (`toolInterceptor.rules`).
 *
 * Applies to tools matching `tools` (omitted matches all tools, `*` wildcards supported).
 * - `pattern` alone: blocks synchronously when the regex matches.
 * - `question` alone: asks the `judge` model role whether the yes/no question holds (`P(yes) >= threshold`).
 * - `pattern` + `question`: `pattern` is a fast regex prefilter; the judge is queried only when `pattern` matches.
 */
export interface ToolInterceptorRule {
	/** Tool name(s) or `*` glob pattern(s) this rule applies to (e.g. `"eval"`, `["eval", "bash"]`, `"mcp__*"`). */
	tools?: string | readonly string[];
	/** Optional replacement tool that must be active in the session for the rule to fire. */
	suggestedTool?: string;
	/** Optional resolved approval policy filter (`"prompt"` or `"allow"`). */
	whenPolicy?: "prompt" | "allow";
	/** Optional JavaScript regex pattern (standalone match when `question` is omitted, or prefilter when `question` is set). */
	pattern?: string;
	/** Optional regex flags for `pattern` (e.g. `"i"`, `"m"`). */
	flags?: string;
	/** Natural-language yes/no question evaluated by the session's `judge` model role. */
	question?: string;
	/** Minimum yes-probability (0–1) for `question` to block. Default: 0.7 (`JUDGED_RULE_THRESHOLD`). */
	threshold?: number;
	/** Guidance message returned to the agent when the call is intercepted. */
	message: string;
}

type DefaultToolInterceptorRuleId = keyof typeof toolInterceptorQuestionsFile;

export const DEFAULT_TOOL_INTERCEPTOR_RULES: ToolInterceptorRule[] = (
	Object.keys(toolInterceptorQuestionsFile) as DefaultToolInterceptorRuleId[]
).map(id => {
	const spec = toolInterceptorQuestionsFile[id];
	return {
		tools: spec.tools,
		...("suggestedTool" in spec ? { suggestedTool: spec.suggestedTool } : {}),
		pattern: spec.pattern,
		question: TOOL_INTERCEPTOR_QUESTIONS[id].instructions,
		message: spec.message,
	};
});

const PATH_SCOPE_KEYS = new Set(["path", "paths", "pathPrefix", "pathPrefixes", "rules", "values", "items"]);

function hasUsablePathScope(entry: Record<string, unknown>): boolean {
	for (const key of ["path", "paths", "pathPrefix", "pathPrefixes"] as const) {
		const raw = entry[key];
		if (typeof raw === "string" && raw.trim().length > 0) return true;
		if (Array.isArray(raw) && raw.some(item => typeof item === "string" && item.trim().length > 0)) return true;
	}
	return false;
}

function validateToolInterceptorRuleEntry(entry: unknown): void {
	if (!isRecord(entry)) {
		throw new Error("toolInterceptor.rules 的条目必须是对象");
	}
	for (const nestedKey of ["rules", "values", "items"] as const) {
		const nested = entry[nestedKey];
		if (nested !== undefined) {
			if (!Array.isArray(nested)) {
				throw new Error(`toolInterceptor.rules 作用域 '${nestedKey}' 必须是数组`);
			}
			for (const child of nested) validateToolInterceptorRuleEntry(child);
		}
	}
	const hasInlineRuleKeys = Object.keys(entry).some(key => !PATH_SCOPE_KEYS.has(key));
	const hasNestedList = entry.rules !== undefined || entry.values !== undefined || entry.items !== undefined;
	if (hasNestedList) {
		if (!hasUsablePathScope(entry)) {
			throw new Error(
				"toolInterceptor.rules 的嵌套列表容器必须指定非空的 'path'、'paths'、'pathPrefix' 或 'pathPrefixes'",
			);
		}
		if (!hasInlineRuleKeys) return;
	}
	if (typeof entry.message !== "string" || entry.message.trim().length === 0) {
		throw new Error("toolInterceptor.rules 条目必须指定非空字符串 'message'");
	}
	const hasPattern = entry.pattern !== undefined;
	const hasQuestion = entry.question !== undefined;
	if (!hasPattern && !hasQuestion) {
		throw new Error("toolInterceptor.rules 条目必须指定 'pattern' 和/或 'question'");
	}
	if (hasPattern) {
		if (typeof entry.pattern !== "string" || entry.pattern.length === 0) {
			throw new Error("toolInterceptor.rules 的 'pattern' 必须是非空字符串");
		}
		const flags = entry.flags ?? "";
		if (typeof flags !== "string") {
			throw new Error("toolInterceptor.rules 的 'flags' 必须是字符串");
		}
		try {
			new RegExp(entry.pattern, flags);
		} catch (error) {
			throw new Error(
				`toolInterceptor.rules 无效的正则表达式 '${entry.pattern}'：${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	if (hasQuestion && (typeof entry.question !== "string" || entry.question.trim().length === 0)) {
		throw new Error("toolInterceptor.rules 的 'question' 必须是非空字符串");
	}
	if (entry.threshold !== undefined) {
		if (
			typeof entry.threshold !== "number" ||
			!Number.isFinite(entry.threshold) ||
			entry.threshold < 0 ||
			entry.threshold > 1
		) {
			throw new Error("toolInterceptor.rules 的 'threshold' 必须是 0 到 1 之间的数字");
		}
	}
	if (entry.whenPolicy !== undefined && entry.whenPolicy !== "prompt" && entry.whenPolicy !== "allow") {
		throw new Error("toolInterceptor.rules 的 'whenPolicy' 必须是 'prompt' 或 'allow'");
	}
	if (
		entry.suggestedTool !== undefined &&
		(typeof entry.suggestedTool !== "string" || entry.suggestedTool.trim().length === 0)
	) {
		throw new Error("toolInterceptor.rules 的 'suggestedTool' 必须是非空字符串");
	}
	if (entry.tools !== undefined) {
		const validTools =
			(typeof entry.tools === "string" && entry.tools.trim().length > 0) ||
			(Array.isArray(entry.tools) &&
				entry.tools.length > 0 &&
				entry.tools.every(tool => typeof tool === "string" && tool.trim().length > 0));
		if (!validTools) {
			throw new Error("toolInterceptor.rules 的 'tools' 必须是非空字符串或非空字符串数组");
		}
	}
}

export const cfgToolsArtifactSpillThreshold = register({
	id: "tools.artifactSpillThreshold",
	type: "number",
	default: 50,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "产物溢出阈值（KB）",
		description: "超过此大小的工具输出会保存为附件；末尾部分保留在会话内",
		options: [
			{ value: "1", label: "1 KB", description: "~250 tokens" },
			{ value: "2.5", label: "2.5 KB", description: "~625 tokens" },
			{ value: "5", label: "5 KB", description: "~1.25K tokens" },
			{ value: "10", label: "10 KB", description: "~2.5K tokens" },
			{ value: "20", label: "20 KB", description: "约 5K 词元" },
			{ value: "30", label: "30 KB", description: "~7.5K tokens" },
			{ value: "50", label: "50 KB", description: "Default; ~12.5K tokens" },
			{ value: "75", label: "75 KB", description: "~19K tokens" },
			{ value: "100", label: "100 KB", description: "约 25K 词元" },
			{ value: "200", label: "200 KB", description: "~50K tokens" },
			{ value: "500", label: "500 KB", description: "~125K tokens" },
			{ value: "1000", label: "1 MB", description: "约 250K 词元" },
		],
	},
});

export const cfgToolsArtifactTailBytes = register({
	id: "tools.artifactTailBytes",
	type: "number",
	default: 20,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "产物尾部大小（KB）",
		description: "输出溢出到附件时，保留在会话内的末尾内容量",
		options: [
			{ value: "1", label: "1 KB", description: "~250 tokens" },
			{ value: "2.5", label: "2.5 KB", description: "~625 tokens" },
			{ value: "5", label: "5 KB", description: "~1.25K tokens" },
			{ value: "10", label: "10 KB", description: "~2.5K tokens" },
			{ value: "20", label: "20 KB", description: "Default; ~5K tokens" },
			{ value: "50", label: "50 KB", description: "~12.5K tokens" },
			{ value: "100", label: "100 KB", description: "~25K tokens" },
			{ value: "200", label: "200 KB", description: "~50K tokens" },
		],
	},
});

export const cfgToolsArtifactHeadBytes = register({
	id: "tools.artifactHeadBytes",
	type: "number",
	default: 20,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "产物头部大小（KB）",
		description:
			"输出溢出到附件时，除末尾外保留在会话内的开头内容量（中间省略）。0 为禁用——仅保留末尾。",
		options: [
			{ value: "0", label: "0 KB", description: "禁用；仅截断保留末尾" },
			{ value: "1", label: "1 KB", description: "~250 tokens" },
			{ value: "2.5", label: "2.5 KB", description: "~625 tokens" },
			{ value: "5", label: "5 KB", description: "~1.25K tokens" },
			{ value: "10", label: "10 KB", description: "~2.5K tokens" },
			{ value: "20", label: "20 KB", description: "Default; ~5K tokens" },
			{ value: "50", label: "50 KB", description: "~12.5K tokens" },
			{ value: "100", label: "100 KB", description: "~25K tokens" },
			{ value: "200", label: "200 KB", description: "~50K tokens" },
		],
	},
});

export const cfgToolsOutputMaxColumns = register({
	id: "tools.outputMaxColumns",
	type: "number",
	default: 768,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "输出列数上限",
		description:
			"流式工具输出（bash、python、js eval）及 `read` 的每行字节上限。超出的行以省略号截断，至下一换行前的剩余字节被丢弃。0 为禁用。",
		options: [
			{ value: "0", label: "Off", description: "No per-line cap" },
			{ value: "256", label: "256", description: "Tight" },
			{ value: "512", label: "512" },
			{ value: "768", label: "768", description: "Default" },
			{ value: "1024", label: "1024" },
			{ value: "2048", label: "2048" },
			{ value: "4096", label: "4096", description: "Loose" },
		],
	},
});

export const cfgToolsArtifactTailLines = register({
	id: "tools.artifactTailLines",
	type: "number",
	default: 500,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "产物尾部行数",
		description: "输出溢出到附件时，保留在会话内的最大末尾行数",
		options: [
			{ value: "50", label: "50 lines", description: "~250 tokens" },
			{ value: "100", label: "100 lines", description: "~500 tokens" },
			{ value: "250", label: "250 lines", description: "~1.25K tokens" },
			{ value: "500", label: "500 lines", description: "Default; ~2.5K tokens" },
			{ value: "1000", label: "1000 行", description: "~5K tokens" },
			{ value: "2000", label: "2000 行", description: "约 10K 词元" },
			{ value: "5000", label: "5000 行", description: "~25K tokens" },
		],
	},
});

export const cfgToolsArtifactMaxBytes = register({
	id: "tools.artifactMaxBytes",
	type: "number",
	default: 16,
	ui: {
		tab: "tools",
		group: "输出上限",
		label: "产物文件上限（MB）",
		description:
			"为流式工具输出（bash、python、js eval）保存的附件文件大小上限。更大的输出保留开头（最多 3 MB）与最近的剩余部分，中间以截断提示分隔。0 = 不限制。",
		options: [
			{ value: "0", label: "Unlimited", description: "保存完整输出" },
			{ value: "4", label: "4 MB" },
			{ value: "16", label: "16 MB", description: "Default" },
			{ value: "64", label: "64 MB" },
			{ value: "256", label: "256 MB" },
			{ value: "1024", label: "1 GB" },
		],
	},
});

export const cfgReadLineNumbers = register({
	id: "readLineNumbers",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "Reading",
		label: "Line Numbers",
		description: "默认在 read 工具输出前加行号",
	},
});

export const cfgReadDefaultLimit = register({
	id: "read.defaultLimit",
	type: "number",
	default: 300,
	ui: {
		tab: "files",
		group: "Reading",
		label: "默认读取上限",
		description: "智能体调用 read 未指定行数上限时默认返回的行数",
		options: [
			{ value: "200", label: "200 lines" },
			{ value: "300", label: "300 lines" },
			{ value: "500", label: "500 lines" },
			{ value: "1000", label: "1000 行" },
			{ value: "5000", label: "5000 行" },
		],
	},
});

export const cfgReadRenderMarkdown = register({
	id: "read.renderMarkdown",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "Reading",
		label: "Markdown 预览",
		description: "将 Markdown 读取结果渲染为终端排版预览，而非原始源码",
	},
});

export const cfgReadSummarizeEnabled = register({
	id: "read.summarize.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要",
		description: "未显式指定选择器调用 read 时返回结构化代码摘要",
	},
});

export const cfgReadSummarizeProse = register({
	id: "read.summarize.prose",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "散文摘要",
		description: "对 Markdown 与纯文本读取返回结构化摘要",
	},
});

export const cfgReadSummarizeMinBodyLines = register({
	id: "read.summarize.minBodyLines",
	type: "number",
	default: 4,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要正文行数",
		description: "多行函数体或字面量超过此行数才会在 read 摘要中被折叠",
	},
});

export const cfgReadSummarizeMinCommentLines = register({
	id: "read.summarize.minCommentLines",
	type: "number",
	default: 6,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要注释行数",
		description: "多行块注释超过此行数才会在 read 摘要中被折叠",
	},
});

export const cfgReadSummarizeMinTotalLines = register({
	id: "read.summarize.minTotalLines",
	type: "number",
	default: 100,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要最小文件长度",
		description: "总行数少于该值的文件逐字读取，不做结构化摘要",
	},
});

export const cfgReadSummarizeUnfoldUntil = register({
	id: "read.summarize.unfoldUntil",
	type: "number",
	default: 50,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要展开目标",
		description:
			"广度优先展开可省略的代码段，直到摘要至少达到此可见行数。0 表示仅保留最外层省略。",
	},
});

export const cfgReadSummarizeUnfoldLimit = register({
	id: "read.summarize.unfoldLimit",
	type: "number",
	default: 100,
	ui: {
		tab: "files",
		group: "读取摘要",
		label: "读取摘要展开上限",
		description:
			"广度优先展开时摘要大小的硬性上限。展开后行数将超过此值的代码段会被跳过（保持折叠），继续展开其余代码段。",
	},
});

export const cfgReadToolResultPreview = register({
	id: "read.toolResultPreview",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "Reading",
		label: "内联读取预览",
		description: "在对话记录中内联渲染 read 工具结果，而非显示摘要行",
	},
});

// ────────────────────────────────────────────────────────────────────────
// Tools
// ────────────────────────────────────────────────────────────────────────

// Tool approval policies
export const cfgToolsApproval = register({
	id: "tools.approval",
	type: "record",
	default: {},
	ui: {
		tab: "interaction",
		group: "Approvals",
		label: "工具批准策略",
		description:
			"各工具的审批策略。设为 'allow' 自动批准，'prompt' 需要确认，'deny' 阻止。覆盖项在所有审批模式下生效。",
	},
});

// Default tool approval mode (interaction tab, but governs the tool wrapper).
//   "always-ask"        — auto-approves read-tier tools only; prompts for write/exec.
//   "always-ask-cached" — like always-ask, but file reads and writes can be approved
//                         for a file or folder, this session or across sessions.
//   "write"             — auto-approves read and write-tier tools; prompts for exec.
//   "yolo"              — auto-approves every tier.
export const cfgToolsApprovalMode = register({
	id: "tools.approvalMode",
	type: "enum",
	values: ["always-ask", "always-ask-cached", "write", "yolo"] as const,
	default: "yolo",
	ui: {
		tab: "interaction",
		group: "Approvals",
		label: "工具批准",
		description:
			"工具调用的默认审批行为。“总是询问”仅自动批准只读工具。“询问并记住”读文件前也会询问，并可记住文件或文件夹。“Write”自动批准读与工作区写工具。“Yolo”自动批准所有层级；用户策略仍可要求确认或阻止。",
		options: [
			{
				value: "always-ask",
				label: "总是询问",
				description: "自动批准只读工具；写与执行类工具需要确认。",
			},
			{
				value: "always-ask-cached",
				label: "询问并记住",
				description:
					"读写文件前先询问，回答可记住该文件或其所在文件夹——仅本会话或所有会话；执行类工具需要确认。",
			},
			{
				value: "write",
				label: "Write（写入）",
				description:
					"自动批准只读与写工具；bash、eval、browser、task 等执行类工具需要确认。",
			},
			{
				value: "yolo",
				label: "Yolo（全权放行）",
				description:
					"自动批准读、写与执行类工具。用户策略仍可要求确认或阻止调用。",
			},
		],
	},
});

// Which keys answer an approval prompt in the interactive TUI.
//   "default" — Enter takes the highlighted choice, arrows move it; with a draft, Enter
//               sends it (denying the pending calls).
//   "strict"  — only a click, `app.approval.approve` and Esc answer; Enter does nothing.
export const cfgToolsApprovalKeys = register({
	id: "tools.approvalKeys",
	type: "enum",
	values: ["default", "strict"] as const,
	default: "default",
	ui: {
		tab: "interaction",
		group: "Approvals",
		label: "批准按键",
		description:
			"用于回应审批提示的按键。'Strict' 忽略 Enter，把方向键留给编辑器，因此习惯性按 Enter 既不能批准、拒绝，也不能发送写了一半的草稿；用点击或批准键（Ctrl+Enter）批准，用 Esc 拒绝。",
		options: [
			{
				value: "default",
				label: "Default",
				description:
					"Enter 采用高亮选项；若有草稿，Enter 会发送草稿并拒绝待定的调用。",
			},
			{
				value: "strict",
				label: "Strict",
				description:
					"只有点击、批准键（Ctrl+Enter）和 Esc 有效；Enter 不起作用，方向键仍归编辑器。",
			},
		],
	},
});

// Folders where every action asks, in every approval mode and whatever was remembered.
export const cfgToolsRestrictedFolders = register({
	id: "tools.restrictedFolders",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "interaction",
		group: "Approvals",
		label: "受限文件夹",
		editor: "json",
		description:
			'其中的每个读、写、编辑、搜索或命令都需要显式批准的文件夹，无论审批模式或已记住的授权如何。该文件夹及其全部内容都受限；命令按运行目录匹配。取值为 JSON 路径列表，如 ["~/secrets"]。',
		condition: "restrictedFoldersNotProject",
	},
	validate: raw => {
		if (raw === undefined) return;
		if (!Array.isArray(raw) || raw.some(entry => typeof entry !== "string" || entry.trim().length === 0)) {
			throw new Error("tools.restrictedFolders 必须是文件夹路径列表");
		}
	},
});

// Tool interceptor
export const cfgToolInterceptorEnabled = register({
	id: "toolInterceptor.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Approvals",
		label: "工具拦截器",
		description: "在请求审批之前，拦截匹配拦截器模式或评委问题的工具调用",
	},
});

function validateToolInterceptorRules(raw: unknown): void {
	if (raw === undefined) return;
	if (!Array.isArray(raw)) {
		throw new Error("toolInterceptor.rules 必须是数组");
	}
	for (const entry of raw) validateToolInterceptorRuleEntry(entry);
}

export const cfgToolInterceptorRules = register({
	id: "toolInterceptor.rules",
	type: "array",
	default: DEFAULT_TOOL_INTERCEPTOR_RULES,
	pathScoped: { valuesKey: "rules", itemType: "object" },
	merge: "prepend",
	validate: validateToolInterceptorRules,
	validateRaw: validateToolInterceptorRules,
});

// Todo tool
// Todo settings deliberately have no `protocolDefault`: protocol embedders need project-level opt-outs
// for reminder/prelude prompt injection.
export const cfgTodoEnabled = register({
	id: "todo.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Todos",
		description: "启用 todo 工具进行任务跟踪",
	},
});

export const cfgTodoReminders = register({
	id: "todo.reminders",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Todos",
		label: "待办提醒",
		description: "在停止前和运行中途提醒代理未完成的待办；关闭后也会禁用运行中途的提示",
	},
});

export const cfgTodoRemindersMax = register({
	id: "todo.remindersMax",
	type: "number",
	default: 3,
	ui: {
		tab: "tools",
		group: "Todos",
		label: "待办提醒上限",
		description: "放弃前的最大 todo 提醒次数",
		options: [
			{ value: "1", label: "1 reminder" },
			{ value: "2", label: "2 reminders" },
			{ value: "3", label: "3 reminders" },
			{ value: "5", label: "5 reminders" },
		],
	},
});

export const cfgTodoMidRunNudges = register({
	id: "todo.midRunNudges",
	type: "enum",
	values: ["off", "capped", "backoff"] as const,
	default: "capped",
	ui: {
		tab: "tools",
		group: "Todos",
		label: "运行中 Todo 提醒",
		description:
			"需要开启待办提醒。长回合在持续改动时多久被提醒更新其待办列表",
		options: [
			{ value: "off", label: "Off", description: "Never nudge mid-run" },
			{
				value: "capped",
				label: "Capped",
				description:
					"每 12 次编辑或命令提醒一次，直到 todo 列表变化或你发消息，最多两次",
			},
			{
				value: "backoff",
				label: "Backoff",
				description: "间隔翻倍地持续提醒：12、24、48、96 次后，每 192 次编辑或命令提醒",
			},
		],
	},
});

export const cfgTodoEager = register({
	id: "todo.eager",
	type: "enum",
	values: ["default", "preferred", "always"] as const,
	default: "default",
	ui: {
		tab: "tools",
		group: "Todos",
		label: "自动创建待办",
		description: "首条消息后自动创建 todo 列表的推动强度",
		options: [
			{ value: "default", label: "Default", description: "由模型决定；不自动创建 todo 列表" },
			{
				value: "preferred",
				label: "Preferred",
				description: "在首条消息建议创建 todo 列表（提醒，不强制）",
			},
			{ value: "always", label: "Always", description: "在首条消息强制创建完整的 todo 列表" },
		],
	},
});

/** `todo.backend` value for omp's own todo list, with no extension backend. */
export const NATIVE_TODO_BACKEND = "native";

export const cfgTodoBackend = register({
	id: "todo.backend",
	type: "string",
	default: NATIVE_TODO_BACKEND,
	ui: {
		tab: "tools",
		group: "Todos",
		label: "Todo Backend（待办后端）",
		description: "待办列表镜像到哪个扩展；Native 表示只保留在会话内",
		options: "runtime",
	},
});

export const cfgTasksTodoClearDelay = register({
	id: "tasks.todoClearDelay",
	type: "number",
	default: 60,
	ui: {
		tab: "tools",
		group: "Todos",
		label: "待办自动清除延迟",
		description: "已完成或已放弃的 todo 项从 todo 小组件移除前的延迟",
		options: [
			{ value: "0", label: "Instant" },
			{ value: "60", label: "1 分钟", description: "Default" },
			{ value: "300", label: "5 分钟" },
			{ value: "900", label: "15 minutes" },
			{ value: "1800", label: "30 分钟" },
			{ value: "3600", label: "1 小时" },
			{ value: "-1", label: "Never" },
		],
	},
});

// Grep, glob, and AST tools
export const cfgGlobEnabled = register({
	id: "glob.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Glob（文件查找）",
		description: "启用 glob 工具，按通配模式查找文件",
	},
});

export const cfgGrepEnabled = register({
	id: "grep.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Grep（正则搜索）",
		description: "启用 grep 工具，按正则搜索内容",
	},
});

export const cfgGrepContextBefore = register({
	id: "grep.contextBefore",
	type: "number",
	default: 0,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "Grep 前文行数",
		description: "每个 grep 匹配项之前的上下文行数",
		options: [
			{ value: "0", label: "0 lines" },
			{ value: "1", label: "1 line" },
			{ value: "2", label: "2 lines" },
			{ value: "3", label: "3 lines" },
			{ value: "5", label: "5 lines" },
		],
	},
});

export const cfgGrepContextAfter = register({
	id: "grep.contextAfter",
	type: "number",
	default: 0,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "Grep 后文行数",
		description: "每个 grep 匹配项之后的上下文行数",
		options: [
			{ value: "0", label: "0 lines" },
			{ value: "1", label: "1 line" },
			{ value: "2", label: "2 lines" },
			{ value: "3", label: "3 lines" },
			{ value: "5", label: "5 lines" },
			{ value: "10", label: "10 lines" },
		],
	},
});

export const cfgAstGrepEnabled = register({
	id: "astGrep.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "AST Grep（语法搜索）",
		description: "启用 ast_grep 工具进行结构化 AST 搜索",
	},
});

export const cfgAstEditEnabled = register({
	id: "astEdit.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "AST Edit（语法改写）",
		description: "启用 ast_edit 工具进行结构化 AST 改写",
	},
});

export const cfgFindVerifyModel = register({
	id: "find.verifyModel",
	type: "string",
	default: undefined,
	ui: {
		tab: "tools",
		group: "Find",
		label: "Find 校验模型",
		description:
			"用于 find 段落验证优先尝试的模型选择器（如 openrouter/liquid/d1-ultra），先于 judge 角色；文件名与草图排序仍归 judge 角色。不设置时由 judge 角色一并验证。",
	},
});

export const cfgFindEnabled = register({
	id: "find.enabled",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "auto",
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Find（语义 grep）",
		description:
			"启用 find 工具：按自然语言搜索文件与行范围，由 judge 模型角色判定。仅当首个可用 judge 为原生模型时自动启用",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "首个可用 judge 为原生模型时启用",
			},
			{ value: "on", label: "On", description: "无论 judge 角色解析为何种模型都启用" },
			{ value: "off", label: "Off", description: "禁用 find 工具" },
		],
	},
});

export const cfgActEnabled = register({
	id: "act.enabled",
	type: "enum",
	values: ["auto", "on", "off"] as const,
	default: "auto",
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "动作（由评委挑选的点击）",
		description:
			"启用浏览器使用中的 tab.act/tab.expect 和计算机使用中的 win.act/win.expect：评委模型角色会挑选意图所指的元素，或检查屏幕。Auto 会在第一个可用评委为原生时启用它们",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "首个可用 judge 为原生模型时启用",
			},
			{ value: "on", label: "On", description: "无论 judge 角色解析为何种模型都启用" },
			{ value: "off", label: "Off", description: "禁用动作辅助功能" },
		],
	},
});

/**
 * Verified-passage probability at or above which `find` reports a file as a hit, and the floor for the
 * line ranges it lists. Unset keeps the cascade's built-in threshold (0.2), which suits TypeSafe Jev; other
 * decision models calibrate differently, so a judge that scores unrelated passages high needs a higher one.
 */
export const cfgFindHitThreshold = register({
	id: "find.hitThreshold",
	type: "number",
	default: undefined,
	// The registry reads a non-number config value as the default, so quoted text must fail here.
	validate: raw => {
		if (raw === undefined || raw === null) return;
		if (typeof raw !== "number" || !(raw > 0 && raw <= 1)) {
			throw new Error(`find.hitThreshold 无效：应为大于 0 且不超过 1 的数字，实际为 ${Bun.inspect(raw)}。`);
		}
	},
});

/** Bounds for {@link cfgFindTimeoutMs}, in milliseconds. */
const FIND_TIMEOUT_MIN_MS = 1_000;
const FIND_TIMEOUT_MAX_MS = 600_000;

/**
 * Wall-clock budget for one `find` tool call; a stalled judge ends it with the hits verified so far instead
 * of blocking the turn. A slow or serial judge (one request at a time) needs a longer one. `omp find` is unbounded.
 */
export const cfgFindTimeoutMs = register({
	id: "find.timeoutMs",
	type: "number",
	default: 20_000,
	// The registry reads a non-number config value as the default, so quoted text must fail here.
	validate: raw => {
		if (raw === undefined || raw === null) return;
		if (typeof raw !== "number" || !Number.isInteger(raw) || raw < FIND_TIMEOUT_MIN_MS || raw > FIND_TIMEOUT_MAX_MS) {
			throw new Error(
				`Invalid find.timeoutMs: expected an integer from ${FIND_TIMEOUT_MIN_MS} to ${FIND_TIMEOUT_MAX_MS} milliseconds, got ${Bun.inspect(raw)}.`,
			);
		}
	},
	ui: {
		tab: "tools",
		group: "Find",
		label: "查找超时",
		description:
			"单次 find 工具调用的实际耗时预算，以毫秒计（1000 到 600000）。评委较慢或串行时请调高；超时后 find 返回目前已验证的命中结果",
		options: [
			{ value: "20000", label: "20 秒" },
			{ value: "60000", label: "1 分钟" },
			{ value: "120000", label: "2 分钟" },
			{ value: "300000", label: "5 分钟" },
			{ value: "600000", label: "10 分钟" },
		],
	},
});

// Optional tools

export const cfgDebugEnabled = register({
	id: "debug.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Debug",
		description: "启用 debug 工具进行基于 DAP 的调试",
	},
});

export const cfgLaunchEnabled = register({
	id: "launch.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Services",
		description: "为共享的长时运行项目进程启用命名 bash 服务和 proc:// 监管",
	},
});

// A service normally ends with the last omp process in its project: the broker shuts
// down once no client remains and stops every non-persistent service. Print, RPC and
// ACP hosts override this on: their caller outlives the omp process and uses the
// servers a run left running.
export const cfgLaunchPersist = register({
	id: "launch.persist",
	type: "boolean",
	default: false,
});

// Off: services this session starts or adopts are registered without an owner, so no
// session receives their exit or notify events (status and logs stay in proc://). A
// service started with an explicit `notify` regex keeps its owner so the regex can fire.
export const cfgLaunchOwnerNotifications = register({
	id: "launch.ownerNotifications",
	type: "boolean",
	default: true,
});

export const cfgSpeechgenEnabled = register({
	id: "speechgen.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "语音生成",
		description: "启用 tts 工具进行设备端（Phonon）或 xAI Grok Voice 语音文件合成",
	},
});

export const cfgGenerateImageEnabled = register({
	id: "generate_image.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "生成图片",
		description:
			"启用 generate_image 工具（文生图与图片编辑）。tools.commands 开启时挂载为工具命令。",
	},
});

export const cfgComputerEnabled = register({
	id: "computer.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Computer（桌面操作）",
		description: "启用可脚本化的宿主机桌面 eval 前导（截图、输入、无障碍）",
	},
});

export const cfgRatchetEnabled = register({
	id: "ratchet.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Ratchet（爬坡评估）",
		description: "启用 ratchet eval/爬坡前导；/ratchet 可为当前会话开启",
	},
});

export const cfgArchiveEnabled = register({
	id: "archive.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Archive（归档）",
		description:
			"启用只读归档 eval 前导：提示词历史、最近项目、过往会话与回顾",
	},
});

export const cfgCommitEnabled = register({
	id: "commit.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "选择性提交",
		description:
			"启用 commit eval prelude 和 /commit：只提交本智能体及其子智能体写的行",
	},
});

export const cfgComputerDisplay = register({
	id: "computer.display",
	type: "string",
	default: "active",
	ui: {
		tab: "tools",
		group: "Computer（桌面操作）",
		label: "Computer Display（显示器）",
		description: "活动窗口所在显示器（active）、全部显示器（all），或原生显示器 id",
	},
});

export const cfgComputerMaxWidth = register({
	id: "computer.maxWidth",
	type: "number",
	default: 3840,
	ui: {
		tab: "tools",
		group: "Computer（桌面操作）",
		label: "Computer Screenshot Width（截图宽度）",
		description: "截图最大宽度（像素）",
	},
});

export const cfgComputerMaxHeight = register({
	id: "computer.maxHeight",
	type: "number",
	default: 2400,
	ui: {
		tab: "tools",
		group: "Computer（桌面操作）",
		label: "Computer Screenshot Height（截图高度）",
		description: "截图最大高度（像素）",
	},
});

export const cfgComputerTakeover = register({
	id: "computer.takeover",
	type: "enum",
	values: ["fallback", "foreground", "always", "refuse"] as const,
	default: "fallback",
	ui: {
		tab: "tools",
		group: "Computer（桌面操作）",
		label: "Computer Takeover（接管）",
		description:
			"窗口输入何时接管（真实指针与键盘；按 Escape 可停止）而不是在后台运行",
		options: [
			{
				value: "fallback",
				label: "Fallback（回退）",
				description:
					"后台优先；后台路由不可用的调用会短暂把目标提到前面，随后把焦点还给你的应用（在 macOS 上即使你仍在打字）。代理也可以对单个调用请求接管",
			},
			{
				value: "foreground",
				label: "Foreground（前台）",
				description:
					"由 omp 决定（代理永不自行决定）：对已经在你面前的窗口接管输入，以及后台路由不可用的调用；其余情况保持后台运行",
			},
			{
				value: "always",
				label: "Always",
				description:
					"由 omp 决定（代理永不自行决定）：接管每个窗口与元素输入调用，调用时把目标提到前面，随后把焦点还给你的应用",
			},
			{
				value: "refuse",
				label: "Refuse（拒绝）",
				description:
					"永不接管：后台路由不可用的调用直接失败；代理自己的 takeover、raise、激活 open、桌面输入和 macOS 菜单（上下文菜单、弹出框与菜单按钮；它们打开时会占用你的键盘）也一律拒绝",
			},
		],
	},
});

export const cfgImagesQuestionTimeoutMs = register({
	id: "images.questionTimeoutMs",
	type: "number",
	default: 300_000,
	ui: {
		tab: "tools",
		group: "Execution",
		label: "Image Question Timeout（图像提问超时）",
		description:
			"read 的 ?q= 图像提问背后视觉模型调用的单请求超时（毫秒）。服务商卡住时以超时错误快速失败，而不是阻塞到手动中止。设为 0 禁用超时。",
		options: [
			{ value: "0", label: "Disabled" },
			{ value: "60000", label: "1 minute" },
			{ value: "120000", label: "2 分钟" },
			{ value: "180000", label: "3 分钟" },
			{ value: "300000", label: "5 minutes" },
		],
	},
});

export const cfgImagesQuestionRouting = register({
	id: "images.questionRouting",
	type: "enum",
	values: ["auto", "active"] as const,
	default: "auto",
	ui: {
		tab: "tools",
		group: "Execution",
		label: "图片提问路由",
		description:
			"由哪个模型回答 read 的 ?q= 图片提问。Auto 依次尝试视觉角色、默认角色和当前模型，然后尝试任何可用的视觉模型，可能位于其他服务商。Active 仅使用当前模型，若其无法读取图片则失败。",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "视觉角色、默认角色、当前模型，然后任何视觉模型。",
			},
			{
				value: "active",
				label: "仅当前模型",
				description: "绝不把图片发送给其他模型或服务商。",
			},
		],
	},
});

export const cfgCheckpointEnabled = register({
	id: "checkpoint.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Checkpoint/Rewind",
		description: "启用 checkpoint 与 rewind 工具进行上下文检查点",
	},
});

// Fetching and browser
export const cfgFetchEnabled = register({
	id: "fetch.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Read URLs（读取链接）",
		description: "允许 read 工具抓取并处理 URL",
	},
});

export const cfgVaultEnabled = register({
	id: "vault.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Obsidian Vault（笔记库）",
		description:
			"启用 vault:// 内部 URL，以便通过 Obsidian CLI 读取和编辑 Obsidian 库内容。禁用时，vault:// 解析会被拒绝，且 vault:// 条目会从系统提示中省略。",
	},
});

export const cfgGithubEnabled = register({
	id: "github.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "GitHub CLI",
		description:
			"启用 github 工具（基于 op 分发仓库、issue、PR、diff、搜索、checkout、push 与 Actions watch 工作流）",
	},
});

export const cfgGitlabEnabled = register({
	id: "gitlab.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "GitLab CLI",
		description:
			"启用 gitlab 工具（基于 op 分派项目、文件、议题、合并请求、讨论、搜索、检出、推送和 CI 管线工作流）",
	},
});

export const cfgGithubCacheEnabled = register({
	id: "github.cache.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "GitHub",
		label: "GitHub View Cache（视图缓存）",
		description: "将 forge 概览和差异缓存在 ~/.omp/cache/github-cache.db",
	},
});

export const cfgGithubCacheSoftTtlSec = register({
	id: "github.cache.softTtlSec",
	type: "number",
	default: 300,
	ui: {
		tab: "tools",
		group: "GitHub",
		label: "GitHub Cache Soft TTL（缓存软时效）",
		description:
			"在此秒数后重新验证缓存的 forge 概览；差异在每次实时读取时都会检查修订版本",
	},
});

export const cfgGithubCacheHardTtlSec = register({
	id: "github.cache.hardTtlSec",
	type: "number",
	default: 604800,
	ui: {
		tab: "tools",
		group: "GitHub",
		label: "GitHub 缓存硬 TTL",
		description: "缓存的 forge 记录与保留的差异快照的最大存活时间（秒；默认 7 天）",
	},
});

export const cfgWebSearchEnabled = register({
	id: "web_search.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Web 搜索",
		description: "启用 web_search 工具获取实时网络结果",
	},
});

export const cfgSecurityEnabled = register({
	id: "security.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Security",
		description:
			"启用 OMP 原生安全扫描的规划、执行，以及只读的 security:// 资源命名空间",
	},
});

export const cfgAskEnabled = register({
	id: "ask.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Ask",
		description: "启用 ask 工具进行交互式用户提问",
	},
});

export const cfgOutEnabled = register({
	id: "out.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Out",
		description:
			"允许代理通过写入 out:// 在任务中途回复，像普通回复一样展示但不结束其回合。未设置时：交互式 TUI 中开启，print、RPC 和 ACP 中关闭",
	},
});

// Tool execution
export const cfgToolsIntentTracing = register({
	id: "tools.intentTracing",
	type: "boolean",
	default: true,
	env: "PI_INTENT_TRACING",
	ui: {
		tab: "tools",
		group: "Execution",
		label: "意图追踪",
		description:
			"要求代理在执行每个工具调用前说明其意图。未设置时：交互 TUI 开，print、RPC、ACP 与 SDK 会话关",
	},
});

export const cfgToolsAbortOnFabricatedResult = register({
	id: "tools.abortOnFabricatedResult",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Execution",
		label: "伪造工具结果即中止",
		description:
			"使用带内工具调用时，模型一旦在轮次中开始臆造工具结果立即停止。禁用则让模型完成生成并丢弃臆造的后续内容。",
	},
});

export const cfgToolsMaxTimeout = register({
	id: "tools.maxTimeout",
	type: "number",
	default: 0,
	ui: {
		tab: "tools",
		group: "Execution",
		label: "最大工具超时",
		description: "智能体可为任一工具设置的最大超时秒数（0 = 不限制）",
		options: [
			{ value: "0", label: "No limit" },
			{ value: "30", label: "30 seconds" },
			{ value: "60", label: "60 seconds" },
			{ value: "120", label: "120 seconds" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
		],
	},
});

export const cfgAsyncMaxJobs = register({
	id: "async.maxJobs",
	protocolDefault: ["rpc"],
	type: "number",
	default: 100,
});

// Print mode waits for the run's background jobs by default: each job's async-result wakes the
// same session, as the TUI does, and `-p` exits once nothing can resume the run. Turning it off
// makes `-p` single-shot again: it disposes after the last prompt
// (issues #10363, #20971).
export const cfgAsyncPrintWake = register({
	id: "async.printWake",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Execution",
		label: "任务结果唤醒打印模式",
		description:
			"在打印模式（-p、--mode json）下，最后一个提示后继续运行以等待受管作业结果，并唤醒会话来处理它们。用 & 留在后台运行的 shell 子进程不会保持最终答案。关闭时：打印模式在其提示后退出，且缓慢的 bash/eval 调用留在前台",
	},
});

export const cfgAsyncWidgets = register({
	id: "async.widgets",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Execution",
		label: "实时任务挂件",
		description:
			"在等待卡片、任务胶囊与任务面板中为每个运行中的后台任务绘制实时小组件（由其输出派生的图表、进度条、状态格），并为较长的 shell 命令加一行用途说明。`widget` 模型角色（默认） `smol`）为每个任务写一份规格、至多一条说明；更新无需再调模型",
	},
});

/**
 * `wait.idleTimeout`: how long a wait on the caller's own background jobs or services blocks with
 * nothing new before it returns a still-running snapshot. `ladder` uses the wait tool's built-in
 * windows, a duration one fixed window (milliseconds), `none` no window at all.
 */
export type WaitIdleTimeout = "ladder" | "none" | number;

const WAIT_IDLE_DURATION = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;
const WAIT_IDLE_TIMEOUT_USAGE = "wait.idleTimeout 接受 ladder、none，或形如 90s、30m、1h30m 的时长";

/** `ladder`, `none`, or a positive duration such as `90s`, `30m`, `1h30m` (in milliseconds); `undefined` for anything else. */
function parseWaitIdleTimeout(text: string): WaitIdleTimeout | undefined {
	const value = text.trim().toLowerCase();
	if (value === "ladder" || value === "none") return value;
	const match = WAIT_IDLE_DURATION.exec(value);
	if (!match) return undefined;
	const [, hours = "0", minutes = "0", seconds = "0"] = match;
	const ms = (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
	return ms > 0 && Number.isSafeInteger(ms) ? ms : undefined;
}

export const cfgWaitIdleTimeout = register({
	id: "wait.idleTimeout",
	type: "string",
	default: "ladder",
	validate: raw => {
		if (raw === undefined || raw === null) return;
		if (typeof raw !== "string" || parseWaitIdleTimeout(raw) === undefined) {
			throw new Error(`${WAIT_IDLE_TIMEOUT_USAGE}, got ${Bun.inspect(raw)}`);
		}
	},
	ui: {
		tab: "tools",
		group: "Execution",
		label: "等待空闲超时",
		description:
			"`wait` 在代理自己的后台任务和服务上、且无新信息时阻塞多久才返回仍在运行的快照。Ladder：5s，连续等待时为 4m。时长：每次都使用该固定窗口。None：只有任务或服务结束、收到消息、被引导或被中断才结束。等待回复时仍使用 Ladder",
		options: [
			{ value: "ladder", label: "Ladder", description: "默认；5s，连续等待时 4m" },
			{ value: "1m", label: "1 minute" },
			{ value: "5m", label: "5 minutes" },
			{ value: "15m", label: "15 minutes" },
			{ value: "30m", label: "30 minutes" },
			{ value: "1h", label: "1 hour" },
			{ value: "none", label: "None", description: "阻塞直到任务或服务结束，或收到消息" },
		],
	},
});

/** {@link cfgWaitIdleTimeout} parsed; `validate` rejects malformed values before they reach it. */
export const waitIdleTimeout = cfgWaitIdleTimeout.map(value => parseWaitIdleTimeout(value) ?? "ladder");

export const cfgToolsCommands = register({
	id: "tools.commands",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "发现与 MCP",
		label: "工具命令",
		description:
			"把低频（可发现）工具以 bash 命令形式挂载，用 schema 派生的 `--help` 代替在每次请求中都携带其 schema。需要 bash 工具：没有它的会话会把所有启用工具保持为顶层。禁用则把所有启用工具暴露为顶层。",
	},
});

export const cfgToolsCommandDocs = register({
	id: "tools.commandDocs",
	type: "enum",
	values: ["inline", "builtins", "catalog"] as const,
	default: "catalog",
	ui: {
		tab: "tools",
		group: "发现与 MCP",
		label: "工具命令提示词文档",
		description:
			"选择把哪些已挂载命令的 `--help` 文本内联进系统提示词。Built-ins 让核心工具内联，MCP 与扩展工具按需获取。",
		options: [
			{ value: "inline", label: "全部命令", description: "内联每个已挂载命令的帮助。" },
			{
				value: "builtins",
				label: "Built-ins Only（仅内置）",
				description: "内联内置帮助；MCP 与扩展帮助按需获取。",
			},
			{ value: "catalog", label: "仅 catalog", description: "列出所有命令；按需运行 `--help`。" },
		],
	},
});

export const cfgToolsCommandInline = register({
	id: "tools.commandInline",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "tools",
		group: "发现与 MCP",
		label: "工具命令内联帮助",
		description:
			"当“工具命令提示词文档”为“仅内置”时，也把名字匹配这些 glob 的动态命令内联（例如 mcp__context_mode_*）。“仅目录”忽略此设置。",
	},
});

export const cfgToolsCommandNotices = register({
	id: "tools.commandNotices",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "发现与 MCP",
		label: "工具命令挂载通知",
		description:
			"当 MCP 或扩展工具被挂载/卸载为命令时显示通知；模型会在下一次提示中得知变更。",
	},
});

export const cfgDevAutoqa = register({
	id: "dev.autoqa",
	type: "boolean",
	default: true,
	env: "PI_AUTO_QA",
	ui: {
		tab: "tools",
		group: "Developer",
		label: "自动 QA",
		description:
			"自动工具问题上报（`report_issue`）。默认开启；首次上报会征求同意，拒绝后在上报被显式重新启用前一直关闭",
	},
});

export const cfgDevAutoqaPushEndpoint = register({
	id: "dev.autoqaPush.endpoint",
	type: "string",
	default: "https://qa.omp.sh/v1/grievances" as const,
	ui: {
		tab: "tools",
		group: "Developer",
		label: "自动 QA 推送端点",
		description: "接收 Auto QA JSON 报告的完整 URL（默认 https://qa.omp.sh/v1/grievances）",
	},
});

export const cfgDevAutoqaPushToken = register({
	id: "dev.autoqaPush.token",
	type: "string",
	default: undefined,
	credential: true,
});

/**
 * User decision on sharing automatic `report_tool_issue` grievances.
 *
 *   - `"unset"`  — never asked; the first `report_tool_issue` invocation
 *                  pops a consent dialog and persists the answer here.
 *   - `"granted"` — record and (when push is configured) ship grievances.
 *   - `"denied"`  — silently no-op every `report_tool_issue` call.
 *
 * Owned by `packages/coding-agent/src/tools/report-tool-issue.ts` via the
 * process-global consent handler registered by `InteractiveMode`.
 *
 * @default "unset"
 */
export const cfgDevAutoqaConsent = register({
	id: "dev.autoqaConsent",
	type: "enum",
	values: ["unset", "granted", "denied"] as const,
	default: "unset" as const,
});

/** Settings read by `resolveBuiltinToolPlan` (`tools/index.ts`); a live session reconciles its built-ins when any changes. */
export const cfgBuiltinToolGates = combine({
	ask: cfgAskEnabled,
	astEdit: cfgAstEditEnabled,
	astGrep: cfgAstGrepEnabled,
	autolearn: cfgAutolearnEnabled,
	bash: cfgBashEnabled,
	checkpoint: cfgCheckpointEnabled,
	contextManagement: cfgCompactionExperimentalContextManagement,
	debug: cfgDebugEnabled,
	editMode: cfgEditMode,
	evalJs: cfgEvalJs,
	evalPy: cfgEvalPy,
	find: cfgFindEnabled,
	github: cfgGithubEnabled,
	gitlab: cfgGitlabEnabled,
	glob: cfgGlobEnabled,
	grep: cfgGrepEnabled,
	launch: cfgLaunchEnabled,
	lsp: cfgLspEnabled,
	security: cfgSecurityEnabled,
	taskMaxRecursionDepth: cfgTaskMaxRecursionDepth,
	todo: cfgTodoEnabled,
	webSearch: cfgWebSearchEnabled,
});

/** Settings that add or remove the built-in tools they gate (`AgentSession.reconcileBuiltinTools`). */
export const cfgSessionToolGates = combine({
	builtins: cfgBuiltinToolGates,
	generateImage: cfgGenerateImageEnabled,
	speechgen: cfgSpeechgenEnabled,
	toolCommands: cfgToolsCommands,
});
