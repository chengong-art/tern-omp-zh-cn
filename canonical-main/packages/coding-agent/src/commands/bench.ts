import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { runBenchCommand } from "../cli/bench-cli";
import { benchHelp as commandHelp } from "../cli/command-help";
import { SERVICE_TIER_OPENAI_VALUES } from "../config/service-tier";

export default class Bench extends Command {
	static description = commandHelp.description;
	static args = {
		models: Args.string({
			description: "模型选择器（provider/model 或模糊 id，如 opus）",
			required: true,
			multiple: true,
		}),
	};

	static flags = {
		runs: Flags.integer({
			description:
				"每模型请求数（默认：10 chat、5 prefill/generation、9 mix）；--detailed 时为每阶段数（默认：4）",
		}),
		"max-tokens": Flags.integer({
			description: "每请求最大输出词元（默认：chat 512、prefill 64、generation 2048、cache 64）",
		}),
		prompt: Flags.string({ description: "自定义提示文本（仅 chat 与 generation 档）" }),
		profile: Flags.string({
			description:
				"Benchmark workload (default chat): chat (balanced, measures TTFT and tok/s), prefill (large cache-busted input, measures input processing), generation (long forced output, measures sustained decode), mix (rotates all three)",
			options: ["chat", "prefill", "generation", "mix"],
		}),
		"prefill-bytes": Flags.integer({
			description: "prefill 挑战的合成输入大小（默认：32768，受上下文窗口限制）",
		}),
		detailed: Flags.boolean({
			description:
				"每模型依次运行单用户（1 并发）、parallel（--par 并发数，含聚合 tok/s 与扩展性）和 prefill 阶段",
		}),
		"service-tier": Flags.string({
			description: "按模型族应用的服务层级（默认：配置的 `tier.*` 设置；`none` 省略）",
			options: SERVICE_TIER_OPENAI_VALUES,
		}),
		account: Flags.integer({
			description: "选择第 N 个 OAuth 账户（从 1 起，按 omp token PROVIDER --list 列出的顺序）",
		}),
		json: Flags.boolean({ description: "输出 JSON" }),
		par: Flags.integer({
			description: "以 N 路并发执行查询/请求（默认：4）；即 --detailed 的 parallel 阶段宽度",
		}),
		cache: Flags.boolean({
			description: "运行独立的冷/热提示缓存对（openai-codex-responses 不支持）",
		}),
		"cache-prefix-file": Flags.string({ description: "--cache 用的稳定提示前缀文件" }),
		"cache-prefix-bytes": Flags.integer({ description: "--cache 的稳定前缀字节预算（默认：8192）" }),
		"cache-pairs": Flags.integer({ description: "--cache 每模型的冷/暖对数（默认：1）" }),
		"cache-concurrency": Flags.integer({
			description: "--cache 的并发缓存对数；每对内保持顺序（默认：1）",
		}),
	};

	static examples = [
		"# 对比两个模型的 TTFT 与 tok/s\n  omp bench anthropic/claude-4-5 openai/gpt-5.2",
		"# 模糊选择器可用\n  omp bench opus sonnet",
		"# 各取 3 次平均\n  omp bench opus gpt-5.2 --runs 3",
		"# 一次运行轮换 chat、prefill 与 generation 挑战\n  omp bench opus sonnet --profile mix",
		"# 用 64 KiB 破缓存输入隔离提示词摄入速度\n  omp bench opus sonnet --profile prefill --prefill-bytes 65536",
		"# 隔离持续解码吞吐\n  omp bench opus sonnet --profile generation",
		"# 对比单用户与 8 并发用户，并测 prefill 速度\n  omp bench apple --detailed --par 8",
		"# 强制使用优先级服务档\n  omp bench openai-codex/gpt-5.5:low --runs 10 --service-tier priority",
		"# 测一对冷/暖提示词缓存\n  omp bench openai/gpt-5.6 --cache --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Bench);
		await runBenchCommand({
			models: args.models ?? [],
			flags: {
				runs: flags.runs,
				maxTokens: flags["max-tokens"],
				prompt: flags.prompt,
				profile: flags.profile,
				prefillBytes: flags["prefill-bytes"],
				detailed: flags.detailed,
				serviceTier: flags["service-tier"],
				account: flags.account,
				json: flags.json,
				par: flags.par,
				cache: flags.cache,
				cachePrefixFile: flags["cache-prefix-file"],
				cachePrefixBytes: flags["cache-prefix-bytes"],
				cachePairs: flags["cache-pairs"],
				cacheConcurrency: flags["cache-concurrency"],
			},
		});
	}
}
