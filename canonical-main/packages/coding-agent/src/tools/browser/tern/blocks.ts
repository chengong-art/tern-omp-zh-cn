/**
 * The browser blocks of a Tern window (Tern's `blocks` op) and how
 * `target` picks the one an open adopts.
 */
import { isRecord } from "@oh-my-pi/pi-utils";
import { ToolError } from "../../tool-errors";
import type { TernSocketClient } from "./wire";

/**
 * One browser block of the window. Terns before block adoption list only the
 * blocks scripts drive and omit `shown`/`driven`: those stay undefined.
 */
export interface TernBlockEntry {
	block: number;
	/** The page's address (`about:blank` while blank). */
	url: string;
	title: string;
	/** The block a PiP floats over; null for a docked block. */
	owner: number | null;
	/** Whether the block is on screen now. */
	shown: boolean | undefined;
	/** Whether scripts drive it. */
	driven: boolean | undefined;
}

/** One block as `browser.targets()` lists it: its `target` (the id) adopts it. */
export interface TernTarget {
	/** The block id, as `target` takes it. */
	target: string;
	title: string;
	url: string;
	/** Whether it is on screen now; omitted by Terns before block adoption. */
	shown?: boolean;
	/** False for a picture-in-picture floating over another block. */
	docked: boolean;
	/** Whether scripts drive it; omitted by Terns before block adoption. */
	driven?: boolean;
	/** The omp tab of this process holding it, if any. */
	tab?: string;
}

/**
 * What to add about Terns before block adoption, which list only the blocks
 * scripts drive (entries without `driven`): certain when an entry lacks it,
 * a possibility when the list is empty.
 */
function oldTernNote(blocks: readonly TernBlockEntry[]): string {
	if (blocks.some(entry => entry.driven === undefined)) {
		return "\n此 Tern 只列出脚本驱动的 block：更新 Tern 以采用用户自己的。";
	}
	if (blocks.length === 0) {
		return "\n如果用户开着 browser block，此 Tern 早于 block 采用：更新 Tern。";
	}
	return "";
}

/** The window's blocks as targets, naming the omp tab (`taken`) holding each. */
export function ternTargets(blocks: readonly TernBlockEntry[], taken: ReadonlyMap<number, string>): TernTarget[] {
	return blocks.map(entry => {
		const target: TernTarget = {
			target: String(entry.block),
			title: entry.title,
			url: entry.url,
			docked: entry.owner === null,
		};
		if (entry.shown !== undefined) target.shown = entry.shown;
		if (entry.driven !== undefined) target.driven = entry.driven;
		const tab = taken.get(entry.block);
		if (tab !== undefined) target.tab = tab;
		return target;
	});
}

/** The `browser.targets()` listing of a Tern window's blocks. */
export function describeTernTargets(blocks: readonly TernBlockEntry[], taken: ReadonlyMap<number, string>): string {
	const update = oldTernNote(blocks);
	if (blocks.length === 0) return `此 Tern 窗口未列出任何浏览器块。${update}`;
	const list = blocks.map(entry => `- ${describeTernBlock(entry, taken.get(entry.block))}`).join("\n");
	return `Tern 浏览器块（用 target 设为某个 id 来采用）：
${list}${update}`;
}

/** The window's browser blocks; malformed entries are skipped. */
export async function listTernBlocks(
	client: TernSocketClient,
	opts: { timeoutMs: number; signal?: AbortSignal },
): Promise<TernBlockEntry[]> {
	const answer = await client.request({ op: "blocks" }, opts);
	if (!isRecord(answer) || !Array.isArray(answer.blocks)) return [];
	const blocks: TernBlockEntry[] = [];
	for (const raw of answer.blocks) {
		if (!isRecord(raw) || typeof raw.block !== "number") continue;
		blocks.push({
			block: raw.block,
			url: typeof raw.url === "string" ? raw.url : "about:blank",
			title: typeof raw.title === "string" ? raw.title : "",
			owner: typeof raw.owner === "number" ? raw.owner : null,
			shown: typeof raw.shown === "boolean" ? raw.shown : undefined,
			driven: typeof raw.driven === "boolean" ? raw.driven : undefined,
		});
	}
	return blocks;
}

/**
 * The block `target` names: the block whose id it is (all digits), else the
 * blocks whose URL or title contain it (case-insensitive). Among several,
 * one on screen wins, then one scripts do not drive (the user's own), then
 * the first listed. Blocks in `taken` (other omp tabs drive them) never match.
 */
export function pickTernBlock(
	blocks: readonly TernBlockEntry[],
	target: string,
	taken: ReadonlyMap<number, string> = new Map(),
): TernBlockEntry | undefined {
	const free = blocks.filter(entry => !taken.has(entry.block));
	const needle = target.trim();
	if (/^\d+$/.test(needle)) {
		const byId = free.find(entry => String(entry.block) === needle);
		if (byId) return byId;
	}
	const lower = needle.toLowerCase();
	const rank = (entry: TernBlockEntry): number => (entry.shown === true ? 2 : 0) + (entry.driven === false ? 1 : 0);
	let best: TernBlockEntry | undefined;
	for (const entry of free) {
		if (!entry.url.toLowerCase().includes(lower) && !entry.title.toLowerCase().includes(lower)) continue;
		if (!best || rank(entry) > rank(best)) best = entry;
	}
	return best;
}

/** One block for the agent: `12 "Title" https://… (docked, on screen)`. */
export function describeTernBlock(entry: TernBlockEntry, takenBy?: string): string {
	const facts = [entry.owner === null ? "docked" : `覆盖块 ${entry.owner} 的画中画`];
	if (entry.shown !== undefined) facts.push(entry.shown ? "on screen" : "不在屏幕上");
	if (takenBy !== undefined) facts.push(`由 omp 标签页 ${JSON.stringify(takenBy)} 驱动`);
	else if (entry.driven === true) facts.push("由脚本驱动");
	return `${entry.block} ${JSON.stringify(entry.title)} ${entry.url} (${facts.join(", ")})`;
}

/** The error of a `target` no block matches, listing the window's browser blocks. */
export function noTernBlockError(
	blocks: readonly TernBlockEntry[],
	target: string,
	taken: ReadonlyMap<number, string> = new Map(),
): ToolError {
	const update = oldTernNote(blocks);
	if (blocks.length === 0) {
		return new ToolError(
			`没有可针对目标 ${JSON.stringify(target)} 采用的 Tern 浏览器块：此 Tern 窗口未列出任何浏览器块。请让用户打开一个，或省略 target 以在此窗格上打开画中画。browser.targets() 会列出你可采用的块。${update}`,
		);
	}
	const list = blocks.map(entry => `- ${describeTernBlock(entry, taken.get(entry.block))}`).join("\n");
	return new ToolError(
		`没有匹配 target ${JSON.stringify(target)}（block id 或 URL/标题子串）的 Tern browser block。此 Tern 窗口的 browser block：
${list}
用其中一个 id 作为 target 重试；采用前 browser.targets() 会列出它们。${update}`,
	);
}
