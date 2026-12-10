import { errorMessage, pluralize } from "@oh-my-pi/pi-utils";
import {
	deleteManagedSkill,
	getManagedSkillsDir,
	listManagedSkills,
	type ManagedSkillEntry,
} from "../autolearn/managed-skills";
import { subcommands } from "./helpers/spec-handlers";
import type { InteractiveModeContext } from "../modes/types";
import { SkillshareClient } from "../skillshare/client";
import {
	formatInstalledSkills,
	formatScriptApproval,
	formatSkillChanges,
	formatSkillSearch,
	installSkillPackages,
	listInstalledSkills,
	type SkillChange,
	type SkillInstallHooks,
	updateSkillPackages,
} from "../skillshare/installer";
import { shortenPath } from "../utils/render-utils";
import { clearSubmittedText } from "./helpers/draft";
import { parseSubcommand } from "./helpers/parse";
import type { SlashCommandSpec } from "./types";

const USAGE = [
	"skill 注册表（skills.omp.sh）命令：",
	"  /skills search <query>                       搜索注册表",
	"  /skills install <@scope/name[@range]>… [-g]   安装到本项目（-g：用户全局）",
	"  /skills installed                             列出已安装的注册表 skill",
	"  /skills update [@scope/name…] [-g]            按 skills.json 中的版本范围更新",
	"",
	"已学习的（auto-learn 托管）skill：",
	"  /skills learned                               查看已学习的 skill 及其来源",
	"  /skills forget <name>                         删除一个已学习的 skill",
].join("\n");

/** Render the `/skills learned` review listing: each managed skill with its provenance. */
function formatManagedSkills(entries: readonly ManagedSkillEntry[]): string {
	const root = shortenPath(getManagedSkillsDir());
	if (entries.length === 0) return `${root} 中没有学到的技能。`;
	const lines = [`已学习的 skill（${root}）：`];
	for (const entry of entries) {
		lines.push(`  ${entry.name} — ${entry.description || "（无描述）"}`);
		const provenance = entry.provenance;
		if (!provenance) {
			lines.push("    未记录来源");
			continue;
		}
		const details = [`更新于 ${provenance.updated.slice(0, 10)}，通过 ${provenance.generator}`];
		if (provenance.created) details.push(`created ${provenance.created.slice(0, 10)}`);
		details.push(`${provenance.sessions.length} ${pluralize("session", provenance.sessions.length)}`);
		lines.push(`    ${details.join(" · ")}`);
		if (provenance.projects.length > 0) {
			lines.push(`    projects: ${provenance.projects.map(project => shortenPath(project)).join(", ")}`);
		}
		const latestSession = provenance.sessions.at(-1);
		if (latestSession) lines.push(`    最新会话：${latestSession}`);
	}
	return lines.join("\n");
}

/** Split `<name…> [--global|-g]`; unknown flags are errors. */
function parseTargets(rest: string): { names: string[]; global: boolean } | { error: string } {
	const names: string[] = [];
	let global = false;
	for (const token of rest.split(/\s+/)) {
		if (!token) continue;
		if (token === "--global" || token === "-g") global = true;
		else if (token.startsWith("-")) return { error: `未知选项：${token}\n\n${USAGE}` };
		else names.push(token);
	}
	return { names, global };
}

async function withClient<T>(run: (client: SkillshareClient) => Promise<T>): Promise<T> {
	const client = await SkillshareClient.create();
	try {
		return await run(client);
	} finally {
		client.close();
	}
}

function tuiHooks(ctx: InteractiveModeContext): SkillInstallHooks {
	return {
		warn: message => ctx.showWarning(message),
		confirmScripts: request => ctx.showHookConfirm("安装含脚本的 skill？", formatScriptApproval(request)),
	};
}

async function reportChanges(ctx: InteractiveModeContext, changes: SkillChange[]): Promise<void> {
	if (changes.length === 0) {
		ctx.showStatus("注册表 skills 已是最新。");
		return;
	}
	await ctx.refreshSkillState();
	ctx.showStatus(formatSkillChanges(changes));
}

export const BUILTIN_SKILLS_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "skills",
		icon: "skill",
		description: "搜索、安装和更新注册表技能；审阅学到的技能",
		subcommands: subcommands({
			search: ["搜索 skill 注册表", "<query>"],
			install: ["安装注册表 skills", "<@scope/name[@range]>… [--global]"],
			installed: "列出已安装的注册表 skills",
			update: ["在版本范围内更新注册表 skills", "[@scope/name…] [--global]"],
			learned: "审阅学到的（自动学习）技能及其来源",
			forget: ["删除学到的技能", "<name>"],
		}),
		allowArgs: true,
		handleTui: async (command, runtime) => {
			const { ctx } = runtime;
			clearSubmittedText(runtime);
			const { verb, rest } = parseSubcommand(command.args);
			const cwd = ctx.sessionManager.getCwd();
			try {
				switch (verb) {
					case "search": {
						if (!rest) {
							ctx.showError("用法：/skills search <query>");
							return;
						}
						const response = await withClient(client => client.search(rest));
						ctx.showStatus(formatSkillSearch(response));
						return;
					}
					case "install": {
						const targets = parseTargets(rest);
						if ("error" in targets) {
							ctx.showError(targets.error);
							return;
						}
						if (targets.names.length === 0) {
							ctx.showError("用法：/skills install <@scope/name[@range]>… [--global]");
							return;
						}
						ctx.showStatus(`正在安装 ${targets.names.join(", ")}…`, { dim: true });
						const changes = await withClient(client =>
							installSkillPackages(
								client,
								{ specs: targets.names, global: targets.global, yes: false, cwd },
								tuiHooks(ctx),
							),
						);
						await reportChanges(ctx, changes);
						return;
					}
					case "installed": {
						ctx.showStatus(formatInstalledSkills(await listInstalledSkills(cwd)));
						return;
					}
					case "update": {
						const targets = parseTargets(rest);
						if ("error" in targets) {
							ctx.showError(targets.error);
							return;
						}
						ctx.showStatus("正在检查注册表更新…", { dim: true });
						const changes = await withClient(client =>
							updateSkillPackages(client, { names: targets.names, global: targets.global, cwd }, tuiHooks(ctx)),
						);
						await reportChanges(ctx, changes);
						return;
					}
					case "learned": {
						ctx.showStatus(formatManagedSkills(await listManagedSkills()));
						return;
					}
					case "forget": {
						if (!rest || /\s/.test(rest)) {
							ctx.showError("用法：/skills forget <name>");
							return;
						}
						await deleteManagedSkill(rest);
						await ctx.refreshSkillState();
						ctx.showStatus(`已忘记学到的技能「${rest}」。`);
						return;
					}
					case "":
					case "help":
						ctx.showStatus(USAGE);
						return;
					default:
						ctx.showError(`未知的 /skills 子命令：${verb}

${USAGE}`);
						return;
				}
			} catch (error) {
				ctx.showError(`Skills: ${errorMessage(error)}`);
			}
		},
	},
];
