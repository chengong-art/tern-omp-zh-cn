/**
 * View usage statistics or report composer prediction acceptance.
 */

import { formatPercent } from "@oh-my-pi/pi-utils";
import { Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { statsHelp as commandHelp } from "../cli/command-help";
import type { StatsCommandArgs } from "../cli/stats-cli";
import * as statsCli from "../cli/stats-cli";
import { readPredictionCounts } from "../session/session-index";
import { initTheme } from "../ui/theme/service";

export default class Stats extends Command {
	static description = commandHelp.description;
	static flags = {
		port: Flags.integer({ char: "p", description: "面板服务器端口", default: 3847 }),
		host: Flags.string({ description: "绑定主机", default: "127.0.0.1" }),
		json: Flags.boolean({ char: "j", description: "Output stats as JSON", default: false }),
		summary: Flags.boolean({ char: "s", description: "打印摘要到控制台", default: false }),
		predictions: Flags.boolean({ description: "报告已记录的 composer 预测候选的采纳情况" }),
	};

	async run(): Promise<void> {
		const { flags } = await this.parse(Stats);
		if (flags.predictions) {
			const { offered, accepted } = readPredictionCounts();
			const acceptanceRate = offered === 0 ? null : accepted / offered;
			if (flags.json) {
				console.log(JSON.stringify({ offered, accepted, acceptanceRate }));
			} else if (acceptanceRate === null) {
				console.log("No composer predictions recorded.");
			} else {
				console.log(
					`Composer 预测采纳率：${formatPercent(acceptanceRate)}，${accepted} / ${offered} 个候选`,
				);
			}
			return;
		}

		const cmd: StatsCommandArgs = {
			port: flags.port,
			host: flags.host ?? "127.0.0.1",
			json: flags.json,
			summary: flags.summary,
		};

		initTheme();
		await statsCli.runStatsCommand(cmd);
	}
}
