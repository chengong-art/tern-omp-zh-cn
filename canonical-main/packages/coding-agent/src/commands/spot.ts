/**
 * Highlight where Stencil Spotlight's attention lands in a file or piped text.
 */

import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { spotHelp as commandHelp } from "../cli/command-help";
import { runSpotCommand } from "../cli/spot-cli";

export default class Spot extends Command {
	static description = commandHelp.description;
	static args = {
		path: Args.string({
			description: "要评分的文件（主机路径或内部 URL）；省略它或传入 `-` 以读取 stdin",
		}),
	};

	static flags = {
		query: Flags.string({
			description: "按与此目标的相关性而非整体重要性对行排序",
		}),
		json: Flags.boolean({ description: "Emit scores and usage as JSON" }),
		name: Flags.string({
			description:
				"Spotlight 读取文本所用的名称（`read <name>`；默认：路径，或 `stdin`）。分数会随之变化，因此在你要比较的多次运行之间保持固定",
		}),
	};

	static examples = [
		"omp spot src/cli/find-cli.ts",
		`omp spot src/spotlight/client.ts --query "Checking pauses: how is a refused account reported?"`,
		"omp render-system | omp spot",
		`omp spot --name notes.md <<< "$(pbpaste)"`,
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Spot);
		await runSpotCommand({
			path: args.path,
			name: flags.name,
			query: flags.query,
			json: flags.json ?? false,
		});
	}
}
