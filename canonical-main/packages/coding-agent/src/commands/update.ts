/**
 * Check for and install updates.
 */

import chalk from "@oh-my-pi/pi-utils/chalk";
import { Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { updateHelp as commandHelp } from "../cli/command-help";
import * as pluginCli from "../cli/plugin-cli";
import * as updateCli from "../cli/update-cli";
import { CliUsageError } from "../cli/usage-error";
import { initTheme } from "../ui/theme/service";

export default class Update extends Command {
	static description = commandHelp.description;
	static flags = {
		force: Flags.boolean({ char: "f", description: "Force update", default: false }),
		check: Flags.boolean({ char: "c", description: "检查更新但不安装", default: false }),
		plugins: Flags.boolean({ char: "l", description: "Update installed plugins", default: false }),
		canary: Flags.boolean({ description: "切换到 canary 频道并更新", default: false }),
		stable: Flags.boolean({ description: "切回 stable 频道", default: false }),
	};

	static examples = ["omp update", "omp update --check", "omp update --canary"];

	async run(): Promise<void> {
		const { flags } = await this.parse(Update);
		initTheme();
		if (flags.canary && flags.stable) throw new CliUsageError("--canary 与 --stable 互斥");
		if (flags.plugins) {
			await pluginCli.runPluginCommand({ action: "upgrade", args: [], flags: flags.check ? { dryRun: true } : {} });
		} else {
			try {
				await updateCli.runUpdateCommand({
					force: flags.force,
					check: flags.check,
					channel: flags.canary ? "canary" : flags.stable ? "stable" : undefined,
				});
			} catch (err) {
				console.error(chalk.red(err instanceof Error ? err.message : String(err)));
				process.exit(1);
			}
		}
	}
}
