import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { wmBenchHelp as commandHelp } from "../cli/command-help";
import { runWmBenchCommand } from "../wm-bench";
import { MAX_NAMES } from "../wm-bench/case";

/** Estimate models' reliable working-memory span on progressively longer shuffled name lists. */
export default class WmBench extends Command {
	static description = commandHelp.description;
	static args = {
		models: Args.string({
			description: "模型选择器，可带 effort 后缀，例如 opus:off sonnet:off",
			required: true,
			multiple: true,
		}),
	};

	static flags = {
		start: Flags.integer({ description: "起始列表大小（默认：8）" }),
		max: Flags.integer({ description: `最大列表大小，默认值即上限：${MAX_NAMES}` }),
		refine: Flags.integer({ description: "通过与失败之间的二分步数，0-10（默认：2）" }),
		seed: Flags.integer({ description: "Fixture 种子，无符号 32 位整数（默认：1）" }),
		"max-tokens": Flags.integer({ description: "每次请求的最大输出 token 数（默认：32768）" }),
		par: Flags.integer({ description: "并发基准测试的模型数（默认：4）" }),
		json: Flags.boolean({ description: "输出包含 fixture、尝试、span 估算与用量的 JSON" }),
	};

	static examples = [
		"# 估算各模型的直接工作记忆 span\n  omp wm-bench opus:off sonnet:off --seed 42",
		"# 从上次通过点之上继续，不做二分\n  omp wm-bench opus --start 512 --refine 0 --seed 1",
		"# 以 JSON 重放单个列表大小\n  omp wm-bench opus --start 128 --max 128 --seed 42 --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(WmBench);
		await runWmBenchCommand({
			models: args.models ?? [],
			flags: {
				start: flags.start,
				max: flags.max,
				refine: flags.refine,
				seed: flags.seed,
				maxTokens: flags["max-tokens"],
				par: flags.par,
				json: flags.json,
			},
		});
	}
}
