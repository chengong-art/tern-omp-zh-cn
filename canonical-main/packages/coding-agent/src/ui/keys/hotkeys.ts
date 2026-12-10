/**
 * The `/hotkeys` reference: the composer's fixed editing keys and every app
 * action with the keys the user's bindings give it, as markdown tables
 * (Navigation, Editing, Other). Unbound actions read `Disabled`.
 */
import type { Keybinding } from "../../config/keybindings/app-keybindings";
import { canonicalKeyId } from "../../config/keybindings/key-id";
import type { KeybindingsManager } from "../../config/keybindings/keybindings";
import { keyHintPlatform } from "@oh-my-pi/pi-tui/theme/keys";
import { formatKeyHint, formatKeyHints } from "./hints";

/** One piece of a shortcut cell: key alternatives (ids like `ctrl+r`; none: unbound), a typed token (`#<number>`), or prose. */
export type HotkeyPart = { readonly keys: readonly string[] } | { readonly token: string } | { readonly text: string };

/** One shortcut: its cell parts and what it does (backticks mark code). */
export interface HotkeyRow {
	readonly keys: readonly HotkeyPart[];
	readonly action: string;
}

/** A titled group of shortcuts. */
export interface HotkeyGroup {
	readonly title: string;
	readonly rows: readonly HotkeyRow[];
}

function cell(part: HotkeyPart): string {
	if ("text" in part) return part.text;
	if ("token" in part) return `\`${part.token}\``;
	return `\`${part.keys.length > 0 ? formatKeyHints(part.keys) : "Disabled"}\``;
}

/** The shortcut groups (Navigation, Editing, Other), built from the effective bindings. */
export function hotkeyGroups(keybindings: KeybindingsManager): HotkeyGroup[] {
	const isMac = keyHintPlatform() === "darwin";
	const act = (action: Keybinding): HotkeyPart => ({ keys: keybindings.keysFor(action) });
	const keys = (...ids: string[]): HotkeyPart => ({ keys: ids });
	// The composer tests the chord pressed: an exit key also bound to forward delete deletes while
	// the prompt holds a draft, any other exit key quits. Mixed bindings get one row per behavior.
	const deleteIds = new Set(keybindings.keysFor("tui.editor.deleteCharForward").map(canonicalKeyId));
	const exitKeys = keybindings.keysFor("app.exit");
	const deletingExitKeys = exitKeys.filter(key => deleteIds.has(canonicalKeyId(key)));
	const quittingExitKeys = exitKeys.filter(key => !deleteIds.has(canonicalKeyId(key)));
	const exitRows: HotkeyRow[] = [];
	if (deletingExitKeys.length > 0)
		exitRows.push({
			keys: [{ keys: deletingExitKeys }],
			action: "向前删除字符（有草稿时）/ 退出（提示符为空时）",
		});
	if (quittingExitKeys.length > 0 || deletingExitKeys.length === 0)
		exitRows.push({ keys: [{ keys: quittingExitKeys }], action: "Exit" });
	const pushToTalk = keybindings.keysFor("app.stt.pushToTalk").length > 0;
	return [
		{
			title: "Navigation",
			rows: [
				{
					keys: [keys("up", "down", "left", "right")],
					action: `移动光标 / 浏览历史（为空时 ${formatKeyHint("up")}）`,
				},
				{ keys: [keys("alt+left", "alt+right")], action: "按词移动" },
				{
					keys: [isMac ? keys("ctrl+a", "home", "super+left") : keys("ctrl+a", "home")],
					action: "行首",
				},
				{ keys: [isMac ? keys("ctrl+e", "end", "super+right") : keys("ctrl+e", "end")], action: "行尾" },
			],
		},
		{
			title: "Editing",
			rows: [
				{ keys: [keys("enter")], action: "发送消息" },
				{ keys: [keys("shift+enter", "alt+enter")], action: "New line" },
				{ keys: [keys("ctrl+w", "alt+backspace")], action: "删除前一个词" },
				{ keys: [keys("ctrl+u")], action: "删除到行首" },
				{ keys: [keys("ctrl+k")], action: "删除到行尾" },
				{ keys: [act("app.clipboard.copyLine")], action: "复制当前行" },
				{ keys: [act("app.clipboard.copyPrompt")], action: "复制整个提示词" },
			],
		},
		{
			title: "Other",
			rows: [
				{ keys: [keys("tab")], action: "路径补全 / 接受自动补全" },
				{ keys: [act("app.interrupt")], action: "取消自动补全 / 打断进行中的工作" },
				{ keys: [act("app.clear")], action: "清空编辑器（第一次）/ 退出（第二次）" },
				...exitRows,
				{ keys: [act("app.suspend")], action: "挂起到后台" },
				{ keys: [act("app.display.reset")], action: "重置终端显示" },
				{
					keys: [act("app.transcript.pageUp"), { text: " / " }, act("app.transcript.pageDown")],
					action: "转录滚动一页（全屏界面）",
				},
				{
					keys: [act("app.transcript.top"), { text: " / " }, act("app.transcript.bottom")],
					action: "转录开头 / 结尾并跟随（全屏界面）",
				},
				{ keys: [act("app.transcript.search")], action: "在全屏转录中查找文本" },
				{ keys: [act("app.transcript.copySelection")], action: "复制选中的全屏转录文本" },
				{ keys: [act("app.thinking.cycle")], action: "循环切换思考等级" },
				{ keys: [act("app.model.cycleForward")], action: "轮换角色模型（slow/default/smol）" },
				{ keys: [act("app.model.cycleBackward")], action: "反向轮换角色模型" },
				{ keys: [act("app.model.selectTemporary")], action: "选择模型（临时）" },
				{ keys: [act("app.model.select")], action: "选择模型（设置角色）" },
				{ keys: [act("app.plan.toggle")], action: "切换计划模式" },
				{ keys: [act("app.history.search")], action: "搜索提示词历史" },
				{ keys: [act("app.tools.expand")], action: "切换工具输出展开" },
				{ keys: [act("app.tools.toggleVisibility")], action: "循环切换工具活动显示（详细、简洁、隐藏）" },
				{
					keys: [act("app.links.hint")],
					action: "按标记选取屏幕上的扩展链接；再按一次浏览整份记录",
				},
				{ keys: [act("app.ask.hide")], action: "隐藏/显示待处理的询问问题" },
				{ keys: [act("app.ask.note")], action: "给询问选项添加或编辑备注" },
				{ keys: [act("app.approval.approve")], action: "批准待处理的工具调用" },
				{ keys: [act("app.thinking.toggle")], action: "切换思考块可见性" },
				{ keys: [act("app.editor.external")], action: "在外部编辑器中编辑消息" },
				{ keys: [act("app.local.open")], action: "在外部编辑器中打开 local:// 文件" },
				{ keys: [act("app.retry")], action: "重试上次失败的回合，或中止并重试进行中的请求" },
				{ keys: [act("app.clipboard.pasteImage")], action: "从剪贴板粘贴图片或文本" },
				{
					keys: pushToTalk ? [{ text: "Hold " }, act("app.stt.pushToTalk")] : [act("app.stt.pushToTalk")],
					action: pushToTalk
						? "语音转文字（按住说话）：按住录音，松开转写"
						: "语音转文字（按住说话）（已禁用）",
				},
				{ keys: [act("app.live.toggle")], action: "开始/停止实时语音模式（/live）" },
				{
					keys: [
						act("app.agents.hub"),
						{ text: " / " },
						act("app.session.observe"),
						{ text: " / 双击 " },
						keys("left"),
						{ text: "（编辑器为空）" },
					],
					action: "打开代理中心",
				},
				{ keys: [{ token: "#<number>" }], action: "引用 GitHub issue/PR（如 `#3164` → `pr://`/`issue://`）" },
				{
					keys: [{ token: "#" }, { text: " / " }, { token: "#<text>" }],
					action: "提示词操作（复制 / 撤销 / 移动光标）",
				},
				{ keys: [{ token: "/" }], action: "Slash commands" },
				{ keys: [{ token: "!" }], action: "Run bash command" },
				{ keys: [{ token: "!!" }], action: "运行 bash 命令（不计入上下文）" },
				{ keys: [{ token: "$" }], action: "在共享内核中运行 Python" },
				{ keys: [{ token: "$$" }], action: "运行 Python（不计入上下文）" },
			],
		},
	];
}

/** The hotkey reference as markdown tables, platform- and binding-aware. */
export function buildHotkeysMarkdown(keybindings: KeybindingsManager): string {
	const lines: string[] = [];
	for (const [index, group] of hotkeyGroups(keybindings).entries()) {
		if (index > 0) lines.push("");
		lines.push(`**${group.title}**`, "| 按键 | 操作 |", "|-----|--------|");
		for (const row of group.rows) lines.push(`| ${row.keys.map(cell).join("")} | ${row.action} |`);
	}
	return lines.join("\n");
}
