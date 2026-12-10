import { $env, logger } from "@oh-my-pi/pi-utils";
import { DisasmUnavailableError, type WorkerRuntime } from "../disasm/backend";
import { $ } from "bun";
import { findWorkerRuntime, memoizeWorkerRuntime } from "../disasm/python-runtime";
import { envPassthroughKey, type PythonRuntime } from "../eval/py/runtime";
import type { ToolSession } from "../tools";
import { cfgIdaInstall } from "./install";
import { cfgIdaPython } from "./settings";

const PROBE =
	"import importlib.util as u,sys;sys.exit(0 if u.find_spec('ida_domain') and u.find_spec('idapro') else 3)";

/**
 * Resolve the Python interpreter that can import `ida_domain` and `idapro`, memoized per
 * (`ida.python`, install dir, cwd). Throws {@link DisasmUnavailableError} when no install
 * is found or no interpreter qualifies.
 */
export function resolveIdaRuntime(session: ToolSession): Promise<WorkerRuntime> {
	const installDir = cfgIdaInstall.get(session.settings);
	if (!installDir) {
		return Promise.reject(
			new DisasmUnavailableError(
				"IDA 不可用：未找到带 idalib 的 IDA 安装（ida.installDir、$IDADIR、ida-config.json、标准路径）。",
			),
		);
	}
	const python = cfgIdaPython.get(session.settings)?.trim() || undefined;
	return memoizeWorkerRuntime("ida", [python, installDir, session.cwd, envPassthroughKey(session.settings)], () =>
		findWorkerRuntime(
			python,
			session.cwd,
			session.settings,
			async candidate => ((await probeCandidate(candidate)) ? buildRuntime(candidate, installDir) : undefined),
			tried =>
				new DisasmUnavailableError(
					`IDA 不可用：没有能 import ida_domain 和 idapro 的 Python 解释器（已尝试：${tried}）。请把 ida-domain 装入 IDA 的 idapyswitch 所指的 Python，或设置 ida.python。`,
				),
		),
	);
}

async function probeCandidate(candidate: PythonRuntime): Promise<boolean> {
	try {
		const result = await $`${candidate.pythonPath} -c ${PROBE}`.env(candidate.env).quiet().nothrow();
		return result.exitCode === 0;
	} catch (error) {
		logger.debug("IDA python probe failed", { pythonPath: candidate.pythonPath, error });
		return false;
	}
}

function buildRuntime(candidate: PythonRuntime, installDir: string): WorkerRuntime {
	const env: Record<string, string> = {};
	for (const key in candidate.env) {
		const value = candidate.env[key];
		if (typeof value === "string") env[key] = value;
	}
	Object.assign(env, { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8", IDADIR: installDir });
	if ($env.IDAUSR) env.IDAUSR = $env.IDAUSR;
	return { pythonPath: candidate.pythonPath, env };
}
