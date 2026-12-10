import { type KeybindingDefinitions, TUI_KEYBINDINGS } from "./tui-keybindings";
import { type KeyId } from "./key-id";

/**
 * Application-level keybindings (coding agent specific).
 * Values are always `true` — used for declaration merging.
 */
interface AppKeybindings {
	"app.interrupt": true;
	"app.clear": true;
	"app.exit": true;
	"app.suspend": true;
	"app.display.reset": true;
	"app.thinking.cycle": true;
	"app.thinking.toggle": true;
	"app.model.cycleForward": true;
	"app.model.cycleBackward": true;
	"app.model.select": true;
	"app.model.selectTemporary": true;
	"app.tools.expand": true;
	"app.tools.toggleVisibility": true;
	"app.ask.hide": true;
	"app.ask.note": true;
	"app.approval.approve": true;
	"app.editor.external": true;
	"app.local.open": true;
	"app.message.followUp": true;
	"app.retry": true;
	"app.message.dequeue": true;
	"app.btw.inject": true;
	"app.clipboard.pasteImage": true;
	"app.clipboard.pasteTextRaw": true;
	"app.clipboard.copyLine": true;
	"app.clipboard.copyPrompt": true;
	"app.transcript.pageUp": true;
	"app.transcript.pageDown": true;
	"app.transcript.halfPageUp": true;
	"app.transcript.halfPageDown": true;
	"app.transcript.previousPrompt": true;
	"app.transcript.nextPrompt": true;
	"app.transcript.search": true;
	"app.transcript.selectLeft": true;
	"app.transcript.selectRight": true;
	"app.transcript.selectUp": true;
	"app.transcript.selectDown": true;
	"app.transcript.selectLineStart": true;
	"app.transcript.selectLineEnd": true;
	"app.transcript.clearSelection": true;
	"app.transcript.copySelection": true;
	"app.transcript.lineUp": true;
	"app.transcript.lineDown": true;
	"app.transcript.top": true;
	"app.transcript.bottom": true;
	"app.agents.hub": true;
	"app.session.new": true;
	"app.session.tree": true;
	"app.session.fork": true;
	"app.session.resume": true;
	"app.session.observe": true;
	"app.session.togglePath": true;
	"app.session.toggleSort": true;
	"app.session.rename": true;
	"app.session.delete": true;
	"app.session.deleteNoninvasive": true;
	"app.session.pin": true;
	"app.session.unpin": true;
	"app.session.family": true;
	"app.tree.previousBranch": true;
	"app.tree.nextBranch": true;
	"app.tree.graph": true;
	"app.plan.toggle": true;
	"app.history.search": true;
	"app.links.hint": true;
	"app.stt.pushToTalk": true;
	"app.stt.toggle": true;
	"app.live.toggle": true;
}

/** Application action identifier registered alongside the base TUI keybindings. */
export type AppKeybinding = keyof AppKeybindings;

/**
 * Resolve default image-paste shortcuts for the current terminal platform.
 */
export function getDefaultPasteImageKeys(platform: NodeJS.Platform = process.platform): KeyId[] {
	if (platform === "win32") return ["ctrl+v", "alt+v"];
	if (platform === "darwin") return ["ctrl+v", "super+v"];
	return ["ctrl+v"];
}

/**
 * All keybindings definitions: TUI + app-specific.
 */
export const KEYBINDINGS = {
	...TUI_KEYBINDINGS,
	"app.interrupt": {
		defaultKeys: "escape",
		description: "中断当前操作",
	},
	"app.clear": {
		defaultKeys: "ctrl+c",
		description: "清屏或取消",
	},
	"app.exit": {
		defaultKeys: "ctrl+d",
		description: "退出应用",
	},
	"app.suspend": {
		defaultKeys: "ctrl+z",
		description: "挂起应用",
	},
	"app.display.reset": {
		defaultKeys: "alt+l",
		description: "重置终端显示",
	},
	"app.thinking.cycle": {
		defaultKeys: "shift+tab",
		description: "循环切换思考等级",
	},
	"app.thinking.toggle": {
		defaultKeys: "ctrl+t",
		description: "切换思考模式",
	},
	"app.model.cycleForward": {
		defaultKeys: "ctrl+p",
		description: "切换到下一个模型",
	},
	"app.model.cycleBackward": {
		defaultKeys: "shift+ctrl+p",
		description: "切换到上一个模型",
	},
	"app.model.select": {
		defaultKeys: "alt+m",
		description: "选择模型",
	},
	"app.model.selectTemporary": {
		defaultKeys: "alt+p",
		description: "为当前会话选择临时模型",
	},
	"app.tools.expand": {
		defaultKeys: "ctrl+o",
		description: "展开工具",
	},
	"app.tools.toggleVisibility": {
		defaultKeys: "ctrl+shift+o",
		description: "循环工具活动显示：详细、简洁、隐藏",
	},
	"app.ask.hide": {
		defaultKeys: "alt+h",
		description: "隐藏或显示待处理的询问对话框",
	},
	"app.ask.note": {
		// Dropdowns keep printable keys for type-ahead, so they take the first non-printable key.
		defaultKeys: ["n", "alt+n"],
		description: "为高亮选项添加或编辑备注",
	},
	"app.approval.approve": {
		// A chord, not Enter: an Enter typed for the composer as the prompt appears must not approve.
		// Ctrl+Q backs up Ctrl+Enter, which Windows Terminal cannot deliver (#1903).
		defaultKeys: ["ctrl+enter", "ctrl+q"],
		description: "批准待处理的工具调用",
	},
	"app.editor.external": {
		defaultKeys: "ctrl+g",
		description: "打开外部编辑器",
	},
	"app.local.open": {
		defaultKeys: "alt+g",
		description: "在外部编辑器中打开 local:// 文件",
	},
	"app.message.followUp": {
		// Ctrl+Enter is preserved for terminals that deliver it (Kitty/iTerm2/WezTerm/Ghostty),
		// but Windows Terminal does not emit a distinct event for Ctrl+Enter — Ctrl+Q is listed
		// first so the default binding works there without remapping (#1903).
		defaultKeys: ["ctrl+q", "ctrl+enter"],
		description: "发送跟进消息",
	},
	"app.retry": {
		// F5 leads: it is delivered verbatim by every terminal, unlike modified
		// Enter chords (Ctrl/Alt/Cmd+Enter), which various terminals swallow or
		// fold into plain Enter. The idle "F5 to Retry" status row advertises it.
		defaultKeys: ["f5", "alt+r"],
		description: "重试上一个失败的助手轮次，或中止并重试进行中的请求",
	},
	"app.message.dequeue": {
		// Shift+Up is listed alongside Alt+Up because macOS Terminal.app consumes Option
		// for character composition, leaving Alt+Up unreachable there.
		defaultKeys: ["alt+up", "shift+up"],
		description: "取出队列中的消息",
	},
	"app.btw.inject": {
		defaultKeys: "alt+i",
		description: "将 /btw 回答的引导提示发送到主会话",
	},
	"app.clipboard.pasteImage": {
		defaultKeys: getDefaultPasteImageKeys(),
		description: "从剪贴板粘贴图片或文本",
	},
	"app.clipboard.pasteTextRaw": {
		defaultKeys: ["ctrl+shift+v", "alt+shift+v"],
		description: "以原始文本形式粘贴剪贴板内容（不折叠）",
	},
	"app.clipboard.copyLine": {
		defaultKeys: "alt+shift+l",
		description: "复制当前行",
	},
	"app.clipboard.copyPrompt": {
		defaultKeys: "alt+shift+c",
		description: "复制提示词",
	},
	// Fullscreen screen mode only (`tui.screen`); inline, these keys reach the editor.
	"app.transcript.pageUp": {
		defaultKeys: "pageUp",
		description: "全屏转录向上翻一页",
	},
	"app.transcript.pageDown": {
		defaultKeys: "pageDown",
		description: "全屏转录向下翻一页",
	},
	"app.transcript.halfPageUp": {
		defaultKeys: [],
		description: "全屏转录向上翻半页",
	},
	"app.transcript.halfPageDown": {
		defaultKeys: [],
		description: "全屏转录向下翻半页",
	},
	"app.transcript.previousPrompt": {
		defaultKeys: "alt+pageUp",
		description: "滚动到上一条用户提示词",
	},
	"app.transcript.nextPrompt": {
		defaultKeys: "alt+pageDown",
		description: "滚动到下一条用户提示词",
	},
	"app.transcript.search": {
		defaultKeys: "alt+/",
		description: "在全屏转录中查找文本",
	},
	"app.transcript.selectLeft": {
		defaultKeys: [],
		description: "全屏选区向左扩展",
	},
	"app.transcript.selectRight": {
		defaultKeys: [],
		description: "全屏选区向右扩展",
	},
	"app.transcript.selectUp": {
		defaultKeys: [],
		description: "全屏选区向上扩展",
	},
	"app.transcript.selectDown": {
		defaultKeys: [],
		description: "全屏选区向下扩展",
	},
	"app.transcript.selectLineStart": {
		defaultKeys: [],
		description: "全屏选区扩展到行首",
	},
	"app.transcript.selectLineEnd": {
		defaultKeys: [],
		description: "全屏选区扩展到行尾",
	},
	"app.transcript.clearSelection": {
		defaultKeys: [],
		description: "清除全屏选区",
	},
	"app.transcript.copySelection": {
		defaultKeys: ["alt+c", "ctrl+shift+c", "super+c"],
		description: "复制选中的全屏转录文本",
	},
	"app.transcript.lineUp": {
		defaultKeys: ["ctrl+shift+up", "ctrl+up"],
		description: "全屏转录向上滚一行",
	},
	"app.transcript.lineDown": {
		defaultKeys: ["ctrl+shift+down", "ctrl+down"],
		description: "全屏转录向下滚一行",
	},
	"app.transcript.top": {
		defaultKeys: "ctrl+home",
		description: "全屏转录滚动到开头",
	},
	"app.transcript.bottom": {
		defaultKeys: "ctrl+end",
		description: "全屏转录滚动到末尾并跟随新输出",
	},
	"app.session.new": {
		defaultKeys: [],
		description: "创建新会话",
	},
	"app.session.tree": {
		defaultKeys: [],
		description: "显示会话树",
	},
	"app.session.fork": {
		defaultKeys: [],
		description: "派生会话",
	},
	"app.session.resume": {
		defaultKeys: [],
		description: "恢复会话",
	},
	"app.agents.hub": {
		defaultKeys: "alt+a",
		description: "打开代理中心",
	},
	"app.session.observe": {
		defaultKeys: "ctrl+s",
		description: "打开代理中心",
	},
	"app.session.togglePath": {
		defaultKeys: "ctrl+p",
		description: "切换会话路径显示",
	},
	"app.session.toggleSort": {
		defaultKeys: "ctrl+s",
		description: "切换会话排序方式",
	},
	"app.session.rename": {
		defaultKeys: "ctrl+r",
		description: "重命名会话",
	},
	"app.session.delete": {
		defaultKeys: ["backspace", "delete"],
		description: "删除会话",
	},
	"app.session.deleteNoninvasive": {
		defaultKeys: "ctrl+backspace",
		description: "删除会话（非侵入式）",
	},
	"app.session.pin": {
		defaultKeys: "alt+k",
		description: "在恢复选择器中置顶所选会话",
	},
	"app.session.unpin": {
		defaultKeys: "alt+shift+k",
		description: "在恢复选择器中取消置顶所选会话",
	},
	"app.session.family": {
		defaultKeys: "alt+e",
		description:
			"在恢复选择器中展开或折叠从选中会话分叉出的回退、编辑与重试",
	},
	"app.tree.previousBranch": {
		defaultKeys: [],
		description: "在 /tree 中跳到上一个分支",
	},
	"app.tree.nextBranch": {
		defaultKeys: [],
		description: "在 /tree 中跳到下一个分支",
	},
	"app.tree.graph": {
		defaultKeys: "alt+b",
		description: "Swap /tree between its branch graph and its entry list",
	},
	"app.plan.toggle": {
		defaultKeys: "alt+shift+p",
		description: "切换计划模式",
	},
	"app.history.search": {
		defaultKeys: "ctrl+r",
		description: "搜索历史",
	},
	"app.links.hint": {
		defaultKeys: "alt+o",
		description: "按提示标签选择屏幕上的扩展链接",
	},
	"app.stt.pushToTalk": {
		defaultKeys: "space",
		description: "按住录制语音转文字",
	},
	"app.stt.toggle": {
		defaultKeys: [],
		description: "切换语音转文字录制",
	},
	"app.live.toggle": {
		defaultKeys: "ctrl+l",
		description: "开始或停止实时语音模式（/live）",
	},
} as const satisfies KeybindingDefinitions;

/** Any keybinding action id: the base `tui.*` editing/selection actions and the `app.*` actions. */
export type Keybinding = keyof typeof KEYBINDINGS;
