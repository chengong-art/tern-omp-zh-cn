import { ToolError } from "../tools/tool-errors";
import { InternalUrlRouter } from "../internal-urls";
import { sessionResolveContext } from "../internal-urls/context";
import type { ToolSession } from "../tools";
import { resolveReadPath } from "../tools/path-utils";
import { throwIfAborted } from "../tools/tool-errors";
import { parseCommandArgs } from "../utils/command-args";
import { normalizePackageRequirements } from "./package-requirements";

/** Code-only eval input; standalone percent commands prepare files or dependencies. */
export interface EvalSourceInput {
	language: "py" | "js";
	code: string;
}

/** A cell's source bytes and dependency requirements, resolved before execution. */
export interface PreparedEvalSource {
	code: string;
	filename?: string;
	packages?: string[];
	/** An explicit percent-command selection, committed only after successful execution. */
	environment?: "managed" | "project";
}

/**
 * Resolve standalone percent commands without downloads, execution, or source
 * echo. Python only intercepts `%load` (for internal URL paths); its `%pip`
 * runs through the runner's own magic in the kernel's interpreter.
 */
export async function prepareEvalSource(
	input: EvalSourceInput,
	session: ToolSession,
	signal?: AbortSignal,
): Promise<PreparedEvalSource> {
	throwIfAborted(signal);
	const command = /^%(load|pip|bun|environment)(?:[ \t]+([\s\S]*))?$/.exec(input.code.trim());
	if (!command || (input.language === "py" && command[1] !== "load")) return { code: input.code };
	const rawArgs = command[2] ?? "";
	if (/[\r\n]/.test(rawArgs)) {
		throw new ToolError(
			"%load、%pip、%bun 与 %environment 须作独立单元格使用；后续代码请在另一次 eval 调用中运行。",
		);
	}
	let args: string[];
	try {
		args = parseCommandArgs(rawArgs, { strict: true });
	} catch (error) {
		throw new ToolError(error instanceof Error ? error.message : String(error));
	}
	if (command[1] === "environment") {
		const [environment] = args;
		if (args.length !== 1 || (environment !== "managed" && environment !== "project")) {
			throw new ToolError(
				"用法：%environment managed|project。选择 project 允许修改项目依赖。",
			);
		}
		return { code: "", environment };
	}
	if (command[1] === "pip") throw new ToolError("JavaScript 依赖请用 %bun add。");
	if (command[1] === "bun") {
		if (args[0] !== "add" || args.length < 2) {
			throw new ToolError("用法：%bun add <包需求…>。含空格的需求请加引号。");
		}
		return { code: "", packages: normalizePackageRequirements(args.slice(1)) };
	}
	const [file] = args;
	if (args.length !== 1 || !file) throw new ToolError("用法：%load <脚本路径>。含空格的路径请加引号。");
	let filename: string;
	const router = InternalUrlRouter.instance();
	if (router.canHandle(file)) {
		filename = await router.requireLocal(file, "load", sessionResolveContext(session, { signal }));
	} else {
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file) && !file.startsWith("file://")) {
			throw new ToolError("eval 脚本必须是本地的。远端脚本请先下载检查再执行。");
		}
		filename = await resolveReadPath(file, session.cwd);
	}
	let code: string;
	try {
		code = await Bun.file(filename).text();
	} catch (error) {
		throw new ToolError(`Cannot load eval script ${file}: ${error instanceof Error ? error.message : String(error)}`);
	}
	throwIfAborted(signal);
	return { code, filename };
}
