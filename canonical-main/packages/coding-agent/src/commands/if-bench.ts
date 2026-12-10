import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { ifBenchHelp as commandHelp } from "../cli/command-help";
import { runIfBenchCommand } from "../if-bench";

export default class IfBench extends Command {
	static description = commandHelp.description;
	static args = {
		models: Args.string({
			description: "模型选择器（provider/model 或模糊 id，如 opus）",
			required: true,
			multiple: true,
		}),
	};

	static flags = {
		turns: Flags.integer({ description: "每模型最大轮数；第 N 轮发出 N 个动作（默认：24）" }),
		length: Flags.integer({ description: "字符数组长度，偶数，8-26（默认：24）" }),
		"max-tokens": Flags.integer({ description: "每轮最大输出词元数（默认：32768）" }),
		"nya-max": Flags.integer({ description: "接受的 nya{1,N} 猫叫声最大长度（默认：8）" }),
		par: Flags.integer({ description: "并发基准测试的模型数（默认：4）" }),
		json: Flags.boolean({ description: "Output JSON" }),
	};

	static examples = [
		"# 在递增数组机上对比三个模型\n  omp if-bench opus sonnet gpt-5.2",
		"# 更深入，一次一个模型\n  omp if-bench opus --turns 40 --par 1",
		"# 更短数组，更紧猫叫\n  omp if-bench sonnet --length 12 --nya-max 2",
		"# 机器可读的逐轮转录\n  omp if-bench opus --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(IfBench);
		await runIfBenchCommand({
			models: args.models ?? [],
			flags: {
				turns: flags.turns,
				length: flags.length,
				maxTokens: flags["max-tokens"],
				nyaMax: flags["nya-max"],
				par: flags.par,
				json: flags.json,
			},
		});
	}
}
