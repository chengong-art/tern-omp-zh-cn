import { errorMessage } from "@oh-my-pi/pi-utils";
import type { TodoItem, TodoPhase } from "../../tools/details/todo";
import {
	applyOpsToPhases,
	getLatestTodoPhasesFromEntries,
	markdownToPhases,
	phasesToMarkdown,
	resolveTodoMarkdownPath,
} from "../../tools/todo";
import type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime } from "../types";
import { commandConsumed, parseSubcommand, usage } from "./parse";

type TodoMutationVerb = "done" | "drop" | "rm";

interface TodoTaskMatch {
	task: TodoItem;
	phase: TodoPhase;
}

export function tokenize(input: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let inQuote = false;
	for (let index = 0; index < input.length; index++) {
		const ch = input[index];
		if (ch === "\\" && index + 1 < input.length) {
			current += input[++index];
			continue;
		}
		if (ch === '"') {
			inQuote = !inQuote;
			continue;
		}
		if (!inQuote && /\s/.test(ch)) {
			if (current) {
				tokens.push(current);
				current = "";
			}
			continue;
		}
		current += ch;
	}
	if (current) tokens.push(current);
	return tokens;
}

export function titleCaseWords(text: string): string {
	return text
		.split(/\s+/)
		.filter(Boolean)
		.map(word => word[0].toUpperCase() + word.slice(1))
		.join(" ");
}

/** Capitalize first letter only — keeps acronyms / casing in the rest of the sentence intact. */
export function titleCaseSentence(text: string): string {
	const trimmed = text.trim();
	if (!trimmed) return trimmed;
	return trimmed[0].toUpperCase() + trimmed.slice(1);
}

export function findPhaseFuzzy(phases: TodoPhase[], query: string): TodoPhase | undefined {
	const normalizedQuery = query.trim().toLowerCase();
	if (!normalizedQuery) return undefined;
	const exact = phases.find(phase => phase.name.toLowerCase() === normalizedQuery);
	if (exact) return exact;
	const prefixMatches = phases.filter(phase => phase.name.toLowerCase().startsWith(normalizedQuery));
	if (prefixMatches.length === 1) return prefixMatches[0];
	const substringMatches = phases.filter(phase => phase.name.toLowerCase().includes(normalizedQuery));
	if (substringMatches.length === 1) return substringMatches[0];
	return undefined;
}

export function findTaskFuzzy(phases: TodoPhase[], query: string): TodoTaskMatch | undefined {
	const normalizedQuery = query.trim().toLowerCase();
	if (!normalizedQuery) return undefined;
	const all = phases.flatMap(phase => phase.tasks.map(task => ({ task, phase })));
	const exact = all.find(match => match.task.content.toLowerCase() === normalizedQuery);
	if (exact) return exact;
	const matches = all.filter(match => match.task.content.toLowerCase().includes(normalizedQuery));
	if (matches.length === 1) return matches[0];
	const active = matches.filter(match => match.task.status === "in_progress" || match.task.status === "pending");
	if (active.length === 1) return active[0];
	return undefined;
}

function currentPhases(runtime: SlashCommandRuntime): TodoPhase[] {
	const fromEntries = getLatestTodoPhasesFromEntries(runtime.sessionManager.getBranch());
	return fromEntries.length > 0 ? fromEntries : runtime.session.getTodoPhases();
}

const TODO_HELP_TEXT = [
	"用法：/todo <verb> [args]",
	"  /todo                              Show current todos",
	"  /todo edit                         （仅 TUI）在 $EDITOR 中打开",
	"  /todo copy                         以 Markdown 打印 todo",
	"  /todo expand                       （仅 TUI）展开常驻 HUD",
	"  /todo collapse                     （仅 TUI）折叠常驻 HUD",
	"  /todo export [<path>]              Write todos to file (default: TODO.md)",
	"  /todo import [<path>]              Replace todos from file (default: TODO.md)",
	"  /todo append [<phase>] <task...>   追加一个任务",
	"  /todo start  <task>                将任务标记为 in_progress（模糊匹配）",
	"  /todo done   [<task|phase>]        Mark task/phase/all completed",
	"  /todo drop   [<task|phase>]        Mark task/phase/all abandoned",
	"  /todo rm     [<task|phase>]        Remove task/phase/all",
].join("\n");

async function handleTodoExportCommand(restArgs: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const phases = currentPhases(runtime);
	if (phases.length === 0) {
		await runtime.output("没有可导出的待办。");
		return;
	}
	let target: string;
	try {
		target = resolveTodoMarkdownPath(restArgs, runtime.sessionManager.getCwd());
		await Bun.write(target, phasesToMarkdown(phases));
	} catch (err) {
		return usage(`写待办失败：${errorMessage(err)}`, runtime);
	}
	await runtime.output(`已把待办写入 ${target}`);
}

async function handleTodoImportCommand(restArgs: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	let target: string;
	let content: string;
	try {
		target = resolveTodoMarkdownPath(restArgs, runtime.sessionManager.getCwd());
		content = await Bun.file(target).text();
	} catch (err) {
		return usage(`读待办失败：${errorMessage(err)}`, runtime);
	}
	const { phases, errors } = markdownToPhases(content);
	if (errors.length > 0) return usage(`无法解析 ${target}:
  ${errors.join("\n  ")}`, runtime);
	runtime.session.commitTodoPhases(phases);
	const taskCount = phases.reduce((sum, phase) => sum + phase.tasks.length, 0);
	await runtime.output(`已导入 ${phases.length} 个阶段、${taskCount} 个任务（来自 ${target}）.`);
}

async function handleTodoAppendCommand(restArgs: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	const tokens = tokenize(restArgs);
	if (tokens.length === 0) return usage("用法：/todo append [<phase>] <task...>", runtime);
	const phaseName = tokens.length === 1 ? undefined : tokens[0];
	const content = titleCaseSentence(tokens.length === 1 ? tokens[0]! : tokens.slice(1).join(" "));
	const next = currentPhases(runtime).map(phase => ({ ...phase, tasks: phase.tasks.slice() }));
	let targetPhase = phaseName ? findPhaseFuzzy(next, phaseName) : next.at(-1);
	if (!targetPhase) {
		targetPhase = { name: phaseName ? titleCaseWords(phaseName) : "Todos", tasks: [] };
		next.push(targetPhase);
	}
	targetPhase.tasks.push({ content, status: "pending" });
	runtime.session.commitTodoPhases(next);
	await runtime.output(`已追加到 ${targetPhase.name}: ${content}`);
}

async function handleTodoStartCommand(restArgs: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	if (!restArgs) return usage("用法：/todo start <task>", runtime);
	const current = currentPhases(runtime);
	const hit = findTaskFuzzy(current, tokenize(restArgs).join(" ") || restArgs);
	if (!hit) return usage(`没有任务匹配 "${restArgs}"。用 /todo 列出当前任务。`, runtime);
	runtime.session.commitTodoPhases(applyOpsToPhases(current, [{ op: "start", task: hit.task.content }]).phases);
	await runtime.output(`已开始：${hit.task.content}`);
}

const MUTATION_LABELS: Record<TodoMutationVerb, { all: string; task: string; phase: (name: string) => string }> = {
	done: {
		all: "已标记全部任务完成。",
		task: "已标记完成",
		phase: name => `已将阶段 ${name} 标记为完成。`,
	},
	drop: {
		all: "已标记全部任务放弃。",
		task: "已标记放弃",
		phase: name => `已将阶段 ${name} 标记为放弃。`,
	},
	rm: { all: "已清空全部待办。", task: "Removed", phase: name => `已移除阶段：${name}` },
};

async function handleTodoMutationCommand(
	verb: TodoMutationVerb,
	restArgs: string,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	const current = currentPhases(runtime);
	const labels = MUTATION_LABELS[verb];
	const target = restArgs.trim();
	const commit = async (phases: TodoPhase[], message: string): Promise<undefined> => {
		runtime.session.commitTodoPhases(phases);
		await runtime.output(message);
	};
	if (!target) {
		return commit(verb === "rm" ? [] : applyOpsToPhases(current, [{ op: verb }]).phases, labels.all);
	}
	const taskHit = findTaskFuzzy(current, target);
	if (taskHit) {
		const { phases } = applyOpsToPhases(current, [{ op: verb, task: taskHit.task.content }]);
		return commit(phases, `${labels.task}: ${taskHit.task.content}`);
	}
	const phaseHit = findPhaseFuzzy(current, target);
	if (phaseHit) {
		const { phases } = applyOpsToPhases(current, [{ op: verb, phase: phaseHit.name }]);
		return commit(phases, labels.phase(phaseHit.name));
	}
	return usage(`没有任务或阶段匹配 "${target}".`, runtime);
}

async function dispatchTodo(trimmed: string, runtime: SlashCommandRuntime): Promise<SlashCommandResult> {
	if (!trimmed) {
		const phases = currentPhases(runtime);
		await runtime.output(
			phases.length === 0 ? "没有待办。用 /todo append <task> 新建。" : phasesToMarkdown(phases).trimEnd(),
		);
		return;
	}
	const { verb, rest } = parseSubcommand(trimmed);
	switch (verb) {
		case "copy": {
			const phases = currentPhases(runtime);
			const markdown = phases.length === 0 ? "" : phasesToMarkdown(phases).trimEnd();
			await runtime.output(`Copy not available in ACP mode; printing instead:\n\n${markdown || "No todos."}`);
			return;
		}
		case "export":
			return handleTodoExportCommand(rest, runtime);
		case "import":
			return handleTodoImportCommand(rest, runtime);
		case "append":
			return handleTodoAppendCommand(rest, runtime);
		case "start":
			return handleTodoStartCommand(rest, runtime);
		case "done":
		case "drop":
		case "rm":
			return handleTodoMutationCommand(verb, rest, runtime);
		case "edit":
			return usage(
				"/todo edit 需要 TUI 编辑器；非交互编辑请用 /todo export 再 /todo import。",
				runtime,
			);
		case "expand":
		case "collapse":
			return usage(`/todo ${verb} 控制交互式 HUD，在本模式下不可用。`, runtime);
		case "help":
		case "?":
			await runtime.output(TODO_HELP_TEXT);
			return;
		default:
			return usage("未知 /todo 子命令。用 append、start、done、drop、rm、copy、export、import。", runtime);
	}
}

/** ACP/text-mode `/todo` handler. Shared by both dispatchers via the spec. */
export async function handleTodoAcp(
	command: ParsedSlashCommand,
	runtime: SlashCommandRuntime,
): Promise<SlashCommandResult> {
	return (await dispatchTodo(command.args.trim(), runtime)) ?? commandConsumed();
}
