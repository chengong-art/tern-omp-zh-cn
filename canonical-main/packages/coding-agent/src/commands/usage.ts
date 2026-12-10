/**
 * Show provider usage limits for every authenticated account.
 */

import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { usageHelp as commandHelp } from "../cli/command-help";
import { runUsageCommand } from "../cli/usage-cli";

export default class Usage extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "要执行的可选子命令",
			required: false,
			options: ["invalidate", "clients", "accounts", "reset"],
		}),
		target: Args.string({
			description: "用 `reset` 消耗的已存重置：<provider>/<credential id>，按 `omp usage reset` 列出的格式",
			required: false,
		}),
	};

	static flags = {
		json: Flags.boolean({ char: "j", description: "Output usage reports as JSON", default: false }),
		provider: Flags.string({ char: "p", description: "只显示此服务商 id 的用量（如 anthropic）" }),
		redact: Flags.boolean({
			char: "r",
			description: "脱敏账户邮箱/id（最短唯一前缀），便于分享截图",
			default: false,
		}),
		history: Flags.boolean({
			description: "显示已记录的用量上限历史（每小时快照）而非实时快照",
			default: false,
		}),
		days: Flags.integer({ char: "d", description: "历史窗口天数（配 --history 或 clients）", default: 7 }),
		extension: Flags.string({
			char: "e",
			description: "获取用量前加载扩展文件（可重复）",
			multiple: true,
		}),
		"no-extensions": Flags.boolean({
			description: "禁用扩展发现（显式 -e 路径仍有效）",
		}),
	};

	static examples = [
		"# 所有服务商的分账号用量明细\n  omp usage",
		"# 仅 Anthropic 账号\n  omp usage --provider anthropic",
		"# 打码账号标识便于截图\n  omp usage --redact",
		"# 机器可读输出\n  omp usage --json",
		"# 最近 30 天用量上限趋势\n  omp usage --history --days 30",
		"# 最近 30 天按客户端的词元消耗（哪台机器/应用花了多少）\n  omp usage clients --days 30",
		"# task.agentAccountPools 的 OAuth 身份键（不含 token）\n  omp usage accounts",
		"# 各账号已保存的 Codex 与 Claude 限流重置及其凭据 id\n  omp usage reset",
		"# 在列出的账号上用掉一次已保存的重置\n  omp usage reset codex/3",
		"# 使所有服务商的缓存用量报告失效\n  omp usage invalidate",
		"# 使指定 provider 的缓存用量报告失效\n  omp usage invalidate --provider anthropic",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Usage);
		await runUsageCommand({
			action: args.action,
			json: flags.json,
			provider: flags.provider,
			target: args.target,
			redact: flags.redact,
			history: flags.history,
			days: flags.days,
			extensions: flags.extension,
			noExtensions: flags["no-extensions"],
		});
	}
}
