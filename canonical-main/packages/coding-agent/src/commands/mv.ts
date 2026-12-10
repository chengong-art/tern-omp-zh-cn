import { Args, CliUsageError, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { mvHelp } from "../cli/command-help";
import { moveProject } from "../session/project-move";

/** Move a directory and relocate its saved OMP history. */
export default class Move extends Command {
	static description = mvHelp.description;

	static args = {
		source: Args.string({ description: "要移动的目录（请先关闭它的 OMP 会话）", required: true }),
		destination: Args.string({ description: "同一文件系统上的新路径（必须不存在）", required: true }),
	};

	static flags = {
		virtual: Flags.boolean({
			description: "你已经移动了该目录：把 OMP 历史记录迁移到 DESTINATION，其他什么都不要动",
		}),
	};

	static examples = ["omp mv ~/src/old-name ~/src/new-name", "omp mv --virtual ~/src/old-name ~/src/new-name"];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Move);
		const { source, destination } = args;
		if (source === undefined || destination === undefined) {
			throw new CliUsageError("用法：omp mv <source> <destination>");
		}
		const moved = await moveProject(source, destination, { virtual: flags.virtual ?? false });
		process.stdout.write(`${moved}\n`);
	}
}
