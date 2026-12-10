/**
 * The RPC command table: every `RpcCommand` with its parameters, its success
 * `data`, and the client-library metadata generators need.
 *
 * Inline `params`/`result` object definitions are registered in the scope as
 * `<Command>Params` / `<Command>Result`; a string names a shared definition.
 */
import { doc } from "./dsl";

/** One RPC command as described to generators. */
export interface RpcCommandSpec {
	/** Wire `type` of the command. */
	name: string;
	/** One-line description emitted on generated client methods. */
	doc: string;
	/** Command fields besides `id`/`type`: an object definition, or the name of one. */
	params?: Record<string, unknown> | string;
	/** `data` of a successful response; absent when the response carries none. */
	result?: Record<string, unknown> | string;
	/** `data` may be `null` (e.g. nothing to cycle to, no handoff produced). */
	nullable?: boolean;
	/** The result is a one-field envelope; client libraries return this field. */
	unwrap?: string;
	/** Response deadline that overrides the client default, in milliseconds. */
	timeoutMs?: number;
	/** The command's work ends with a `prompt_result` frame carrying the request id. */
	completion?: "prompt_result";
	/** Parameters client libraries intentionally leave to raw-protocol callers. */
	clientOmit?: string[];
}

const IMAGES = doc("ImageContent[]", "附加到消息的图片。");

export const rpcCommands: readonly RpcCommandSpec[] = [
	{
		name: "negotiate_protocol",
		doc: "把连接切换到 `ready` 通告的协议版本。",
		params: { protocolVersion: "number.integer" },
		result: { protocolVersion: "number.integer" },
	},
	{
		name: "prompt",
		doc: "提交提示词；受理即确认，由其 `prompt_result` 完成。",
		params: { message: "string", "images?": IMAGES, "streamingBehavior?": "StreamingBehavior" },
		result: "PromptAck",
		completion: "prompt_result",
	},
	{ name: "steer", doc: "将一条引导消息入队。", params: { message: "string", "images?": IMAGES } },
	{ name: "follow_up", doc: "将一条跟进消息入队。", params: { message: "string", "images?": IMAGES } },
	{
		name: "remove_queued_message",
		doc: "按队列标签文本移除一条待处理排队消息。",
		params: { message: "string", queue: "QueuedMessageQueue" },
		result: "RemoveQueuedMessageResult",
	},
	{
		name: "promote_queued_message",
		doc: "将一条排队跟进移到引导队列末尾。",
		params: { message: "string" },
		result: "PromoteQueuedMessageResult",
	},
	{ name: "abort", doc: "中止当前运行。" },
	{
		name: "abort_and_prompt",
		doc: "中止当前运行并提交提示词；由其 `prompt_result` 完成。",
		params: { message: "string", "images?": IMAGES },
		completion: "prompt_result",
	},
	{
		name: "abort_and_restore_queue",
		doc: "撤回排队的用户输入，然后中止当前运行；返回被撤回的输入。",
		result: "AbortAndRestoreQueueResult",
	},
	{
		name: "abort_and_deliver_queue",
		doc: "中止当前运行并用排队中的用户输入继续（TUI 的空回车）；没有带排队输入的运行在流式时 `aborted` 为 false。",
		result: { aborted: "boolean" },
	},
	{
		name: "resume",
		doc: "继续代理（TUI 的 `.`/`c` 快捷键），先中断正在运行的轮次；排队输入取代 continue 指令继续本次运行。继续开始后被确认。",
	},
	{
		name: "new_session",
		doc: "开始新会话。`sessionId` 用于指定其 id 以替代系统生成的 id：须是其他会话都未使用的全小写 UUID，否则请求失败且保持当前会话。",
		params: { "parentSession?": "string", "sessionId?": "string" },
		result: "CancellationResult",
	},
	{
		name: "clear_context",
		doc: "原地清空对话，与 TUI 的 `/clear` 相同：会话 id、标题、模型、设置和记录文件保留。响应流式输出或前台 bash/eval 运行时会以 `session_busy` 失败。",
		result: { droppedCount: "number" },
	},
	{
		name: "open_session",
		doc: "打开会话，不存在时则新建：仅给 `sessionDir` 时取该目录中最新的非空会话；给 `sessionId`（全小写 UUID）时取携带该 id 的会话，查找方式与 `switch_session` 相同（给了） `sessionDir` 则只在该目录内找），找不到就在该 id 下新建会话。同时给出 provider 与 modelId 可覆盖已保存的模型；否则已保存模型不可用会使请求失败。",
		params: { "sessionDir?": "string", "sessionId?": "string", "provider?": "string", "modelId?": "string" },
		result: "OpenSessionResult",
	},

	{ name: "get_state", doc: "对会话状态做快照。", result: "SessionState" },
	{
		name: "set_fast_mode",
		doc: "为会话启用或禁用快速模式。",
		params: { enabled: "boolean" },
		result: "FastModeResult",
	},
	{
		name: "set_slow_mode",
		doc: "为当前模型开关 `/slow`；返回其当前是否开启。",
		params: { enabled: "boolean" },
		result: { enabled: "boolean" },
		unwrap: "enabled",
	},
	{
		name: "goal",
		doc: "以交互式 `/goal` 命令的生命周期读取或更改目标模式。",
		params: { op: "GoalOp", "objective?": "string", "token_budget?": "number.integer" },
		result: "GoalResult",
	},
	{
		name: "set_ask_dialog",
		doc: "选择启用 `ask` UI 请求；返回生效的设置。",
		params: { enabled: "boolean" },
		result: { enabled: "boolean" },
		unwrap: "enabled",
	},
	{
		name: "get_available_commands",
		doc: "列出斜杠命令目录。",
		result: { commands: "AvailableSlashCommand[]" },
		unwrap: "commands",
	},
	{
		name: "get_entries",
		doc: "读取追加历史；带 `since` 时仅返回该持久条目 id 之后的条目。",
		params: { "since?": "string" },
		result: "SessionEntries",
	},
	{ name: "get_tree", doc: "读取原始会话树。", result: "SessionTree" },
	{
		name: "set_todos",
		doc: "替换会话的 todo 阶段。",
		params: { phases: "TodoPhase[]" },
		result: { todoPhases: "TodoPhase[]" },
		unwrap: "todoPhases",
	},
	{
		name: "set_host_tools",
		doc: "替换服务端可回调的宿主方工具。",
		params: { tools: "HostToolDefinition[]" },
		result: { toolNames: "string[]" },
		unwrap: "toolNames",
	},
	{
		name: "set_host_uri_schemes",
		doc: "替换宿主方 URI scheme。",
		params: { schemes: "HostUriSchemeDefinition[]" },
		result: { schemes: "string[]" },
		unwrap: "schemes",
	},
	{
		name: "set_subagent_subscription",
		doc: "Select which subagent frames are forwarded.",
		params: { level: "SubagentSubscriptionLevel" },
		result: { level: "SubagentSubscriptionLevel" },
		unwrap: "level",
	},
	{
		name: "set_event_filter",
		doc: "仅转发列出的会话事件类型；null 转发全部。",
		params: { events: "string[] | null", "messageUpdates?": "MessageUpdates" },
		result: { events: "string[] | null", "messageUpdates?": "MessageUpdates" },
		unwrap: "events",
		clientOmit: ["messageUpdates"],
	},
	{
		name: "get_subagents",
		doc: "列出运行中的子代理。",
		result: { subagents: "SubagentSnapshot[]" },
		unwrap: "subagents",
	},
	{
		name: "get_subagent_messages",
		doc: "按 id 或已注册会话文件读取子代理记录（`subagentId` 优先）。",
		params: { "subagentId?": "string", "sessionFile?": "string", "fromByte?": "number.integer" },
		result: "SubagentMessages",
	},
	{
		name: "cancel_subagent",
		doc: "强杀一个运行中的子代理；未在运行时返回 false。",
		params: { subagentId: "string" },
		result: { cancelled: "boolean" },
		unwrap: "cancelled",
	},
	{
		name: "steer_subagent",
		doc: "以用户身份向运行中的子代理发消息。",
		params: { subagentId: "string", message: "string" },
	},
	{
		name: "live_start",
		doc: "启动绑定到本会话的实时语音会话；返回所用语音。",
		params: { "voice?": "string", "instructions?": "string" },
		result: { voice: "string" },
		unwrap: "voice",
	},
	{
		name: "live_connect",
		doc: "启动音频走调用方自有 WebRTC peer 的实时语音会话：发送其 SDP offer，应用返回的 answer。",
		params: { sdpOffer: "string", "voice?": "string", "instructions?": "string" },
		result: { voice: "string", sdpAnswer: "string" },
	},
	{ name: "live_stop", doc: "停止实时语音会话（若有）。" },
	{
		name: "live_mute",
		doc: "设置麦克风静音，省略 `muted` 时切换；返回新状态。",
		params: { "muted?": "boolean" },
		result: { muted: "boolean" },
		unwrap: "muted",
	},
	{
		name: "dictation_start",
		doc: "开始仅草稿的语音转文字；麦克风开始录音后返回。",
		params: { captureId: "string" },
		timeoutMs: 600_000,
	},
	{
		name: "dictation_stop",
		doc: "停止并冲刷仅草稿听写，返回累积文本。",
		result: { text: "string" },
		unwrap: "text",
		timeoutMs: 600_000,
	},

	{
		name: "set_model",
		doc: "Select a model by provider and id.",
		params: {
			provider: "string",
			modelId: "string",
			"thinkingLevel?": doc(
				"ConfiguredThinkingLevel",
				"运行模型的思考档，按其钳制；省略则重新应用会话的档位。",
			),
			"role?": doc(
				"string",
				"切换记录的模型角色（快捷角色选择传其角色）；默认 `default`。不持久化任何内容。",
			),
		},
		result: "ModelInfo",
	},
	{ name: "cycle_model", doc: "切换到下一个模型。", result: "ModelCycleResult", nullable: true },
	{
		name: "get_available_models",
		doc: "列出可用模型。",
		result: { models: "ModelInfo[]" },
		unwrap: "models",
	},
	{
		name: "get_model_picker",
		doc: "模型选择器行，按 omp 会话模型选择器的排序与排名显示；以 `@` 开头的查询列出快捷角色。",
		params: {
			"query?": doc("string", "搜索文本；空白浏览所有模型，`provider/` 限定到某服务商。"),
			"limit?": doc("number.integer", "最多返回的行数；默认 100。"),
		},
		result: "ModelPickerResult",
	},
	{
		name: "set_thinking_level",
		doc: "设置思考级别。",
		params: { level: doc("ConfiguredThinkingLevel", "`auto` 让 omp 每轮挑选 effort。") },
	},
	{
		name: "cycle_thinking_level",
		doc: "切换到下一个思考级别。",
		result: "ThinkingLevelCycleResult",
		nullable: true,
	},
	{
		name: "get_available_thinking_levels",
		doc: '当前模型可选的思考级别，`"off"` 在前。',
		result: { levels: "ThinkingLevel[]" },
		unwrap: "levels",
	},
	{ name: "set_steering_mode", doc: "设置排队引导消息的投递方式。", params: { mode: "QueueMode" } },
	{ name: "set_follow_up_mode", doc: "设置排队跟进消息的投递方式。", params: { mode: "QueueMode" } },
	{ name: "set_interrupt_mode", doc: "设置引导消息如何打断工具。", params: { mode: "InterruptMode" } },
	{
		name: "compact",
		doc: "压缩会话。",
		params: { "customInstructions?": "string" },
		result: "CompactionResult",
	},
	{ name: "set_auto_compaction", doc: "启用或禁用自动压缩。", params: { enabled: "boolean" } },
	{
		name: "set_cache_warming",
		doc: "仅对本会话覆盖缓存预热；返回生效模式。",
		params: { mode: "CacheWarmingMode" },
		result: { mode: "CacheWarmingMode" },
		unwrap: "mode",
	},
	{ name: "set_auto_retry", doc: "启用或禁用自动重试。", params: { enabled: "boolean" } },
	{ name: "abort_retry", doc: "中止一次待执行的自动重试。" },
	{
		name: "bash",
		doc: "运行 shell 命令。排除输出前要求 ready.supportsBashExcludeFromContext 为 true。",
		params: { command: "string", "excludeFromContext?": "boolean" },
		result: "BashResult",
	},
	{ name: "abort_bash", doc: "中止运行中的 shell 命令。" },

	{ name: "get_session_stats", doc: "Session statistics.", result: "SessionStats" },
	{
		name: "get_session_lease",
		doc: "探测这些会话各由哪个运行中进程（含本进程）持有，探测不取得所有权。两个列表都不含的 id 为空闲；`unknown` 表示无法探测。",
		params: { sessionIds: "string[]" },
		result: { held: "string[]", unknown: "string[]" },
	},
	{
		name: "export_html",
		doc: "把会话导出为 HTML；返回写入的路径。",
		params: { "outputPath?": "string" },
		result: { path: "string" },
		unwrap: "path",
	},
	{
		name: "switch_session",
		doc: "切换到另一会话，用 `sessionPath`（其文件）或 `sessionId` 其中之一指定（解析方式同） `--resume <id>`：先查本会话目录，再查各项目目录，并跟随延续到另一文件的对话）。同时给出 provider 与 modelId 可覆盖已保存的模型；否则已保存模型不可用会使请求失败并保留当前会话。",
		params: { "sessionPath?": "string", "sessionId?": "string", "provider?": "string", "modelId?": "string" },
		result: "CancellationResult",
	},
	{
		name: "branch",
		doc: "在某个条目处将会话分叉。",
		params: { entryId: "string" },
		result: "BranchResult",
	},
	{
		name: "fork",
		doc: "分叉到新会话文件：含到 `entryId` 为止的历史，或整个会话。",
		params: { "entryId?": "string" },
		result: "CancellationResult",
	},
	{
		name: "navigate_tree",
		doc: "把会话的叶子移到同文件中的某条目，可选地对其离开的分支做摘要；忙碌时被拒绝。",
		params: {
			entryId: "string",
			"summarize?": doc("boolean", "在目标处对被放弃的分支做摘要。"),
			"customInstructions?": doc("string", "给摘要器的指令。"),
		},
		result: "NavigateTreeResult",
		timeoutMs: 600_000,
	},
	{ name: "abort_branch_summary", doc: "停止运行中的 `navigate_tree` 分支摘要；该导航被取消。" },
	{
		name: "set_label",
		doc: "设置或清除（省略 `label`）某条目的标签。",
		params: { entryId: "string", "label?": "string" },
	},
	{
		name: "get_branch_messages",
		doc: "列出可分叉的用户消息。",
		result: { messages: "BranchMessage[]" },
		unwrap: "messages",
	},
	{
		name: "get_last_assistant_text",
		doc: "最后一条助手消息的文本（若有）。",
		result: { text: "string | null" },
		unwrap: "text",
	},
	{ name: "set_session_name", doc: "重命名会话。", params: { name: "string" } },
	{
		name: "handoff",
		doc: "把会话移交给一个新会话；未产生移交时返回 null。",
		params: { "customInstructions?": "string" },
		result: "HandoffResult",
		nullable: true,
	},

	{
		name: "get_messages",
		doc: "一次响应返回会话的全部消息。",
		result: { messages: "AgentMessage[]" },
		unwrap: "messages",
	},
	{
		name: "get_messages_page",
		doc: "一页稳定的消息。",
		params: { "cursor?": "string", "limit?": "number.integer" },
		result: "MessagesPage",
	},

	{
		name: "get_login_providers",
		doc: "列出 OAuth 服务商及其认证状态。",
		result: { providers: "LoginProvider[]" },
		unwrap: "providers",
	},
	{
		name: "login",
		doc: "执行 OAuth 登录；流程以 `open_url` 与 `input` UI 请求形式到达。",
		params: { providerId: "string" },
		result: { providerId: "string" },
		unwrap: "providerId",
		timeoutMs: 600_000,
	},
	{
		name: "get_logout_accounts",
		doc: "列出 `logout` 可为某服务商移除的已存凭据，当前使用中的在前。",
		params: { providerId: "string" },
		result: { accounts: "LogoutAccount[]" },
		unwrap: "accounts",
	},
	{
		name: "logout",
		doc: "删除一条已存储的凭据，若服务商支持则在服务商处撤销；凭据已不存在时失败。`remainingSource` 指出仍然生效的认证；`signOutError` 说明服务商处退出登录失败的原因（无论是否失败，该凭据都会被删除）。",
		params: { providerId: "string", credentialId: "number.integer" },
		result: { "remainingSource?": "string", "signOutError?": "string" },
	},

	{
		name: "predict_word",
		doc: "对在 `cursor`（UTF-16 偏移）处结束的散文词给出幽灵文本后缀；无适用时返回 null。",
		params: { text: "string", cursor: "number.integer" },
		result: { suffix: "string | null" },
		unwrap: "suffix",
		// One prediction runs per session with one more held behind it: a request may wait
		// out a cold daemon start (~150 s) before its own completion.
		timeoutMs: 155_000,
	},
	{
		name: "predict_word_feedback",
		doc: "上报一条已展示的建议被接受还是被越过。",
		params: { text: "string", cursor: "number.integer", suggestion: "string", accepted: "boolean" },
	},
	{
		name: "btw",
		doc: "提一个旁支问题，或在话题 `recordId` 中追问；运行后返回该记录。",
		params: {
			question: "string",
			"recordId?": "string",
			"inject?": doc(
				"boolean",
				"请求主会话的引导提示，放在 `<inject>` 块中（即 TUI 的） `btw.inject`）；仅作用于本轮。",
			),
		},
		result: { record: "BtwHistoryRecord" },
		unwrap: "record",
	},
	{
		name: "btw_cancel",
		doc: "取消运行中的旁支问题（给定 `recordId` 时仅该话题）；无匹配时返回 false。",
		params: { "recordId?": "string" },
		result: { cancelled: "boolean" },
		unwrap: "cancelled",
	},
	{
		name: "get_btw_history",
		doc: "列出会话的旁支问题记录，最新的在前。",
		result: { records: "BtwHistoryRecord[]" },
		unwrap: "records",
	},
];
