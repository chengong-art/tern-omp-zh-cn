/**
 * Fullscreen interactive git TUI: split-pane diff viewer with minimap, file
 * staging sidebar, and generated or manual commit composer.
 */

import { getProjectDir } from "@oh-my-pi/pi-utils";
import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { gitHelp as commandHelp } from "../cli/command-help";
import { runGitTui } from "../cli/git-tui";
import { Settings, settings } from "../config/settings";

import { cfgColorBlindMode, cfgSymbolPreset, cfgThemeDark, cfgThemeLight } from "../modes/settings";
import { initTheme } from "../ui/theme/service";

export default class Git extends Command {
	static description = commandHelp.description;

	static args = {
		revision: Args.string({
			description: "把视图钉在单个提交（任意 revision，如 HEAD~2 或 sha）",
			required: false,
		}),
	};

	static flags = {
		dir: Flags.string({ char: "C", description: "在另一个目录而非当前目录运行" }),
	};

	static examples = ["omp git", "omp git HEAD~2", "omp git -C ~/projects/app"];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Git);
		if (process.stdout.isTTY !== true || process.stdin.isTTY !== true) {
			console.error("omp git 是交互式的，需要 TTY");
			process.exit(1);
		}
		// Load settings first so the user's configured theme/symbol preset apply
		// exactly like interactive mode (bare initTheme falls back to built-ins).
		await Settings.init({ cwd: getProjectDir() });
		initTheme({
			symbolPreset: cfgSymbolPreset.get(settings),
			colorBlindMode: cfgColorBlindMode.get(settings),
			dark: cfgThemeDark.get(settings),
			light: cfgThemeLight.get(settings),
		});
		await runGitTui({ cwd: flags.dir, revision: args.revision });
	}
}
