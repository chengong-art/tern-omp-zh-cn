/**
 * Print the system prompt a fresh session in the current directory sends, or its tool prompts.
 */

import { postmortem } from "@oh-my-pi/pi-utils";
import { Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { renderSystemHelp as commandHelp } from "../cli/command-help";
import { runRenderSystemCommand } from "../cli/render-system-cli";

export default class RenderSystem extends Command {
	static description = commandHelp.description;
	static flags = {
		print: Flags.boolean({
			char: "p",
			description: "渲染打印模式（`omp -p`）发送的内容：无 TUI 渲染注释，无个性",
		}),
		model: Flags.string({
			description: "会话启动时使用的模型，按 `--model` 的取值方式（默认：启动默认值）",
		}),
		"system-prompt-template": Flags.string({ description: "用于替代内置提示词进行渲染的模板文件" }),
		"no-project": Flags.boolean({
			description:
				"省略项目上下文：上下文文件（AGENTS.md、CLAUDE.md、…）与嵌套目录列表",
		}),
		"no-skills": Flags.boolean({ description: "省略技能列表" }),
		"no-rules": Flags.boolean({ description: "Leave out rules" }),
		"tool-prompts": Flags.boolean({
			description: "改为打印每个活跃工具的提示词（描述、参数模式、示例）",
		}),
		tool: Flags.string({
			description: "改为只打印此工具的提示词（可重复）",
			multiple: true,
		}),
	};

	static examples = [
		"omp render-system",
		"omp render-system | omp spot",
		"omp render-system --no-project --no-skills | omp spot --name system-prompt.md",
		"omp render-system --system-prompt-template ./variant.md | omp spot --name system-prompt.md",
		"omp render-system --tool-prompts",
		"omp render-system --tool bash | omp spot --name bash.md",
		"omp render-system -p --model sonnet",
	];

	async run(): Promise<void> {
		const { flags } = await this.parse(RenderSystem);
		const tools = flags.tool ?? [];
		await runRenderSystemCommand({
			print: flags.print ?? false,
			model: flags.model,
			systemPromptTemplate: flags["system-prompt-template"],
			noProject: flags["no-project"] ?? false,
			noSkills: flags["no-skills"] ?? false,
			noRules: flags["no-rules"] ?? false,
			toolPrompts: tools.length > 0 || flags["tool-prompts"] ? tools : undefined,
		});
		// MCP servers and model discovery can leave handles that outlive the disposed session.
		await postmortem.quit(Number(process.exitCode ?? 0));
	}
}
