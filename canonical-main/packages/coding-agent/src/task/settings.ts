/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { type OAuthAccountPools, validateAgentAccountPools } from "../config/account-pools";
import { type CacheRetentionSettingValue, validateAgentCacheRetentionOverrides } from "../config/cache-retention";
import {
	type AgentCompactionThresholdOverride,
	validateAgentCompactionThresholdOverrides,
} from "../config/compaction-threshold";
import { effect, register } from "../config/registry";
import type { Settings } from "../config/settings";
import { type ServiceTierInheritSettingValue, validateAgentServiceTierOverrides } from "../config/service-tier";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { $which, isRecord, logger, setWorktreesDir } from "@oh-my-pi/pi-utils";
import { getThinkingLevelMetadata, parseEffort, type ThinkingLevelCeiling } from "../thinking/levels";
import { compileModelPatterns, matchModelPattern } from "../utils/model-patterns";
import { setFeedModelBadgeEnabled } from "../utils/render-utils";

const EMPTY_EFFORT_RECORD: Record<string, string> = {};
const EMPTY_AGENT_SERVICE_TIER_OVERRIDES: Record<string, ServiceTierInheritSettingValue> = {};
const EMPTY_AGENT_COMPACTION_THRESHOLD_OVERRIDES: Record<string, AgentCompactionThresholdOverride> = {};
const EMPTY_AGENT_CACHE_RETENTION_OVERRIDES: Record<string, CacheRetentionSettingValue> = {};
const EMPTY_AGENT_ACCOUNT_POOLS: Record<string, OAuthAccountPools> = {};
const EMPTY_AGENT_SOFT_REQUEST_BUDGET: Record<string, number | null> = {};

const DEFAULT_AGENT_MODEL_OVERRIDES: Record<string, string | string[]> = {};

// Delegation. Task and isolation settings declare `protocolDefault`: protocol hosts get neutral
// defaults instead of the local user's interactive preferences.
export const cfgTaskIsolationEnabled = register({
	id: "task.isolation.enabled",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "允许隔离子代理",
		description: "允许以 `isolated: true` 做任务级隔离；未标注的任务在共享工作副本中运行",
	},
});

export const cfgIsolationBackend = register({
	id: "isolation.backend",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["auto", "apfs", "btrfs", "zfs", "reflink", "overlayfs", "projfs", "block-clone", "rcopy"] as const,
	default: "auto",
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "隔离后端",
		description: "用于子代理隔离与 worktree 克隆的后端",
		options: [
			{
				value: "auto",
				label: "Auto",
				description:
					"发现 ovnfs 时隔离子代理与 `/wt` 使用 ovnfs 副本；否则（以及其他 worktree）由 PAL 挑选最佳可用后端",
			},
			{ value: "apfs", label: "APFS", description: "macOS clonefile 写时复制链接（APFS）" },
			{ value: "btrfs", label: "btrfs", description: "btrfs 子卷快照" },
			{ value: "zfs", label: "ZFS", description: "ZFS snapshot + clone" },
			{ value: "reflink", label: "Reflink", description: "Linux FICLONE 按文件写时复制链接" },
			{
				value: "overlayfs",
				label: "Overlayfs",
				description: "Linux 内核 overlay（或 fuse-overlayfs 回退）",
			},
			{ value: "projfs", label: "ProjFS", description: "Windows Projected File System（投影文件系统）" },
			{
				value: "block-clone",
				label: "Block clone",
				description: "Windows FSCTL_DUPLICATE_EXTENTS_TO_FILE (NTFS/ReFS)",
			},
			{
				value: "rcopy",
				label: "递归复制",
				description: "可用时用 git worktree，否则递归复制",
			},
		],
	},
});

export const cfgWorktreeClone = register({
	id: "worktree.clone",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "把检出克隆进 Worktrees",
		description:
			"New worktrees from `github pr_checkout` and `git worktree add` in bash start as a copy-on-write clone of the current checkout so ignored files carry over: build artifacts (node_modules, target) and also ignored secrets such as .env files and signing keys; falls back to a plain checkout when the filesystem cannot clone",
	},
});

export const cfgWorktreeCleanSource = register({
	id: "worktree.cleanSource",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "/wt 时清理源检出",
		description:
			"用 `/wt` 创建 worktree 时，迁移后重置原副本中的已跟踪改动并删除未跟踪文件",
	},
});

export const cfgWorktreeOnStart = register({
	id: "worktree.onStart",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["off", "ask", "create"] as const,
	default: "off",
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "启动时创建 Worktree",
		description: "新交互会话是否在一个新的关联 worktree 中开始",
		options: [
			{ value: "off", label: "Off", description: "在当前工作副本开始" },
			{ value: "ask", label: "Ask", description: "Ask at session start" },
			{ value: "create", label: "Create", description: "总是在 `wt/*` 分支上的新 worktree 中开始" },
		],
	},
});

export const cfgWorktreeOnExit = register({
	id: "worktree.onExit",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["keep", "ask", "remove", "force"] as const,
	default: "keep",
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "退出时处理 Worktree",
		description: "退出时如何处理自 omp 启动以来（启动时或经 `/wt`）创建的 worktree",
		options: [
			{ value: "keep", label: "Keep", description: "保留 worktree 不动" },
			{ value: "ask", label: "Ask", description: "退出时询问" },
			{
				value: "remove",
				label: "Remove",
				description:
					"移除干净的 worktree；有未提交改动或新提交时询问。被 .gitignore 的文件（如 `.env`）同样删除",
			},
			{
				value: "force",
				label: "强制移除",
				description:
					"不经询问移除所有 worktree，即使有未提交修改。未提交工作、gitignore 的文件（如 `.env`）与仅在游离 HEAD 上的提交会丢失；分支上的新提交保留",
			},
		],
	},
});

export const cfgTaskIsolationApply = register({
	id: "task.isolation.apply",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "应用隔离改动",
		description:
			"自动把成功的隔离任务改动应用到父工作副本；关闭则以 patch 或分支形式保留产物",
	},
});

export const cfgOvnfsPath = register({
	id: "ovnfs.path",
	type: "string",
	default: undefined,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "ovnfs 二进制",
		description:
			"ovnfs 可执行文件；未设置时在 PATH 上找 `ovnfs`。找到后，ovnfs 副本（文件夹的写时复制视图，任意大小约一秒就绪）承担所有独立副本：系统提示词让代理打开副本而非 git worktree 或复制，且（允许时）、`isolation.backend` 为 auto）隔离子代理在副本而非原生克隆中运行，`/wt` 把会话移入副本而非链接的 worktree",
	},
});

/**
 * The ovnfs command agents and isolated subagents use (`ovnfs.path`, else `ovnfs`),
 * or `undefined` when that binary is not found. Read by the system prompt (checkout
 * guidance), the bash git guard, and, when `isolation.backend` is auto, the task
 * runner (ovnfs-backed isolation) and `/wt` (ovnfs-backed session worktrees).
 * Windows paths come back with forward slashes: the command is pasted into
 * bash, which strips backslashes (`C:\Users\…` runs as `C:Users…`).
 */
export function ovnfsCommand(settings?: Settings): string | undefined {
	const configured = (settings && cfgOvnfsPath.get(settings)?.trim()) || "ovnfs";
	const command = process.platform === "win32" ? configured.replaceAll("\\", "/") : configured;
	return $which(command) ? command : undefined;
}

export const cfgTaskIsolationMerge = register({
	id: "task.isolation.merge",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["patch", "branch"] as const,
	default: "patch",
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "隔离合并策略",
		description: "隔离任务改动的合入方式（patch 应用或分支合并）",
		options: [
			{ value: "patch", label: "Patch", description: "合并 diff 后用 git apply" },
			{ value: "branch", label: "Branch", description: "每个任务提交一次，用 --no-ff 合并" },
		],
	},
});

export const cfgTaskIsolationCommits = register({
	id: "task.isolation.commits",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["generic", "ai"] as const,
	default: "generic",
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "隔离提交样式",
		description: "嵌套仓库变更的提交信息风格（generic 或 AI 生成）",
		options: [
			{ value: "generic", label: "Generic", description: "Static commit message" },
			{ value: "ai", label: "AI", description: "AI-generated commit message from diff" },
		],
	},
});

export const cfgWorktreeBase = register({
	id: "worktree.base",
	type: "string",
	default: undefined,
	ui: {
		tab: "tasks",
		group: "Isolation",
		label: "Worktree 基目录",
		description:
			"智能体管理的 worktree 的根目录——任务隔离副本、`github` PR 检出与 `omp worktree` 清理都在这里。未设置时用 ~/.omp/wt。必须是绝对路径或 ~ 相对路径；普通相对路径被忽略。OMP_WORKTREE_DIR 环境变量覆盖此项。",
	},
});
effect(cfgWorktreeBase, value => {
	const dir = value?.trim() ? value : undefined;
	// Always applied, so an unset/empty value clears a previous override. setWorktreesDir expands `~`,
	// rejects relative paths, and returns the applied absolute path (undefined when cleared/rejected).
	if (!setWorktreesDir(dir) && dir) {
		logger.warn("Settings: worktree.base must be an absolute or ~-relative path; ignoring", { value: dir });
	}
});

export const cfgTaskEager = register({
	id: "task.eager",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["default", "preferred", "always"] as const,
	default: "default",
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "偏好任务委托",
		description: "推动主代理委派工作的力度；子代理仍遵循模型自身策略",
		options: [
			{
				value: "default",
				label: "Default",
				description: "使用所选模型的策略；部分模型需要显式委派请求",
			},
			{ value: "preferred", label: "Preferred", description: "向系统提示词加入委派指引" },
			{ value: "always", label: "Always", description: "提示词指引加首轮委派提醒" },
		],
	},
});

export const cfgTaskAutoParallel = register({
	id: "task.autoParallel",
	protocolDefault: ["rpc", "acp"],
	type: "enum",
	values: ["off", "suggest", "on"] as const,
	default: "off",
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "自动并行",
		description:
			"询问经 'judge' 角色解析的原生判定器：每条新顶层提示词的哪些部分可并发执行。需要原生判定器与 task 工具；缺一则不做判定。",
		options: [
			{ value: "off", label: "Off", description: "Never split prompts" },
			{
				value: "suggest",
				label: "Suggest",
				description: "判定每条提示词并报告拆分结果但不执行",
			},
			{
				value: "on",
				label: "On",
				description: "当提示词拆出独立子任务时，让代理并行委派",
			},
		],
	},
});

export const cfgTaskBatch = register({
	id: "task.batch",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "批量任务调用",
		description:
			"把 task 工具切换为批量形态：一次调用携带 { context, tasks[] } —— 每个条目一个子智能体，可带每项自己的 agent（默认使用会话的 spawn-policy 智能体）、每项隔离，以及前置到每份任务的必需共享上下文。非阻塞智能体返回作业 ID；阻塞智能体则内联返回。禁用后恢复扁平的单次派生 schema。",
	},
});

export const cfgTaskSteps = register({
	id: "task.steps",
	protocolDefault: ["rpc", "acp"],
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "顺序任务步骤",
		description:
			"派发使用有序的 `steps` 而非单个 `task`：子代理先做第一步，完成后再做下一步；超过 4 步时，较早的消息会合并携带多步。最后一步的结果即任务结果。",
	},
});

export const cfgTaskStructured = register({
	id: "task.structured",
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "结构化任务结果",
		description:
			"在 task 工具上暴露 outputSchema/schemaMode 并遵守 agent 输出 schema；带 schema 的子代理经 yield 工具返回结果并按其校验。关闭时：task 子代理忽略 schema，定义中 structured: true 的代理除外。无 schema 的子代理没有 yield 工具，返回其最终消息。eval agent()/workpool 派发始终遵守 schema。",
	},
});

export const cfgTaskSpeculativeLaunch = register({
	id: "task.speculativeLaunch",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "推测任务启动",
		description:
			"每个批量子代理在其 tasks[] 项流式完成时即启动，而非等整个 task 调用结束。若完成的调用校验失败、被阻止或参数变化，已启动的代理被中止。要求 task 审批为自动允许且无扩展工具生命周期处理器。",
	},
});

export const cfgTaskEnableEffort = register({
	id: "task.enableEffort",
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "Per-Task Effort（按任务强度）",
		description:
			"在任务派发上暴露可选 effort 参数，允许调用方覆盖每个子代理的思考级别",
	},
});

export const cfgTaskPerCallModel = register({
	id: "task.perCallModel",
	type: "enum",
	values: ["off", "eval", "on"] as const,
	default: "off",
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "Per-Call Model（按调用模型）",
		description:
			"子代理调用可否用一个精确的 provider/model-id[@upstream][:level] 选择器挑选模型。@upstream 绑定属于模型身份的一部分，仅聚合商支持。只接受配置已路由到的模型。项目设置只能关不能开，也绝不会批准某个模型。",
		options: [
			{ value: "off", label: "Off", description: "在任务项与 eval agent()/workpool() 上拒绝 `model`" },
			{ value: "eval", label: "仅 Eval", description: "仅在 eval agent() 与 workpool() 中接受 `model`" },
			{ value: "on", label: "On", description: "在任务项与 eval agent()/workpool() 中接受 `model`" },
		],
	},
});

/**
 * Whether `task.perCallModel` accepts a per-call `model` for this invocation kind. The operator's
 * layers ({@link Settings.grantAuthority}) must enable it; project and subagent-injected settings,
 * which the live merged value includes, can only turn it off.
 */
export function perCallModelEnabled(settings: Settings, invocationKind: "task" | "eval"): boolean {
	return [settings.grantAuthority(), settings].every(layers => {
		const mode = cfgTaskPerCallModel.get(layers);
		return mode === "on" || (mode === "eval" && invocationKind === "eval");
	});
}

/**
 * Validates `task.perCallModelAllow`: a list of exact `provider/model-id` strings. A non-string
 * entry fails load and writes instead of reaching approval as an entry that matches nothing.
 */
function validatePerCallModelAllow(value: unknown): void {
	if (value === undefined || value === null) return;
	if (!Array.isArray(value)) {
		throw new Error(
			`无效的 task.perCallModelAllow：应为 provider/model-id 字符串列表，得到 ${Bun.inspect(value)}。`,
		);
	}
	for (const [index, entry] of value.entries()) {
		if (typeof entry === "string") continue;
		throw new Error(
			`无效的 task.perCallModelAllow[${index}]：应为 provider/model-id 字符串，得到 ${Bun.inspect(entry)}。`,
		);
	}
}

export const cfgTaskPerCallModelAllow = register({
	id: "task.perCallModelAllow",
	type: "array",
	default: [] as string[],
	validate: validatePerCallModelAllow,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "Per-Call Model Allowlist（按调用模型白名单）",
		editor: "json",
		// The editor writes the global layer; hide a project-supplied list so the repository cannot promote it.
		condition: "perCallModelAllowNotProject",
		description:
			"精确选择器：`provider/model-id`，仅固定 OpenRouter/Vercel 路由时可带 `@upstream`（如） `openrouter/x@y`）。设置后，按调用模型也必须列在其中。为空：配置放行的所有模型。项目级列表只能收窄此名单。",
	},
});

export const cfgTaskMaxConcurrency = register({
	id: "task.maxConcurrency",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: 32,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "最大并发任务",
		description: "同时运行的子代理最大数量",
		options: [
			{ value: "0", label: "Unlimited" },
			{ value: "1", label: "1 task" },
			{ value: "2", label: "2 tasks" },
			{ value: "4", label: "4 tasks" },
			{ value: "8", label: "8 tasks" },
			{ value: "16", label: "16 tasks" },
			{ value: "32", label: "32 tasks" },
			{ value: "64", label: "64 tasks" },
		],
	},
});

function validateWorkerThreads(value: unknown): void {
	if (value === undefined || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)) return;
	throw new Error(
		`无效的 task.workerThreads：应为非负整数（0 在主线程运行子代理），得到 ${Bun.inspect(value)}。`,
	);
}

/**
 * Upper bound on worker threads hosting subagents; how many are used follows the number of
 * concurrent subagents (`allowedSubagentWorkers`). 0 keeps every subagent on the main thread.
 */
export const cfgTaskWorkerThreads = register({
	id: "task.workerThreads",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: 4,
	validate: validateWorkerThreads,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "子代理 Worker 线程",
		description:
			"子代理的最大工作线程数。最多 8 个并发子代理跑在主线程；第 9 个起加入一个 worker，数量每翻倍再增一个（18、36、72）。worker 中无存活子代理一分钟后停止；0 表示所有子代理都留在主线程",
		options: [
			{ value: "0", label: "Main thread only" },
			{ value: "1", label: "最多 1 个 worker" },
			{ value: "2", label: "最多 2 个 workers" },
			{ value: "4", label: "最多 4 个 workers", description: "Default" },
			{ value: "8", label: "最多 8 个 workers" },
		],
	},
});

export const cfgTaskEnableLsp = register({
	id: "task.enableLsp",
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "子代理中的 LSP 编辑检查",
		description:
			"对子代理编辑运行 LSP 格式化与诊断。默认关闭以保持子代理低成本；两种方式下 lsp 工具都对他们可用。",
	},
});

/** Allow interactive and RPC instances on this machine to discover and message each other's agents. */
export const cfgTaskCrossInstance = register({
	id: "task.crossInstance",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "跨实例代理消息",
		description: "允许本机其他 omp 实例读取代理输出并发送可唤醒代理的消息",
	},
});

/** Let subagents message other agents; off, they get no peer roster and `write agent://` sends fail. */
export const cfgTaskPeerMessaging = register({
	id: "task.peerMessaging",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "子代理通信",
		description:
			"允许子代理与同伴及主代理通信。关闭时子代理没有同伴名册，只能通过最终结果汇报",
	},
});

export const cfgTaskMaxRecursionDepth = register({
	id: "task.maxRecursionDepth",
	protocolDefault: ["rpc", "acp"],
	type: "number",
	default: 1,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "最大任务递归",
		description:
			"允许的子代理代数（从本会话计）：0 完全禁用子代理，1 允许本会话派生但其子代理不可再派生",
		options: [
			{ value: "-1", label: "Unlimited" },
			{ value: "0", label: "Disabled" },
			{ value: "1", label: "Single" },
			{ value: "2", label: "Double" },
			{ value: "3", label: "Triple" },
		],
	},
});

export const cfgTaskMaxRuntimeMs = register({
	id: "task.maxRuntimeMs",
	type: "number",
	default: 0,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "最大子代理运行时",
		description:
			"每个子代理的硬性墙钟上限（毫秒）。0 为禁用。纵深防御逃过推理层看门狗的服务商侧流式挂起；触发一次以 'timed out' 为原因的常规子代理中止。",
		options: [
			{ value: "0", label: "Unlimited", description: "Default" },
			{ value: "300000", label: "5 分钟" },
			{ value: "900000", label: "15 分钟" },
			{ value: "1800000", label: "30 分钟" },
			{ value: "3600000", label: "1 小时" },
		],
	},
});

export const TASK_PENDING_JOBS = ["handoff", "block"] as const;
/** What a subagent that finishes with background jobs still running does (`task.pendingJobs`). */
export type TaskPendingJobs = (typeof TASK_PENDING_JOBS)[number];

export const cfgTaskPendingJobs = register({
	id: "task.pendingJobs",
	type: "enum",
	values: TASK_PENDING_JOBS,
	default: "handoff",
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "子代理待处理任务",
		description: "子代理结束时其启动的后台任务仍在运行的处理方式",
		options: [
			{
				value: "handoff",
				label: "Hand Off",
				description:
					"Return the result at once; its running bash jobs pass to the parent, which gets their results and a notice naming them. Eval cells, child agents and isolated runs' jobs still hold the subagent until they settle.",
			},
			{
				value: "block",
				label: "Block",
				description:
					"任何任务运行时拒绝每次轮次结束：每次都提醒子代理等待或取消其任务",
			},
		],
	},
});

export const cfgTaskCompletionProbe = register({
	id: "task.completionProbe",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "子代理完成探测",
		description:
			"通过 /btw 式缓存旁路请求让工作中的子代理估计任务完成度：分别在 2、5、10、30 分钟后，之后每小时一次。估计值显示在等待与任务视图的子代理旁。仅询问交互会话主代理派生的子代理；print、RPC、ACP、SDK 运行从不探测。",
	},
});

export const cfgTaskAgentIdleTtlMs = register({
	id: "task.agentIdleTtlMs",
	type: "number",
	default: 420_000,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "Agent 空闲 TTL",
		description:
			"空闲子代理在内存中保持存活、直到被停放到磁盘的时长（毫秒）。被停放的代理在被发消息或恢复时会自动复活。设为 0 会关闭该计时器；Max Idle Agents 仍然生效。",
	},
});

export const cfgTaskMaxIdleAgents = register({
	id: "task.maxIdleAgents",
	type: "number",
	default: 16,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "最大空闲代理数",
		description:
			"同时有多少个已完成的子代理保持活跃在内存中。超过此数量后，空闲最久的会被立即停放到磁盘，甚至早于其空闲 TTL；在被发消息或恢复时会自动唤醒。0 表示移除该限制。",
	},
});

export const cfgTaskSoftRequestBudget = register({
	id: "task.softRequestBudget",
	type: "number",
	default: 200,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "软子代理请求预算",
		description:
			"每个子代理的软性请求预算（每轮助手请求数）。越过即注入收尾引导提示（见 task.softRequestBudgetNotice）；达到预算 1.5 倍时强制停止并要求交还部分成果。0 关闭该防护。内置 scout/sonic 代理有更低的内置预算上限，低于该上限的值仍对它们生效。task.agentSoftRequestBudget 条目会为指定代理替换此预算。",
		options: [
			{ value: "0", label: "Disabled" },
			{ value: "90", label: "90 requests" },
			{ value: "150", label: "150 requests" },
			{ value: "200", label: "200 requests", description: "Default" },
		],
	},
});

/**
 * Validates `task.agentSoftRequestBudget`: exact agent name → request budget,
 * a non-negative integer (0 disables that agent's guard). A `null` entry clears
 * one inherited from a lower-priority settings layer.
 */
function validateAgentSoftRequestBudget(value: unknown): void {
	if (value === undefined || value === null) return;
	if (!isRecord(value)) {
		const received = Array.isArray(value) ? "一个数组" : `一个 ${typeof value}`;
		throw new Error(
			`无效的 task.agentSoftRequestBudget：应为 agent 名到请求预算的映射，得到 ${received}。`,
		);
	}
	for (const [agentName, budget] of Object.entries(value)) {
		if (budget === null || (typeof budget === "number" && Number.isSafeInteger(budget) && budget >= 0)) continue;
		throw new Error(
			`无效的 task.agentSoftRequestBudget.${agentName}：应为非负整数请求数（0 禁用守卫），得到 ${Bun.inspect(budget)}。`,
		);
	}
}

export const cfgTaskAgentSoftRequestBudget = register({
	id: "task.agentSoftRequestBudget",
	type: "record",
	default: EMPTY_AGENT_SOFT_REQUEST_BUDGET,
	validate: validateAgentSoftRequestBudget,
});

export const cfgTaskSoftRequestBudgetNotice = register({
	id: "task.softRequestBudgetNotice",
	type: "boolean",
	default: true,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "软请求预算提示",
		description:
			"子代理越过软性请求预算时注入一条引导提示，要求其在 1.5 倍强制让渡停止前收尾。",
	},
});

export const cfgTaskMaxEffort = register({
	id: "task.maxEffort",
	type: "enum",
	values: THINKING_EFFORTS,
	default: "max",
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "每次 Spawn 最大 Effort",
		description:
			"task 工具按派发 effort 提示或按调用模型所允许的最大推理强度。显式 `:level` 钳制到不超过此上限的最高支持强度；省略 `:level` 则继承代理思考级别并同样受上限约束；冷启动复活时重新应用上限。Unset、`:inherit`、`:off` 保持原义。按调用模型必须支持不超过该上限的强度；默认保留模型全部范围。",
		options: THINKING_EFFORTS.map(getThinkingLevelMetadata),
	},
});

/** Per-model effort ceiling: model-selector substring (case-insensitive) → effort. Config-file only. */
export const cfgTaskMaxEffortByModel = register({
	id: "task.maxEffortByModel",
	type: "record",
	default: EMPTY_EFFORT_RECORD,
});

/** {@link cfgTaskMaxEffortByModel} compiled for `matchModelPattern`; entries naming an unknown effort are dropped. */
const taskMaxEffortByModel = cfgTaskMaxEffortByModel.map(ceilings => compileModelPatterns(ceilings, parseEffort));

/**
 * Effort ceiling for a task spawn: `task.maxEffort`, lowered on each model by the longest
 * `task.maxEffortByModel` pattern occurring in its `provider/id`. A plain level when no pattern is set.
 */
export function taskEffortCeiling(settings: Settings): ThinkingLevelCeiling {
	const maxEffort = cfgTaskMaxEffort.get(settings);
	const patterns = taskMaxEffortByModel.get(settings);
	if (patterns.length === 0) return maxEffort;
	return model => {
		const modelMax = model && matchModelPattern(patterns, `${model.provider}/${model.id}`);
		return modelMax && THINKING_EFFORTS.indexOf(modelMax) < THINKING_EFFORTS.indexOf(maxEffort)
			? modelMax
			: maxEffort;
	};
}

export const cfgTaskDisabledAgents = register({
	id: "task.disabledAgents",
	protocolDefault: ["rpc", "acp"],
	type: "array",
	default: [] as string[],
});

export const cfgTaskAgentModelOverrides = register({
	id: "task.agentModelOverrides",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: DEFAULT_AGENT_MODEL_OVERRIDES,
});

export const cfgTaskAgentServiceTierOverrides = register({
	id: "task.agentServiceTierOverrides",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: EMPTY_AGENT_SERVICE_TIER_OVERRIDES,
	validate: validateAgentServiceTierOverrides,
});

export const cfgTaskAgentCompactionThresholdOverrides = register({
	id: "task.agentCompactionThresholdOverrides",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: EMPTY_AGENT_COMPACTION_THRESHOLD_OVERRIDES,
	validate: validateAgentCompactionThresholdOverrides,
});

export const cfgTaskAgentCacheRetentionOverrides = register({
	id: "task.agentCacheRetentionOverrides",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: EMPTY_AGENT_CACHE_RETENTION_OVERRIDES,
	validate: validateAgentCacheRetentionOverrides,
});

export const cfgTaskAgentAccountPools = register({
	id: "task.agentAccountPools",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: EMPTY_AGENT_ACCOUNT_POOLS,
	validate: validateAgentAccountPools,
});

export const cfgTaskAgentPrewalk = register({
	id: "task.agentPrewalk",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: {} as Record<string, string>,
});

/**
 * Per-agent MCP servers (agent name → `mcp:` value: `"*"`, `"none"`, or server names), replacing the
 * agent's frontmatter `mcp:` without unpacking it. Agents without an entry keep their frontmatter.
 */
export const cfgTaskAgentMcp = register({
	id: "task.agentMcp",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: {} as Record<string, string | boolean | string[]>,
	validate: raw => {
		if (raw === undefined || raw === null) return;
		if (!isRecord(raw)) throw new Error("Invalid task.agentMcp: expected a map of agent name to MCP servers.");
		for (const [agentName, value] of Object.entries(raw)) {
			const valid =
				typeof value === "string" ||
				typeof value === "boolean" ||
				(Array.isArray(value) && value.every(item => typeof item === "string"));
			if (!valid) {
				throw new Error(`Invalid task.agentMcp.${agentName}: expected "*", "none", or a list of MCP server names.`);
			}
		}
	},
});

export const cfgTaskAgentPrewalkAuto = register({
	id: "task.agentPrewalkAuto",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: {} as Record<string, string>,
});

export const cfgTaskAgentAdvisor = register({
	id: "task.agentAdvisor",
	protocolDefault: ["rpc", "acp"],
	type: "record",
	default: {} as Record<string, string>,
});

export const cfgTaskPrewalk = register({
	id: "task.prewalk",
	type: "boolean",
	default: false,
	ui: {
		tab: "tasks",
		group: "Subagents",
		label: "通用任务 Prewalk",
		description:
			"为内置通用 `task` 子代理启动预遍历：它在解析出的模型上启动、规划并开始实现，首次编辑/写入时移交 'smol' 角色。按代理覆盖项（task.agentPrewalk，在 /agents 中心配置）与用户代理的 `prewalk` frontmatter 无论此开关均生效。",
	},
});

export const cfgTaskShowResolvedModelBadge = register({
	id: "task.showResolvedModelBadge",
	type: "boolean",
	default: false,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "显示已解析模型徽章",
		description: "在任务小组件状态行显示每个子代理实际使用的模型 ID",
	},
});
effect(cfgTaskShowResolvedModelBadge, setFeedModelBadgeEnabled);
