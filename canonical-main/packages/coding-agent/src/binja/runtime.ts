import * as path from "node:path";
import { $env, logger } from "@oh-my-pi/pi-utils";
import { DisasmUnavailableError, type WorkerRuntime } from "../disasm/backend";
import { findWorkerRuntime, memoizeWorkerRuntime } from "../disasm/python-runtime";
import { envPassthroughKey } from "../eval/py/runtime";
import type { ToolSession } from "../tools";
import { binjaPythonDir, cfgBinjaInstall } from "./install";
import { cfgBinjaPython } from "./settings";

/** Imports the API and initialises the core, which is where the licence is checked. */
export const BINJA_PROBE = "import binaryninja as b; b.BinaryView.new(b'\\x00')";

/** How long one interpreter gets to start the core; a licence server that never answers must not hang analysis. */
export const BINJA_PROBE_TIMEOUT_MS = 30_000;

/** What the core reports when it starts without a usable licence. */
const LICENSE_REFUSAL = "许可无效";

/** `license`: the core refused its licence. `unusable`: any other failure, a probe that ran out of time included. */
export type BinjaProbeResult = "ok" | "license" | "unusable";

/**
 * Resolve the Python interpreter and environment that run the Binary Ninja worker, memoized per
 * (`binja.python`, install dir, cwd). Throws {@link DisasmUnavailableError} when no install is
 * found, no interpreter can import `binaryninja`, or the licence is refused.
 */
export function resolveBinjaRuntime(session: ToolSession): Promise<WorkerRuntime> {
	const installDir = cfgBinjaInstall.get(session.settings);
	if (!installDir) {
		return Promise.reject(
			new DisasmUnavailableError(
				"Binary Ninja 不可用：未找到含核心库的安装（binja.installDir、$BN_INSTALL_DIR、lastrun、默认安装位置）。",
			),
		);
	}
	const python = cfgBinjaPython.get(session.settings)?.trim() || undefined;
	const pythonDir = binjaPythonDir(installDir);
	return memoizeWorkerRuntime("binja", [python, installDir, session.cwd, envPassthroughKey(session.settings)], () =>
		findWorkerRuntime(
			python,
			session.cwd,
			session.settings,
			async candidate => {
				const runtime: WorkerRuntime = {
					pythonPath: candidate.pythonPath,
					env: buildBinjaEnv(candidate.env, pythonDir),
				};
				const result = await probeBinjaRuntime(runtime);
				if (result === "license") {
					// The licence belongs to the install and user folder, not the interpreter: no other candidate can pass.
					throw new DisasmUnavailableError(
						`Binary Ninja 不可用：${installDir} 处的安装拒绝了其许可证（${runtime.pythonPath}）。无头使用需要允许该用途的许可证，位于 Binary Ninja 用户文件夹中的 license.dat（若设置了 $BN_USER_DIRECTORY 则在该目录）。`,
					);
				}
				return result === "ok" ? runtime : undefined;
			},
			tried =>
				new DisasmUnavailableError(
					`Binary Ninja 不可用：没有 Python 解释器能从 ${pythonDir} 导入 binaryninja（已尝试：${tried}）。请将 binja.python 设为该 Binary Ninja 版本支持的 Python 3 解释器。`,
				),
		),
	);
}

/**
 * Worker environment for an interpreter whose own environment is `candidateEnv`.
 *
 * `BN_LICENSE` holds the full licence text and this environment is persisted in daemon state,
 * so it is never carried over, whichever environment it shows up in; the worker takes its
 * licence from `license.dat` in the user folder. `BN_USER_DIRECTORY` relocates that folder and
 * is copied from `parentEnv`.
 */
export function buildBinjaEnv(
	candidateEnv: Record<string, string | undefined>,
	pythonDir: string,
	parentEnv: Record<string, string | undefined> = $env,
): Record<string, string> {
	const env: Record<string, string> = {};
	for (const key in candidateEnv) {
		const value = candidateEnv[key];
		if (typeof value === "string" && key.toUpperCase() !== "BN_LICENSE") env[key] = value;
	}
	env.PYTHONUNBUFFERED = "1";
	env.PYTHONIOENCODING = "utf-8";
	env.PYTHONPATH = env.PYTHONPATH ? `${pythonDir}${path.delimiter}${env.PYTHONPATH}` : pythonDir;
	env.BN_DISABLE_USER_PLUGINS = "1";
	env.BN_DISABLE_REPOSITORY_PLUGINS = "1";
	const userDir = parentEnv.BN_USER_DIRECTORY;
	if (userDir) env.BN_USER_DIRECTORY = userDir;
	return env;
}

/** Whether the interpreter and environment of `runtime` start Binary Ninja headless. */
export async function probeBinjaRuntime(
	runtime: WorkerRuntime,
	timeoutMs = BINJA_PROBE_TIMEOUT_MS,
): Promise<BinjaProbeResult> {
	try {
		const probe = Bun.spawn([runtime.pythonPath, "-c", BINJA_PROBE], {
			env: runtime.env,
			stdin: "ignore",
			stdout: "ignore",
			stderr: "pipe",
			timeout: timeoutMs,
			killSignal: "SIGKILL",
		});
		const [exitCode, stderr] = await Promise.all([
			probe.exited,
			new Response(probe.stderr as ReadableStream<Uint8Array>).text(),
		]);
		if (exitCode === 0) return "ok";
		logger.debug("Binary Ninja python probe rejected", { pythonPath: runtime.pythonPath, exitCode, stderr });
		return stderr.includes(LICENSE_REFUSAL) ? "license" : "unusable";
	} catch (error) {
		logger.debug("Binary Ninja python probe failed", { pythonPath: runtime.pythonPath, error });
		return "unusable";
	}
}
