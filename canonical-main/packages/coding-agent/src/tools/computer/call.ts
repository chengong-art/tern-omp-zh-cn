import { renderCallChain } from "../run-code";
import { ToolError } from "../tool-errors";

/** One allowlisted method invocation in a computer call chain. */
export interface ComputerCallStep {
	method: string;
	args: unknown[];
}

/** Approval tier a direct computer helper needs: inspection reads, input and mutation execute. */
export type ComputerCallPolicy = "read" | "exec";

type MethodPolicies = Readonly<Record<string, ComputerCallPolicy>>;

/** Pointer and keyboard input every screen target (desktop, display, window) takes. */
const INPUT_METHODS: MethodPolicies = {
	click: "exec",
	doubleClick: "exec",
	move: "exec",
	drag: "exec",
	scroll: "exec",
	type: "exec",
	press: "exec",
};

/** Helpers callable on the `desktop` root; `window` and `ref` also anchor one-hop handle chains. */
export const DESKTOP_METHODS: MethodPolicies = {
	capabilities: "read",
	displays: "read",
	display: "read",
	"apps.list": "read",
	"apps.open": "exec",
	"control.acquire": "exec",
	"control.release": "exec",
	"control.state": "read",
	holdKeys: "exec",
	holdMouse: "exec",
	windows: "read",
	window: "read",
	focusedWindow: "read",
	screenshot: "read",
	zoom: "read",
	...INPUT_METHODS,
	elementAt: "read",
	focusedElement: "read",
	ref: "read",
	"clipboard.read": "read",
	"clipboard.write": "exec",
};

/** Display handles expose only capture and input, never window-specific AX or activation. */
export const DISPLAY_METHODS: MethodPolicies = {
	screenshot: "read",
	zoom: "read",
	...INPUT_METHODS,
	holdKeys: "exec",
	holdMouse: "exec",
};

/** Helpers callable on a window handle resolved through `desktop.window(id)`. */
export const WINDOW_METHODS: MethodPolicies = {
	observe: "read",
	// Reading a macOS menu makes its window key first.
	"menu.items": "exec",
	"menu.select": "exec",
	bringToCurrentSpace: "exec",
	holdKeys: "exec",
	holdMouse: "exec",
	screenshot: "read",
	zoom: "read",
	...INPUT_METHODS,
	raise: "exec",
	ax: "read",
	find: "read",
	ref: "read",
};

/** Helpers callable on an AX element handle resolved through `desktop.ref(ref)`. */
export const ELEMENT_METHODS: MethodPolicies = {
	value: "read",
	setValue: "exec",
	selectText: "exec",
	bounds: "read",
	attributes: "read",
	actions: "read",
	perform: "exec",
	press: "exec",
	type: "exec",
	click: "exec",
	doubleClick: "exec",
	focus: "exec",
	parent: "read",
	children: "read",
};

/** Root methods whose result accepts one chained handle call, mapped to the handle's method table. */
const HANDLE_ROOTS: Readonly<Record<string, { label: string; methods: MethodPolicies }>> = {
	window: { label: "window", methods: WINDOW_METHODS },
	display: { label: "display", methods: DISPLAY_METHODS },
	ref: { label: "element", methods: ELEMENT_METHODS },
};

function describe(methods: MethodPolicies): string {
	return Object.keys(methods).join(", ");
}

function validateChain(chain: readonly ComputerCallStep[]): void {
	if (chain.length === 0) {
		throw new ToolError("Action 'call' 需要非空 'chain'。");
	}
	if (chain.length > 2) {
		throw new ToolError("调用链最多支持一跳句柄；更长序列用 computer.run(fn)。");
	}
	const root = chain[0]!;
	if (!Object.hasOwn(DESKTOP_METHODS, root.method)) {
		throw new ToolError(
			`未知的 desktop 方法 "${root.method}"。desktop 辅助方法支持：${describe(DESKTOP_METHODS)}。`,
		);
	}
	if (chain.length === 1) return;
	const handle = Object.hasOwn(HANDLE_ROOTS, root.method) ? HANDLE_ROOTS[root.method] : undefined;
	if (!handle) {
		throw new ToolError(
			`只有 desktop.window(id)/desktop.display(id)/desktop.ref(ref) 的结果支持链式调用；收到的是 desktop.${root.method}()。`,
		);
	}
	const step = chain[1]!;
	if (!Object.hasOwn(handle.methods, step.method)) {
		throw new ToolError(
			`未知 ${handle.label} 方法 "${step.method}". ${handle.label[0]!.toUpperCase()}${handle.label.slice(1)} 句柄支持：${describe(handle.methods)}。`,
		);
	}
}

/** Whether every step of a direct computer call is inspection-only, so the run needs read approval. */
export function isReadOnlyComputerCall(chain: readonly ComputerCallStep[]): boolean {
	validateChain(chain);
	const root = chain[0]!;
	if (chain.length === 1) return DESKTOP_METHODS[root.method] === "read";
	return HANDLE_ROOTS[root.method]!.methods[chain[1]!.method] === "read";
}

/** Render an allowlisted desktop helper or handle call for the persistent computer runtime. */
export function renderComputerCall(chain: readonly ComputerCallStep[]): string {
	validateChain(chain);
	const root = chain[0]!;
	if (chain.length === 1) return `return await desktop.${renderCallChain([root])};`;
	// `desktop.ref(id)` returns a thenable handle whose element methods check their arguments before the lookup.
	if (root.method === "ref") return `return await desktop.${renderCallChain(chain)};`;
	const step = chain[1]!;
	const id = root.args[0];
	if (
		root.method === "window" &&
		root.args.length === 1 &&
		(typeof id === "string" || typeof id === "number") &&
		["ax", "find", "menu.items", "menu.select"].includes(step.method)
	) {
		// A retained handle's id is already exact. Native resolves it for this operation;
		// rediscovering it through the visible list loses minimized windows.
		return `return await desktop.${renderCallChain([{ method: "windowAccess", args: [String(id)] }, step])};`;
	}
	return `return await (await desktop.${renderCallChain([root])}).${renderCallChain([chain[1]!])};`;
}
