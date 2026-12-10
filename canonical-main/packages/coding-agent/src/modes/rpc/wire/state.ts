/**
 * Wire definitions for session state snapshots and command results.
 *
 * Fields wrapped in `absentAs` were added after the first protocol release (or
 * are informational); decoders substitute the default when an older server
 * omits them.
 */
import { absentAs, doc, type WireDefs } from "./dsl";

const JSON_OBJECT = "Record<string, unknown>";

export const stateDefs = {
	QueueMode: "'all' | 'one-at-a-time'",
	InterruptMode: "'immediate' | 'wait'",
	StreamingBehavior: "'steer' | 'followUp'",
	QueuedMessageQueue: "'steering' | 'followUp'",
	CacheWarmingMode: "'off' | 'streaming' | 'idle'",
	MessageUpdates: doc(
		"'full' | 'delta'",
		"`set_event_filter` 投影：`delta` 把累积的快照替换为 start/end 事件触及的块。",
	),
	TodoStatus: "'pending' | 'in_progress' | 'completed' | 'abandoned'",
	GoalOp: "'get' | 'create' | 'resume' | 'pause' | 'drop'",
	GoalStatus: "'active' | 'paused' | 'budget-limited' | 'complete' | 'dropped'",
	SlashCommandSource: "'builtin' | 'skill' | 'extension' | 'custom' | 'mcp_prompt' | 'file'",
	SubagentSubscriptionLevel: doc(
		"'off' | 'progress' | 'events'",
		"转发的子代理帧：无、生命周期与进度，或连同原始会话事件。",
	),
	AgentSource: "'bundled' | 'user' | 'project'",
	SubagentStatus: "'pending' | 'running' | 'completed' | 'failed' | 'aborted'",

	TodoItem: {
		content: "string",
		status: "TodoStatus",
		"details?": "string",
		"notes?": "string[]",
	},
	TodoPhase: { name: "string", tasks: "TodoItem[]" },
	ContextUsage: { tokens: "number.integer", contextWindow: "number.integer", percent: "number" },
	QueuedMessagesState: doc(
		{
			steering: "string[]",
			followUp: "string[]",
			liveSteered: absentAs(
				doc(
					"number.integer",
					"智能体已取走的前导 `steering` 条目（流式响应内的实时引导，或正在进入下一请求的引导）；`remove_queued_message` 无法触及它们。",
				),
				0,
			),
		},
		"待处理用户消息的队列碎片文本；`remove_queued_message` 原样接受。智能体已取走的输入排在其列表首位，直到转录记录它。",
	),
	ToolDescriptor: { name: "string", description: "string", "parameters?": "unknown", "examples?": "unknown[]" },
	Goal: doc(
		{
			id: "string",
			objective: "string",
			status: "GoalStatus",
			"tokenBudget?": "number.integer",
			tokensUsed: "number.integer",
			timeUsedSeconds: "number",
			createdAt: "number.integer",
			updatedAt: "number.integer",
		},
		"一个被跟踪的目标：其目的、生命周期状态与资源核算。",
	),
	GoalModeState: doc(
		{ enabled: "boolean", mode: "'active' | 'exiting'", "reason?": "'completed'", goal: "Goal" },
		'会话目标模式；已完成目标收尾时 `mode` 为 `"exiting"`。',
	),
	GoalResult: doc(
		{ goal: "Goal | null", state: "GoalModeState | null" },
		"每个 `goal` 操作的结果；会话无目标时两个字段都为 null。",
	),
	SlowModeScope: doc(
		"'session' | 'global'",
		"`/slow` 所在位置：所有会话共享的持久配置，或本会话的 flex 档。",
	),
	UsageLimitLowPriority: doc(
		{
			stage: "'low_priority'",
			resetsAtSec: doc("number", "已触限额的重置时间（epoch 秒）。"),
			"allowanceLeftPercent?": doc(
				"number.integer",
				"低优先级额度剩余百分比（如有上报）。",
			),
		},
		"请求走服务商的低优先级（慢速）通道。",
	),
	UsageLimitWrapUp: doc(
		{
			stage: "'wrap_up'",
			"resetsAtSec?": doc("number", "已触限额的重置时间（epoch 秒，如有上报）。"),
			extraUsage: doc("boolean", "额度用完后是否由付费额外用量继续服务请求。"),
		},
		"请求在超限后的短收尾额度内运行。",
	),
	UsageLimitState: doc(
		"UsageLimitLowPriority | UsageLimitWrapUp",
		"账号超限后与服务商无关的状态，按 `stage` 区分。",
	),
	SessionState: {
		"model?": "ModelInfo",
		"thinkingLevel?": "ThinkingLevel",
		"configuredThinkingLevel?": doc(
			"ConfiguredThinkingLevel",
			"用户的思考选择器：auto 模式挑选 effort 时为 `auto`，否则为 `thinkingLevel`。",
		),
		"thinkingLevels?": doc(
			"ConfiguredThinkingLevel[]",
			"活动模型接受的选择器，按 omp 思考选择器所列：`off`、`auto`，然后是其 effort。",
		),
		isStreaming: absentAs("boolean", false),
		isCompacting: absentAs("boolean", false),
		steeringMode: absentAs("QueueMode", "one-at-a-time"),
		followUpMode: absentAs("QueueMode", "one-at-a-time"),
		interruptMode: absentAs("InterruptMode", "immediate"),
		"continueShortcuts?": doc(
			"string[]",
			"单独提交即构成 omp 继续快捷方式的文本：客户端发送 `resume` 而非提示词。早于该功能的主机不存在此项，那里用的是 `.` 和 `c`。",
		),
		"sessionFile?": "string",
		sessionId: "string",
		"sessionName?": "string",
		autoCompactionEnabled: absentAs("boolean", false),
		fastModeEnabled: absentAs("boolean", false),
		fastModeActive: absentAs("boolean", false),
		slowModeSupported: absentAs(doc("boolean", "`/slow` 应用于当前模型。"), false),
		slowModeEnabled: absentAs(
			doc("boolean", "当前模型的 `/slow` 已开启；`slowModeSupported` 为 `false` 时恒为 `false`。"),
			false,
		),
		"slowModeScope?": doc("SlowModeScope", "当前模型 `/slow` 所在位置；不支持时缺省。"),
		"usageLimit?": doc(
			"UsageLimitState",
			"当前模型账号的用量超限阶段；除 wrap-up 与低优先级外缺省。",
		),
		tokensPerSecond: absentAs("number | null", null),
		messageCount: absentAs("number.integer", 0),
		queuedMessageCount: absentAs("number.integer", 0),
		hasPendingAsyncWork: absentAs(
			doc(
				"boolean",
				"后台任务及其投递、子代理或排队的对等消息仍可唤醒会话。",
			),
			false,
		),
		isSettled: absentAs(
			doc("boolean", "空闲且无排队、无待办；与 `session_settled` 同谓词。"),
			false,
		),
		queuedMessages: absentAs("QueuedMessagesState", { steering: [], followUp: [], liveSteered: 0 }),
		todoPhases: absentAs("TodoPhase[]", []),
		systemPrompt: absentAs(doc("string[]", "系统提示词分节，用于会话导出。"), []),
		dumpTools: absentAs("ToolDescriptor[]", []),
		"contextUsage?": "ContextUsage",
		goal: absentAs(doc("GoalModeState | null", "当前目标模式；会话无目标时为 null。"), null),
	},

	PublishedShellJob: {
		id: "string",
		token: "number.integer",
		label: "string",
		"pid?": "number.integer",
		"deadlineAt?": "number",
		observeOnly: "boolean",
		streams: "boolean",
	},
	BashResult: {
		"backgroundJobs?": doc("PublishedShellJob[]", "该命令遗留仍在运行的作业，与其自身的退出码无关。"),
		output: "string",
		"exitCode?": "number.integer",
		cancelled: "boolean",
		"timedOut?": "boolean",
		"outputIncomplete?": doc(
			"boolean",
			"shell 在命令输出结束前就停止投递输出，因此 `output` 缺少尾部；`exitCode` 仍是命令自身的。",
		),
		truncated: "boolean",
		totalLines: "number.integer",
		totalBytes: "number.integer",
		outputLines: "number.integer",
		outputBytes: "number.integer",
		"artifactId?": "string",
		"artifactElidedBytes?": "number.integer",
		"elidedBytes?": doc(
			"number.integer",
			"从 `output` 中段丢弃的字节数（保留头尾）。",
		),
		"elidedLines?": doc("number.integer", "从 `output` 中段丢弃的行数。"),
		"columnDroppedBytes?": doc(
			"number.integer",
			"每行列上限从 `output` 各行合计裁掉的字节数。",
		),
		"columnTruncatedLines?": doc(
			"number.integer",
			"被每行列上限裁切的 `output` 行数；产物中保留完整行。",
		),
		"columnTruncatedRange?": doc(
			"LineRange",
			"列上限裁切的首尾行号（按产物编号）；编号无法对应时缺省。",
		),
		"columnMax?": doc("number.integer", "每行列上限（UTF-8 字节数），发生裁切时给出。"),
		"artifactError?": JSON_OBJECT,
		"minimized?": JSON_OBJECT,
		"workingDir?": "string",
		"movedCwd?": doc(
			"boolean",
			"命令结束时所在目录与开始时不同；下一个命令在它自己的 cwd 中开始。",
		),
		"errexit?": doc("boolean", "命令结束时 `set -e` 处于开启；下一个命令以其关闭状态开始。"),
		"exited?": doc(
			"boolean",
			"命令经由 `exit` 或 `set -e` 结束：这是终止路径，并不表示还剩下什么；结尾的 `exit` 也会置为此值。",
		),
		"images?": "ImageContent[]",
		"trace?": doc(
			JSON_OBJECT,
			"内嵌 shell 本次运行的最终 `ShellTrace`；仅当调用方请求时提供。",
		),
		"fork?": doc(
			"ShellForkOutcome",
			"当该命令与会话持久 shell 上的另一命令重叠并在其分叉中运行时设置。",
		),
	},
	ShellForkOutcome: {
		carried: doc(
			"boolean",
			"该命令集带回了会话 shell 的内容；`false`：它留在分叉里。",
		),
		jobs: doc(
			"boolean",
			"它在分叉里留下了后台 job，后续命令的 `jobs`、`wait` 与 `%N` 看不到它们。",
		),
	},
	LineRange: { first: "number.integer", last: "number.integer" },
	FastModeResult: { enabled: "boolean", active: "boolean" },
	CompactionResult: {
		summary: "string",
		"shortSummary?": "string",
		firstKeptEntryId: "string",
		tokensBefore: "number.integer",
		"details?": "unknown",
		"preserveData?": JSON_OBJECT,
		"providerReplayThroughEntryId?": "string",
	},
	ModelPickerRole: doc(
		{
			role: "string",
			label: doc("string", "该角色的显示标签。"),
			"auto?": doc("boolean", "自动选中：该角色没有配置的模型。"),
		},
		"模型持有的角色，在选择器行中以 chip 显示。",
	),
	ModelPickerRow: doc(
		{
			provider: "string",
			id: "string",
			name: "string",
			"role?": doc("string", "此行应用的快捷角色（`@` 搜索）；传给 `set_model`。"),
			"roles?": doc("ModelPickerRole[]", "模型持有的可见角色，内置排序在前。"),
			"thinking?": doc(
				"ConfiguredThinkingLevel[]",
				"模型思考滑块的档位，从低到高：`auto`、`off`，然后是其 effort。没有可选 effort 时缺省。",
			),
			"thinkingLevel?": doc(
				"ConfiguredThinkingLevel",
				"模型行：本会话的思考档，按此模型将运行的方式（未动的滑块）。快捷角色行：该角色显式设的档，`set_model` 应携带它。",
			),
			"overContext?": doc("boolean", "会话上下文超出模型窗口。"),
			"current?": doc("boolean", "会话运行此行：其模型，或 `@` 下的活动快捷角色。"),
		},
		"omp 会话模型选择器的一行。",
	),
	ModelPickerResult: {
		rows: "ModelPickerRow[]",
		recent: doc(
			"number.integer",
			"最近使用或持有角色的前置行（选择器的“最近”块）；无此分段时为 0。",
		),
		total: doc("number.integer", "`limit` 之前匹配的行数。"),
	},
	ModelCycleResult: { model: "ModelInfo", "thinkingLevel?": "ThinkingLevel", isScoped: "boolean" },
	ThinkingLevelCycleResult: { level: "Effort" },
	CancellationResult: { cancelled: "boolean" },
	OpenSessionResult: doc(
		{ cancelled: "boolean", resumed: "boolean", sessionId: "string", "sessionFile?": "string" },
		"`open_session` 结果；新开会话时 `resumed` 为 false。",
	),
	RemoveQueuedMessageResult: {
		removed: "boolean",
		"images?": doc("ImageContent[]", "被移除消息的图片，便于客户端随文本一并恢复。"),
		"imagesDropped?": doc(
			"boolean",
			"只会是 `true`：图片超出传输上限被省略；移除仍已发生。",
		),
	},
	PromoteQueuedMessageResult: { promoted: "boolean" },
	RestoredQueuedMessage: doc(
		{ text: "string", "richText?": "unknown", "images?": "ImageContent[]" },
		"从队列撤回的用户内容，形式同编辑器恢复时。",
	),
	AbortAndRestoreQueueResult: doc(
		{
			steering: "RestoredQueuedMessage[]",
			followUp: "RestoredQueuedMessage[]",
			"imagesDropped?": doc(
				"boolean",
				"只会是 `true`：完整结果超出传输上限，所有 `images` 都被省略。",
			),
			"truncated?": doc(
				"boolean",
				"只会是 `true`：连纯文本结果也超限，只列出最旧优先的前缀。",
			),
		},
		"中止前撤回的用户排队输入，最旧优先。",
	),
	BranchMessage: { entryId: "string", text: "string" },
	BranchResult: { text: "string", cancelled: "boolean" },
	NavigateTreeResult: {
		cancelled: "boolean",
		"aborted?": doc("boolean", "只会是 `true`：`abort_branch_summary` 停掉了摘要；无任何移动。"),
		"editorText?": doc(
			"string",
			"目标是用户消息：其文本供编辑器使用；叶子节点移至其父节点。",
		),
	},
	TokenUsage: {
		input: "number.integer",
		output: "number.integer",
		reasoning: absentAs("number.integer", 0),
		cacheRead: "number.integer",
		cacheWrite: "number.integer",
		total: "number.integer",
	},
	SessionCredits: { cost: "number", committedCost: "number", acuCost: "number" },
	SessionAiu: {
		nano: doc("number", "以 nano-AIU 报告的扣费（1e9 = 1 AI 积分）。"),
		unknownCalls: doc(
			"number.integer",
			"计费帧始终未到达的调用数；大于 0 时 `nano` 只是下限。",
		),
	},
	SessionStats: {
		"sessionFile?": "string",
		sessionId: "string",
		userMessages: "number.integer",
		assistantMessages: "number.integer",
		toolCalls: "number.integer",
		toolResults: "number.integer",
		totalMessages: "number.integer",
		tokens: "TokenUsage",
		premiumRequests: "number",
		cost: "number",
		"credits?": "SessionCredits",
		"tokensMissingCalls?": doc(
			"number.integer",
			"服务商未报告词元计数的调用：`tokens` 与 `cost` 会少算这些调用。",
		),
		"aiu?": doc("SessionAiu", "服务器报告的该会话及其子代理树的 AI 积分。"),
		"routedModels?": "Record<string, number>",
		"editRejections?": doc("Record<string, number>", "按引擎 `errorKind` 分类的失败编辑。"),
		"contextUsage?": "ContextUsage",
	},
	MessagesPage: {
		messages: "AgentMessage[]",
		totalMessages: "number.integer",
		"nextCursor?": doc("string", "下一页的不透明游标；最后一页缺省。"),
	},
	SlashCommandInput: { "hint?": "string" },
	SlashSubcommand: { name: "string", "description?": "string", "usage?": "string" },
	AvailableSlashCommand: {
		name: "string",
		"aliases?": "string[]",
		"description?": "string",
		"input?": "SlashCommandInput",
		"subcommands?": "SlashSubcommand[]",
		source: "SlashCommandSource",
	},
	SessionEntries: doc(
		{ entries: `${JSON_OBJECT}[]`, leafId: "string | null" },
		"按追加顺序排列的 OMP 原生会话条目。",
	),
	SessionTree: doc({ tree: `${JSON_OBJECT}[]`, leafId: "string | null" }, "原始会话树的根。"),
	SubagentSnapshot: {
		id: "string",
		index: "number.integer",
		agent: "string",
		agentSource: "AgentSource",
		"description?": "string",
		status: "SubagentStatus",
		"task?": "string",
		"assignment?": "string",
		"sessionFile?": "string",
		lastUpdate: "number.integer",
		"progress?": doc(JSON_OBJECT, "Raw `AgentProgress` record."),
		"parentToolCallId?": "string",
	},
	SubagentMessages: doc(
		{
			sessionFile: "string",
			fromByte: "number.integer",
			nextByte: doc("number.integer", "作为下一次 `fromByte` 传入以增量读取。"),
			reset: doc("boolean", "`fromByte` 超出文件大小，读取已从零重新开始。"),
			entries: `${JSON_OBJECT}[]`,
			messages: "AgentMessage[]",
		},
		"子代理会话记录的增量读取。",
	),
	BtwStatus: doc(
		"'running' | 'complete' | 'cancelled' | 'error' | 'interrupted'",
		"侧问轮次生命周期；`interrupted` 标记运行中进程死亡的轮次。",
	),
	BtwHistoryTurn: doc(
		{
			question: "string",
			"images?": doc("ImageContent[]", "附加到问题的图片。"),
			answer: "string",
			status: "BtwStatus",
			createdAt: "number.integer",
			updatedAt: "number.integer",
			"error?": "string",
		},
		"侧问主题中的一个问题及其答复。",
	),
	BtwHistoryRecord: doc(
		{
			question: "string",
			"images?": doc("ImageContent[]", "附加到问题的图片。"),
			answer: "string",
			status: "BtwStatus",
			createdAt: "number.integer",
			updatedAt: "number.integer",
			"error?": "string",
			id: "string",
			leafId: "string | null",
			"followUps?": "BtwHistoryTurn[]",
		},
		"一个侧问主题：首轮字段加后续追问；最新一轮为最后追问，否则为首轮记录。",
	),
	LoginProvider: { id: "string", name: "string", available: "boolean", authenticated: "boolean" },
	LogoutAccount: doc(
		{
			credentialId: "number.integer",
			provider: "string",
			label: "string",
			detail: "string",
			type: "'api_key' | 'oauth'",
			active: "boolean",
			"connection?": doc(
				"LogoutAccountConnection",
				"退出登录同时能在服务商处断开账号时存在。",
			),
		},
		"`logout` 可移除的已存凭据；`active` 标记会话可能在用的凭据。",
	),
	LogoutAccountConnection: {
		disconnectLabel: doc("string", "用于在服务商处断开账号这一操作的标签。"),
		"manage?": doc("LogoutAccountLink", "可管理该连接的服务商页面。"),
	},
	LogoutAccountLink: { label: "string", url: "string" },
	HandoffResult: { "savedPath?": "string" },
	PromptAck: doc(
		{ "agentInvoked?": "boolean" },
		"`agentInvoked: false` 表示提示词在本地完成，不会有 `prompt_result`。",
	),
} satisfies WireDefs;
