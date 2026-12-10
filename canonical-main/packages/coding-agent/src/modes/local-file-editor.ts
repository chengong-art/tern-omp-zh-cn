import * as fs from "node:fs/promises";
import { disambiguateDisplayLabels, shortenPath } from "../utils/render-utils";
import { replaceTabs } from "../utils/text-width";
import { errorMessage, formatBytes, sanitizeText } from "@oh-my-pi/pi-utils";
import { InternalUrlRouter, type LocalFileEntry, type LocalProtocolOptions, listLocalFiles } from "../internal-urls";
import { getEditorCommand, openEditorOnPath } from "../utils/external-editor";
import { sessionLocalProtocolOptions } from "../internal-urls/context";
import type { InteractiveModeContext } from "./types";

const PICKER_TITLE = "在外部编辑器中打开 local:// 文件";

/** Error text safe for the UI: strips ANSI/C0 bytes and tabs, shortens home paths. */
function showErrorMessage(error: unknown): string {
	return shortenPath(replaceTabs(sanitizeText(errorMessage(error))));
}

/** Encode a filesystem name as `local://` path segments. `/` stays a separator; `%`, `#`, `?` are encoded once. */
export function encodeLocalPath(name: string): string {
	return name
		.split("/")
		.map(segment => encodeURIComponent(segment))
		.join("/");
}

async function locateAndValidateTarget(
	url: string,
	displayUrl: string,
	options: LocalProtocolOptions,
): Promise<{ url: string; path: string }> {
	// Non-creating locate: realpath + root containment, so traversal and escaping symlinks throw.
	const located = await InternalUrlRouter.instance().locate(url, { localProtocolOptions: options });
	if (located === null) throw new Error(`未找到本地文件：${displayUrl}`);
	const stat = await fs.stat(located);
	if (stat.isDirectory()) throw new Error(`${displayUrl} 是一个目录；请指定其中的文件。`);
	if (!stat.isFile()) throw new Error(`${displayUrl} 不是常规文件。`);
	return { url: displayUrl, path: located };
}

/** Resolve a user-typed local file target to its on-disk real path. Throws user-facing Errors. */
export async function resolveLocalEditorTarget(
	target: string,
	options: LocalProtocolOptions,
): Promise<{ url: string; path: string }> {
	const trimmed = target.trim();
	if (!trimmed) throw new Error("请输入 local:// 文件名。");
	// Only `local://` / `local:/` are explicit URLs: an opaque `local:` prefix can be a
	// literal POSIX filename (`local:notes.md`) and must be encoded like any other name.
	// A bare filesystem name (what the completer inserts) must be encoded or `%` / `#` / `?`
	// never reach `locate()`; an explicit URL passes through so `local://100%25.md` is not
	// encoded again.
	const explicitUrl = /^local:\//i.test(trimmed);
	const displayUrl = explicitUrl ? trimmed : `local://${trimmed}`;
	const url = explicitUrl ? trimmed : `local://${encodeLocalPath(trimmed)}`;
	return locateAndValidateTarget(url, displayUrl, options);
}

/** Revalidate an already-selected local file entry: realpath + root containment, keeping exact name without trimming. */
export async function revalidateLocalEditorEntry(
	entry: LocalFileEntry,
	options: LocalProtocolOptions,
): Promise<{ url: string; path: string }> {
	const url = `local://${encodeLocalPath(entry.name)}`;
	return locateAndValidateTarget(url, entry.url, options);
}

async function pickLocalFile(
	ctx: InteractiveModeContext,
	options: LocalProtocolOptions,
): Promise<LocalFileEntry | undefined> {
	let files: LocalFileEntry[];
	try {
		files = await listLocalFiles(options);
	} catch (error) {
		ctx.showError(`列出 local:// 文件失败：${showErrorMessage(error)}`);
		return undefined;
	}
	if (files.length === 0) {
		ctx.showStatus("本会话还没有 local:// 文件。");
		return undefined;
	}
	// Sanitize labels so filenames with ANSI/C0 escapes or tabs cannot corrupt the picker,
	// while mapping the user's choice back by index to the exact file entry.
	const displayLabels = disambiguateDisplayLabels(
		files.map(file => replaceTabs(sanitizeText(file.url))),
		[],
	);
	const choice = await ctx.showHookSelector(
		PICKER_TITLE,
		files.map((file, i) => ({ label: displayLabels[i]!, description: formatBytes(file.size) })),
		undefined,
		{ kind: "user" },
	);
	if (!choice) return undefined;
	const chosenIndex = displayLabels.indexOf(choice);
	return chosenIndex >= 0 ? files[chosenIndex] : undefined;
}

/** `/local [target]` and the `app.local.open` key: picker when target is blank, else open target directly. */
export async function openLocalFileInEditor(ctx: InteractiveModeContext, target?: string): Promise<void> {
	if (ctx.collabGuest) {
		ctx.showStatus("/local is host-only during a collab session");
		return;
	}
	const editorCmd = getEditorCommand();
	if (!editorCmd) {
		ctx.showWarning("未配置编辑器。请设置 $VISUAL 或 $EDITOR 环境变量。");
		return;
	}
	const options = sessionLocalProtocolOptions(ctx.sessionManager);
	let chosen: { url: string; path: string } | undefined;
	if (target?.trim()) {
		try {
			chosen = await resolveLocalEditorTarget(target, options);
		} catch (error) {
			ctx.showError(showErrorMessage(error));
			return;
		}
	} else {
		const picked = await pickLocalFile(ctx, options);
		if (!picked) return;
		try {
			// The listing is stale once the picker returns. Re-resolve the filesystem name
			// (not the display URL, which would decode `%` twice) so a symlink swapped in
			// while the picker was open cannot escape the local root.
			chosen = await revalidateLocalEditorEntry(picked, options);
		} catch (error) {
			ctx.showError(showErrorMessage(error));
			return;
		}
	}

	let exitCode: number;
	try {
		exitCode = await ctx.suspend(() => openEditorOnPath(editorCmd, chosen.path));
	} catch (error) {
		ctx.showWarning(`打开外部编辑器失败：${showErrorMessage(error)}`);
		return;
	}

	if (exitCode !== 0) {
		ctx.showWarning(`编辑器以代码 ${exitCode} 退出；${sanitizeText(chosen.url)} 保留其已保存的内容。`);
		return;
	}
	ctx.showStatus(`已在编辑器中关闭 ${sanitizeText(chosen.url)}。`);
}
