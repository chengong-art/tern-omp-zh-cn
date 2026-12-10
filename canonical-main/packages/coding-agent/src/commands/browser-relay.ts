/**
 * `omp browser-relay` — drive the user's own Chrome tabs.
 */
import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { BROWSER_RELAY_ACTIONS, runBrowserRelayCommand } from "../cli/browser-relay-cli";
import { browserRelayHelp } from "../cli/command-help";

/** Install or sync the omp Chrome extension; Chrome launches its native host. */
export default class BrowserRelay extends Command {
	static description = browserRelayHelp.description;

	static args = {
		action: Args.string({
			description: `操作：${BROWSER_RELAY_ACTIONS.join(" | ")}（native-host 由 Chrome 启动）`,
			options: [...BROWSER_RELAY_ACTIONS],
			required: true,
		}),
	};

	static flags = {
		dir: Flags.string({
			description: "扩展安装目录（install；默认 ~/.omp/browser-relay/extension）",
		}),
		"no-chrome": Flags.boolean({
			description: "跳过无人值守安装进 Chrome，改为打印手动步骤",
			default: false,
		}),
		profile: Flags.string({
			description: "无人值守安装用的 Chrome 配置目录（install；默认：最近使用的）",
		}),
	};

	static examples = [
		"omp browser-relay install    # 安装 omp 扩展，在 Chrome 注册并添加其 native host",
		"omp browser-relay sync       # 同步每个已注册的扩展目录",
		'omp browser-relay chill      # 重启 Chrome，且不弹出 "started debugging this browser" 提示条',
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(BrowserRelay);
		const action = BROWSER_RELAY_ACTIONS.find(candidate => candidate === args.action);
		if (action === undefined) throw new Error(`Unknown action: ${args.action}`);
		await runBrowserRelayCommand({
			action,
			dir: flags.dir,
			chrome: !flags["no-chrome"],
			profile: flags.profile,
		});
	}
}
