/**
 * Manage bundled task agents.
 */

import { Args, Command, Flags, renderCommandHelp } from "@oh-my-pi/pi-utils/cli";
import { type AgentsAction, type AgentsCommandArgs, runAgentsCommand } from "../cli/agents-cli";
import { agentsHelp as commandHelp } from "../cli/command-help";
import { initTheme } from "../ui/theme/service";

const ACTIONS: AgentsAction[] = ["unpack"];

export default class Agents extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "Agents action",
			required: false,
			options: ACTIONS,
		}),
	};

	static flags = {
		force: Flags.boolean({ char: "f", description: "Overwrite existing agent files" }),
		json: Flags.boolean({ description: "Output JSON" }),
		dir: Flags.string({ description: "输出目录（覆盖 --user/--project）" }),
		user: Flags.boolean({ description: "写入 ~/.omp/agent/agents（默认）" }),
		project: Flags.boolean({ description: "写入 ./.omp/agents" }),
	};

	static examples = [
		"# 导出内置 agents 到用户配置（默认）\n  omp agents unpack",
		"# 导出内置 agents 到项目配置\n  omp agents unpack --project",
		"# 覆盖已有的本地 agent 文件\n  omp agents unpack --project --force",
		"# 导出到自定义目录\n  omp agents unpack --dir ./tmp/agents --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Agents);
		if (!args.action) {
			renderCommandHelp("omp", "agents", Agents);
			return;
		}

		const cmd: AgentsCommandArgs = {
			action: args.action as AgentsAction,
			flags: {
				force: flags.force,
				json: flags.json,
				dir: flags.dir,
				user: flags.user,
				project: flags.project,
			},
		};

		initTheme();
		await runAgentsCommand(cmd);
	}
}
