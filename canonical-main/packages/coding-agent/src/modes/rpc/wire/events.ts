/**
 * Wire definitions for session events: the `AgentSessionEvent` stream RPC mode
 * forwards (subject to `set_event_filter`), with `messageId` stamped on message
 * lifecycle frames.
 */
import { absentAs, doc, type WireDefs } from "./dsl";

const JSON_OBJECT = "Record<string, unknown>";
const MESSAGE_ID = doc("string", "由一条消息的 start、update 与 end 共享；每个进程内唯一。");

export const eventDefs = {
	AutoCompactionReason: "'threshold' | 'overflow' | 'idle' | 'incomplete'",
	AutoCompactionAction: "'context-full' | 'remote' | 'handoff' | 'shake' | 'spotlight' | 'smolscan' | 'snapcompact'",
	CacheWarmingPhase: "'streaming' | 'idle'",
	CacheWarmingMethod: "'prewarm' | 'replay'",
	CacheWarmingOutcome: "'hit' | 'miss' | 'error' | 'aborted'",
	NotifyType: "'info' | 'warning' | 'error'",

	AgentStartEvent: {
		type: "'agent_start'",
		"resumedToolCallIds?": doc(
			"string[]",
			"被延续的运行在其首个模型请求之前执行的、无配对的助手尾段调用。",
		),
	},
	AgentEndEvent: {
		type: "'agent_end'",
		messages: doc(
			"AgentMessage[]",
			"本运行的消息；超大帧会丢弃已由 `message_end` 送达的前缀（见） `messageCount`）。",
		),
		"messageCount?": doc("number.integer", "帧被压缩时的原始消息数。"),
		"isTerminal?": doc("boolean", "还有续传或异步投递时为 false。"),
		"yielded?": doc(
			"boolean",
			"代理已结束本轮，仅在排队输入或后台任务结果到达时恢复。",
		),
		"awaitingAsyncWork?": doc("boolean", "非终结性结束；唯一可能的恢复来自后台任务结果。"),
		"telemetry?": JSON_OBJECT,
		"coverage?": JSON_OBJECT,
	},
	TurnStartEvent: { type: "'turn_start'" },
	TurnEndEvent: { type: "'turn_end'", message: "AgentMessage", toolResults: "ToolResultMessage[]" },
	MessageStartEvent: { type: "'message_start'", message: "AgentMessage", "messageId?": MESSAGE_ID },
	MessageUpdateEvent: {
		type: "'message_update'",
		message: "AgentMessage",
		assistantMessageEvent: "AssistantMessageEvent",
		"messageId?": MESSAGE_ID,
	},
	MessageEndEvent: { type: "'message_end'", message: "AgentMessage", "messageId?": MESSAGE_ID },
	ToolExecutionStartEvent: {
		type: "'tool_execution_start'",
		toolCallId: "string",
		toolName: "string",
		"args?": "unknown",
		"intent?": "string",
	},
	ToolExecutionUpdateEvent: {
		type: "'tool_execution_update'",
		toolCallId: "string",
		toolName: "string",
		"args?": "unknown",
		"partialResult?": "unknown",
	},
	ToolStreamUpdateEvent: {
		type: "'tool_stream_update'",
		toolCallId: "string",
		toolName: "string",
		"update?": "unknown",
	},
	ToolExecutionEndEvent: {
		type: "'tool_execution_end'",
		toolCallId: "string",
		toolName: "string",
		"result?": "unknown",
		"isError?": "boolean",
	},
	AutoCompactionStartEvent: {
		type: "'auto_compaction_start'",
		reason: "AutoCompactionReason",
		action: "AutoCompactionAction",
	},
	AutoCompactionEndEvent: {
		type: "'auto_compaction_end'",
		action: "AutoCompactionAction",
		"result?": "CompactionResult",
		aborted: "boolean",
		willRetry: "boolean",
		"errorMessage?": "string",
		"skipped?": doc("boolean", "压缩因无害原因被跳过。"),
	},
	ManualCompactionStartEvent: doc(
		{
			type: "'manual_compaction_start'",
			"mode?": doc("string", "给定的 `/compact <mode>` 子命令（如有）。"),
		},
		"手动压缩已开始。handoff 模式让进行中的轮次继续运行，在轮次之间或空闲时应用。",
	),
	ManualCompactionEndEvent: doc(
		{
			type: "'manual_compaction_end'",
			"result?": doc("CompactionResult", "压缩已提交时存在。"),
			aborted: doc("boolean", "压缩已取消（中止，或 `session_before_compact` hook）。"),
			"skipped?": doc("boolean", "无可压缩内容；`errorMessage` 说明原因。"),
			"errorMessage?": "string",
		},
		"与对应 `manual_compaction_start` 配对的压缩结果。",
	),
	AutoRetryStartEvent: {
		type: "'auto_retry_start'",
		attempt: "number.integer",
		maxAttempts: "number.integer",
		delayMs: "number.integer",
		errorMessage: "string",
		"errorId?": "number.integer",
	},
	AutoRetryEndEvent: {
		type: "'auto_retry_end'",
		success: "boolean",
		attempt: "number.integer",
		"finalError?": "string",
		retryErrors: absentAs(
			doc(`${JSON_OBJECT}[]`, "重试落定后展示形式变化的已持久化重试错误。"),
			[],
		),
	},
	CacheWarmingStartEvent: doc(
		{
			type: "'cache_warming_start'",
			phase: "CacheWarmingPhase",
			method: "CacheWarmingMethod",
			provider: "string",
			model: "string",
		},
		"一次 prompt 缓存刷新已交给服务商。",
	),
	CacheWarmingEndEvent: doc(
		{
			type: "'cache_warming_end'",
			phase: "CacheWarmingPhase",
			method: "CacheWarmingMethod",
			provider: "string",
			model: "string",
			outcome: "CacheWarmingOutcome",
			"usage?": doc("Usage", "仅当刷新计费时存在。"),
			"warmingStopReason?": doc("string", "预热停止的原因；继续期间缺省。"),
		},
		"与对应 `cache_warming_start` 配对的刷新结果。",
	),
	RetryFallbackAppliedEvent: {
		type: "'retry_fallback_applied'",
		from: "string",
		to: "string",
		role: "string",
		"reason?": "string",
	},
	RetryFallbackSucceededEvent: { type: "'retry_fallback_succeeded'", model: "string", role: "string" },
	ModelChangedEvent: { type: "'model_changed'" },
	ConfigWarningsChangedEvent: { type: "'config_warnings_changed'" },
	AdvisorCostChangedEvent: { type: "'advisor_cost_changed'" },
	AdvisorYieldedEvent: { type: "'advisor_yielded'" },
	AdvisorCatchupStartEvent: doc(
		{
			type: "'advisor_catchup_start'",
			advisors: doc("string[]", "正在等待指定的顾问；默认顾问未列出。"),
		},
		"主循环停驻在回合边界，直到其顾问完成审查。",
	),
	AdvisorCatchupEndEvent: doc(
		{ type: "'advisor_catchup_end'" },
		"由匹配的 `advisor_catchup_start` 宣告的等待已结束。",
	),
	TtsrTriggeredEvent: doc(
		{ type: "'ttsr_triggered'", rules: `${JSON_OBJECT}[]` },
		"规则注入：一条 TTSR 规则命中流且其文本已注入。每条规则至少携带 `name`、`path` 与 `content`。",
	),
	TodoReminderEvent: {
		type: "'todo_reminder'",
		todos: "TodoItem[]",
		attempt: "number.integer",
		maxAttempts: "number.integer",
	},
	TodoAutoClearEvent: { type: "'todo_auto_clear'" },
	IrcMessageEvent: { type: "'irc_message'", message: "CustomMessage" },
	NoticeEvent: { type: "'notice'", level: "NotifyType", message: "string", "source?": "string" },
	ThinkingLevelChangedEvent: doc(
		{
			type: "'thinking_level_changed'",
			"thinkingLevel?": "ThinkingLevel",
			"configured?": doc("ConfiguredThinkingLevel", "用户选择器与生效级别不同时的用户选择器。"),
			"resolved?": doc("Effort", "本轮 `auto` 解析出的级别（分类后）。"),
		},
		"生效的思考级别已变化。",
	),
	GoalUpdatedEvent: doc(
		{ type: "'goal_updated'", goal: "Goal | null", "state?": "GoalModeState" },
		"目标模式已变化，由宿主 `goal` 命令或代理的 `goal` 工具触发。",
	),
	QueueUpdateEvent: doc(
		{
			type: "'queue_update'",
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
		"可展示的 steering/follow-up 队列的合并快照，变化时发送。",
	),

	RpcAgentEvent: doc(
		[
			"AgentStartEvent",
			"AgentEndEvent",
			"TurnStartEvent",
			"TurnEndEvent",
			"MessageStartEvent",
			"MessageUpdateEvent",
			"MessageEndEvent",
			"ToolExecutionStartEvent",
			"ToolExecutionUpdateEvent",
			"ToolStreamUpdateEvent",
			"ToolExecutionEndEvent",
			"AutoCompactionStartEvent",
			"AutoCompactionEndEvent",
			"ManualCompactionStartEvent",
			"ManualCompactionEndEvent",
			"AutoRetryStartEvent",
			"AutoRetryEndEvent",
			"CacheWarmingStartEvent",
			"CacheWarmingEndEvent",
			"RetryFallbackAppliedEvent",
			"RetryFallbackSucceededEvent",
			"ModelChangedEvent",
			"ConfigWarningsChangedEvent",
			"AdvisorCostChangedEvent",
			"AdvisorYieldedEvent",
			"AdvisorCatchupStartEvent",
			"AdvisorCatchupEndEvent",
			"TtsrTriggeredEvent",
			"TodoReminderEvent",
			"TodoAutoClearEvent",
			"IrcMessageEvent",
			"NoticeEvent",
			"ThinkingLevelChangedEvent",
			"GoalUpdatedEvent",
			"QueueUpdateEvent",
		].join(" | "),
		"一个会话事件，按 `type` 区分；`set_event_filter` 选择发送哪些。",
	),
} satisfies WireDefs;
