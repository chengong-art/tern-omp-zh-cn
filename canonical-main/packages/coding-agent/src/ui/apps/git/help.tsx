/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * The git app's keyboard-shortcuts sheet (`?`): one `section` per group with
 * a two-column hotkeys `table` (key cells carry the `key` span token so a Tern
 * terminal draws keycaps), then a `Close esc` action. The terminal draws it
 * as a titled list of `keys  description` rows (`omp.app.git.help` look).
 */
import type { Accessor, JSXNode, KeyEvent } from "@oh-my-pi/pi-tui";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import "../../styles/apps/git/help";
import "../../styles/overlays/bare-sheet";
import { ActionButton } from "../../overlays/panels/common";
import { formatKeyHint } from "../../keys/hints";
import type { SheetAttributes } from "../../overlays/sheet";

/** One shortcut: its keys (`alt+down`) and what it does. */
export interface GitShortcut {
	readonly keys: readonly string[];
	readonly label: string;
}

/** A titled group of shortcuts. */
export interface GitShortcutGroup {
	readonly title: string;
	readonly rows: readonly GitShortcut[];
}

/** Every shortcut of the git app, grouped as the sheet lists them. */
export const GIT_SHORTCUTS: readonly GitShortcutGroup[] = [
	{
		title: "Move",
		rows: [
			{ keys: ["up", "down"], label: "移动选中项" },
			{ keys: ["left", "right"], label: "折叠或展开文件夹或分区" },
			{ keys: ["enter"], label: "在差异视图中打开文件" },
			{ keys: ["tab"], label: "在差异视图和变更列表之间切换" },
			{ keys: ["]", "["], label: "Next or previous file" },
			{ keys: ["alt+down", "alt+up"], label: "Next or previous change" },
			{ keys: ["g", "shift+g"], label: "First or last row" },
		],
	},
	{
		title: "Stage",
		rows: [
			{ keys: ["space"], label: "暂存或取消暂存该行" },
			{ keys: ["s", "u"], label: "暂存或取消暂存（diff 中的 hunk 或所选行）" },
			{ keys: ["shift+up", "shift+down"], label: "Select lines in the diff" },
			{ keys: ["x"], label: "丢弃 hunk 或所选行（按两次）" },
			{ keys: ["delete"], label: "丢弃文件或文件夹（按两次）" },
		],
	},
	{
		title: "View",
		rows: [
			{ keys: ["v"], label: "循环 diff 视图" },
			{ keys: ["1", "2", "3", "4"], label: "文件、分栏、内联或 hunk 视图" },
			{ keys: ["w"], label: "Wrap long lines" },
			{ keys: ["b"], label: "忽略空白，然后格式化" },
			{ keys: ["t"], label: "Paths or folder tree" },
			{ keys: ["r"], label: "Refresh" },
		],
	},
	{
		title: "Commit",
		rows: [
			{ keys: ["c"], label: "写提交消息（留空则生成）" },
			{ keys: ["escape"], label: "离开该字段" },
			{ keys: ["q"], label: "Quit" },
		],
	},
];

/** Keys that close the sheet. */
const CLOSE_KEYS: Readonly<Record<string, true>> = { "?": true, "shift+/": true, escape: true, q: true };

/** Whether `key` closes the help sheet (`?`, escape, `q`). */
export function closesGitHelp(key: KeyEvent): boolean {
	return key.kind !== "release" && (CLOSE_KEYS[key.id] === true || key.text === "?");
}

/**
 * The sheet's `overlay` attributes: Tern's large titled sheet, or in terminal
 * rows the bare help text over four fifths of the `columns`.
 */
export function gitHelpSheet(native: boolean, columns: Accessor<number>): SheetAttributes {
	return native
		? { anchor: "center", size: "lg", modal: true, role: "omp.overlay.hotkeys", head: "Keyboard shortcuts" }
		: {
				anchor: "center",
				modal: true,
				role: "omp.sheet.bare",
				term: () => ({ width: Math.floor(columns() * 0.8) }),
			};
}

/** Props of {@link GitHelp}. */
export interface GitHelpProps {
	onClose(): void;
}

/** The shortcut's keycaps for the native help table. */
const keySpans = (keys: readonly string[]): TspSpan[] => keys.map(key => ({ s: "key", t: formatKeyHint(key) }));

/** The shortcuts sheet (see the module docs). */
export function GitHelp(props: GitHelpProps): JSXNode {
	return (
		<col
			role="omp.app.git.help"
			gap="lg"
			term={{ groups: GIT_SHORTCUTS }}
			onAction={act => {
				if (act === "close") props.onClose();
			}}
			onKey={key => {
				if (!closesGitHelp(key)) return false;
				props.onClose();
				return true;
			}}
		>
			{GIT_SHORTCUTS.map(group => (
				<section key={group.title} head={group.title} role="omp.hotkeys.group">
					<table
						role="omp.hotkeys.table"
						cols={[
							{ id: "keys", head: "Keys" },
							{ id: "does", head: "Action", grow: 1 },
						]}
						rows={group.rows.map((row, index) => ({
							id: String(index),
							cells: { keys: keySpans(row.keys), does: row.label },
						}))}
					/>
				</section>
			))}
			<row key="actions" role="omp.actions" align="center" gap="sm">
				<spacer grow={1} />
				<ActionButton id="close" label="Close" title="Close  esc" keys={["escape"]} />
			</row>
		</col>
	);
}
