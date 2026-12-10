/**
 * The theme file format: the JSON users write under the custom themes
 * directory and the built-in palettes ship in. Unchanged from the format omp
 * has always read, so existing custom themes keep loading.
 */

/** A color as a theme file writes it: `#rrggbb` (or any CSS color), a 256-color index, a `vars` name, or `""` for the terminal default. */
export type ColorValue = string | number;

/** Foreground color tokens a theme file declares. */
export const FOREGROUND_KEYS = [
	"accent",
	"border",
	"borderAccent",
	"borderMuted",
	"success",
	"error",
	"warning",
	"muted",
	"dim",
	"text",
	"assistantMessageText",
	"thinkingText",
	"userMessageText",
	"customMessageText",
	"customMessageLabel",
	"toolTitle",
	"toolOutput",
	"mdHeading",
	"mdLink",
	"mdExtensionLink",
	"mdLinkUrl",
	"mdCode",
	"mdCodeBlock",
	"mdCodeBlockBorder",
	"mdQuote",
	"mdQuoteBorder",
	"mdHr",
	"mdListBullet",
	"toolDiffAdded",
	"toolDiffRemoved",
	"toolDiffContext",
	"syntaxComment",
	"syntaxKeyword",
	"syntaxFunction",
	"syntaxVariable",
	"syntaxString",
	"syntaxNumber",
	"syntaxType",
	"syntaxOperator",
	"syntaxPunctuation",
	"thinkingOff",
	"thinkingMinimal",
	"thinkingLow",
	"thinkingMedium",
	"thinkingHigh",
	"thinkingXhigh",
	"thinkingMax",
	"bashMode",
	"pythonMode",
	"btwMode",
	"statusLineSep",
	"statusLineModel",
	"statusLinePath",
	"statusLineGitClean",
	"statusLineGitDirty",
	"statusLineContext",
	"statusLineSpend",
	"statusLineStaged",
	"statusLineDirty",
	"statusLineUntracked",
	"statusLineOutput",
	"statusLineCost",
	"statusLineSubagents",
	"subagent1",
	"subagent2",
	"subagent3",
	"subagent4",
	"subagent5",
	"subagent6",
] as const;

/** Background color tokens a theme file declares. */
export const BACKGROUND_KEYS = [
	"selectedBg",
	"userMessageBg",
	"customMessageBg",
	"toolPendingBg",
	"toolSuccessBg",
	"toolErrorBg",
	"statusLineBg",
] as const;

export type ForegroundKey = (typeof FOREGROUND_KEYS)[number];
export type BackgroundKey = (typeof BACKGROUND_KEYS)[number];

const FOREGROUND_KEY_SET: ReadonlySet<string> = new Set(FOREGROUND_KEYS);

/** Whether `key` names a foreground color (config values that pick a theme color, e.g. a role's badge color). */
export function isForegroundKey(key: string): key is ForegroundKey {
	return FOREGROUND_KEY_SET.has(key);
}

/**
 * Tokens a theme may leave out. `thinkingMax` falls back to `thinkingXhigh`,
 * `btwMode` to `accent`, `mdExtensionLink` is derived from `mdLink` and
 * `text`, the rest paint in the terminal default.
 */
export const OPTIONAL_KEYS: Readonly<Record<string, true>> = {
	assistantMessageText: true,
	btwMode: true,
	mdExtensionLink: true,
	thinkingMax: true,
	subagent1: true,
	subagent2: true,
	subagent3: true,
	subagent4: true,
	subagent5: true,
	subagent6: true,
};

export type SymbolPreset = "unicode" | "nerd" | "ascii";

export const SYMBOL_PRESET_NAMES: readonly SymbolPreset[] = ["unicode", "nerd", "ascii"];

/** `symbols.spinnerFrames`: one list for both spinners, or per spinner. */
export type SpinnerFramesOverride = string[] | { status?: string[]; activity?: string[] };

/** A theme file. */
export interface ThemeJson {
	$schema?: string;
	name: string;
	vars?: Record<string, ColorValue>;
	colors: Partial<Record<ForegroundKey | BackgroundKey, ColorValue>>;
	export?: { pageBg?: ColorValue; cardBg?: ColorValue; infoBg?: ColorValue };
	/** The terminal the theme was made for; `ansi` (16 entries) is the palette colorful markdown paints from. */
	terminal?: {
		background?: ColorValue;
		foreground?: ColorValue;
		chrome?: ColorValue;
		widget?: ColorValue;
		ansi?: ColorValue[];
	};
	symbols?: {
		preset?: SymbolPreset;
		overrides?: Record<string, string>;
		spinnerFrames?: SpinnerFramesOverride;
	};
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isColor(value: unknown): value is ColorValue {
	return typeof value === "string" || typeof value === "number";
}

function isFrameList(value: unknown): value is string[] {
	return Array.isArray(value) && value.length > 0 && value.every(frame => typeof frame === "string");
}

function checkColorRecord(value: unknown, path: string, errors: string[]): void {
	if (value === undefined) return;
	if (!isObject(value)) {
		errors.push(`${path} 必须是对象`);
		return;
	}
	for (const key in value) {
		if (!isColor(value[key])) errors.push(`${path}.${key} 必须是字符串或数字`);
	}
}

function checkSymbols(value: unknown, errors: string[]): void {
	if (value === undefined) return;
	if (!isObject(value)) {
		errors.push("symbols 必须是对象");
		return;
	}
	const { preset, overrides, spinnerFrames } = value;
	if (preset !== undefined && !SYMBOL_PRESET_NAMES.includes(preset as SymbolPreset)) {
		errors.push(`symbols.preset 必须是 ${SYMBOL_PRESET_NAMES.join(", ")} 之一`);
	}
	if (overrides !== undefined) {
		if (!isObject(overrides)) errors.push("symbols.overrides 必须是对象");
		else {
			for (const key in overrides) {
				if (typeof overrides[key] !== "string") errors.push(`symbols.overrides.${key} 必须是字符串`);
			}
		}
	}
	if (spinnerFrames === undefined || isFrameList(spinnerFrames)) return;
	if (!isObject(spinnerFrames)) {
		errors.push("symbols.spinnerFrames 必须是非空字符串数组或 { status?, activity? }");
		return;
	}
	const { status, activity } = spinnerFrames;
	if (status === undefined && activity === undefined) {
		errors.push("symbols.spinnerFrames 必须设置 status 或 activity");
	}
	if (status !== undefined && !isFrameList(status))
		errors.push("symbols.spinnerFrames.status 必须是非空字符串数组");
	if (activity !== undefined && !isFrameList(activity)) {
		errors.push("symbols.spinnerFrames.activity 必须是非空字符串数组");
	}
}

/**
 * Check a parsed custom theme file. Throws one error naming the theme, every
 * missing required color (grouped) and every malformed field.
 */
export function validateThemeJson(name: string, value: unknown): ThemeJson {
	if (!isObject(value)) throw new Error(`无效主题 "${name}"：文件必须包含 JSON 对象`);
	const errors: string[] = [];
	const missing: string[] = [];
	if (typeof value.name !== "string") errors.push("name 必须是字符串");
	if (value.$schema !== undefined && typeof value.$schema !== "string") errors.push("$schema 必须是字符串");
	checkColorRecord(value.vars, "vars", errors);
	const colors = value.colors;
	if (!isObject(colors)) errors.push("colors 必须是对象");
	else {
		for (const key of [...FOREGROUND_KEYS, ...BACKGROUND_KEYS]) {
			const color = colors[key];
			if (color === undefined) {
				if (OPTIONAL_KEYS[key] !== true) missing.push(key);
			} else if (!isColor(color)) errors.push(`colors.${key} 必须是字符串或数字`);
		}
	}
	checkColorRecord(value.export, "export", errors);
	const terminal = value.terminal;
	if (terminal !== undefined) {
		if (!isObject(terminal)) errors.push("terminal 必须是对象");
		else {
			const { ansi, ...rest } = terminal;
			checkColorRecord(rest, "terminal", errors);
			if (ansi !== undefined && (!Array.isArray(ansi) || ansi.length !== 16 || !ansi.every(isColor))) {
				errors.push("terminal.ansi 必须恰好包含 16 种颜色");
			}
		}
	}
	checkSymbols(value.symbols, errors);
	if (missing.length === 0 && errors.length === 0) return value as unknown as ThemeJson;
	let message = `Invalid theme "${name}":`;
	if (missing.length > 0) {
		message += `\\n\\n缺少必需的颜色令牌：\\n${missing.map(key => `  - ${key}`).join("\n")}`;
		message += `

请将这些颜色添加到主题的 "colors" 对象中。`;
		message += `
参考内置主题（dark.json、light.json）的取值。`;
	}
	if (errors.length > 0) message += `\n\nValidation error:\n${errors.map(error => `  - ${error}`).join("\n")}`;
	throw new Error(message);
}

const THINKING_COLORS: Readonly<Record<string, ForegroundKey>> = {
	off: "thinkingOff",
	minimal: "thinkingMinimal",
	low: "thinkingLow",
	medium: "thinkingMedium",
	high: "thinkingHigh",
	xhigh: "thinkingXhigh",
	max: "thinkingMax",
};

/** Color of a thinking/effort level (`off`…`max`: borders, badges); unknown levels take `thinkingOff`. */
export function thinkingColor(level: string): ForegroundKey {
	return THINKING_COLORS[level] ?? "thinkingOff";
}
