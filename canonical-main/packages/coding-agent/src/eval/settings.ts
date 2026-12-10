/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";
import type { Settings } from "../config/settings";
import type { EnvPassthrough } from "./py/runtime";

// Eval (per-backend toggles; add more as new backends ship, e.g. eval.ts)
export const cfgEvalPy = register({
	id: "eval.py",
	type: "boolean",
	default: true,
	env: "PI_PY",
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Python Eval Backend",
		description: "允许 eval 工具把 Python 单元格派发到 IPython kernel",
	},
});

export const cfgEvalJs = register({
	id: "eval.js",
	type: "boolean",
	default: true,
	env: "PI_JS",
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "JavaScript Eval Backend",
		description: "允许 eval 工具把 JavaScript 单元格派发到进程内运行时",
	},
});

export const cfgEvalAutoProvision = register({
	id: "eval.autoProvision",
	type: "boolean",
	default: true,
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Eval Environment Provisioning",
		description: "首次安装时自动创建受管的 JavaScript eval 包环境",
	},
});

export const cfgEvalToolsEnabled = register({
	id: "eval.tools.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Eval-Defined Tools",
		description:
			"允许 eval 单元格定义工具（Python 的 @tool、JS 的 tool(fn)），供 task、agent() 与 workpool() 子代理调用",
	},
});

export const cfgEvalWorkpoolFreshAgents = register({
	id: "eval.workpool.freshAgents",
	type: "boolean",
	default: false,
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Fresh Workpool Agents",
		description: "为每个 workpool 条目新建子代理，而非复用 worker 或合并排队条目",
	},
});

const EMPTY_STRING_ARRAY: string[] = [];

/** Extra variable names Python kernels (and Python-hosted tool runtimes) inherit; provider API keys stay blocked. */
export const cfgEvalEnvPassthroughNames = register({
	id: "eval.envPassthrough.names",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

/** Extra variable-name prefixes Python kernels inherit; blank prefixes are ignored. */
export const cfgEvalEnvPassthroughPrefixes = register({
	id: "eval.envPassthrough.prefixes",
	type: "array",
	default: EMPTY_STRING_ARRAY,
});

/** User-configured env passthrough for `filterEnv`. */
export function evalEnvPassthrough(settings: Settings): EnvPassthrough {
	return {
		names: cfgEvalEnvPassthroughNames.get(settings),
		prefixes: cfgEvalEnvPassthroughPrefixes.get(settings),
	};
}

// Runtime knobs (consumed by eval backends and the /python slash command)
export const cfgPythonKernelMode = register({
	id: "python.kernelMode",
	type: "enum",
	values: ["session", "per-call"] as const,
	default: "session",
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Python Kernel Mode",
		description: "跨 eval 调用保持 IPython kernel 存活，或每次全新启动",
	},
});

export const cfgPythonInterpreter = register({
	id: "python.interpreter",
	type: "string",
	default: "",
	ui: {
		tab: "shell",
		group: "Eval & Runtimes",
		label: "Python Interpreter",
		description:
			"可选的 Python 可执行文件精确路径。设置后跳过自动 Python 运行时探测。",
	},
});
