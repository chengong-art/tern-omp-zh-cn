import { Args, type CommandMetadata, Flags } from "@oh-my-pi/pi-utils/cli";
import { APP_NAME } from "@oh-my-pi/pi-utils/dirs";
import { formatKey, keyHintPlatform } from "@oh-my-pi/pi-tui/theme/keys";
import { CLI_THINKING_LEVELS } from "../thinking/cli-levels";
import { SERVICE_TIER_OPENAI_VALUES } from "../config/service-tier";
import { PREPAINT_MODES } from "../cli/prepaint";

export const launchHelp = {
	description: "AI coding assistant",
	hidden: true,
	args: {
		messages: Args.string({
			description: "要发送的消息（文件用 @ 前缀）",
			required: false,
			multiple: true,
		}),
	},
	flags: {
		model: Flags.string({
			description: '要使用的模型（模糊匹配："opus"、"gpt-5.2"；带服务商精确匹配："openai/gpt-5.2"）',
		}),
		smol: Flags.string({ description: "轻量任务用的小/快模型（或 PI_SMOL_MODEL 环境变量）" }),
		slow: Flags.string({ description: "深入分析用的慢速/推理模型（或 PI_SLOW_MODEL 环境变量）" }),
		plan: Flags.string({ description: "用于架构规划的计划模型（或 PI_PLAN_MODEL 环境变量）" }),
		preset: Flags.string({
			description: "以一个已保存的模型预设启动（使用该预设的角色模型与默认思考等级）",
		}),
		goal: Flags.string({
			description:
				"以目标模式全新开始（仅交互；绕过 autoResume；不带位置参数提示词、启动计划模式或显式恢复）",
		}),
		prewalk: Flags.boolean({
			description:
				"在计划的待办列表存在后，第一次编辑/写入时从当前模型切换到快速/便宜模型（默认关；见 prewalk.enabled）",
		}),
		"no-prewalk": Flags.boolean({
			description: "禁用 prewalk，包括 prewalk.auto，即使已设置 prewalk.enabled",
		}),
		"prewalk-into": Flags.string({ description: 'prewalk 的目标模型（默认 "smol" 角色）' }),
		"plan-yolo": Flags.boolean({
			description:
				"启动时强制只读计划模式，模型首次 resolve 调用时自动批准计划，然后切到 --plan-yolo-into 实现它",
		}),
		"plan-yolo-into": Flags.string({ description: 'plan-yolo 执行的目标模型（默认 "smol" 角色）' }),
		provider: Flags.string({ description: "要使用的服务商（旧版；建议用 --model）" }),
		"api-key": Flags.string({ description: "API key（默认取环境变量）" }),
		"system-prompt": Flags.string({ description: "系统提示词（默认：编程助手提示词）" }),
		"system-prompt-template": Flags.string({
			description: "系统提示词模板（与 --system-prompt 互斥）",
		}),
		"append-system-prompt": Flags.string({ description: "向系统提示词追加文本或文件内容" }),
		"agent-name": Flags.string({
			description: '按规则 `agents` 作用域匹配的 agent 名称（默认 "main"），不影响其它设置',
		}),
		"allow-home": Flags.boolean({ description: "允许在 ~ 启动而不自动切换到临时目录" }),
		profile: Flags.string({ description: "为认证、会话、设置与缓存使用隔离的配置档" }),
		alias: Flags.string({ description: "Create a shell shortcut for the selected profile and exit" }),
		cwd: Flags.string({ description: "启动目录（覆盖启动 cwd）" }),
		mode: Flags.string({
			description: "输出模式：text（默认）、json、rpc、acp 或 rpc-ui",
			options: ["text", "json", "rpc", "acp", "rpc-ui"],
		}),
		config: Flags.string({
			description: "为本次运行加载额外的 config.yml 式覆盖（可重复）",
			multiple: true,
		}),
		"add-dir": Flags.string({
			description: "添加工作目录之外的工作区目录（可重复）",
			multiple: true,
		}),
		print: Flags.boolean({ char: "p", description: "非交互模式：处理提示词后退出" }),
		continue: Flags.boolean({ char: "c", description: "Continue previous session" }),
		resume: Flags.string({ char: "r", description: "恢复会话（按 ID 前缀、路径，省略时打开选择器）" }),
		restore: Flags.string({
			description:
				"按 --resume 恢复会话，并继续其上一个进程未完成的工作（被中断的轮次和正在运行的子代理）",
		}),
		"from-claude": Flags.boolean({ description: "把 Claude Code 会话导入 OMP" }),
		"from-codex": Flags.boolean({ description: "把 Codex 会话导入 OMP" }),
		"from-agy": Flags.boolean({ description: "将 Antigravity CLI（agy）会话导入 OMP" }),
		"session-dir": Flags.string({ description: "会话存储与查找目录" }),
		"session-id": Flags.string({
			description: "用此 ID（小写 UUID）打开会话，或在该 ID 下新建一个会话",
		}),
		"no-session": Flags.boolean({ description: "不保存会话（临时）" }),
		models: Flags.string({
			description: `用于 ${formatKey("ctrl+p", { preset: "ascii", platform: keyHintPlatform() })} 轮换的逗号分隔模型模式`,
		}),
		"no-tools": Flags.boolean({
			description:
				"仅允许 --tools 中列出的内置工具；不加载 MCP、LSP、扩展、自定义工具或记忆",
		}),
		"no-judge": Flags.boolean({ description: "限制 judge 调用只能用当前模型的服务商" }),
		"no-spotlight": Flags.boolean({ description: "限制 Spotlight 调用只能用当前模型的服务商" }),
		offline: Flags.boolean({
			description: "限制辅助服务只能用当前模型的服务商（不是网络防火墙）",
		}),
		"no-lsp": Flags.boolean({ description: "禁用 LSP 工具、格式化与诊断" }),
		"no-pty": Flags.boolean({ description: "Disable PTY-based interactive bash execution" }),
		tools: Flags.string({
			description:
				"要启用的内置或扩展工具名，逗号分隔（默认：设置中启用的工具；见内置工具）",
		}),
		thinking: Flags.string({
			description: `设置思考等级：${CLI_THINKING_LEVELS.join(", ")}`,
			options: [...CLI_THINKING_LEVELS],
		}),
		"service-tier": Flags.string({
			description: "本会话的 OpenAI 服务层级（none 省略 service_tier）",
			options: [...SERVICE_TIER_OPENAI_VALUES],
		}),
		"hide-thinking": Flags.boolean({
			description: "在 TUI 输出中隐藏思考块（仅显示，不关闭模型思考）",
		}),
		advisor: Flags.boolean({
			description: "启用 advisor 运行时（被动审查每轮并注入批注）",
		}),
		"wait-async": Flags.boolean({
			description:
				"打印模式：退出前等待本次运行的各后台作业，并用每个结果唤醒会话，即使 async.printWake 已关闭；除非设置了 --max-time，否则没有时间限制",
		}),
		"external-thinking": Flags.boolean({
			description:
				"在禁用受支持的 GPT、Claude、Gemini 推理时使用私有草稿板（风险自负：服务商曾把这种请求形态标记为滥用）",
		}),
		hook: Flags.string({ description: "加载 hook/扩展文件（可多次使用）", multiple: true }),
		extension: Flags.string({
			char: "e",
			description: "加载扩展文件（可多次使用）",
			multiple: true,
		}),
		"no-extensions": Flags.boolean({
			description: "禁用扩展发现（显式 -e 路径仍有效）",
		}),
		"no-skills": Flags.boolean({ description: "Disable skills discovery and loading" }),
		skills: Flags.string({ description: "过滤技能的逗号分隔 glob 模式（如 git-*,docker）" }),
		skill: Flags.string({
			description: "加载发现路径之外的 skill 文件或目录（可重复；在 --no-skills 下也加载）",
			multiple: true,
		}),
		"only-mcp": Flags.string({
			description: "以逗号分隔的 MCP 服务器名称；只加载这些，跳过其它所有已发现的服务器",
		}),
		"no-rules": Flags.boolean({ description: "Disable rules discovery and loading" }),
		"no-context-files": Flags.boolean({ description: "禁用上下文文件（AGENTS.md、CLAUDE.md …）" }),
		export: Flags.string({ description: "导出会话文件为 HTML 并退出" }),
		"no-title": Flags.boolean({ description: "Disable title auto-generation" }),
		"spinner-interval": Flags.string({
			description:
				"旋转动画帧间隔毫秒数（默认 80，终端标题 250；0 = 静态）。本次运行覆盖 tui.spinnerInterval 和 PI_SPINNER_INTERVAL",
		}),
		"max-fps": Flags.string({
			description:
				"每秒重绘上限（默认 30；1-120）；按键回显保持 30 fps。本次运行覆盖 tui.maxFps 与 PI_MAX_FPS",
		}),
		motion: Flags.string({
			description:
				"动画预设：full（默认）、reduced（250ms spinner，无闪烁）、none（静止）。本次运行覆盖 tui.motion 与 PI_MOTION",
		}),
		prepaint: Flags.string({
			description:
				"在启动完成前先绘制输入框：on（默认；若其它参数或 --config 覆盖层会改变该帧则跳过）、off 或 force",
			options: [...PREPAINT_MODES],
		}),
		"no-ui": Flags.boolean({
			description: "配合 --mode rpc 或 rpc-ui：无头运行扩展（rpc-ui 工具 UI 保持启用）",
		}),
		"print-thoughts": Flags.boolean({ description: "在 print 模式的文本输出中包含思考块" }),
		"max-time": Flags.string({ description: "在此时长后停止会话（如 600、10m、1h）" }),
		"warn-cost": Flags.string({
			description: "会话花费（含子代理）达到该美元数时警告一次",
		}),
		"max-cost": Flags.string({
			description:
				"会话花费达到该美元数后停止发送模型请求；已在途的请求可超额完成（print 模式退出码 3）",
		}),
		"auto-approve": Flags.boolean({
			aliases: ["yolo"],
			description: "自动批准所有工具调用（跳过审批提示）",
		}),
		"approval-mode": Flags.string({
			options: ["always-ask", "always-ask-cached", "write", "yolo"],
			description: "覆盖本会话的 tools.approvalMode（always-ask|always-ask-cached|write|yolo）",
		}),
	},
	examples: [
		`# Interactive mode\n  ${APP_NAME}`,
		`# 带初始提示词的交互模式
  ${APP_NAME} "List all .ts files in src/"`,
		`# 立即开始处理一个目标
  ${APP_NAME} --goal "Investigate the importer"`,
		`# 在初始消息中带上文件
  ${APP_NAME} @prompt.md @image.png "What color is the sky?"`,
		`# 非交互模式（处理后退出）
  ${APP_NAME} -p "List all .ts files in src/"`,
		`# 继续上一次会话
  ${APP_NAME} --continue "What did we discuss?"`,
		`# 崩溃后恢复会话，子代理一并恢复
  ${APP_NAME} --restore ~/.omp/agent/sessions/--path--/session.jsonl`,
		`# 为工作配置创建 shell 快捷方式
  ${APP_NAME} --profile work --alias omp-work`,
		`# 使用其他模型（模糊匹配）
  ${APP_NAME} --model opus "Help me refactor this code"`,
		`# 以已保存的模型预设启动
  ${APP_NAME} --preset deep "帮我重构这段代码"`,
		`# 把模型轮换限定为指定模型
  ${APP_NAME} --models claude-sonnet,claude-haiku,gpt-4o`,
		`# 把会话文件导出为 HTML
  ${APP_NAME} --export ~/.omp/agent/sessions/--path--/session.jsonl`,
	],
} satisfies CommandMetadata;
