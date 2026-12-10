/**
 * Run a debug action (CPU profile, report bundle, memory stats) on a live omp process from another terminal.
 */

import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { debugHelp as commandHelp } from "../cli/command-help";
import { runDebugCommand } from "../cli/debug-cli";
import { DEBUG_ACTIONS, type DebugAction } from "../debug/debug-request";

export default class Debug extends Command {
	static description = commandHelp.description;

	static args = {
		action: Args.string({
			description:
				"profile（主线程 + 每个子代理 worker）、report（/debug 转储包）或 memory（内存统计 + 转储包）",
			required: true,
			options: [...DEBUG_ACTIONS],
		}),
		pid: Args.string({ description: "正在运行的 omp 的进程 id", required: true }),
	};

	static flags = {
		seconds: Flags.integer({ char: "s", description: "profile 时长（秒）（仅 profile 用；默认 10，最大 600）" }),
		timeout: Flags.integer({
			description: "等待结果的秒数（默认 60；profile 时还要再加上 profile 时长）",
		}),
		json: Flags.boolean({ char: "j", description: "以 JSON 形式打印原始结果记录" }),
	};

	static examples = [
		"omp debug profile 12345",
		"omp debug profile 12345 --seconds 3",
		"omp debug report 12345",
		"omp debug memory 12345 --json",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Debug);
		await runDebugCommand({
			action: args.action as DebugAction,
			pid: args.pid,
			seconds: flags.seconds,
			timeoutSeconds: flags.timeout,
			json: flags.json ?? false,
		});
	}
}
