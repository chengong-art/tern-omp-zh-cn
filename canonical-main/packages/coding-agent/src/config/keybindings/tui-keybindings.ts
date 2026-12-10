import { type KeyId } from "./key-id";

export interface KeybindingDefinition {
	defaultKeys: KeyId | KeyId[];
	description?: string;
}

export type KeybindingDefinitions = Record<string, KeybindingDefinition>;

export const TUI_KEYBINDINGS = {
	"tui.editor.selectAll": { defaultKeys: "super+a", description: "全选文本" },
	"tui.editor.cursorUp": { defaultKeys: "up", description: "Move cursor up" },
	"tui.editor.cursorDown": { defaultKeys: "down", description: "光标下移" },
	"tui.editor.cursorLeft": {
		defaultKeys: ["left", "ctrl+b"],
		description: "光标左移",
	},
	"tui.editor.cursorRight": {
		defaultKeys: ["right", "ctrl+f"],
		description: "光标右移",
	},
	"tui.editor.cursorWordLeft": {
		defaultKeys: ["alt+left", "ctrl+left", "alt+b"],
		description: "光标左移一个词",
	},
	"tui.editor.cursorWordRight": {
		defaultKeys: ["alt+right", "ctrl+right", "alt+f"],
		description: "光标右移一个词",
	},
	"tui.editor.cursorLineStart": {
		defaultKeys: ["home", "ctrl+a"],
		description: "移到行首",
	},
	"tui.editor.cursorLineEnd": {
		defaultKeys: ["end", "ctrl+e"],
		description: "移到行尾",
	},
	"tui.editor.jumpForward": {
		defaultKeys: "ctrl+]",
		description: "向前跳到字符",
	},
	"tui.editor.jumpBackward": {
		defaultKeys: "ctrl+alt+]",
		description: "向后跳到字符",
	},
	"tui.editor.pageUp": { defaultKeys: "pageUp", description: "向上翻页" },
	"tui.editor.pageDown": { defaultKeys: "pageDown", description: "向下翻页" },
	"tui.editor.deleteCharBackward": {
		defaultKeys: "backspace",
		description: "向后删除字符",
	},
	"tui.editor.deleteCharForward": {
		defaultKeys: ["delete", "ctrl+d"],
		description: "向前删除字符",
	},
	"tui.editor.deleteWordBackward": {
		defaultKeys: ["ctrl+w", "alt+backspace", "ctrl+backspace", "super+alt+backspace"],
		description: "向后删除单词",
	},
	"tui.editor.deleteWordForward": {
		defaultKeys: ["alt+delete", "alt+d", "ctrl+delete", "super+alt+delete", "super+alt+d"],
		description: "向前删除单词",
	},
	"tui.editor.deleteToLineStart": {
		defaultKeys: "ctrl+u",
		description: "删除到行首",
	},
	"tui.editor.deleteToLineEnd": {
		defaultKeys: "ctrl+k",
		description: "删除到行尾",
	},
	"tui.editor.yank": { defaultKeys: "ctrl+y", description: "Yank" },
	"tui.editor.yankPop": { defaultKeys: "alt+y", description: "粘贴轮换" },
	"tui.editor.undo": { defaultKeys: ["ctrl+-", "ctrl+_"], description: "Undo" },
	"tui.editor.redo": { defaultKeys: ["ctrl+^", "ctrl+shift+6"], description: "在提示词编辑器中重做" },
	"tui.editor.spellingSuggestions": {
		defaultKeys: "ctrl+.",
		description: "显示拼写替换建议",
	},
	"tui.input.newLine": { defaultKeys: ["shift+enter", "ctrl+j"], description: "插入换行" },
	"tui.input.submit": { defaultKeys: "enter", description: "提交输入" },
	"tui.input.tab": { defaultKeys: "tab", description: "Tab / autocomplete" },
	"tui.input.copy": { defaultKeys: "ctrl+c", description: "复制选区" },
	"tui.select.up": { defaultKeys: "up", description: "Move selection up" },
	"tui.select.down": { defaultKeys: "down", description: "选区下移" },
	"tui.select.pageUp": { defaultKeys: "pageUp", description: "选区向上翻页" },
	"tui.select.pageDown": {
		defaultKeys: "pageDown",
		description: "选区向下翻页",
	},
	"tui.select.confirm": { defaultKeys: "enter", description: "确认选择" },
	"tui.select.cancel": {
		defaultKeys: ["escape", "ctrl+c"],
		description: "取消选择",
	},
} as const satisfies KeybindingDefinitions;
