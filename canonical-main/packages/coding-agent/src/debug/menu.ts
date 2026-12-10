/**
 * The debug tools: the `/debug` menu's entries and its subcommands
 * (`/debug request` runs one directly). Kept apart from the tools themselves
 * so the slash command lists them without loading the tools.
 */

/** Days of disuse after which `/debug clear-cache` removes a session's saved tool outputs. */
export const ARTIFACT_CACHE_MAX_AGE_DAYS = 30;

/** Every debug tool: its id (the subcommand), menu label and description. */
export const DEBUG_TOOLS = [
	{ id: "open-artifacts", label: "打开：产物文件夹", detail: "在文件管理器中打开会话产物" },
	{ id: "performance", label: "报告：性能问题", detail: "分析 CPU、复现问题，然后打包" },
	{ id: "work", label: "分析：任务调度", detail: "打开最近 30 秒的火焰图" },
	{ id: "dump", label: "报告：转储会话", detail: "Create report bundle immediately" },
	{ id: "memory", label: "报告：内存问题", detail: "内存统计 + 打包" },
	{ id: "logs", label: "查看：最近日志", detail: "Show last 50 log entries" },
	{ id: "system", label: "查看：系统信息", detail: "Show environment details" },
	{ id: "terminal", label: "查看：终端状态", detail: "子协议、几何尺寸、回滚策略" },
	{ id: "protocols", label: "测试：终端协议", detail: "样式、链接、文字尺寸、图形、通知" },
	{
		id: "request",
		label: "视图：实时服务商请求",
		detail: "每个代理的当前请求：阶段、计时、重试与请求头",
	},
	{ id: "raw-sse", label: "查看：原始 SSE（服务器推送事件）流", detail: "Show live provider SSE frames" },
	{
		id: "remote-debugger",
		label: "启动：JS 远程调试器",
		detail: "暴露 JavaScriptCore（JS 引擎）检查器套接字（实验性）",
	},
	{ id: "transcript", label: "Export: TUI transcript", detail: "将可见的 TUI 对话写入临时 txt 文件" },
	{
		id: "clear-cache",
		label: "清理：产物缓存",
		detail: `Remove saved tool outputs from sessions unused for ${ARTIFACT_CACHE_MAX_AGE_DAYS} days`,
	},
] as const;

/** A debug tool's id. */
export type DebugTool = (typeof DEBUG_TOOLS)[number]["id"];

/** Whether `id` names a debug tool. */
export function isDebugTool(id: string): id is DebugTool {
	return DEBUG_TOOLS.some(tool => tool.id === id);
}
