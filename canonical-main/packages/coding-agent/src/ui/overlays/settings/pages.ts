/** The settings window's pages: label and lead sentence per settings tab. */
import type { SettingTab } from "../../../config/settings-defs";

/** A settings page's title and the sentence under it. */
export interface SettingsPage {
	readonly label: string;
	readonly lead: string;
}

export const SETTINGS_PAGES: Readonly<Record<SettingTab, SettingsPage>> = {
	appearance: { label: "Appearance", lead: "主题、输入框、状态栏与会话记录的呈现。" },
	model: { label: "Model", lead: "思考、采样、系统提示词、重试和辅助模型。" },
	interaction: { label: "Interaction", lead: "输入、审批、通知、语音与启动行为。" },
	context: { label: "Context", lead: "模型看到什么、会话何时以及如何压缩。" },
	memory: { label: "Memory", lead: "omp 跨会话记住什么、存在哪里。" },
	files: { label: "Files", lead: "文件如何读取、摘要与编辑，以及语言服务器。" },
	shell: { label: "Shell", lead: "bash 工具与 eval 运行时。" },
	tools: { label: "Tools", lead: "模型拥有哪些工具、工具限制与外部集成。" },
	tasks: { label: "Tasks", lead: "模式、子代理、隔离与自定义命令。" },
	providers: { label: "Providers", lead: "服务、服务商协议、超时与隐私。" },
};
