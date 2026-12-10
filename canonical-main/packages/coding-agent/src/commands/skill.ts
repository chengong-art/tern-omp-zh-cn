/**
 * Install, publish, and manage skills on a Skillshare registry (skills.omp.sh).
 */
import { Args, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import type { SkillSearchSort } from "@oh-my-pi/pi-wire/skillshare";
import { skillHelp as commandHelp } from "../cli/command-help";
import { runSkillCommand, SKILL_ACTIONS, SKILL_USAGE, type SkillAction } from "../cli/skill-cli";

export default class Skill extends Command {
	static description = commandHelp.description;
	static aliases = ["skills"];

	static args = {
		action: Args.string({ description: "Skill action", required: false, options: SKILL_ACTIONS }),
		targets: Args.string({
			description: "规格、名称、目录或操作参数",
			required: false,
			multiple: true,
		}),
	};

	static flags = {
		global: Flags.boolean({ char: "g", description: "使用用户级 skills.json（install/update/uninstall）" }),
		yes: Flags.boolean({ char: "y", description: "不询问直接安装或更新附带脚本的 skill" }),
		json: Flags.boolean({ description: "输出 JSON（search、info、token、list）" }),
		sort: Flags.string({ description: "Search order", options: ["relevance", "downloads", "recent"] }),
		scope: Flags.string({ description: "发布 scope（默认：你的 Stencil 用户名）" }),
		tag: Flags.string({ description: "发布版本的 dist-tag" }),
		"dry-run": Flags.boolean({ description: "Pack and validate without publishing" }),
		"allow-secrets": Flags.boolean({ description: "即使发现疑似凭据字符串也发布" }),
		registry: Flags.string({ description: "registry base URL（覆盖 skills.registryUrl）" }),
		undo: Flags.boolean({ description: "撤销 yank 或弃用" }),
		package: Flags.string({ description: "把新 token 限定到某个包（可重复）", multiple: true }),
		expires: Flags.integer({ description: "token 有效期（天）" }),
	};

	static examples = [
		"omp skill install @alice/pdf-tools",
		"omp skill install -g @alice/pdf-tools@^1.2",
		'omp skill search "pdf" --sort downloads',
		"omp skill version minor && omp skill publish",
		"omp skill publish ./skills/pdf-tools --dry-run",
		"omp skill tag @alice/pdf-tools@2.0.0-beta.1 next",
		'omp skill deprecate @alice/pdf-tools@"<1.0.0" "use 1.x"',
		"omp skill token create ci --package @alice/pdf-tools --expires 90",
	];

	async run(): Promise<void> {
		const { args, flags } = await this.parse(Skill);
		if (!args.action) {
			process.stdout.write(SKILL_USAGE);
			return;
		}
		const exitCode = await runSkillCommand({
			action: args.action as SkillAction,
			args: args.targets ?? [],
			cwd: process.cwd(),
			flags: {
				tag: flags.tag,
				dryRun: flags["dry-run"],
				allowSecrets: flags["allow-secrets"],
				registry: flags.registry,
				scope: flags.scope,
				undo: flags.undo,
				global: flags.global,
				yes: flags.yes,
				json: flags.json,
				sort: flags.sort as SkillSearchSort | undefined,
				package: flags.package,
				expires: flags.expires,
			},
		});
		if (exitCode !== 0) process.exitCode = exitCode;
	}
}
