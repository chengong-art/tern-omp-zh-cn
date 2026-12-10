/**
 * Unified registry of all compaction methods, their warm-prefix requirements,
 * manual `/compact` subcommand metadata, and scheduling resolution helpers.
 */

import {
	type CompactionSettings as EngineCompactionSettings,
	shouldUseProviderNativeCompaction,
} from "@oh-my-pi/pi-agent-core/compaction";
import type { Model } from "@oh-my-pi/pi-ai";
import { sendsImageInputOnWire } from "@oh-my-pi/pi-ai/providers/vision-guard";
import type { CompactionSettings } from "../context-settings";
import type {
	AutoCompactionReason,
	CompactMode,
	CompactionAvailabilityContext,
	CompactionMethod,
	CompactionMethodDef,
	ParsedCompactArgs,
} from "./types";

/** Canonical definitions for every supported compaction method. */
export const COMPACTION_METHOD_DEFS: readonly CompactionMethodDef[] = [
	{
		value: "remote",
		label: "Server compaction",
		description:
			"当活动路由支持时，使用服务商原生服务器压缩（OpenAI Responses compact、Anthropic compaction beta，含 Bedrock）",
		modeDescription:
			"通过 OpenAI 兼容或 Anthropic 服务端压缩进行总结，再回退到本地摘要",
		requiresWarmPrefix: true,
		autoAction: "remote",
		engineStrategy: "context-full",
		manualOverrides: { methodOrder: ["remote", "soft"] },
	},
	{
		value: "snapcompact",
		label: "Snapcompact",
		description: "把历史归档到密集位图图片上，由当前视觉模型读回；无 LLM 调用",
		modeDescription: "把历史归档到密集位图图片上，模型读回（无 LLM 调用）",
		requiresWarmPrefix: false,
		autoAction: "snapcompact",
		engineStrategy: "snapcompact",
		rejectsFocus: true,
		manualOverrides: { methodOrder: ["snapcompact"] },
	},
	{
		value: "handoff",
		label: "Handoff",
		description: "生成交接文档，并把它作为压缩摘要继续",
		modeDescription: "在后台生成 handoff 摘要并就地压缩",
		requiresWarmPrefix: true,
		autoAction: "handoff",
		engineStrategy: "handoff",
		background: true,
		manualOverrides: { methodOrder: ["handoff"] },
	},
	{
		value: "spotlight",
		label: "Spotlight",
		description:
			"用 Spotlight 按后续查询对对话上下文排序，并逐步裁剪到预算",
		modeDescription: "用 Spotlight 针对后续查询对上下文排序，并逐步裁剪至预算",
		requiresWarmPrefix: false,
		autoAction: "spotlight",
		engineStrategy: "spotlight",
		manualOverrides: { methodOrder: ["spotlight"] },
	},
	{
		value: "shake",
		label: "Shake",
		description: "在无 LLM 调用的情况下，就地逐步压缩并省略可恢复的沉重内容",
		modeDescription:
			"就地逐步压缩并省略繁重的工具结果、参数和块（不调用 LLM）",
		requiresWarmPrefix: false,
		autoAction: "shake",
		engineStrategy: "shake",
		rejectsFocus: true,
		manualOverrides: { methodOrder: ["shake"] },
	},
	{
		value: "smolscan",
		label: "Smolscan",
		description: "让 @smol 模型扫描轮次索引，逐字标记关键轮次，并给出有依据的摘要",
		modeDescription: "使用 @smol 按后续查询逐字提取并标记关键轮次",
		requiresWarmPrefix: false,
		autoAction: "smolscan",
		engineStrategy: "smolscan",
		manualOverrides: { methodOrder: ["smolscan"] },
	},
	{
		value: "soft",
		label: "Soft compaction",
		description: "用压缩模型就地摘要，不使用服务器压缩",
		modeDescription: "用当前模型在本地摘要（跳过服务器压缩）",
		requiresWarmPrefix: true,
		autoAction: "context-full",
		engineStrategy: "context-full",
		manualOverrides: { methodOrder: ["soft"] },
	},
] as const;

const METHOD_DEF_BY_ID: Record<CompactionMethod, CompactionMethodDef> = Object.fromEntries(
	COMPACTION_METHOD_DEFS.map(def => [def.value, def]),
) as Record<CompactionMethod, CompactionMethodDef>;

/** Choices presented by the ordered compaction-method settings (`methodOrder` and `idleMethodOrder`). */
export const COMPACTION_METHOD_CHOICES = COMPACTION_METHOD_DEFS.map(({ value, label, description }) => ({
	value,
	label,
	description,
}));

/** Default threshold/overflow fallback order: server-native first, then local/fast methods, portable summary last. */
export const DEFAULT_COMPACTION_METHOD_ORDER: CompactionMethod[] = [
	"remote",
	"snapcompact",
	"handoff",
	"spotlight",
	"shake",
	"smolscan",
	"soft",
];

/** Default idle-compaction order: prefix-free methods run on cold resumption rather than on an idle timer. */
export const DEFAULT_IDLE_COMPACTION_METHOD_ORDER: CompactionMethod[] = ["spotlight", "shake"];

/** Look up the canonical {@link CompactionMethodDef} for `method`. */
export function getCompactionMethodDef(method: CompactionMethod): CompactionMethodDef {
	return METHOD_DEF_BY_ID[method];
}

/** Whether `method` requires the active model's warm prompt-cache prefix (and therefore runs on the idle timer instead of cold resumption). */
export function requiresWarmPrefix(method: CompactionMethod): boolean {
	return METHOD_DEF_BY_ID[method].requiresWarmPrefix;
}

/** Whether an unknown configuration value names a supported compaction method. */
export function isCompactionMethod(value: unknown): value is CompactionMethod {
	return typeof value === "string" && Object.hasOwn(METHOD_DEF_BY_ID, value);
}

/**
 * Filter malformed entries and preserve first occurrence order from a configured
 * compaction-method preference list.
 */
export function resolveCompactionMethodOrder(value: unknown): CompactionMethod[] {
	if (!Array.isArray(value)) return [];
	const methods: CompactionMethod[] = [];
	for (const method of value) {
		if (isCompactionMethod(method) && !methods.includes(method)) methods.push(method);
	}
	return methods;
}

/**
 * Convert the selected method into the agent-core engine's compact flags.
 * The engine remains usable by SDK consumers that do not expose the coding
 * agent's ordered preference lists.
 */
export function resolveMethodSettings(
	settings: CompactionSettings,
	method: CompactionMethod,
): EngineCompactionSettings {
	return {
		...settings,
		strategy: METHOD_DEF_BY_ID[method].engineStrategy,
		remoteEnabled: method === "remote",
	};
}

/** Whether server compaction has either a configured endpoint or an active native route. */
export function canUseRemoteCompaction(model: Model | null | undefined, settings: EngineCompactionSettings): boolean {
	return (
		(typeof settings.remoteEndpoint === "string" && settings.remoteEndpoint.length > 0) ||
		(model !== null && model !== undefined && shouldUseProviderNativeCompaction(model, settings))
	);
}

/**
 * Whether `candidate` can run for `reason` on `model` under `settings` (ignoring
 * transient runtime availability like credentials or network reachability).
 */
export function isCompactionMethodUsable(
	candidate: CompactionMethod,
	reason: AutoCompactionReason,
	model: Model | undefined,
	settings: CompactionSettings,
	excludeMedia = false,
	availability?: CompactionAvailabilityContext,
): boolean {
	switch (candidate) {
		case "remote":
			return canUseRemoteCompaction(model, resolveMethodSettings(settings, candidate));
		case "snapcompact":
			return !excludeMedia && model !== undefined && sendsImageInputOnWire(model);
		case "handoff":
			return reason !== "overflow";
		case "spotlight":
			return availability?.spotlightAvailable !== false;
		case "shake":
		case "smolscan":
		case "soft":
			return true;
	}
}

/** Prefix-aware idle-compaction plan derived from `compaction.idleMethodOrder`. */
export interface IdleCompactionPlan {
	/** Usable methods in configured `idleMethodOrder`. */
	usable: CompactionMethod[];
	/** Methods that need the warm prefix (`requiresWarmPrefix === true`) — executed on the idle timer. */
	warmPrefixMethods: CompactionMethod[];
	/** Methods that do not need the warm prefix (`requiresWarmPrefix === false`) — executed on cold resumption. */
	coldResumeMethods: CompactionMethod[];
	/**
	 * True when the highest-priority usable idle method requires the warm prefix,
	 * meaning the idle timer should arm before prompt-cache expiry. False when the
	 * preferred idle method is prefix-free (so work defers to cold resumption).
	 */
	armsIdleTimer: boolean;
}

/**
 * Partition `compaction.idleMethodOrder` into warm-prefix (idle-timer) and
 * prefix-free (cold-resumption) methods for `model`.
 */
export function resolveIdleCompactionPlan(
	model: Model | undefined,
	settings: CompactionSettings,
	availability?: CompactionAvailabilityContext,
): IdleCompactionPlan {
	const configured = resolveCompactionMethodOrder(settings.idleMethodOrder);
	const usable = configured.filter(method =>
		isCompactionMethodUsable(method, "idle", model, settings, false, availability),
	);
	const warmPrefixMethods = usable.filter(requiresWarmPrefix);
	const coldResumeMethods = usable.filter(method => !requiresWarmPrefix(method));
	const first = usable[0];
	return {
		usable,
		warmPrefixMethods,
		coldResumeMethods,
		armsIdleTimer: first !== undefined && requiresWarmPrefix(first),
	};
}

/**
 * First configured method a threshold pass would run, or undefined when it is
 * local/prefix-free (`snapcompact`/`shake`/`spotlight`/`smolscan`) — those do not
 * speculate against the active model's prefix.
 */
export function resolveSpeculationMethod(
	model: Model | null | undefined,
	settings: CompactionSettings,
	{ skipRemote = false, spotlightAvailable }: { skipRemote?: boolean; spotlightAvailable?: boolean } = {},
): "remote" | "handoff" | "soft" | undefined {
	for (const candidate of resolveCompactionMethodOrder(settings.methodOrder)) {
		if (skipRemote && candidate === "remote") continue;
		const available = isCompactionMethodUsable(candidate, "threshold", model ?? undefined, settings, false, {
			spotlightAvailable,
		});
		if (!available) continue;
		return candidate === "remote" || candidate === "handoff" || candidate === "soft" ? candidate : undefined;
	}
	return undefined;
}

/** Manual `/compact <mode>` metadata view derived directly from {@link COMPACTION_METHOD_DEFS}. */
export interface CompactModeDef {
	readonly name: CompactMode;
	readonly description: string;
	readonly overrides: CompactionMethodDef["manualOverrides"];
	readonly background?: boolean;
	readonly rejectsFocus?: boolean;
}

/** Modes exposed by the `/compact` slash command and session API. */
export const COMPACT_MODES: readonly CompactModeDef[] = COMPACTION_METHOD_DEFS.map(def => ({
	name: def.value,
	description: def.modeDescription,
	overrides: def.manualOverrides,
	...(def.background ? { background: true } : {}),
	...(def.rejectsFocus ? { rejectsFocus: true } : {}),
}));

/** Resolve a subcommand token (case-insensitive) to its `/compact` mode definition. */
export function findCompactMode(name: string): CompactModeDef | undefined {
	const key = name.trim().toLowerCase();
	return COMPACT_MODES.find(mode => mode.name === key);
}

/**
 * Split `/compact` args into a leading mode subcommand + optional focus/query text.
 *
 * When the first token is not a known mode, the entire argument string is treated
 * as focus instructions (preserving historical `/compact <focus>` behavior). A
 * recognized mode with `rejectsFocus` and trailing text returns an error.
 */
export function parseCompactArgs(args: string): ParsedCompactArgs | { error: string } {
	const trimmed = args.trim();
	if (!trimmed) return {};

	const spaceIndex = trimmed.search(/\s/);
	const firstToken = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
	const mode = findCompactMode(firstToken);
	if (!mode) {
		return { instructions: trimmed };
	}

	const focus = spaceIndex === -1 ? "" : trimmed.slice(spaceIndex + 1).trim();
	if (mode.rejectsFocus && focus) {
		return {
			error: `/compact ${mode.name} does not take focus instructions.`,
		};
	}
	return { mode: mode.name, instructions: focus || undefined };
}
