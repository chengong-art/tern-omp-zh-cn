import type { CommandMetadata } from "@oh-my-pi/pi-utils/cli";

export const acpHelp = {
	description: "以 stdio 方式将 omp 作为 ACP（Agent Client Protocol）服务器运行",
} satisfies CommandMetadata;

export const agentsHelp = { description: "Manage bundled task agents" } satisfies CommandMetadata;

export const anonymizeHelp = {
	description:
		"生成会话及其子代理的可分享副本：轮次内容打码、元数据保留、路径和字面量替换为一致的模拟 token",
} satisfies CommandMetadata;

export const authHelp = {
	description:
		"以 JSON 导出或导入已存储的服务商凭据（API key 与 OAuth 登录），或查看/设置加密它们的密钥",
} satisfies CommandMetadata;

export const authBrokerHelp = {
	description: "管理 omp auth-broker（凭据保管库）",
} satisfies CommandMetadata;

export const authGatewayHelp = {
	description:
		"运行 auth-gateway：以配置的 broker 为后端的 HTTP 正向代理，或在 stdio 上以 JSON lines 使用你自己的凭据",
} satisfies CommandMetadata;

export const benchHelp = {
	description:
		"模型基准测试：TTFT/prefill 与 decode 吞吐量（含 p50/p95），覆盖 chat、prefill、generation 和 prompt-cache 负载，或单用户与并行负载对比（--detailed）",
} satisfies CommandMetadata;

/** Root help description for managing omp's Chrome extension and relay. */
export const browserRelayHelp = {
	description:
		"安装或同步 omp Chrome 扩展（其原生宿主承载浏览器中继），或以无调试提示条方式重启 Chrome",
} satisfies CommandMetadata;

export const cleanseHelp = {
	description: "用加权并行子代理检测并修复项目诊断",
} satisfies CommandMetadata;

export const collabHelp = {
	description:
		"列出活跃本地 Collab 主机元数据（不含 URL）；用 collab link <instanceId|pid> 获取控制链接（--view 为只读）",
} satisfies CommandMetadata;

export const clipHelp = {
	description: "将 /record 录制上传到 live.omp.sh 作为公开片段并打印其 URL",
} satisfies CommandMetadata;

export const commitHelp = { description: "生成 commit message 并更新 changelog" } satisfies CommandMetadata;

export const completionsHelp = {
	description: "打印 shell 补全脚本（bash、zsh 或 fish）",
} satisfies CommandMetadata;

export const completeHelp = { hidden: true } satisfies CommandMetadata;

export const compressHelp = {
	description: "将文本文件改写为紧凑 prompt 语域，并报告丢弃的内容",
} satisfies CommandMetadata;

export const configHelp = { description: "Manage configuration settings" } satisfies CommandMetadata;

export const debugHelp = {
	description:
		"从另一个终端对运行中的 omp 做性能剖析、导出报告包或收集内存统计（SIGUSR2；结果在 ~/.omp/reports）。只能信号在 ~/.omp/debug/<pid>.ready 中宣告该处理器的 omp 会话。目标的主事件循环必须回来应答：卡死的主线程做不到",
} satisfies CommandMetadata;

export const dryBalanceHelp = {
	description: "对随机 session id 干跑 OAuth 账号均衡",
} satisfies CommandMetadata;

export const galleryHelp = {
	description: "在确定性可视化画廊中预览 tool、composer 和状态栏渲染器",
} satisfies CommandMetadata;

export const gcHelp = { description: "Run storage garbage collection" } satisfies CommandMetadata;
export const ifBenchHelp = {
	description:
		"基准测试指令遵循与工作记忆：一条缓存的 glyph 数组操作线程，附带移动的猫叫指令",
} satisfies CommandMetadata;
/** Short help for the working-memory retrieval and sorting span benchmark. */
export const wmBenchHelp = {
	description:
		"估计可靠的工作记忆容量：对逐渐增大的韩语/中文人名乱序列表做过滤与数值排序",
} satisfies CommandMetadata;

/** Short help for the incompressible knowledge and memorization parameter-size benchmark. */
export const sizeBenchHelp = {
	description:
		"用不可压缩的 Wikidata 事实与公共领域文本背诵来估计模型参数量与记忆特征",
} satisfies CommandMetadata;
export const gitHelp = {
	description: "交互式全屏 git UI：分栏 diff 查看器、暂存侧栏和 commit 编辑器",
} satisfies CommandMetadata;

export const findHelp = {
	description: "语义搜索：描述一个行为，返回实现它的文件与行范围",
} satisfies CommandMetadata;

export const grepHelp = { description: "Test grep tool" } satisfies CommandMetadata;

export const grievancesHelp = {
	description: "查看、清理或上报已报告的工具问题（auto-QA grievance）",
} satisfies CommandMetadata;

export const loginHelp = {
	description: "登录模型服务商（/login 的终端版）",
} satisfies CommandMetadata;

export const imagesHelp = {
	description: "检查、诊断、探测并清理图片发布后端",
} satisfies CommandMetadata;

export const installHelp = {
	description: "安装或链接扩展包（`plugin install`/`plugin link` 的别名）",
} satisfies CommandMetadata;

export const joinHelp = { description: "加入共享协作会话（同 /join）" } satisfies CommandMetadata;

export const modelsHelp = { description: "列出、搜索并刷新可用模型" } satisfies CommandMetadata;

export const pluginHelp = { description: "管理插件（安装、卸载、列出等）" } satisfies CommandMetadata;

/** Help shared by the command registry and `omp mv --help`. */
export const mvHelp = {
	description: "移动一个文件夹及其 OMP 会话、提示词历史与回顾",
} satisfies CommandMetadata;

export const playHelp = {
	description: "在终端回放 /record 会话录制（空格暂停，q 退出）",
} satisfies CommandMetadata;

export const predictHelp = {
	description: "输入 prompt，实时对比各词补全引擎的 ghost text",
} satisfies CommandMetadata;

export const psHelp = {
	description: "列出并控制守护进程监管的后台进程（logs、stop、kill、restart）",
} satisfies CommandMetadata;

export const readHelp = {
	description: "显示 read 工具对路径、URL 或内部 URI 会返回的内容",
} satisfies CommandMetadata;
export const renderHelp = {
	description: "经生产记录管线绘制会话的整个线程（含重绘计时）",
} satisfies CommandMetadata;

export const renderSystemHelp = {
	description:
		"打印在当前目录中新建会话所发送的系统提示词：包含设置、技能、规则、上下文文件、扩展和 MCP 工具",
} satisfies CommandMetadata;

export const sayHelp = {
	description: "用本地 TTS 引擎合成文本并通过扬声器播放",
} satisfies CommandMetadata;

export const searchHelp = { description: "Test web search providers" } satisfies CommandMetadata;

export const secretsHelp = {
	description: "列出、添加、删除或重命名加密的命名机密",
} satisfies CommandMetadata;

export const sessionHelp = {
	description: "传输、导入已保存的会话，或检查其归属",
} satisfies CommandMetadata;

export const shareHelp = {
	description: "通过加密链接分享已保存会话（同 /share）",
} satisfies CommandMetadata;

export const setupHelp = {
	description: "运行引导设置或为可选功能安装依赖",
} satisfies CommandMetadata;

export const shellHelp = { description: "Interactive shell console" } satisfies CommandMetadata;

const NATIVE_SHELL_DESCRIPTIONS = {
	zsh: "在内置 shell 引擎上运行 zsh 5.9（所有参数传给 zsh）",
	bash: "在内置 shell 引擎上运行 bash 5.3（所有参数传给 bash）",
	sh: "在内置 shell 引擎上运行 POSIX sh（所有参数传给 sh）",
} as const;

/** `omp zsh|bash|sh`: the whole command line after the word goes to the shell. */
export function nativeShellHelp(name: keyof typeof NATIVE_SHELL_DESCRIPTIONS) {
	return {
		description: NATIVE_SHELL_DESCRIPTIONS[name],
		args: {
			args: {
				kind: "string",
				description: `原样传给 ${name} 的参数（选项、-c COMMAND、脚本及其参数）`,
				multiple: true,
			},
		},
	} satisfies CommandMetadata;
}

export const skillHelp = {
	description: "在 Skillshare 注册表（skills.omp.sh）安装、搜索、发布并管理技能",
} satisfies CommandMetadata;
export const spotHelp = {
	description:
		"以热度着色打印文件（或 stdin）的前 1 MiB，并将其中非空行与 Stencil Spotlight 一同排序",
} satisfies CommandMetadata;

export const sshHelp = { description: "Manage SSH host configurations" } satisfies CommandMetadata;

export const statsHelp = {
	description: "查看用量统计与 composer 预测采纳率",
} satisfies CommandMetadata;

export const streamHelp = {
	description: "把本地 omp 会话画面与聊天广播到你的公开直播频道",
} satisfies CommandMetadata;

export const tinyModelsHelp = {
	description: "下载小型本地模型（会话标题、记忆、单词补全）",
} satisfies CommandMetadata;

export const tokenHelp = { description: "获取服务商的 API 密钥或 OAuth 令牌" } satisfies CommandMetadata;

export const toksHelp = {
	description: "用所有内置离线分词器（OpenAI、Claude、Qwen…）统计文件或文本",
} satisfies CommandMetadata;

export const ttsrHelp = {
	description: "查看并测试时间旅行流规则（TTSR）",
} satisfies CommandMetadata;

export const updateHelp = { description: "检查并安装更新" } satisfies CommandMetadata;

export const usageHelp = {
	description: "显示每个已认证账号的服务商用量限额",
} satisfies CommandMetadata;

export const worktreeHelp = {
	description: "列出或清除受管的 Git 与 ovnfs worktree，或在指定路径添加一个链接的 Git worktree",
} satisfies CommandMetadata;
