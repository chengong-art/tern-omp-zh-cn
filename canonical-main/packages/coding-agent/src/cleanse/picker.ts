/**
 * One-shot standalone prompts for `omp cleanse`: resolved on select/submit/
 * cancel so the command keeps writing plain stdout afterwards.
 */
import type { CleanseTargetChoice } from "../modes/view-model/apps/cleanse-picker";
import { promptStandaloneText, type StandaloneItem, selectStandaloneItem } from "../ui/apps/standalone-picker";

/** Checker metadata presented by the target picker. */
export interface CleanseCheckerChoice {
	id: string;
	label: string;
	language: string;
	command: string;
}

/** Pick between running every discovered checker, one specific checker, or a free-form request. */
export async function pickCleanseTarget(checkers: readonly CleanseCheckerChoice[]): Promise<CleanseTargetChoice> {
	const items: StandaloneItem[] = [
		{
			value: "all",
			label: `Run all ${checkers.length} discovered checker${checkers.length === 1 ? "" : "s"}`,
		},
		...checkers.map(checker => ({
			value: `checker:${checker.id}`,
			label: checker.label,
			description: `${checker.language} — ${checker.command}`,
		})),
		{
			value: "request",
			label: "描述要修复什么…",
			description: "由发现代理确定要运行的命令",
		},
	];
	const selection = await selectStandaloneItem("Select what to cleanse:", items, { maxVisible: 12, noun: "checkers" });
	if (selection === null) return { kind: "cancel" };
	if (selection === "all") return { kind: "all" };
	if (selection === "request") {
		const request = await promptCleanseRequest();
		return request === null ? { kind: "cancel" } : { kind: "request", request };
	}
	return { kind: "checker", id: selection.slice("checker:".length) };
}

/** One-shot text prompt for a free-form cleanse request; `null` when cancelled or left empty. */
export function promptCleanseRequest(): Promise<string | null> {
	return promptStandaloneText('描述要检测并修复的内容（如 "ts errors"）：');
}
