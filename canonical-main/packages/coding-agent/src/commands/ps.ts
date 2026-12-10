/**
 * Inspect and control the omp daemon's units from outside the harness.
 */

import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { psHelp as commandHelp } from "../cli/command-help";
import { type PsAction, type PsCommandArgs, runPsCommand } from "../cli/ps-cli";

const ACTIONS: PsAction[] = ["list", "info", "logs", "stop", "kill", "restart", "send", "mode"];

export default class Ps extends Command {
	static description = commandHelp.description;

	static args = {
		action: Args.string({
			description: "list（默认）、info、logs、stop、kill、restart、send 或 mode",
			required: false,
			options: ACTIONS,
		}),
		name: Args.string({
			description: "单元 id、key 或标签（list 之外的所有操作必填）",
			required: false,
		}),
		value: Args.string({
			description: "send：给单元 stdin 的输入；mode：persist、session 或 detached",
			required: false,
		}),
	};

	static flags = {
		all: Flags.boolean({ char: "a", description: "列出所有 scope，包括其他项目与会话（list）" }),
		json: Flags.boolean({ char: "j", description: "Emit machine-readable JSON" }),
		plain: Flags.boolean({ description: "静态列表而非交互监视器（list）" }),
		dir: Flags.string({ description: "作用于另一个项目目录而非当前目录" }),
		follow: Flags.boolean({ char: "f", description: "持续流式输出新内容（logs）" }),
		head: Flags.boolean({ description: "从开头而非末尾读（logs）" }),
		lines: Flags.integer({ char: "n", description: "日志行数，最多 1000（logs）" }),
		grep: Flags.string({ description: "应用于日志行的正则过滤（logs）" }),
		timeout: Flags.integer({ description: "硬杀前的宽限秒数（stop）" }),
		signal: Flags.string({ description: "要投递的信号：SIGINT、SIGTERM、SIGHUP、SIGQUIT 或 SIGKILL（send）" }),
	};

	static examples = [
		"omp ps",
		"omp ps --all",
		"omp ps logs web --follow",
		"omp ps stop web",
		"omp ps kill web",
		"omp ps send web 'rs\\n'",
		"omp ps send web --signal SIGINT",
		"omp ps mode web persist",
		"omp ps info web",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Ps);
		const cmd: PsCommandArgs = {
			action: (args.action ?? "list") as PsAction,
			name: args.name,
			value: args.value,
			flags: {
				all: flags.all ?? false,
				json: flags.json ?? false,
				plain: flags.plain ?? false,
				dir: flags.dir,
				follow: flags.follow ?? false,
				head: flags.head ?? false,
				lines: flags.lines,
				grep: flags.grep,
				timeout: flags.timeout,
				signal: flags.signal,
			},
		};
		await runPsCommand(cmd);
	}
}
