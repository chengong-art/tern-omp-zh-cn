import type { AgentTool } from "@oh-my-pi/pi-agent-core";

export const BUILTIN_TOOL_NAMES = [
	"read",
	"bash",
	"edit",
	"ast_grep",
	"ast_edit",
	"ask",
	"debug",
	"eval",
	"github",
	"gitlab",
	"glob",
	"grep",
	"find",
	"lsp",
	"checkpoint",
	"rewind",
	"context_notes",
	"new_context",
	"security_scan",
	"task",
	"wait",
	"todo",
	"web_search",
	"write",
	"memory_edit",
	"retain",
	"recall",
	"reflect",
	"learn",
	"manage_skill",
] as const;

export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

/** CLI help entry: summary and whether default settings activate the tool (`detected`: only when `detectedWhen` holds). */
export type BuiltinToolHelp =
	| { summary: string; defaultState: "on" | "off" }
	| { summary: string; defaultState: "detected"; detectedWhen: string };

/** Keyed by name so no tool ships without help; entry order is CLI help order (most-used first). */
export const BUILTIN_TOOL_HELP: Record<BuiltinToolName, BuiltinToolHelp> = {
	read: { summary: "读取文件、目录、URL、归档与数据库", defaultState: "on" },
	edit: { summary: "就地编辑文件", defaultState: "on" },
	write: { summary: "Create or overwrite files", defaultState: "on" },
	bash: { summary: "Execute shell commands", defaultState: "on" },
	grep: { summary: "Search file contents by regex", defaultState: "on" },
	glob: { summary: "Find files by glob pattern", defaultState: "on" },
	find: {
		summary: "通过描述功能来查找代码",
		defaultState: "detected",
		detectedWhen: "有原生 judge 模型可用",
	},
	eval: { summary: "运行 Python/JS 单元格；承载浏览器、computer 与二进制分析助手", defaultState: "on" },
	task: { summary: "启动子代理并行工作", defaultState: "on" },
	wait: { summary: "等待后台任务", defaultState: "on" },
	todo: { summary: "跟踪待办列表", defaultState: "on" },
	ask: { summary: "向用户提问（仅交互模式）", defaultState: "on" },
	web_search: { summary: "搜索网页", defaultState: "on" },
	lsp: { summary: "语言服务查询（代码智能）", defaultState: "on" },
	ast_edit: { summary: "用 AST 模式重写代码", defaultState: "on" },
	debug: { summary: "通过 DAP 调试运行中的进程", defaultState: "on" },
	ast_grep: { summary: "用 AST 模式搜索代码", defaultState: "off" },
	github: { summary: "查询并操作 GitHub 仓库、issue 和 PR", defaultState: "off" },
	gitlab: { summary: "查询并操作 GitLab 项目、议题、MR 和 CI 管线", defaultState: "off" },
	checkpoint: { summary: "在探索性工作前标记一个会话检查点", defaultState: "off" },
	rewind: { summary: "回退到已保存的检查点", defaultState: "off" },
	context_notes: { summary: "读取或替换会话的持久上下文笔记", defaultState: "off" },
	new_context: { summary: "在当前轮后请求新的上下文窗口", defaultState: "off" },
	retain: { summary: "将事实存入长期记忆", defaultState: "off" },
	recall: { summary: "Search long-term memory", defaultState: "off" },
	reflect: { summary: "从长期记忆综合答案", defaultState: "off" },
	memory_edit: { summary: "Edit or forget long-term memories", defaultState: "off" },
	learn: { summary: "将可复用经验存入长期记忆", defaultState: "off" },
	manage_skill: { summary: "Create, update, or delete managed skills", defaultState: "off" },
	security_scan: { summary: "Run security scans", defaultState: "off" },
};

export const HIDDEN_TOOL_NAMES = ["yield", "goal", "think"] as const;

export type HiddenToolName = (typeof HIDDEN_TOOL_NAMES)[number];

const CANONICAL_TOOL_NAMES: ReadonlySet<string> = new Set([...BUILTIN_TOOL_NAMES, ...HIDDEN_TOOL_NAMES]);

/** Canonicalize built-in IDs and legacy aliases. Leave plugin names unchanged. */
export function normalizeToolName(name: string): string {
	const lower = name.toLowerCase();
	if (lower === "search") return "grep";
	return CANONICAL_TOOL_NAMES.has(lower) ? lower : name;
}

/** Lowercased Claude Code tool names with an omp equivalent; Claude-only tools (`ExitPlanMode`, `KillShell`) have none. */
const CLAUDE_CODE_TOOL_NAMES: ReadonlyMap<string, BuiltinToolName> = new Map([
	["task", "task"],
	["agent", "task"],
	["bash", "bash"],
	["read", "read"],
	["notebookread", "read"],
	["ls", "read"],
	["webfetch", "read"],
	["skill", "read"],
	["write", "write"],
	["edit", "edit"],
	["multiedit", "edit"],
	["notebookedit", "edit"],
	["glob", "glob"],
	["grep", "grep"],
	["websearch", "web_search"],
	["todowrite", "todo"],
	["todoread", "todo"],
	["askuserquestion", "ask"],
]);

/** Canonicalize a tool name written in the Claude Code dialect, falling back to {@link normalizeToolName}. */
export function normalizeClaudeCodeToolName(name: string): string {
	return CLAUDE_CODE_TOOL_NAMES.get(name.toLowerCase()) ?? normalizeToolName(name);
}

/** Normalize and deduplicate tool names while preserving first-seen order. */
export function normalizeToolNames(names: Iterable<string>): string[] {
	return [...new Set(Array.from(names, normalizeToolName))];
}

/**
 * Presentation order of an enabled tool set: built-ins keep their given order, then every other tool
 * sorted by name, so tool arrival order (MCP connects, extension registration) cannot change the
 * cached request prefix between launches (issue #20327).
 */
export function presentationOrder(names: readonly string[], builtIns: ReadonlySet<string>): string[] {
	const others = names.filter(name => !builtIns.has(name)).sort();
	return [...names.filter(name => builtIns.has(name)), ...others];
}

/** The name the model calls tool `name` by (its custom wire name when it declares one), for prompts that reference it. */
export function toolWireName(registry: ReadonlyMap<string, AgentTool>, name: string): string {
	const tool = registry.get(name);
	return typeof tool?.customWireName === "string" ? tool.customWireName : name;
}

/** MCP tool names carry the `mcp__<server>_<tool>` prefix minted by `createMCPToolName`. */
export function isMCPToolName(name: string): boolean {
	return name.startsWith("mcp__");
}
