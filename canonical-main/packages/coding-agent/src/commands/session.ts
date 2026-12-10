/**
 * Hand a session to another machine, or check who owns it.
 *
 * `omp session pack <session> <out.tar>` writes a self-contained archive,
 * `omp session unpack <archive.tar> --cwd <dir>` lands it in `<dir>`'s session
 * directory (printing the session file path as the only stdout line),
 * `omp session import-claude <transcript.jsonl> --cwd <dir>` copies the
 * conversation into `<dir>`'s session directory and prints its new path,
 * `omp session moved <session> --to <label>` marks the copy left behind stale
 * so resuming it forks instead of continuing it, and
 * `omp session lease --json -- <id>...` reports which sessions a running omp owns
 * without taking their ownership leases.
 */
import chalk from "@oh-my-pi/pi-utils/chalk";
import { Args, CliUsageError, Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { sessionHelp as commandHelp } from "../cli/command-help";
import { resolveSessionFileArg } from "../cli/session-arg";
import { ClaudeSessionStore } from "../session/claude-session-store";
import { SessionMoveRefusedError } from "../session/session-manager";
import { probeSessionLeases } from "../session/session-storage";
import {
	markSessionMoved,
	packSession,
	SessionTransferError,
	unpackSession,
	type UnpackMode,
} from "../session/session-transfer";

const ACTIONS = ["pack", "unpack", "moved", "lease", "import-claude"] as const;
type SessionAction = (typeof ACTIONS)[number];

const USAGE: Record<SessionAction, string> = {
	pack: "omp session pack <session> <out.tar>",
	unpack: "omp session unpack <archive.tar> --cwd <dir>",
	moved: "omp session moved <session> --to <label>",
	lease: "omp session lease [--json] -- <session-id>...",
	"import-claude": "omp session import-claude <transcript.jsonl> --cwd <dir>",
};

const UNPACK_NOTE: Record<UnpackMode, string> = {
	created: "Unpacked session",
	replaced: "已替换此会话的本地副本",
	forked: "此会话的本地副本已发生分叉；已作为 fork 解包",
};

function isSessionAction(value: string): value is SessionAction {
	return ACTIONS.some(action => action === value);
}

/**
 * Probe each id's ownership lease without taking it. JSON consumers (omp-web)
 * get `{held, unknown}`; ids in neither list are free, including ids that name
 * no session.
 */
function printSessionLeases(sessionIds: string[], json: boolean): void {
	const report = probeSessionLeases(sessionIds);
	if (json) {
		process.stdout.write(`${JSON.stringify(report)}\n`);
		return;
	}
	for (const id of report.held) process.stdout.write(`held\t${id}\n`);
	for (const id of report.unknown) process.stdout.write(`unknown\t${id}\n`);
}

export default class Session extends Command {
	static description = commandHelp.description;

	static args = {
		action: Args.string({
			description: "pack, unpack, moved, lease, or import-claude",
			required: true,
			options: ACTIONS,
		}),
		source: Args.string({
			description: "会话路径或 id（pack、moved）；archive（unpack）；ids（lease）；Claude JSONL（import-claude）",
			required: false,
		}),
		output: Args.string({
			description: "要写出的归档文件（pack）",
			required: false,
		}),
	};

	static flags = {
		cwd: Flags.string({ description: "要继续的目录（unpack、import-claude）" }),
		to: Flags.string({ description: "会话去向，如机器名（moved）" }),
		json: Flags.boolean({ description: "以 JSON 打印 {held, unknown} 会话 id 列表（lease）" }),
	};

	static examples = [
		"# 打包会话及其产物与图片 blob\n  omp session pack ~/.omp/agent/sessions/<project>/<file>.jsonl /tmp/session.tar",
		"# 在另一台机器上解包；会打印会话文件路径\n  omp session unpack /tmp/session.tar --cwd ~/src/project",
		"# 将本地副本标记为过期；之后恢复它会分叉\n  omp session moved <file>.jsonl --to cloud",
		"# 列出这些会话中哪些由运行中的 omp 持有，且不取得所有权（`--` 可防止以 `-` 开头的 id 被当作选项解析）\n  omp session lease --json -- <id> <id>",
		"# 把本地 Claude 记录导入指定检出目录，且不启动回合\n  omp session import-claude /path/to/claude-session.jsonl --cwd ~/src/project",
	];

	async run(): Promise<void> {
		const { args, flags, argv } = await this.parse(Session);
		const action = args.action ?? "";
		if (!isSessionAction(action)) throw new CliUsageError(`Unknown action: ${action}`);
		const usage = USAGE[action];
		if (action === "lease") {
			if (flags.cwd !== undefined || flags.to !== undefined) {
				throw new CliUsageError(`--cwd 与 --to 不适用于 lease。用法：${usage}`);
			}
			const sessionIds = argv.slice(1);
			if (sessionIds.length === 0) throw new CliUsageError(`缺少会话 id。用法：${usage}`);
			printSessionLeases(sessionIds, flags.json === true);
			return;
		}
		if (flags.json) throw new CliUsageError(`--json 仅适用于 lease。用法：${usage}`);
		if (argv.length > (action === "pack" ? 3 : 2)) {
			throw new CliUsageError(`意外参数 "${argv.at(-1)}"。用法：${usage}`);
		}
		const source = args.source;
		if (!source) {
			const noun = action === "unpack" ? "archive" : action === "import-claude" ? "transcript" : "session";
			throw new CliUsageError(`Missing ${noun}. Usage: ${usage}`);
		}
		if (action !== "unpack" && action !== "import-claude" && flags.cwd !== undefined) {
			throw new CliUsageError(`--cwd 仅适用于 unpack 和 import-claude。用法： ${usage}`);
		}
		if (action !== "moved" && flags.to !== undefined) {
			throw new CliUsageError(`--to 仅适用于 moved。用法：${usage}`);
		}

		try {
			switch (action) {
				case "pack": {
					if (!args.output) throw new CliUsageError(`缺少输出归档路径。用法：${usage}`);
					const result = await packSession(await this.#resolveSession(source), args.output);
					if (result.missingBlobs.length > 0) {
						process.stderr.write(
							`${chalk.yellow(`警告：${result.missingBlobs.length} 个被引用的 blob 不在本地 blob 存储中，未被打包；解包后这些图片将无法加载。`)}\n`,
						);
					}
					process.stdout.write(`${result.archivePath}\n`);
					return;
				}
				case "unpack": {
					if (!flags.cwd) throw new CliUsageError(`Missing --cwd <dir>. Usage: ${usage}`);
					const result = await unpackSession(source, { cwd: flags.cwd });
					process.stderr.write(`${chalk.dim(`${UNPACK_NOTE[result.mode]} (${result.id}).`)}\n`);
					process.stdout.write(`${result.sessionFile}\n`);
					return;
				}
				case "moved": {
					if (flags.to === undefined) throw new CliUsageError(`Missing --to <label>. Usage: ${usage}`);
					await markSessionMoved(await this.#resolveSession(source), flags.to);
					return;
				}
				case "import-claude": {
					if (!flags.cwd) throw new CliUsageError(`Missing --cwd <dir>. Usage: ${usage}`);
					try {
						const manager = await new ClaudeSessionStore().importTranscript(source, flags.cwd, {
							suppressBreadcrumb: true,
						});
						const file = manager.getSessionFile();
						await manager.close();
						if (!file) throw new Error("导入的会话未保存");
						process.stdout.write(`${file}\n`);
					} catch (error) {
						throw new SessionTransferError(error instanceof Error ? error.message : String(error));
					}
					return;
				}
			}
		} catch (error) {
			if (error instanceof SessionTransferError || error instanceof SessionMoveRefusedError) {
				process.stderr.write(`${chalk.red(`error: ${error.message}`)}\n`);
				process.exitCode = 1;
				return;
			}
			throw error;
		}
	}

	/** A session path or id resolved to a file, with lookup failures reported as transfer errors. */
	async #resolveSession(source: string): Promise<string> {
		try {
			return await resolveSessionFileArg(source, process.cwd());
		} catch (error) {
			throw new SessionTransferError(error instanceof Error ? error.message : String(error));
		}
	}
}
