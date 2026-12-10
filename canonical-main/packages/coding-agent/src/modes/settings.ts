import { combine, effect, register, type Setting } from "../config/registry";
import type { Settings } from "../config/settings";
import { MOTION_MODES, MOTION_PRESETS } from "../config/motion-presets";
import { MAGIC_KEYWORDS, type MagicKeywordId } from "./magic-keywords";
import { TREE_FILTER_MODES } from "./view-model/overlays/tree-selector";
import {
	CONTEXT_LINE_MODE_VALUES,
	CUSTOM_STATUS_LINE_DEFAULTS,
	STATUS_LINE_PRESET_VALUES,
	STATUS_LINE_SEGMENT_IDS,
	STATUS_LINE_SEPARATOR_VALUES,
} from "../config/status-line-schema";
import { WORD_COMPLETION_METHODS } from "./view-model/prompt/word-completion";
import { DEFAULT_MAX_FPS, parseMaxFps } from "../config/frame-rate";
import { parseSpinnerInterval } from "../config/spinner-interval";
import { formatKeyHint, formatKeyHints } from "../ui/keys/hints";
import { setTightLayout } from "../ui/styles/terminal-padding";
import { setColorBlindMode, setSymbolPreset, setThemeSlot } from "../ui/theme/service";
import {
	DEFAULT_INLINE_IMAGE_COLUMNS,
	DEFAULT_INLINE_IMAGE_ROWS,
	setInlineImageLimits,
} from "../ui/transcript/messages/image";

const EMPTY_UNKNOWN_RECORD: Record<string, unknown> = {};

// ────────────────────────────────────────────────────────────────────────
// General settings (no UI)
// ────────────────────────────────────────────────────────────────────────
export const cfgSetupVersion = register({ id: "setupVersion", type: "number", default: 0 });

export const cfgAutoResume = register({
	id: "autoResume",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "自动恢复",
		description:
			"自动恢复当前目录中最近的会话。若无法恢复其模型且已禁用模型回退，交互式启动时会发出警告并启动一个不含已保存历史的新会话",
	},
});

export const cfgGitEnabled = register({
	id: "git.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Git",
		label: "启用 Git 集成",
		description: "在 TUI（终端界面）中显示 git 分支、状态和 PR 信息，并监视仓库元数据。",
	},
});

/** Whether a cwd outside any repository adopts its single direct-child checkout as the active repo. */
export const cfgGitChildRepoDiscovery = register({
	id: "git.childRepoDiscovery",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Git",
		label: "发现子仓库",
		description:
			"在仓库之外时，扫描直接子目录，并采用单个子检出用于状态行、git/PR 查找与提示上下文。",
	},
});

// ────────────────────────────────────────────────────────────────────────
// Appearance
// ────────────────────────────────────────────────────────────────────────

// Theme
export const cfgThemeDark = register({
	id: "theme.dark",
	prepaint: true,
	type: "string",
	default: "titanium",
	ui: {
		tab: "appearance",
		group: "Theme",
		label: "深色主题",
		description: "终端为深色背景时使用的主题",
		options: "runtime",
	},
});
effect(cfgThemeDark, name => setThemeSlot("dark", name));

export const cfgThemeLight = register({
	id: "theme.light",
	prepaint: true,
	type: "string",
	default: "light",
	ui: {
		tab: "appearance",
		group: "Theme",
		label: "浅色主题",
		description: "终端为浅色背景时使用的主题",
		options: "runtime",
	},
});
effect(cfgThemeLight, name => setThemeSlot("light", name));

export const cfgSymbolPreset = register({
	id: "symbolPreset",
	prepaint: true,
	type: "enum",
	values: ["unicode", "nerd", "ascii"] as const,
	default: "unicode",
	ui: {
		tab: "appearance",
		group: "Theme",
		label: "符号预设",
		description: "图标与符号的字形集（Unicode、Nerd Font 或 ASCII）",
		options: [
			{ value: "unicode", label: "Unicode", description: "标准符号（默认）" },
			{
				value: "nerd",
				label: "Nerd Font",
				description: "需要 Nerd Font，或支持 Glyph Protocol 的终端（图标带内传输）",
			},
			{ value: "ascii", label: "ASCII", description: "最大兼容性" },
		],
	},
});
effect(cfgSymbolPreset, setSymbolPreset);

export const cfgColorBlindMode = register({
	id: "colorBlindMode",
	prepaint: true,
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Theme",
		label: "色盲模式",
		description: "diff 新增行用蓝色而非绿色",
	},
});
effect(cfgColorBlindMode, setColorBlindMode);

// Composer
export const cfgComposerShape = register({
	id: "composer.shape",
	prepaint: true,
	type: "string",
	default: "band",
	ui: {
		tab: "appearance",
		group: "Composer",
		label: "Composer 形状",
		description: "输入编辑器与状态栏的视觉布局",
		options: "runtime",
	},
});

export const cfgComposerTokenRate = register({
	id: "composer.tokenRate",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Composer",
		label: "生成速率",
		description:
			"显示实时生成 tok/s 读数：在会话标题旁的工作行，或在原生 composer 栏的思考等级之后（最近一次读数在轮次间保留）。由流式增量估算，并在每条消息完成时用服务商的计费输出数校正。",
	},
});

export const cfgComposerProviderIcon = register({
	id: "composer.providerIcon",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Composer",
		label: "服务商图标",
		description:
			"在原生输入栏中，模型名前先显示服务商图标：使用 /model hub 中设置的图标（models.yml 里的 `providerIcons`），否则用 Tern 为其提供的标志。",
	},
});

// Status line
export const cfgStatusLinePreset = register({
	id: "statusLine.preset",
	type: "enum",
	values: STATUS_LINE_PRESET_VALUES,
	default: "default",
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "状态栏预设",
		description: "预置的状态栏配置",
		options: [
			{ value: "default", label: "Default", description: "Model, path, git, context, tokens, cost" },
			{ value: "minimal", label: "Minimal", description: "Path and git only" },
			{ value: "compact", label: "Compact", description: "Model, git, cost, context" },
			{ value: "full", label: "Full", description: "All segments including time" },
			{ value: "nerd", label: "Nerd", description: "Nerd Font 图标下信息最多" },
			{ value: "ascii", label: "ASCII", description: "不含特殊字符" },
			{ value: "custom", label: "Custom", description: "User-defined segments" },
		],
	},
});

export const cfgStatusLineSeparator = register({
	id: "statusLine.separator",
	type: "enum",
	values: STATUS_LINE_SEPARATOR_VALUES,
	default: "powerline-thin",
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "状态栏分隔符",
		description:
			"各段之间分隔符的样式。纯文本布局（底栏、rule chip）会把 powerline 样式画成一个点",
		options: [
			{ value: "powerline", label: "Powerline", description: "实心箭头（Nerd Font）" },
			{ value: "powerline-thin", label: "Thin chevron", description: "细箭头（Nerd Font）" },
			{ value: "slash", label: "Slash", description: "Forward slashes" },
			{ value: "pipe", label: "Pipe", description: "Vertical pipes" },
			{ value: "block", label: "Block", description: "Solid blocks" },
			{ value: "none", label: "None", description: "Space only" },
			{ value: "ascii", label: "ASCII", description: "Greater-than signs" },
		],
	},
});

export const cfgStatusLineContextLine = register({
	id: "statusLine.contextLine",
	type: "enum",
	values: CONTEXT_LINE_MODE_VALUES,
	default: "embedded",
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "上下文响应式状态行",
		description: "左右段之间的线如何反映上下文用量（仅 box composer）",
		options: [
			{ value: "off", label: "Off", description: "实心强调色线，无上下文反馈" },
			{
				value: "percentage",
				label: "Percentage",
				description: "已用部分为强调色，其余变暗",
			},
			{
				value: "annotated",
				label: "Annotated",
				description: "百分比加推测与自动压缩边界处的刻度",
			},
			{
				value: "embedded",
				label: "Embedded",
				description: "带刻度线，上下文百分比与窗口内嵌在刻度条中",
			},
		],
	},
});

export const cfgStatusLineSessionAccent = register({
	id: "statusLine.sessionAccent",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "会话强调色",
		description: "编辑器边框与状态栏间隔使用会话名颜色",
	},
});

export const cfgStatusLineTransparent = register({
	id: "statusLine.transparent",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "透明状态栏",
		description:
			"状态栏使用终端默认背景而非主题的 `statusLineBg`。Powerline 端帽被去掉，因为它们需要对比填充来过渡到周围终端。",
	},
});

export const cfgStatusLineCompactThinkingLevel = register({
	id: "statusLine.compactThinkingLevel",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "紧凑思考等级",
		description:
			"把思考等级显示为模型名上的单个图标，而非独立的 ` · <等级>` 后缀；在 Tern 的 composer 中作为模型 chip 的图标而非独立 chip（点图标可循环切换）。",
	},
});

export const cfgStatusLineShowHookStatus = register({
	id: "statusLine.showHookStatus",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Status Line",
		label: "显示 Hook 状态",
		description: "在状态栏下方显示 hook 状态消息",
	},
});

export const cfgStatusLineLeftSegments = register({
	id: "statusLine.leftSegments",
	type: "array",
	default: CUSTOM_STATUS_LINE_DEFAULTS.left,
	items: { values: STATUS_LINE_SEGMENT_IDS, label: "状态栏段" },
});

export const cfgStatusLineRightSegments = register({
	id: "statusLine.rightSegments",
	type: "array",
	default: CUSTOM_STATUS_LINE_DEFAULTS.right,
	items: { values: STATUS_LINE_SEGMENT_IDS, label: "状态栏段" },
});

export const cfgStatusLineSegmentOptions = register({
	id: "statusLine.segmentOptions",
	type: "record",
	default: EMPTY_UNKNOWN_RECORD,
});

// Images and terminal
export const cfgTerminalShowImages = register({
	id: "terminal.showImages",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Images",
		label: "显示行内图片",
		description: "在终端中行内渲染图片",
		condition: "hasImageProtocol",
	},
});

export const cfgImagesNoAutoResize = register({
	id: "images.noAutoResize",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Images",
		label: "保留原始图片尺寸",
		description:
			"不再为兼容模型而将大图缩放到最大 1568px：附件与 @file 图片保留原始尺寸，服务商可能拒绝。来自扩展 before_agent_start 载荷与自定义消息的图片无论如何仍受限。扩展上下文钩子添加的图片不缩放，除非是模型无法解码的 WebP，开启时会以全尺寸重新编码。",
	},
});

export const cfgImagesBlockImages = register({
	id: "images.blockImages",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Images",
		label: "阻止图片",
		description: "阻止图片发送给 LLM 服务商",
	},
});

/** The width limit for transcript images, in columns. */
export const cfgTuiMaxInlineImageColumns = register({
	id: "tui.maxInlineImageColumns",
	type: "number",
	default: DEFAULT_INLINE_IMAGE_COLUMNS,
	description: `内联图片的最大宽度（终端列数，默认 ${DEFAULT_INLINE_IMAGE_COLUMNS}）。设为 0 表示不限制（仅受终端宽度约束）。`,
});

/** The height limit for transcript images, in rows. */
export const cfgTuiMaxInlineImageRows = register({
	id: "tui.maxInlineImageRows",
	type: "number",
	default: DEFAULT_INLINE_IMAGE_ROWS,
	description: `内联图片的最大高度（终端行数，默认 ${DEFAULT_INLINE_IMAGE_ROWS}）。设为 0 表示仅使用基于视口的限制（终端高度的 60%）。`,
});

effect(combine({ columns: cfgTuiMaxInlineImageColumns, rows: cfgTuiMaxInlineImageRows }), setInlineImageLimits);

export const cfgTuiMaxInlineImages = register({
	id: "tui.maxInlineImages",
	type: "number",
	default: 8,
	description:
		"保留为实时终端图形的内联图片最大数量（默认 8）。超出限制后，较旧的图片会通过整屏重绘退回文本占位符。设为 0 表示保留全部图片（不限制）。使用 iTerm2 图片协议的终端始终保留全部图片。",
});

export const cfgTuiResizeScrollback = register({
	id: "tui.resizeScrollback",
	prepaint: true,
	type: "enum",
	values: ["append", "rebuild", "preserve"] as const,
	default: "rebuild",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "缩放回滚区",
		description: "终端缩放稳定后如何刷新回滚区中保留的记录行",
		options: [
			{
				value: "append",
				label: "Append",
				description: "在保留历史下方以新宽度重放记录",
			},
			{
				value: "rebuild",
				label: "Rebuild",
				description: "清除全部终端回滚，再以当前宽度重放一份记录",
			},
			{
				value: "preserve",
				label: "Preserve",
				description: "只重绘视口，历史按原宽度保持换行",
			},
		],
	},
});

export const cfgTuiScreen = register({
	id: "tui.screen",
	prepaint: true,
	type: "enum",
	values: ["inline", "fullscreen"] as const,
	default: "inline",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Screen",
		get description() {
			const shift = formatKeyHint("shift");
			return `会话在纯终端中的绘制位置（Tern 自己绘制）：inline 将记录留在终端回滚缓冲中；fullscreen 使用备用屏幕，输入栏固定在底部，记录在 omp 内滚动（PgUp/PgDn、Ctrl+Home/Ctrl+End、鼠标滚轮），退出时写入终端，除非关闭 Fullscreen Exit Transcript。拖动可选择文本；双击选中一个词，三击选中一行。${shift}+拖动（iTerm2 中为 Option+拖动）绕过 omp 的选择`;
		},
		options: [
			{
				value: "inline",
				label: "Inline",
				description: "在 shell 提示符下方绘制；已定格的输出进入终端回滚缓冲",
			},
			{
				value: "fullscreen",
				label: "Fullscreen",
				description: "备用屏幕，输入栏固定在底部，记录在 omp 内滚动",
			},
		],
	},
});

export const cfgTuiCopyOnSelect = register({
	id: "tui.copyOnSelect",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "全屏下选择即复制",
		description: "全屏下松开鼠标时复制文本选择（默认 true）。",
	},
});

export const cfgTuiWheelLines = register({
	id: "tui.wheelLines",
	type: "number",
	default: 0,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "全屏滚轮行数",
		description: "全屏下每次滚轮上报的行数；为 0 时跟随手势速度。",
	},
});

export const cfgTuiFullscreenMouse = register({
	id: "tui.fullscreenMouse",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "全屏鼠标",
		description:
			"使用鼠标进行记录选择、滚动条与滚轮。关闭后选择交由终端处理；请改用键盘滚动。",
	},
});

export const cfgTuiExitTranscript = register({
	id: "tui.exitTranscript",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "全屏退出时写入记录",
		description:
			"退出时将记录写入普通屏幕。关闭则恢复原屏幕而不追加。",
	},
});

export const cfgTuiScrollbar = register({
	id: "tui.scrollbar",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "全屏滚动条",
		description: "内容溢出时显示全屏滚动条（默认 true）。",
	},
});

export const cfgTerminalShowProgress = register({
	id: "terminal.showProgress",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "原生终端进度",
		description:
			"代理或上下文维护运行时发出 OSC 9;4 不确定进度（Tern 中始终开启）",
	},
});

export const cfgTerminalProgramStatus = register({
	id: "terminal.programStatus",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "程序状态（OSC 7501）",
		description:
			"通过 OSC 7501 报告代理在工作、等你、完成或失败，供终端标签指示与代理收件箱使用",
	},
});

export const cfgTuiTextSizing = register({
	id: "tui.textSizing",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "大标题（Kitty）",
		description:
			"用 Kitty 的 OSC 66 文本尺寸协议把 Markdown H1 标题渲染为 2 倍。仅在 Kitty 终端生效；其他终端忽略。默认关闭。",
	},
});

export const cfgTuiColorfulMarkdown = register({
	id: "tui.colorfulMarkdown",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "彩色 Markdown",
		description:
			"用主题 ANSI 调色板为标题按级别着色、加粗斜体、行内代码与表头上色。关闭时标题单色、粗斜体无样式。",
	},
});

export const cfgTuiRenderMermaid = register({
	id: "tui.renderMermaid",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "渲染 Mermaid 图",
		description: "把 Mermaid 围栏代码块渲染为 ASCII 图",
	},
});

export const cfgTuiCodeFrame = register({
	id: "tui.codeFrame",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "代码块加边框",
		description:
			"在承载语言的虚线与一条无字细线之间绘制代码块，而不是显示字面的 ``` 行（含缩进代码块）。选中代码行复制的文本相同；选中整块则复制细线，而不是 ``` 围栏。仅纯终端有效；原生视图忽略此项。",
	},
});

export const cfgTuiRenderSvg = register({
	id: "tui.renderSvg",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "渲染 SVG 图",
		description:
			"允许代理把图和图表画成 SVG，在支持图形的终端上行内渲染为图片",
	},
});

export const cfgTuiRenderEmbeds = register({
	id: "tui.renderEmbeds",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "渲染内嵌图片与页面",
		description:
			"允许代理用 <img> 展示图片、用 <iframe> 展示网页，并加载它们（含远程地址）以便在支持图形的终端中内联绘制",
	},
});

export const cfgTuiAutoGraph = register({
	id: "tui.autoGraph",
	type: "enum",
	values: ["auto", "smart", "always", "off"] as const,
	default: "auto",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "自动绘制表格图",
		description:
			"在代理回答中的数值表格下方画图表，用你的主题色，在支持图形的终端上",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "judge 角色解析为原生 TypeSafe jev 模型时用 Smart，否则 Always",
			},
			{
				value: "smart",
				label: "Smart",
				description:
					"judge 模型细化每个图表：类型、列、行名与分组、刻度、哪边更好、标题",
			},
			{
				value: "always",
				label: "Always",
				description: "对每个读作数值的表格画图，用内置的最佳猜测",
			},
			{ value: "off", label: "Off", description: "Leave tables as tables" },
		],
	},
});

export const cfgTuiReactions = register({
	id: "tui.reactions",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "代理回应表情",
		description: "允许代理在你的消息气泡上用 emoji 徽章回应",
	},
});

export const cfgTuiCodexResetFireworks = register({
	id: "tui.codexResetFireworks",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Codex 重置烟花",
		get description() {
			return `用上三分之一的烟花浮层庆祝 Codex 每周用量意外重置与新存入的保存重置，持续到 ${formatKeyHint("escape")}`;
		},
	},
});

export const cfgTuiTitleState = register({
	id: "tui.titleState",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "终端标题运行状态",
		description:
			"在终端标题的分隔符中显示代理运行状态——工作时为动画转轮（WSL 与 VS Code 下为静态 ':'），轮到你时为 '>'，代理等待你时为 '!'",
	},
});

export const cfgTuiTitlePrefix = register({
	id: "tui.titlePrefix",
	type: "string",
	default: "",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "终端标题前缀",
		description:
			"置于 omp 终端标题之前的文本（例如按配置的 emoji，'🔵 π > project'）；留空则不添加。扩展自带的标题原样显示",
	},
});

export const cfgTuiTitleSpinner = register({
	id: "tui.titleSpinner",
	type: "enum",
	values: ["braille", "centered", "pulse", "dots", "line"] as const,
	default: "centered",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "终端标题旋转符",
		description:
			"终端标题中工作状态转轮使用的字形集——居中盲文扫描、经典盲文扫描、填充月相、单点循环，或 ASCII 安全线条",
		options: [
			{
				value: "centered",
				label: "Centered",
				description: "三点 ⠙⠸⢰⣠ 沿整个单元蜿蜒，以标题居中（默认）",
			},
			{ value: "braille", label: "Braille", description: "经典 ⠋⠙⠹ 扫描，位于标题旁较高处" },
			{ value: "pulse", label: "Pulse", description: "月亮 ○◑● 先填满再清空" },
			{ value: "dots", label: "Dots", description: "Single braille dots cycling" },
			{ value: "line", label: "Line", description: "ASCII - \\ | /，用于无盲文覆盖的字体" },
		],
	},
});

export const cfgTuiSpinnerInterval = register({
	id: "tui.spinnerInterval",
	type: "number",
	// Unset follows `tui.motion`; any value set (file, flag, env) wins over the preset.
	default: undefined,
	env: "PI_SPINNER_INTERVAL",
	validate: raw => {
		if (raw !== undefined && raw !== null) parseSpinnerInterval(raw);
	},
	normalize: parseSpinnerInterval,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "旋转间隔（ms）",
		description:
			"所有旋转符（含终端标题）每帧间隔毫秒数；0 显示静态字形。未设跟随 Motion",
		options: [
			{ value: "0", label: "Static", description: "No animation" },
			{ value: "80", label: "80 ms", description: "12.5 frames/s" },
			{ value: "250", label: "250 ms", description: "4 frames/s" },
			{ value: "1000", label: "1 s", description: "1 frame/s" },
		],
	},
});

export const cfgTuiMaxFps = register({
	id: "tui.maxFps",
	type: "number",
	default: DEFAULT_MAX_FPS,
	env: "PI_MAX_FPS",
	validate: raw => {
		if (raw !== undefined && raw !== null) parseMaxFps(raw);
	},
	normalize: parseMaxFps,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "最大帧率",
		description:
			"TUI 重绘频率上限（含流式文本）。按键回显保持 30 fps，所以输入面板保持响应",
		options: [
			{ value: "30", label: "30 fps", description: "Default" },
			{ value: "15", label: "15 fps" },
			{ value: "4", label: "4 fps", description: "安静，适合多面板" },
			{ value: "1", label: "1 fps", description: "Minimum" },
		],
	},
});

export const cfgTuiShowLinkUrl = register({
	id: "tui.showLinkUrl",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Link URLs",
		description:
			"在带名称的 markdown 链接后以括号显示目标 URL；关闭后仅在终端超链接使标签可点击时隐藏",
	},
});

export const cfgTuiHyperlinks = register({
	id: "tui.hyperlinks",
	type: "enum",
	values: ["off", "auto", "always"] as const,
	default: "auto",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "终端超链接",
		description:
			"把路径与 URL 包成 OSC 8 超链接，终端原生点击打开（auto：检测支持；off：从不；always：无条件）",
	},
});

export const cfgTuiMouse = register({
	id: "tui.mouse",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "鼠标点击聚焦",
		get description() {
			const shift = formatKeyHint("shift");
			return `在主会话中捕获鼠标点击，使实时代理卡片与 HUD 行可点击聚焦，目标带有悬停高亮，且扩展自有链接的点击能到达其扩展（链接提示键可在不用鼠标的情况下选取）。开启时原生文本选择变为 ${shift}+拖动，且在 inline 模式下鼠标捕获会阻止原生滚轮滚动——终端改为向 omp 上报滚轮刻度——因此请使用终端的键盘回滚键滚动，或关闭此项`;
		},
	},
});

/** Whether terminal output removes a cell of horizontal padding on each side. */
export const cfgTuiTight = register({
	id: "tui.tight",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "紧凑布局",
		description:
			"移除终端输出的标准单格水平内边距；消息气泡和工具边框保留其填充",
	},
});

effect(cfgTuiTight, setTightLayout);

export const cfgDisplayShimmer = register({
	id: "display.shimmer",
	type: "enum",
	values: ["classic", "kitt", "disabled"] as const,
	default: "classic",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "微光动效",
		description: "工作/加载消息的动画样式；动效为减弱或无时关闭",
		options: [
			{ value: "classic", label: "Classic", description: "柔和的余弦波扫过文字" },
			{ value: "kitt", label: "KITT 扫描灯", description: "1982 年《霹雳游侠》的红灯左右往返" },
			{ value: "disabled", label: "Disabled", description: "无动画；静态淡色文字" },
		],
	},
});

export const cfgTuiMotion = register({
	id: "tui.motion",
	type: "enum",
	values: MOTION_MODES,
	default: "full",
	env: "PI_MOTION",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Motion",
		description:
			"统一控制转轮、微光、装饰性闪烁/淡入淡出，以及设置与启动画面。流式文本不受影响（见 Max Frames Per Second）。你设置的转轮间隔仍然优先生效",
		options: [
			{ value: "full", label: "Full", description: "每个动画按各自设置运行（默认）" },
			{
				value: "reduced",
				label: "Reduced",
				description: "转轮 250 ms，无微光，无闪烁/淡入淡出，无设置画面或结尾动画",
			},
			{
				value: "none",
				label: "None",
				description: "静态转轮与标题，无微光，无闪烁/淡入淡出，无设置画面或结尾动画",
			},
		],
	},
});

/** Effective animation settings: `tui.motion`'s preset under the user's own spinner interval and shimmer. */
export const cfgMotionResolved = combine(
	{ mode: cfgTuiMotion, spinnerInterval: cfgTuiSpinnerInterval, shimmer: cfgDisplayShimmer },
	({ mode, spinnerInterval, shimmer }) => {
		const preset = MOTION_PRESETS[mode];
		return {
			spinnerInterval: spinnerInterval ?? preset.spinnerInterval,
			titleSpinnerInterval: spinnerInterval ?? preset.titleSpinnerInterval,
			shimmer: preset.effects ? shimmer : ("disabled" as const),
			effects: preset.effects,
		};
	},
);

export const cfgDisplayPinnedAgents = register({
	id: "display.pinnedAgents",
	type: "enum",
	values: ["off", "collapsed", "full"] as const,
	default: "collapsed",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "置顶智能体",
		description:
			"编辑器上方的置顶活跃智能体跳转列表（关闭则隐藏；折叠则显示几行并带展开器；完整则列出全部）",
		options: [
			{ value: "off", label: "Off", description: "隐藏置顶跳转列表" },
			{ value: "collapsed", label: "Collapsed", description: "显示几行并带展开器" },
			{ value: "full", label: "Full", description: "Always list every live agent" },
		],
	},
});

export const cfgDisplaySubagentLivePreview = register({
	id: "display.subagentLivePreview",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "子代理实时预览",
		description: "在每个钉住的子代理行下方显示其当前（或最近）的工具调用",
	},
});

export const cfgDisplaySmoothStreaming = register({
	id: "display.smoothStreaming",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "平滑流式",
		description:
			"分块到达时平滑显现助手文本与流式工具输入（Tern 会自行打出助手文本）",
	},
});

/** How the transcript shows model-initiated tool calls, in `app.tools.toggleVisibility` cycle order. */
export const TOOL_ACTIVITY_MODES = ["detailed", "concise", "hidden"] as const;

export const cfgDisplayToolActivity = register({
	id: "display.toolActivity",
	type: "enum",
	values: TOOL_ACTIVITY_MODES,
	default: "detailed",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "工具活动",
		description:
			"模型发起的工具调用在记录中的显示方式（concise 每次调用绘制一行状态；工具输出开关可打开完整卡片）",
		options: [
			{ value: "detailed", label: "Detailed", description: "完整工具卡片，含参数与输出预览" },
			{
				value: "concise",
				label: "Concise",
				description: "每次调用一行：时间、状态、工具与意图；不含参数或输出",
			},
			{ value: "hidden", label: "Hidden", description: "在记录中隐藏工具调用与结果" },
		],
	},
});

/** {@link cfgDisplayToolActivity}'s value. */
export type ToolActivityMode = (typeof TOOL_ACTIVITY_MODES)[number];

export const cfgDisplayShowTokenUsage = register({
	id: "display.showTokenUsage",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "显示词元用量",
		description: "在助手消息上显示每轮词元用量",
	},
});

export const cfgDisplayShowTurnTime = register({
	id: "display.showTurnTime",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "显示轮次耗时",
		description: "在助手消息用量行显示总的从提示到让出时间（含工具调用）",
	},
});

export const cfgDisplayCacheMissMarker = register({
	id: "display.cacheMissMarker",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "缓存未命中标记",
		description: "在提示词缓存未命中的助手轮次后显示分隔线",
	},
});

export const cfgDisplayShellVisualization = register({
	id: "display.shellVisualization",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Shell 可视化",
		description: "把 bash 命令显示为可交互的执行可视化，而非纯 shell 命令",
	},
});

export const cfgDisplayAdvisorCollapsedLines = register({
	id: "display.advisorCollapsedLines",
	type: "number",
	default: 0,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Advisor 折叠行数",
		description:
			"折叠的 advisor 卡片在标题下最多显示的备注行数（0 保留完整预览；用工具输出开关展开）",
		options: [
			{ value: "0", label: "No limit", description: "Default." },
			{ value: "1", label: "1 line" },
			{ value: "2", label: "2 lines" },
			{ value: "3", label: "3 lines" },
			{ value: "5", label: "5 lines" },
		],
	},
});

export const cfgDisplayCollapseCompacted = register({
	id: "display.collapseCompacted",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "折叠已压缩历史",
		description:
			"在实时记录中把压缩前的历史折叠到摘要分隔线之后；关闭则保留完整记录并在每个压缩点放分隔线",
	},
});

export const cfgShowHardwareCursor = register({
	id: "showHardwareCursor",
	type: "boolean",
	default: true, // will be computed based on platform if undefined
	ui: {
		tab: "appearance",
		group: "Display",
		label: "显示硬件光标",
		description: "为 IME 支持显示终端光标",
	},
});

export const cfgTuiImeSafeCursor = register({
	id: "tui.imeSafeCursor",
	prepaint: true,
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "输入法安全的提示布局",
		description:
			"将输入框的下边框移到单独一行，以免 macOS 输入法预编辑把它挤走。需要开启 Show Hardware Cursor。",
	},
});

// ────────────────────────────────────────────────────────────────────────
// Interaction
// ────────────────────────────────────────────────────────────────────────

// Conversation flow
export const cfgSteeringMode = register({
	id: "steeringMode",
	type: "enum",
	values: ["all", "one-at-a-time"] as const,
	default: "one-at-a-time",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "操纵模式",
		description: "代理工作时如何处理排队消息",
	},
});

export const cfgFollowUpMode = register({
	id: "followUpMode",
	type: "enum",
	values: ["all", "one-at-a-time"] as const,
	default: "one-at-a-time",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "追加消息模式",
		description: "一轮完成后如何排空后续消息",
	},
});

export const cfgInterruptMode = register({
	id: "interruptMode",
	type: "enum",
	values: ["immediate", "wait"] as const,
	default: "immediate",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "中断模式",
		description: "操纵消息何时中断工具执行",
	},
});

export const cfgBtwInject = register({
	id: "btw.inject",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "/btw 操纵注入",
		description:
			"向 /btw 要操纵提示词时，它会起草一段 <inject> 标签文本并在回答中高亮；Alt+I（app.btw.inject）发送到主会话",
	},
});

export const cfgTuiVimMode = register({
	id: "tui.vimMode",
	prepaint: true,
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Vim 编辑模式",
		get description() {
			return `模态输入编辑。${formatKeyHint("escape")} 退出插入模式；普通模式支持 hjkl、0、$、^、w、b、e、gg、G、计数、x/D/C、dd/yy、p 与 u；操作符可接动作或文本对象（diw、ca(、dap）；v/V 开始可视选择，y 复制、d 删除`;
		},
	},
});

export const cfgTuiVimModeDisplay = register({
	id: "tui.vimModeDisplay",
	type: "enum",
	values: ["text", "icon", "none"] as const,
	default: "text",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Vim 模式指示",
		description: "当前 Vim 模式在状态栏的显示方式",
		condition: "vimModeEnabled",
		options: [
			{ value: "text", label: "Text", description: "完整模式名——NORMAL、INSERT、VISUAL、V-LINE、REPLACE" },
			{ value: "icon", label: "Icon", description: "Single compact glyph per mode" },
			{
				value: "none",
				label: "Hidden",
				description: "不显示模式；正在输入的命令仍随 Vim Show Command 显示",
			},
		],
	},
});

export const cfgTuiVimShowCommand = register({
	id: "tui.vimShowCommand",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Vim 命令显示",
		description:
			"在状态行显示正在输入的命令，如同 Vim 的 showcmd：15d 在最后的 d 之前。即使模式指示器隐藏也显示",
		condition: "vimModeEnabled",
	},
});

export const cfgTuiVimYankToClipboard = register({
	id: "tui.vimYankToClipboard",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Vim 复制到剪贴板",
		description:
			'每次 Vim 复制同时复制到系统剪贴板，如同 Vim 的 clipboard=unnamed。关闭时：仅 "+y 和 "*y 会',
		condition: "vimModeEnabled",
	},
});

export const cfgTuiVimStartMode = register({
	id: "tui.vimStartMode",
	type: "enum",
	values: ["insert", "normal"] as const,
	default: "insert",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Vim 起始模式",
		description: "每个新提示的起始模式：启动时、每次发送消息后、以及对话框文本框中",
		condition: "vimModeEnabled",
		options: [
			{ value: "insert", label: "Insert", description: "直接输入；Escape 进入普通模式" },
			{ value: "normal", label: "Normal", description: "从 Vim 命令开始；i、a、o 之类用于输入" },
		],
	},
});

export const cfgLoopMode = register({
	id: "loop.mode",
	type: "enum",
	values: ["prompt", "compact", "reset"] as const,
	default: "prompt",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "循环模式",
		description: "/loop 每次迭代之间、重新提交提示词之前做什么",
		options: [
			{
				value: "prompt",
				label: "Prompt",
				description: "将提示重新作为追加消息提交（当前行为）",
			},
			{
				value: "compact",
				label: "Compact",
				description: "压缩会话上下文，再重新提交提示词",
			},
			{ value: "reset", label: "Reset", description: "开始新会话，再重新提交提示词" },
		],
	},
});

export const cfgLoopConditionTimeoutMs = register({
	id: "loop.conditionTimeoutMs",
	type: "number",
	default: 30_000,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "循环条件超时（ms）",
		description:
			"`/loop --while` / `--until` 条件命令的最大等待，超时视为损坏并停止循环。设 0 为无限等待",
		options: [
			{ value: "0", label: "Unlimited" },
			{ value: "10000", label: "10 秒" },
			{ value: "30000", label: "30 秒" },
			{ value: "120000", label: "2 分钟" },
		],
	},
});

// Input and startup
export const cfgComposerRecallClearedDrafts = register({
	id: "composer.recallClearedDrafts",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "召回已清除草稿",
		get description() {
			return `用 ${formatKeyHint("ctrl+c")} 清空的草稿保留在本地 ${formatKeyHints(["up", "down"])} 历史中直到退出；关闭此项只影响之后的清空`;
		},
	},
});

export const cfgDoubleEscapeAction = register({
	id: "doubleEscapeAction",
	type: "enum",
	values: ["rewind", "tree", "none"] as const,
	default: "rewind",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "双击 Esc 操作",
		get description() {
			return `编辑器为空时连按两次 ${formatKeyHint("escape")} 的行为：打开记录回退选择器、打开会话树，或什么都不做`;
		},
	},
});

export const cfgBareExitOnEmptySession = register({
	id: "input.bareExitOnEmptySession",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "空会话裸命令退出",
		description:
			"首条消息前提交恰为 `exit`、`quit` 或 `q`（不分大小写）时直接退出，而非发给模型",
	},
});

export const cfgConfirmExit = register({
	id: "input.confirmExit",
	type: "enum",
	values: ["off", "double", "confirm"] as const,
	default: "off",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "退出确认",
		get description() {
			return `编辑器为空时按 ${formatKeyHint("ctrl+d")} 在退出前的行为：什么都不做（立即退出）、要求在片刻内再按一次，或请求确认`;
		},
	},
});

export const cfgConfirmClear = register({
	id: "input.confirmClear",
	type: "enum",
	values: ["off", "double", "confirm"] as const,
	default: "off",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "清除确认",
		get description() {
			return `输入框非空时按 ${formatKeyHint("ctrl+c")} 在清空前的行为：什么都不做（立即清空）、要求在片刻内再按一次，或请求确认`;
		},
	},
});

export const cfgConfirmInterrupt = register({
	id: "input.confirmInterrupt",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "停止回合前确认",
		get description() {
			return `主代理回合运行时按 ${formatKeyHint("escape")} 会先询问再停止；停止控件仍然立即停止`;
		},
	},
});

export const cfgBareSlashCommands = register({
	id: "input.bareSlashCommands",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "裸斜杠命令",
		description:
			"提交恰为命令名（不带前导 `/`，如 `model`、`compact`）时运行对应斜杠命令；会话已有消息后需连按两次 Enter 确认",
	},
});

/** Submitted texts that can act as the continue shortcut. */
const CONTINUE_SHORTCUTS: readonly string[] = [".", "c"];

export const cfgContinueShortcuts = register({
	id: "input.continueShortcuts",
	type: "array",
	default: CONTINUE_SHORTCUTS,
	items: { values: CONTINUE_SHORTCUTS, label: "continue shortcut" },
	ui: {
		tab: "interaction",
		group: "Input",
		label: "继续快捷键",
		description:
			"仅提交其中之一时，会在不发送消息的情况下恢复代理，并中断正在运行的回合；未选中的会作为普通消息发送",
		options: [
			{ value: ".", label: "." },
			{
				value: "c",
				label: "c",
				description: "当 /guided-goal 访谈在提问时，作为普通回复发送",
			},
		],
	},
});

/**
 * Whether submitting exactly `text` is a configured continue shortcut. While the agent is
 * `answering` questions (a /guided-goal interview) a letter or digit is a plausible reply,
 * so only punctuation shortcuts apply.
 */
export function isContinueShortcut(settings: Settings, text: string, answering: boolean): boolean {
	if (answering && /[\p{L}\p{N}]/u.test(text)) return false;
	return cfgContinueShortcuts.get(settings).includes(text);
}

export const cfgTreeFilterMode = register({
	id: "treeFilterMode",
	type: "enum",
	values: TREE_FILTER_MODES,
	default: "branches",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "会话树过滤",
		description: "打开会话树时的默认过滤模式",
	},
});

export const cfgAutocompleteMaxVisible = register({
	id: "autocompleteMaxVisible",
	prepaint: true,
	type: "number",
	default: 10,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "自动补全条目数",
		description: "自动补全下拉的最大可见条目（3–20）",
		options: [
			{ value: "3", label: "3 items" },
			{ value: "5", label: "5 items" },
			{ value: "7", label: "7 items" },
			{ value: "10", label: "10 items" },
			{ value: "15", label: "15 items" },
			{ value: "20", label: "20 items" },
		],
	},
});

export const cfgSpellingTypoDetection = register({
	id: "spelling.typoDetection",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "错别字检测（macOS）",
		description: "用已启用的 macOS 词典标记提示词中的拼写错误",
		condition: "macOS",
	},
});

export const cfgSpellingAutocomplete = register({
	id: "spelling.autocomplete",
	type: "enum",
	values: WORD_COMPLETION_METHODS,
	default: "auto",
	ui: {
		tab: "interaction",
		group: "Input",
		label: "单词自动补全",
		get description() {
			return `以内联提示显示预测的词补全：${formatKeyHint("tab")} 接受并加空格，${formatKeyHint("right")} 接受不加空格`;
		},
		options: [
			{ value: "off", label: "Off", description: "No word completion" },
			{
				value: "auto",
				label: "Auto",
				description: "N-gram（无需下载）",
			},
			{ value: "ngram", label: "N-gram", description: "从提示词历史学习你的词汇" },
			{
				value: "smollm",
				label: "SmolLM",
				description: "设备端小语言模型，与 N-gram 混合（首次使用下载权重）",
			},
			...(process.platform === "darwin"
				? [{ value: "apple" as const, label: "Apple", description: "macOS 词典补全" }]
				: []),
		],
	},
});

export const cfgComposerPredictions = register({
	id: "composer.predictions",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Composer 预测",
		get description() {
			return `回合完成后，让当前模型预测你的下一条消息，并以幽灵文本显示在空的输入框中；${formatKeyHint("tab")} 或 ${formatKeyHint("right")} 可插入而不发送。额外用量：每个完成的回合都会对整段会话多发一次计费请求（计入 /stats）`;
		},
	},
});

export const cfgComposerPredictionAlternatives = register({
	id: "composer.predictionAlternatives",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "预测备选项",
		get description() {
			return `最多请求四个不同预测而非一个，最可能的在前。幽灵文本显示与你草稿匹配的第一个；插入一个后，再按 ${formatKeyHint("tab")} 可选另一个。同一次请求会多返回少量输出词元`;
		},
		condition: "composerPredictionsEnabled",
	},
});

/** Below this a prediction has no time to arrive before the request is abandoned. */
const PREDICTION_TIMEOUT_MIN_MS = 1_000;

/** Fails the load on a typo or a value `AbortSignal.timeout` would throw on, instead of silently reading the default. */
function validatePredictionTimeoutMs(value: unknown): void {
	if (value === undefined || value === null) return;
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		value < PREDICTION_TIMEOUT_MIN_MS ||
		value > Number.MAX_SAFE_INTEGER
	) {
		throw new Error(
			`composer.predictionTimeoutMs 必须是毫秒数，取值从 ${PREDICTION_TIMEOUT_MIN_MS} up, got ${JSON.stringify(value)}`,
		);
	}
}

export const cfgComposerPredictionTimeoutMs = register({
	id: "composer.predictionTimeoutMs",
	type: "number",
	default: 15_000,
	validate: validatePredictionTimeoutMs,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "预测超时",
		get description() {
			return "等待预测结果的时长；届时仍未到达的预测将不再显示。在预测经常超时的慢速服务商上可调高该值";
		},
		condition: "composerPredictionsEnabled",
		options: [
			{ value: "5000", label: "5 seconds" },
			{ value: "15000", label: "15 秒" },
			{ value: "30000", label: "30 秒" },
			{ value: "60000", label: "1 分钟" },
		],
	},
});

export const cfgSpellingAutocorrect = register({
	id: "spelling.autocorrect",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "自动纠正（macOS）",
		description: "对完成的单词应用高置信度的 macOS 拼写纠正",
		condition: "macOS",
	},
});

export const cfgEmojiAutocomplete = register({
	id: "emojiAutocomplete",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "Emoji 自动补全",
		description: "从 `:name:` 短码建议 emoji，并展开 `:D` 或 `:-)` 之类文本表情",
	},
});

export const cfgPasteLargeMenuThreshold = register({
	id: "paste.largeMenuThreshold",
	type: "number",
	default: 100,
	ui: {
		tab: "interaction",
		group: "Input",
		label: "大粘贴菜单",
		description:
			"当粘贴达到此行数时，提供菜单将其包进代码块、包进 XML 标签或保存到文件。0 禁用菜单（大粘贴仍会折叠为碎片）。",
		options: [
			{ value: "0", label: "Off" },
			{ value: "100", label: "100 lines" },
			{ value: "250", label: "250 lines" },
			{ value: "500", label: "500 lines" },
			{ value: "1000", label: "1000 行" },
		],
	},
});

export const cfgStartupQuiet = register({
	id: "startup.quiet",
	prepaint: true,
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "安静启动",
		description: "跳过欢迎屏与启动状态消息",
	},
});

export const cfgStartupModelScopeNotice = register({
	id: "startup.modelScopeNotice",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "模型范围提示",
		description:
			"启动时列出 Ctrl+P 循环的模型（当 --models 或 enabledModels 限定了范围）。Quiet Startup 仍会抑制它。",
	},
});

export const cfgStartupShowSplash = register({
	id: "startup.showSplash",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "显示启动画面",
		description:
			"在正常交互启动时显示完整的动画设置画面，而不重新运行设置。Quiet Startup 以及降低或无动效设置仍会抑制它。",
	},
});

export const cfgStartupSetupWizard = register({
	id: "startup.setupWizard",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "安装向导",
		description: "每个 setup 版本只显示一次新增的引导步骤",
	},
});

export const cfgStartupCheckUpdate = register({
	id: "startup.checkUpdate",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "检查更新",
		description: "启动时检查 omp 更新",
	},
});

export const cfgUpdateChannel = register({
	id: "update.channel",
	type: "enum",
	values: ["stable", "canary"] as const,
	default: "stable",
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "更新频道",
		description: "omp update 与启动更新检查使用的更新频道",
		options: [
			{ value: "stable", label: "Stable" },
			{ value: "canary", label: "Canary（金丝雀版）" },
		],
	},
});

/**
 * Background self-update: a launch that finds a newer release installs it the
 * way `omp update` would, showing progress beside the welcome banner's version;
 * the next launch runs it. Ignored where omp cannot update itself (Tern, Nix, a
 * source checkout). Offered by the setup wizard.
 */
export const cfgUpdateAuto = register({
	id: "update.auto",
	type: "boolean",
	default: false,
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "自动更新",
		description: "启动时在后台安装 omp 更新；下次启动运行新版本",
	},
});

export const cfgMarketplaceAutoUpdate = register({
	id: "marketplace.autoUpdate",
	type: "enum",
	values: ["off", "notify", "auto"] as const,
	default: "notify",
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "Marketplace 自动更新",
		description: "启动时检查插件更新",
		options: [
			{ value: "off", label: "Off", description: "不检查插件更新" },
			{ value: "notify", label: "Notify", description: "启动时检查，有更新时通知" },
			{ value: "auto", label: "Auto", description: "启动时检查并自动安装更新" },
		],
	},
});

export const cfgStartupChangelogMode = register({
	id: "startup.changelogMode",
	type: "enum",
	values: ["summary", "expanded", "hidden"] as const,
	default: "summary",
	ui: {
		tab: "interaction",
		group: "启动与更新",
		label: "启动更新日志",
		description: "选择更新说明显示为摘要、完整详情，或保持隐藏",
		options: [
			{
				value: "summary",
				label: "Summary",
				description: "显示发布与变更计数及 /changelog 提示",
			},
			{
				value: "expanded",
				label: "Expanded",
				description: "完整显示近期发布说明",
			},
			{
				value: "hidden",
				label: "Hidden",
				description: "启动时不显示发布说明",
			},
		],
	},
});

export const cfgMagicKeywordsEnabled = register({
	id: "magicKeywords.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "魔法关键词",
		label: "魔法关键词",
		description: `为独立的 ${MAGIC_KEYWORDS.map(keyword => keyword.word).join(", ")} 关键字启用隐藏提示`,
	},
});

/** One `magicKeywords.<id>` toggle per registered keyword, keyed by keyword id. */
export const cfgMagicKeyword = Object.fromEntries(
	MAGIC_KEYWORDS.map(keyword => [
		keyword.id,
		register({
			id: `magicKeywords.${keyword.id}`,
			type: "boolean",
			default: true,
			ui: { tab: "interaction", group: "魔法关键词", label: keyword.label, description: keyword.description },
		}),
	]),
) as Record<MagicKeywordId, Setting<boolean>>;

// Notifications
export const cfgCompletionNotify = register({
	id: "completion.notify",
	type: "enum",
	values: ["on", "off"] as const,
	default: "on",
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "完成通知",
		description: "代理完成回合或计划可审批时通知",
	},
});

export const cfgErrorNotify = register({
	id: "error.notify",
	type: "enum",
	values: ["on", "off"] as const,
	default: "off",
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "错误通知",
		description: "代理因错误停止时通知",
	},
});

export const cfgAskTimeout = register({
	id: "ask.timeout",
	type: "number",
	default: 0,
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "Ask 超时",
		description:
			"经过此秒数后提交 ask 表单的当前值（你预选的答案）（0 禁用）。同样约束 cfg:// 批准提示；未回答的批准会拒绝写入而非自动提交",
		options: [
			{ value: "0", label: "Disabled" },
			{ value: "15", label: "15 seconds" },
			{ value: "30", label: "30 seconds" },
			{ value: "60", label: "60 seconds" },
			{ value: "120", label: "120 seconds" },
		],
	},
});

/**
 * `ask.timeout` in the milliseconds dialogs consume, or `undefined` for no
 * deadline. Shared by the ask tool and the `cfg://` approval prompt so the
 * setting means the same thing everywhere it is honored.
 */
export function askTimeoutMs(settings: Settings): number | undefined {
	const timeoutSeconds = cfgAskTimeout.get(settings);
	return timeoutSeconds === 0 ? undefined : timeoutSeconds * 1000;
}

export const cfgAskNotify = register({
	id: "ask.notify",
	type: "enum",
	values: ["on", "off"] as const,
	default: "on",
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "Ask 通知",
		description: "ask 工具等待输入时通知",
	},
});

export const cfgPtyNotify = register({
	id: "pty.notify",
	type: "enum",
	values: ["on", "off"] as const,
	default: "on",
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "控制台通知",
		description: "交互控制台（bash `pty`）等待你时通知",
	},
});

export const cfgRecapEnabled = register({
	id: "recap.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "空闲回顾",
		description: "终端空闲后生成一段 LLM 简报说明当前进展",
	},
});

export const cfgRecapIdleSeconds = register({
	id: "recap.idleSeconds",
	type: "number",
	default: 240,
	ui: {
		tab: "interaction",
		group: "Notifications",
		label: "空闲回顾延迟",
		description: "显示回顾前等待的空闲秒数",
		options: [
			{ value: "60", label: "1 minute" },
			{ value: "120", label: "2 minutes" },
			{ value: "240", label: "4 minutes" },
			{ value: "300", label: "5 minutes" },
			{ value: "600", label: "10 minutes" },
		],
	},
});

/** Idle recap policy (`recap.*`). */
export const cfgRecap = combine({ enabled: cfgRecapEnabled, idleSeconds: cfgRecapIdleSeconds });
