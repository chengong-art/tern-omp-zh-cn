/**
 * Wire definitions for non-command frames: unsolicited server notifications,
 * the extension UI sub-protocol, and the host tool/URI sub-protocols.
 */
import { absentAs, doc, type WireDefs } from "./dsl";

const JSON_OBJECT = "Record<string, unknown>";
const UI = "'extension_ui_request'";

export const frameDefs = {
	ReadyEvent: doc(
		{
			type: "'ready'",
			"protocolVersion?": "number.integer",
			"supportedProtocolVersions?": "number.integer[]",
			"maxFrameBytes?": "number.integer",
			"maxReassembledFrameBytes?": "number.integer",
			"supportsBashExcludeFromContext?": doc(
				"boolean",
				"`bash` 接受 `excludeFromContext`；发送排除命令前须恰为 true。",
			),
		},
		"启动后的第一帧；无协议 v2 的服务器上无传输字段。",
	),
	PromptStatus: "'completed' | 'aborted' | 'error'",
	PromptError: doc(
		{
			message: "string",
			"provider?": "string",
			"model?": "string",
			"httpStatus?": "number.integer",
			retryable: doc("boolean", "暂时性：稍后重交可能成功（omp 自身重试已耗尽）。"),
			"code?": doc(
				"'cost_cap'",
				"`cost_cap`：会话达到 `session.maxCost`（`--max-cost`），omp 未发送下一请求。",
			),
		},
		'`status: "error"` 的 `prompt_result` 的失败详情。',
	),
	PromptResultEvent: doc(
		{
			type: "'prompt_result'",
			"id?": "string",
			agentInvoked: "boolean",
			status: "PromptStatus",
			"error?": "PromptError",
			sessionSettled: doc(
				"boolean",
				"不会再有东西唤醒会话；为 false 时后台工作排空后跟随一个 `session_settled`。",
			),
		},
		"一个被接受的 `prompt` / `abort_and_prompt` 的最终结果，按请求 `id` 对应。",
	),
	SessionSettledEvent: doc(
		{ type: "'session_settled'" },
		"会话已安静：最后一轮已让渡且无后台工作可唤醒它。",
	),
	ExtensionError: { type: "'extension_error'", extensionPath: "string", event: "string", error: "string" },
	AvailableCommandsUpdateEvent: doc(
		{ type: "'available_commands_update'", commands: "AvailableSlashCommand[]" },
		"斜杠命令目录，启动时及命令元数据变化时推送。",
	),
	SubagentLifecycleStatus: "'started' | 'completed' | 'failed' | 'aborted'",
	SubagentLifecyclePayload: {
		id: "string",
		agent: "string",
		agentSource: "AgentSource",
		"description?": "string",
		status: "SubagentLifecycleStatus",
		"sessionFile?": "string",
		"parentToolCallId?": "string",
		index: "number.integer",
		"detached?": doc("boolean", "子代理作为独立后台任务运行。"),
	},
	SubagentProgressPayload: {
		index: "number.integer",
		agent: "string",
		agentSource: "AgentSource",
		task: "string",
		"parentToolCallId?": "string",
		"assignment?": "string",
		progress: doc(JSON_OBJECT, "Raw `AgentProgress` record."),
		"sessionFile?": "string",
		"detached?": "boolean",
	},
	SubagentEventPayload: { id: "string", event: "RpcAgentEvent" },
	SubagentLifecycleEvent: doc(
		{ type: "'subagent_lifecycle'", payload: "SubagentLifecyclePayload" },
		'子代理开始或结束；在订阅级别 "progress" 或 "events" 下发送。',
	),
	SubagentProgressEvent: doc(
		{ type: "'subagent_progress'", payload: "SubagentProgressPayload" },
		'聚合的子代理进度；在订阅级别 "progress" 或 "events" 下发送。',
	),
	SubagentEvent: doc(
		{ type: "'subagent_event'", payload: "SubagentEventPayload" },
		'子代理自身的会话事件；仅在订阅级别 "events" 下发送。',
	),
	LivePhase: "'connecting' | 'listening' | 'working' | 'speaking' | 'muted' | 'error'",
	LiveRole: "'user' | 'assistant'",
	LivePhaseEvent: { type: "'live_phase'", phase: "LivePhase" },
	LiveLevelsEvent: doc(
		{ type: "'live_levels'", input: "number", output: "number" },
		"麦克风（`input`）与扬声器（`output`）的 RMS，范围 [0,1]，至多每 100ms 一次。",
	),
	LiveTranscriptEvent: doc(
		{ type: "'live_transcript'", role: "LiveRole", turn: "number.integer", text: "string", final: "boolean" },
		"一个实时轮次的累积文本；替换同 `role` 同 `turn` 的更早帧。",
	),
	LiveEndEvent: doc(
		{ type: "'live_end'", "error?": "string" },
		"实时会话结束时恰好发送一次；`error` 携带失败原因。",
	),
	DictationStateEvent: doc(
		{ type: "'dictation_state'", captureId: "string", state: "'starting' | 'recording' | 'transcribing'" },
		"一次仅草稿麦克风采集的状态。",
	),
	DictationTranscriptEvent: doc(
		{ type: "'dictation_transcript'", captureId: "string", text: "string" },
		"完整的累积草稿预览；替换本次采集的上一条预览。",
	),
	DictationEndEvent: doc(
		{ type: "'dictation_end'", captureId: "string", text: "string", "error?": "string" },
		"每次采集恰好一个终结帧；text 为累积结果。",
	),
	BtwDeltaEvent: doc(
		{ type: "'btw_delta'", recordId: "string", delta: "string" },
		"追加到进行中的侧问最新答复的文本。",
	),
	BtwRecordEvent: doc(
		{
			type: "'btw_record'",
			record: "BtwHistoryRecord",
			"inject?": doc(
				"string",
				"由带 `inject: true` 的已完成轮次的 `<inject>` 块给出的引导提示，如 TUI 所发送的那样。",
			),
		},
		"每次生命周期变化（started、complete、cancelled、error）发送完整侧问记录；同 id 以最后一条为准。",
	),
	CommandOutputEvent: doc({ type: "'command_output'", text: "string" }, "内置斜杠命令的输出。"),
	SessionInfoUpdateEvent: doc(
		{ type: "'session_info_update'", "title?": "string", sessionId: "string" },
		"内置斜杠命令更改了会话标题。",
	),
	ConfigUpdateEvent: doc(
		{ type: "'config_update'", "model?": "ModelInfo", "thinkingLevel?": "ThinkingLevel" },
		"内置斜杠命令更改了模型配置。",
	),
	RpcFrameErrorEvent: doc(
		{ type: "'rpc_frame_error'", "originalType?": "string", error: "string" },
		"一个事件超出传输上限被丢弃。",
	),

	WidgetPlacement: "'aboveEditor' | 'belowEditor'",
	SelectOptionDetail: doc({ "description?": "string" }, "与 `options` 按位置对齐的展示元数据。"),
	AskOption: { label: "string", "description?": "string", "preview?": "string" },
	AskQuestion: doc(
		{
			id: "string",
			question: "string",
			"header?": "string",
			options: "AskOption[]",
			multi: absentAs("boolean", false),
			"recommended?": doc("number.integer", "推荐选项在 `options` 中的索引。"),
		},
		"`ask` 请求的一个问题；宿主在 `options` 之外总是提供自由文本。",
	),
	SelectUiRequest: {
		type: UI,
		id: "string",
		method: "'select'",
		title: "string",
		options: "string[]",
		"optionDetails?": "SelectOptionDetail[]",
		"initialIndex?": doc("number.integer", "首先聚焦的 `options` 索引。"),
		"selectionMarker?": doc("'radio' | 'checkbox'", "前 `markableCount` 个选项的标记样式。"),
		"checkedIndices?": doc(
			"number.integer[]",
			"`checkbox` 用：`options` 中当前勾选的索引。权威值；宿主按选项渲染。",
		),
		"markableCount?": doc(
			"number.integer",
			"带标记的前导选项；尾部为动作。设置 `selectionMarker` 时默认全部选项。",
		),
		"timeout?": "number.integer",
	},
	ConfirmUiRequest: {
		type: UI,
		id: "string",
		method: "'confirm'",
		title: "string",
		message: "string",
		"timeout?": "number.integer",
	},
	InputUiRequest: {
		type: UI,
		id: "string",
		method: "'input'",
		title: "string",
		"placeholder?": "string",
		"timeout?": "number.integer",
		"secret?": "boolean",
	},
	EditorUiRequest: {
		type: UI,
		id: "string",
		method: "'editor'",
		title: "string",
		"prefill?": "string",
		"promptStyle?": "boolean",
	},
	AskUiRequest: doc(
		{ type: UI, id: "string", method: "'ask'", questions: "AskQuestion[]", "timeout?": "number.integer" },
		"一次扩展 `ui.askDialog` 调用的所有问题；仅在 `set_ask_dialog` 启用后发送。",
	),
	FormUiRequest: doc(
		{ type: UI, id: "string", method: "'form'", html: "string", "timeout?": "number.integer" },
		"一次 `ui.formDialog` 调用的 HTML `<form>`（`ask` 工具或某个扩展）；无需额外开启。",
	),
	CancelUiRequest: doc(
		{ type: UI, id: "string", method: "'cancel'", targetId: "string" },
		"关闭请求 `targetId` 打开的对话框；之后的应答被忽略。",
	),
	NotifyUiRequest: {
		type: UI,
		id: "string",
		method: "'notify'",
		message: "string",
		"notifyType?": "NotifyType",
	},
	SetStatusUiRequest: {
		type: UI,
		id: "string",
		method: "'setStatus'",
		statusKey: "string",
		"statusText?": "string",
	},
	SetWidgetUiRequest: {
		type: UI,
		id: "string",
		method: "'setWidget'",
		widgetKey: "string",
		"widgetLines?": "string[]",
		"widgetPlacement?": "WidgetPlacement",
	},
	SetTitleUiRequest: { type: UI, id: "string", method: "'setTitle'", title: "string" },
	SetEditorTextUiRequest: { type: UI, id: "string", method: "'set_editor_text'", text: "string" },
	OpenUrlUiRequest: {
		type: UI,
		id: "string",
		method: "'open_url'",
		url: "string",
		"launchUrl?": doc("string", "到 `url` 的短回环重定向；可安全复制的目标。"),
		"instructions?": "string",
	},
	ExtensionUiRequest: doc(
		"SelectUiRequest | ConfirmUiRequest | InputUiRequest | EditorUiRequest | AskUiRequest | FormUiRequest | CancelUiRequest | NotifyUiRequest | SetStatusUiRequest | SetWidgetUiRequest | SetTitleUiRequest | SetEditorTextUiRequest | OpenUrlUiRequest",
		"扩展 UI 请求，按 `method` 区分。",
	),
	AskAnswer: doc(
		{ id: "string", selectedOptions: "string[]", "customInput?": "string" },
		"对一个 `ui.askDialog` 问题的应答：精确的选项标签，加可选自由文本。",
	),
	ValueUiResponse: doc(
		{ type: "'extension_ui_response'", id: "string", value: "string" },
		"对 `select`、`input` 或 `editor` 请求的应答。",
	),
	ConfirmUiResponse: doc(
		{ type: "'extension_ui_response'", id: "string", confirmed: "boolean" },
		"对 `confirm` 请求的应答。",
	),
	CancelUiResponse: doc(
		{ type: "'extension_ui_response'", id: "string", cancelled: "true", "timedOut?": "boolean" },
		"关闭一个对话框；`timedOut` 表示宿主自身超时（`ask` 对话框随后采用推荐答案，`form` 采用默认值）。",
	),
	AnswersUiResponse: doc(
		{ type: "'extension_ui_response'", id: "string", answers: "AskAnswer[]" },
		"对 `ask` 请求的应答：每问一个 `AskAnswer`，按问题顺序。",
	),
	DataUiResponse: doc(
		{
			type: "'extension_ui_response'",
			id: "string",
			data: doc(
				JSON_OBJECT,
				"按控件 `name` 提交的值：字符串、数字、字符串数组，或 `<booldeck>` 卡片的布尔值（被跳过的卡片省略）。",
			),
		},
		"用提交的表单数据应答 `form` 请求。",
	),
	ExtensionUiResponse: doc(
		"ValueUiResponse | ConfirmUiResponse | CancelUiResponse | AnswersUiResponse | DataUiResponse",
		"宿主对扩展 UI 请求的回复；各变体共享 `type`，按载荷键区分。",
	),

	HostToolCallRequest: {
		type: "'host_tool_call'",
		id: "string",
		toolCallId: "string",
		toolName: "string",
		arguments: JSON_OBJECT,
	},
	HostToolCancelRequest: { type: "'host_tool_cancel'", id: "string", targetId: "string" },
	HostToolResultPayload: doc(
		{
			content: "UserContent[]",
			"details?": "unknown",
			"isError?": "boolean",
			"useless?": "boolean",
			"noop?": "boolean",
			"providerMetadata?": JSON_OBJECT,
		},
		"工具输出：内容块加可选详情。",
	),
	HostToolUpdate: doc(
		{ type: "'host_tool_update'", id: "string", partialResult: "HostToolResultPayload" },
		"流式传输一个待完成宿主工具调用的部分输出。",
	),
	HostToolResult: doc(
		{ type: "'host_tool_result'", id: "string", result: "HostToolResultPayload", "isError?": "boolean" },
		"完成一个待完成宿主工具调用；`isError` 把内容呈现为工具错误。",
	),
	HostUriOperation: "'read' | 'write'",
	HostUriRequest: {
		type: "'host_uri_request'",
		id: "string",
		operation: "HostUriOperation",
		url: "string",
		"content?": doc("string", "写操作时存在。"),
	},
	HostUriCancelRequest: { type: "'host_uri_cancel'", id: "string", targetId: "string" },
	HostUriResult: doc(
		{
			type: "'host_uri_result'",
			id: "string",
			"content?": doc("string", "成功读取所必需。"),
			"contentType?": "'text/markdown' | 'application/json' | 'text/plain'",
			"notes?": "string[]",
			"immutable?": "boolean",
			"isError?": "boolean",
			"error?": "string",
		},
		"完成一个待完成宿主 URI 请求。",
	),
	RpcHostRequest: doc(
		"HostToolCallRequest | HostToolCancelRequest | HostUriRequest | HostUriCancelRequest",
		"服务器对宿主自有工具与 URI scheme 的请求，按 `type` 区分。",
	),
	RpcInbound: doc(
		"ExtensionUiResponse | HostToolUpdate | HostToolResult | HostUriResult",
		"宿主发送的非命令帧，按 `type` 区分。",
	),
	RpcResponse: doc(
		{
			type: "'response'",
			"id?": doc("string", "命令的 `id`；服务器无法关联的失败则缺省。"),
			command: "string",
			success: "boolean",
			"data?": doc("unknown", "命令成功时的结果；其形状即该命令的 `result`。"),
			"error?": doc("string", "`success` 为 false 时的失败消息。"),
			"code?": doc("string", "机器可读的失败原因（如适用）。"),
		},
		"对命令的响应，按 `id` 关联。",
	),
	ToolLoadMode: "'essential' | 'discoverable'",
	HostToolDefinition: {
		name: "string",
		"label?": "string",
		description: "string",
		parameters: JSON_OBJECT,
		"hidden?": "boolean",
		"loadMode?": "ToolLoadMode",
		"readsSkillUris?": "boolean",
	},
	HostUriSchemeDefinition: {
		scheme: "string",
		"description?": "string",
		"writable?": "boolean",
		"immutable?": "boolean",
	},
} satisfies WireDefs;
