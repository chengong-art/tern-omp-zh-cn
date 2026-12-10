import * as path from "node:path";
import type { MultiplexerId } from "@oh-my-pi/pi-tui/driver/mux/detect";
import { terminalLaunchCapabilities } from "./providers";
import { launchError } from "./shared";
import {
	type PlacementCapabilities,
	TerminalLaunchError,
	type TerminalLaunchMultiplexer,
	type TerminalLaunchRequest,
} from "./types";

const terminalControlBytes = /[\u0000-\u001f\u007f-\u009f]/u;

/** Validate untyped extension/JavaScript requests against the same map that defines the TS request union. */
export function validateRequest(value: unknown): asserts value is TerminalLaunchRequest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new TypeError("终端启动请求必须是对象。");
	}
	const request = value as Record<string, unknown>;
	const multiplexer = request.multiplexer;
	const placement = request.placement;
	if (typeof multiplexer !== "string" || !Object.hasOwn(terminalLaunchCapabilities, multiplexer)) {
		throw new TypeError("无法识别所请求的终端复用器。");
	}
	if (placement !== "pane" && placement !== "window") {
		throw new TypeError("不支持所请求的终端放置方式。");
	}

	const provider = terminalLaunchCapabilities[multiplexer as MultiplexerId];
	if (!provider.supported) {
		throw new TerminalLaunchError(provider.reason, multiplexer as MultiplexerId, placement, "capability");
	}
	const capabilities = provider[placement] as PlacementCapabilities | undefined;
	if (!capabilities) {
		throw new TerminalLaunchError(
			`${multiplexer} 不支持 ${placement} 启动的请求方向。`,
			multiplexer as MultiplexerId,
			placement,
			"capability",
		);
	}
	const launch = {
		multiplexer: multiplexer as TerminalLaunchMultiplexer,
		placement: placement as "pane" | "window",
	};
	const fail = (operation: string, message: string): never => {
		throw launchError(launch, operation, message);
	};

	const command = request.command;
	if (!Array.isArray(command)) {
		fail("validate", "终端启动需要非空命令。");
	}
	const commandArguments = command as unknown[];
	if (commandArguments.length === 0) {
		fail("validate", "终端启动需要非空命令。");
	}
	if (commandArguments.some(argument => typeof argument !== "string" || argument.includes("\0"))) {
		fail("validate", "终端启动命令包含无效参数。");
	}
	if (
		capabilities.shellGrammar === "posix" &&
		commandArguments.some(argument => typeof argument === "string" && terminalControlBytes.test(argument))
	) {
		fail("command", "shell 输入的命令参数不能包含终端控制字节。");
	}
	const cwd = request.cwd;
	if (typeof cwd !== "string" || cwd.length === 0 || cwd.includes("\0")) {
		fail("validate", "终端启动需要有效的工作目录。");
	}
	// Backends pass cwd to the CLI and also run the CLI there; a relative path would resolve twice.
	if (!path.isAbsolute(cwd as string)) {
		fail("validate", "终端启动工作目录必须是绝对路径。");
	}
	if (capabilities.cwdShellInput && typeof cwd === "string" && terminalControlBytes.test(cwd)) {
		fail("cwd", "shell 输入的启动工作目录不能包含终端控制字节。");
	}

	for (const option of ["target", "name", "label"] as const) {
		const optionValue = request[option];
		if (
			optionValue !== undefined &&
			(typeof optionValue !== "string" || optionValue.length === 0 || optionValue.includes("\0"))
		) {
			fail(option, `终端启动 ${option} 无效。`);
		}
	}
	if (capabilities.target === false && request.target !== undefined) {
		fail("target", `${multiplexer} ${placement} 创建不接受 target。`);
	}
	if (request.execution !== undefined && !capabilities.execution?.includes(request.execution as string)) {
		fail("options", `The requested execution mode is not supported by ${multiplexer}.`);
	}
	if (request.direction !== undefined && !capabilities.direction?.includes(request.direction as string)) {
		fail("options", `The requested direction is not supported by ${multiplexer} 不支持 ${placement} 启动的请求方向。`);
	}
	if (request.floating !== undefined && capabilities.floating !== true) {
		fail("options", `${multiplexer} 不支持浮动窗格。`);
	}
	if (request.floating !== undefined && typeof request.floating !== "boolean") {
		fail("options", "终端启动的 floating 选项必须是布尔值。");
	}
	if (
		capabilities.floatingDirectionExclusive === true &&
		request.floating === true &&
		request.direction !== undefined
	) {
		fail("options", "zellij 浮动窗格不支持分屏方向。");
	}
	if (request.focus !== undefined && (capabilities.focus !== true || typeof request.focus !== "boolean")) {
		fail("options", `${multiplexer} 不支持所请求的 focus 选项。`);
	}
	for (const option of ["name", "label"] as const) {
		if (request[option] !== undefined && capabilities[option] !== true) {
			fail("options", `${multiplexer} ${placement} 创建不支持 ${option}。`);
		}
	}
	if (capabilities.shellGrammar === "posix") {
		if (request.shellGrammar !== "posix") {
			fail(
				"shell-grammar",
				`${multiplexer} shell 输入启动要求 shellGrammar: "posix" 以确认目标 shell 语法。`,
			);
		}
	} else if (request.shellGrammar !== undefined) {
		fail("shell-grammar", `${multiplexer} 启动不使用 shell 语法断言。`);
	}
}
