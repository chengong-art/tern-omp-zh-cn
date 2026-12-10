import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isEnoent } from "@oh-my-pi/pi-utils";
import { findMostRecentSession, resolveResumableSession } from "../session/session-listing";
import { SessionManager } from "../session/session-manager";

/** Resolve a CLI session argument (file path, id prefix, or cwd default) to a session file path. */
export async function resolveSessionFileArg(sessionArg: string | undefined, cwd: string): Promise<string> {
	if (sessionArg) {
		if (sessionArg.includes("/") || sessionArg.includes("\\") || sessionArg.endsWith(".jsonl")) {
			const resolved = path.resolve(sessionArg);
			try {
				await fs.access(resolved);
				return resolved;
			} catch (err) {
				if (isEnoent(err)) throw new Error(`Session file not found: ${resolved}`);
				throw err;
			}
		}
		const match = await resolveResumableSession(sessionArg, cwd);
		if (!match) throw new Error(`未找到会话 "${sessionArg}"。`);
		return match.session.path;
	}
	const recent = await findMostRecentSession(await SessionManager.getDefaultSessionDirAsync(cwd));
	if (!recent) throw new Error(`未找到 ${cwd} 的会话。请传入会话文件或 id。`);
	return recent;
}
