import * as fs from "node:fs";
import * as path from "node:path";
import { getAgentCacheDir, isEnoent, ptree, withFileLock, writeRuntimeManifest } from "@oh-my-pi/pi-utils";
import { ToolError } from "../../tools/tool-errors";
import { trackDownload } from "../../downloads/activity";
import { resolveExecutablePath } from "../../subprocess/worker-client";
import { normalizePackageRequirements } from "../package-requirements";

/** Filesystem target used for explicit JavaScript eval dependencies. */
export type JsPackageEnvironmentMode = "managed" | "project";

/** Resolved package-manager target and runtime module fallback. */
export interface JsPackageEnvironment {
	mode: JsPackageEnvironmentMode;
	/** Directory owning package.json, bun.lock, and node_modules. */
	root: string;
	/** Fallback module-resolution root consulted after the importing file's own project. */
	packageRoot?: string;
	description: string;
}

/** Inputs for one host-side Bun dependency reconciliation. */
export interface InstallJsPackagesOptions {
	cwd: string;
	packages: readonly string[];
	environment?: JsPackageEnvironmentMode;
	autoProvision: boolean;
	signal?: AbortSignal;
}

/** Selected environment plus an optional model-visible reconciliation notice. */
export interface JsPackageInstallResult {
	environment: JsPackageEnvironment;
	summary?: string;
}

const DEPENDENCY_SUMMARY_LIMIT = 32;
const LOCK_ATTEMPTS = 6_000;
const LOCK_RETRY_MS = 100;

function projectRoot(cwd: string): string {
	try {
		return fs.realpathSync(cwd);
	} catch {
		return path.resolve(cwd);
	}
}

function projectLockPath(cwd: string): string {
	const projectKey = Bun.hash(path.resolve(cwd)).toString(16).padStart(16, "0");
	return path.join(getAgentCacheDir(), "eval-js", "project-locks", projectKey);
}

/** Resolve the shared project package root without creating files. */
export function resolveJsPackageEnvironment(
	cwd: string,
	mode: JsPackageEnvironmentMode = "managed",
): JsPackageEnvironment {
	const project = projectRoot(cwd);
	if (mode === "project") {
		return { mode, root: project, packageRoot: project, description: `项目环境 ${project}` };
	}
	const key = Bun.hash(project).toString(16).padStart(16, "0");
	const root = path.join(getAgentCacheDir(), "eval-js", "environments", key);
	return { mode, root, packageRoot: root, description: `OMP 托管环境 ${root}` };
}

async function ensureManagedManifest(
	environment: JsPackageEnvironment,
	autoProvision: boolean,
	signal: AbortSignal | undefined,
): Promise<void> {
	const manifest = path.join(environment.root, "package.json");
	try {
		await fs.promises.access(manifest);
		return;
	} catch (error) {
		if (!isEnoent(error)) throw error;
	}
	if (!autoProvision) {
		throw new ToolError(
			`The ${environment.description} 尚未供给且 eval.autoProvision 已禁用。` +
				"请启用 eval.autoProvision 或显式选择 %environment project。" +
				"已保留的 JS worker 未变动。",
		);
	}
	signal?.throwIfAborted();
	await writeRuntimeManifest(environment.root, { dependencies: {} });
}

async function currentDependencies(root: string): Promise<string> {
	try {
		const manifest: unknown = await Bun.file(path.join(root, "package.json")).json();
		if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return "none recorded";
		const dependencies = Reflect.get(manifest, "dependencies");
		if (!dependencies || typeof dependencies !== "object" || Array.isArray(dependencies)) return "none recorded";
		const names: string[] = [];
		for (const name in dependencies) {
			if (typeof Reflect.get(dependencies, name) === "string") names.push(name);
		}
		names.sort((left, right) => left.localeCompare(right));
		if (names.length === 0) return "none recorded";
		const visible = names.slice(0, DEPENDENCY_SUMMARY_LIMIT).join(", ");
		const omitted = names.length - DEPENDENCY_SUMMARY_LIMIT;
		return omitted > 0 ? `${visible} (+${omitted} more)` : visible;
	} catch {
		return "不可用（无法读取 package.json）";
	}
}

function installFailure(
	environment: JsPackageEnvironment,
	stdout: string,
	stderr: string,
	exitCode: number | null,
): ToolError {
	const exactOutput = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join("\n");
	const detail = exactOutput || "Bun 未产生诊断输出。";
	return new ToolError(
		`Bun 无法更新 ${environment.description}（退出码 ${exitCode ?? "unknown"}）. ` +
			"已保留的 JS worker 未重启。" +
			"eval 安装已禁用生命周期脚本；需要 postinstall/原生构建的包须在 eval 之外显式准备。\n" +
			detail,
	);
}

/**
 * Reconcile explicit JavaScript requirements in a host-owned package
 * environment. This never touches the persistent eval worker, so an install
 * failure or cancellation cannot discard its namespace; the executor restarts
 * a retained worker only after a successful install.
 */
export async function installJsPackages(options: InstallJsPackagesOptions): Promise<JsPackageInstallResult> {
	const mode = options.environment ?? "managed";
	const environment = resolveJsPackageEnvironment(options.cwd, mode);
	const packages = normalizePackageRequirements(options.packages);
	if (packages.length === 0) return { environment };

	const lockPath = mode === "managed" ? `${environment.root}.install` : projectLockPath(environment.root);
	options.signal?.throwIfAborted();
	await fs.promises.mkdir(path.dirname(lockPath), { recursive: true });
	return await withFileLock(
		lockPath,
		async () => {
			options.signal?.throwIfAborted();
			if (mode === "managed") await ensureManagedManifest(environment, options.autoProvision, options.signal);
			const tracker = trackDownload("npm packages", { detail: packages.join(" ") });
			const result = await ptree
				.exec([resolveExecutablePath(), "add", "--cwd", environment.root, "--ignore-scripts", ...packages], {
					// In a compiled distribution the resolved executable is omp.
					// BUN_BE_BUN re-enters Bun's real package-manager
					// CLI instead of recursively dispatching omp's command parser.
					env: { ...Bun.env, BUN_BE_BUN: "1" },
					signal: options.signal,
					allowNonZero: true,
					stderr: "full",
				})
				.catch((error: unknown) => {
					tracker.fail(error);
					throw error;
				});
			if (!result.ok) {
				// Bun's own `error: …` line names the failing package; the thrown error carries the full log.
				const bunError = result.stderr.split("\n").findLast(line => line.startsWith("error:"));
				tracker.fail(
					bunError?.slice("error:".length).trim() || `bun add exited ${result.exitCode ?? "abnormally"}`,
				);
				throw installFailure(environment, result.stdout, result.stderr, result.exitCode);
			}
			tracker.done();
			options.signal?.throwIfAborted();
			const dependencies = await currentDependencies(environment.root);
			options.signal?.throwIfAborted();
			return {
				environment,
				summary: `[installed into ${environment.description}; deps: ${dependencies}; lifecycle scripts skipped]`,
			};
		},
		{ signal: options.signal, retries: LOCK_ATTEMPTS, retryDelayMs: LOCK_RETRY_MS },
	);
}
