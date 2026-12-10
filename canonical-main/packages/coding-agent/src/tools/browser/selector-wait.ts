import { ToolError } from "../tool-errors";
import { untilAborted } from "@oh-my-pi/pi-utils";
import type { ElementHandle } from "puppeteer-core";
import { isNavigatedContextError } from "./navigation";
import { untilAbortedOrReleased } from "./op-timeouts";

/**
 * Hint appended to a selector op's fail-fast timeout, given the selector's current
 * match count: a missing element (consent wall, wrong page) reads differently from
 * a present-but-unactionable one. Shared by the Chromium and WebKit/Tern backends.
 */
export function formatSelectorMatchHint(count: number): string {
	return count === 0
		? "；选择器当前未匹配任何元素——运行 tab.observe() 或 tab.ariaSnapshot() 以检查页面"
		: `；选择器当前匹配 ${count} 个元素，但该操作始终无法完成 — 元素可能被隐藏或遮挡（试试 tab.scrollIntoView() 或更具体的选择器）`;
}

export interface SelectorWaitOptions {
	timeout?: number;
	state?: "attached" | "detached" | "visible" | "hidden";
	visible?: boolean;
	hidden?: boolean;
}

const FORMS =
	'waitForSelector() 接受 { timeout?: 非负数（0/Infinity 表示用运行预算）, state?: "attached" | "detached" | "visible" | "hidden", visible?: boolean, hidden?: boolean }';

/** Validate before starting a wait; never silently discard a misspelled option. */
export function selectorWaitOptions(options: unknown): SelectorWaitOptions {
	if (options === undefined) return {};
	if (!options || typeof options !== "object" || Array.isArray(options)) throw new ToolError(FORMS);
	const unknown = Object.keys(options).filter(key => !["timeout", "state", "visible", "hidden"].includes(key));
	if (unknown.length) throw new ToolError(`waitForSelector()：未知选项：${unknown.join(", ")}。${FORMS}`);
	const opts = options as SelectorWaitOptions;
	if (
		(opts.timeout !== undefined &&
			(typeof opts.timeout !== "number" || Number.isNaN(opts.timeout) || opts.timeout < 0)) ||
		(opts.state !== undefined && !["attached", "detached", "visible", "hidden"].includes(opts.state)) ||
		(opts.visible !== undefined && typeof opts.visible !== "boolean") ||
		(opts.hidden !== undefined && typeof opts.hidden !== "boolean")
	)
		throw new ToolError(FORMS);
	if (opts.visible && opts.hidden) {
		throw new ToolError(`waitForSelector()：visible 与 hidden 不能同时为 true。${FORMS}`);
	}
	if (opts.state !== undefined) {
		const visible = opts.state === "visible";
		const hidden = opts.state === "hidden";
		if (
			(opts.visible !== undefined && opts.visible !== visible) ||
			(opts.hidden !== undefined && opts.hidden !== hidden)
		) {
			throw new ToolError(`waitForSelector()：state 与 visible/hidden 冲突。${FORMS}`);
		}
		return { timeout: opts.timeout, state: opts.state, visible, hidden };
	}
	return opts;
}

/** Puppeteer's hidden wait also accepts a present invisible node; detached must require absence. */
export async function waitForDetached(query: () => Promise<ElementHandle | null>, signal: AbortSignal): Promise<null> {
	await waitForSelectorHandle(query, { state: "detached" }, signal);
	return null;
}

/** Poll a live ref with Puppeteer's own visibility checks, in its owning tab or frame realm. */
export async function waitForSelectorHandle(
	query: () => Promise<ElementHandle | null>,
	options: SelectorWaitOptions,
	signal: AbortSignal,
): Promise<ElementHandle | null> {
	while (true) {
		try {
			const handle = await untilAbortedOrReleased(signal, query(), async late => late?.dispose());
			if (!handle && (options.hidden || options.state === "detached")) return null;
			if (handle) {
				let keep = false;
				try {
					keep =
						options.state !== "detached" &&
						((!options.visible && !options.hidden) ||
							(await untilAborted(signal, () => (options.hidden ? handle.isHidden() : handle.isVisible()))));
					if (keep) return handle;
				} finally {
					if (!keep) await handle.dispose();
				}
			}
		} catch (error) {
			if (signal.aborted || !isNavigatedContextError(error)) throw error;
		}
		await untilAborted(signal, () => Bun.sleep(100));
	}
}
