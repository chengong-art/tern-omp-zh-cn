/**
 * Automatic session-title settings: which generator names a session, how its
 * card icon shows, and what refreshes it: a todo replan, or the judge finding
 * it stale after a run of operator prompts since it last changed.
 */
import { register } from "../config/registry";

/** The `title.icons` styles. */
export const TITLE_ICONS = ["nf+emoji", "emoji", "boring"] as const;
/** How a session title shows its card icon: see {@link cfgTitleIcons}. */
export type TitleIcons = (typeof TITLE_ICONS)[number];

export const cfgTitleIcons = register({
	id: "title.icons",
	type: "enum",
	values: TITLE_ICONS,
	default: "nf+emoji",
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Title Icons",
		description: "置于新生成或 /rename 会话标题前的图标和短代码",
		options: [
			{
				value: "nf+emoji",
				label: "Nerd Font + Emoji",
				description: "Nerd Font 符号预设能渲染时用 Nerd Font 字形，否则用 emoji（默认）",
			},
			{ value: "emoji", label: "Emoji", description: "总是用 emoji" },
			{ value: "boring", label: "Boring", description: "纯标题：无图标无代码" },
		],
	},
});

export const cfgTitleGenerator = register({
	id: "title.generator",
	type: "enum",
	values: ["fork", "tiny"] as const,
	default: "fork",
	ui: {
		tab: "tasks",
		group: "Modes",
		label: "Title Generator",
		description: "用什么根据用户消息给无标题会话命名",
		options: [
			{
				value: "fork",
				label: "Fork",
				description:
					"会话模型上回复的旁路回合：读其 prompt 缓存，附卡片图标（默认）",
			},
			{ value: "tiny", label: "Tiny", description: "仅标题模型角色；无卡片的朴素标题" },
		],
	},
});

export const cfgTitleRefreshOnReplan = register({
	id: "title.refreshOnReplan",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Modes",
		label: "重规划时刷新标题",
		description: "待办 init 重规划后刷新生成的会话标题，除非标题由用户设置",
	},
});

export const cfgTitleRefreshAfterPrompts = register({
	id: "title.refreshAfterPrompts",
	type: "number",
	default: 0,
	ui: {
		tab: "tasks",
		group: "Modes",
		label: "Refresh Title After Prompts",
		description:
			"每这么多 operator 提示，询问 judge 模型生成的会话标题是否仍贴合对话，不贴合则重新生成",
		options: [
			{ value: "0", label: "Off", description: "Default" },
			{ value: "1", label: "Every prompt" },
			{ value: "3", label: "Every 3 prompts" },
			{ value: "5", label: "Every 5 prompts" },
			{ value: "10", label: "Every 10 prompts" },
		],
	},
});
