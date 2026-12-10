/**
 * List, search, and refresh available models.
 */

import { MODEL_KINDS, type ModelKind } from "@oh-my-pi/pi-catalog/types";
import { APP_NAME } from "@oh-my-pi/pi-utils";
import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { modelsHelp as commandHelp } from "../cli/command-help";
import { resolveModelsArgs, runModelsCommand } from "../cli/models-cli";

const MODEL_KIND_OPTIONS: readonly (ModelKind | "all")[] = [...MODEL_KINDS, "all"];

export default class Models extends Command {
	static description = commandHelp.description;
	static args = {
		action: Args.string({
			description: "ls (default) | find | refresh | <provider>",
			required: false,
		}),
		pattern: Args.string({
			description: "过滤/搜索子串，或服务商名（find 必填）",
			required: false,
		}),
	};

	static flags = {
		json: Flags.boolean({ description: "Output JSON" }),
		kind: Flags.string({
			description: "要列出的目录类别",
			options: MODEL_KIND_OPTIONS,
			default: "chat",
		}),
		extension: Flags.string({
			char: "e",
			description: "列出前加载一个扩展文件（可重复）",
			multiple: true,
		}),
		"no-extensions": Flags.boolean({
			description: "禁用扩展发现（显式 -e 路径仍生效）",
		}),
		config: Flags.string({
			description: "为本次运行加载额外的 config.yml 风格覆盖层（可重复）",
			multiple: true,
		}),
	};

	static examples = [
		`# 按服务商分组列出可用聊天模型
  ${APP_NAME} models`,
		`# 列出所有目录类别的模型
  ${APP_NAME} models --kind all`,
		`# 列出某服务商的模型（任意服务商名）
  ${APP_NAME} models openai-codex`,
		`# 按子串查找模型
  ${APP_NAME} models find minimax`,
		`# 强制重新拉取目录（替代 rm -rf ~/.omp/models.db）
  ${APP_NAME} models refresh`,
		`# 机器可读输出
  ${APP_NAME} models --json`,
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Models);
		const { action, pattern } = resolveModelsArgs(args.action, args.pattern);
		const kind = MODEL_KIND_OPTIONS.find(option => option === flags.kind) ?? "chat";
		await runModelsCommand({
			action,
			pattern,
			flags: {
				json: flags.json,
				kind,
				extensions: flags.extension,
				noExtensions: flags["no-extensions"],
				config: flags.config,
			},
		});
	}
}
