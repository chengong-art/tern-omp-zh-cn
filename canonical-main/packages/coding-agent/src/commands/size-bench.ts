import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { sizeBenchHelp as commandHelp } from "../cli/command-help";
import { runSizeBenchCommand } from "../size-bench";
import { SIZE_BENCH_PROBES } from "../size-bench/score";

/** Estimate model parameter count and parametric memory properties via incompressible probes. */
export default class SizeBench extends Command {
	static description = commandHelp.description;
	static args = {
		models: Args.string({
			description: "模型选择器（provider/model 或模糊 id，例如 opus sonnet gpt-6.1-terra）",
			required: true,
			multiple: true,
		}),
	};

	static flags = {
		probes: Flags.integer({
			description: `每个 family 的探针数（factual + verbatim），6-${SIZE_BENCH_PROBES.facts.length}，默认 ${SIZE_BENCH_PROBES.facts.length}`,
		}),
		par: Flags.integer({ description: "并发基准测试的模型（默认：全部）" }),
		"probe-par": Flags.integer({ description: "每个模型的并发探针请求数（默认：12）" }),
		json: Flags.boolean({ description: "输出包含完整校准、tier 曲线与估算的 JSON" }),
	};

	static examples = [
		"# 估算总参数量与知识画像\n  omp size-bench opus sonnet haiku",
		"# 更快的 96 探针分层运行（48 factual + 48 verbatim）\n  omp size-bench gpt-6.1-terra --probes 48",
		"# 供脚本处理或绘图的 JSON 输出\n  omp size-bench opus --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(SizeBench);
		await runSizeBenchCommand({
			models: args.models ?? [],
			flags: {
				probes: flags.probes,
				par: flags.par,
				probePar: flags["probe-par"],
				json: flags.json,
			},
		});
	}
}
