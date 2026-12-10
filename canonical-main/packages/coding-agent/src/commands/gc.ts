/**
 * Run on-disk storage maintenance.
 */

import { Command, Flags } from "@oh-my-pi/pi-utils/cli";
import { gcHelp as commandHelp } from "../cli/command-help";
import { collectGcErrors, type GcCommandArgs, runGcCommand } from "../cli/gc-cli";

export default class Gc extends Command {
	static description = commandHelp.description;
	static flags = {
		apply: Flags.boolean({ description: "应用变更（默认为试运行）" }),
		json: Flags.boolean({ description: "输出 JSON" }),
		"agent-dir": Flags.string({ description: "要维护的 agent 目录" }),
		blobs: Flags.boolean({ description: "清扫无引用的 blob" }),
		archive: Flags.boolean({ description: "归档冷会话" }),
		wal: Flags.boolean({ description: "对历史/模型数据库 WAL 文件做 checkpoint" }),
		stale: Flags.boolean({
			description: "清理悬空的会话标记/面包屑以及旧的调试报告和 collab 副本",
		}),
		compress: Flags.boolean({
			description: "将闲置会话就地以文件系统压缩存储（APFS、NTFS）",
		}),
		strip: Flags.boolean({
			description:
				"剥离闲置会话中的服务商重放数据（签名、加密推理、缓存响应）",
		}),
		"cold-archive-after-days": Flags.integer({ description: "归档前的最小会话龄" }),
		"retain-newest-global": Flags.integer({ description: "始终保留最新这么多个活跃会话" }),
		"retain-newest-per-cwd": Flags.integer({ description: "每个 cwd 始终保留最新这么多个活跃会话" }),
		"stale-retain-newest": Flags.integer({
			description: "始终保留最新这么多个调试报告与 collab 副本",
		}),
		"stale-retain-days": Flags.integer({ description: "清理调试报告/collab 副本的最小龄期" }),
		"compress-after-days": Flags.integer({ description: "压缩会话前的最小闲置天数" }),
		"strip-after-days": Flags.integer({ description: "剥离会话前的最小闲置天数" }),
	};

	async run(): Promise<void> {
		const { flags } = await this.parse(Gc);
		const cmd: GcCommandArgs = {
			flags: {
				apply: flags.apply,
				json: flags.json,
				agentDir: flags["agent-dir"],
				blobs: flags.blobs,
				archive: flags.archive,
				wal: flags.wal,
				stale: flags.stale,
				compress: flags.compress,
				strip: flags.strip,
				coldArchiveAfterDays: flags["cold-archive-after-days"],
				retainNewestGlobal: flags["retain-newest-global"],
				retainNewestPerCwd: flags["retain-newest-per-cwd"],
				staleRetainNewest: flags["stale-retain-newest"],
				staleRetainDays: flags["stale-retain-days"],
				compressAfterDays: flags["compress-after-days"],
				stripAfterDays: flags["strip-after-days"],
			},
			progress: process.stderr,
		};
		if (!flags.apply && process.stderr.isTTY) {
			process.stderr.write("试运行：不会有任何变更。传 --apply 以应用。\n");
		}
		const result = await runGcCommand(cmd);
		const errors = collectGcErrors(result);
		if (errors.length > 0) {
			process.stderr.write(
				`GC completed with ${errors.length} error${errors.length === 1 ? "" : "s"}:\n${errors.map(error => `- ${error}`).join("\n")}\n`,
			);
			process.exitCode = 1;
		}
	}
}
