import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { dryBalanceHelp as commandHelp } from "../cli/command-help";
import { runDryBalanceCommand } from "../cli/dry-balance-cli";

export default class DryBalance extends Command {
	static description = commandHelp.description;
	static args = {
		model: Args.string({
			description: "模型选择器（provider/model 或模糊 id）。默认为已配置的默认模型。",
			required: false,
		}),
	};

	static flags = {
		model: Flags.string({ description: "模型选择器（语法同 omp 的 --model）" }),
		count: Flags.integer({ description: "要尝试的随机会话 id 数", default: 100 }),
		concurrency: Flags.integer({ description: "Maximum concurrent credential resolutions", default: 32 }),
		json: Flags.boolean({ description: "Output JSON" }),
		bench: Flags.boolean({ description: "每个 OAuth 账户发送一次真实基准请求" }),
		config: Flags.string({
			description: "为本次运行加载额外的 config.yml 式覆盖（可重复）",
			multiple: true,
		}),
	};

	static examples = [
		"# 用 100 个随机会话 id 空跑已配置的默认模型\n  omp dry-balance",
		"# 空跑指定模型\n  omp dry-balance anthropic/claude-sonnet-4-5",
		"# 更大规模的运行，并发受限\n  omp dry-balance --model openai-codex/gpt-5-codex --count 1000 --concurrency 64",
		"# 并行基准测试每个 OAuth 账号\n  omp dry-balance --bench",
		"# 机器可读输出\n  omp dry-balance --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(DryBalance);
		await runDryBalanceCommand({
			model: args.model,
			flags: {
				model: flags.model,
				count: flags.count,
				concurrency: flags.concurrency,
				json: flags.json,
				bench: flags.bench,
				config: flags.config,
			},
		});
	}
}
