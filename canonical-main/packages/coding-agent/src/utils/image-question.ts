import { instrumentedCompleteSimple, resolveTelemetry } from "@oh-my-pi/pi-agent-core";
import { resolvedApiKeyBearer, seedApiKeyResolver } from "@oh-my-pi/pi-ai/auth-retry";
import { sendsImageInputOnWire } from "@oh-my-pi/pi-ai/providers/vision-guard";
import { type Api, type AssistantMessage, completeSimple, type Model, type Usage } from "@oh-my-pi/pi-ai";
import { prompt } from "@oh-my-pi/pi-utils";
import { extractTextContent } from "../commit/utils";
import { cfgOffline } from "../config/auxiliary-model-policy";
import {
	expandRoleAlias,
	extractExplicitThinkingSelector,
	getModelMatchPreferences,
	resolveModelFromString,
} from "../config/model-resolver";
import imageQuestionSystemPromptTemplate from "../prompts/tools/image-question-system.md" with { type: "text" };
import { journalCompletion } from "../session/model-usage-journal";
import { concreteThinkingLevel, resolveThinkingLevelForModel, toReasoningEffort } from "../thinking/levels";
import type { ToolSession } from "../tools";
import { ToolError } from "../tools/tool-errors";
import type { LoadedImageInput } from "./image-loading";

import { cfgImagesBlockImages } from "../modes/settings";
import { cfgImagesQuestionRouting, cfgImagesQuestionTimeoutMs } from "../tools/settings";

/** Vision-capable model selected for an explicit image question. */
export interface ResolvedImageQuestionModel {
	model: Model<Api>;
	selectedPattern: string | undefined;
}

/** Text and accounting returned by one explicit image question. */
export interface ImageQuestionResult {
	text: string;
	model: string;
	usage: Usage;
}

/**
 * Resolve the vision model used by `read <image>?q=<question>`. Offline mode
 * (`models.offline`) keeps every candidate on the active model's provider;
 * `images.questionRouting: active` allows only the active model.
 */
export function resolveImageQuestionModel(session: ToolSession): ResolvedImageQuestionModel {
	const activeModelPattern = session.getActiveModelString?.() ?? session.getModelString?.();
	if (cfgImagesQuestionRouting.get(session.settings) === "active") {
		const active = session.getActiveModel?.();
		if (!active) {
			throw new ToolError(
				"Image questions are limited to the active model (images.questionRouting=active), and it could not be resolved.",
			);
		}
		if (!sendsImageInputOnWire(active)) {
			throw new ToolError(
				`Active model ${active.provider}/${active.id} does not support image input, and images.questionRouting=active keeps image questions on the active model.`,
			);
		}
		return { model: active, selectedPattern: activeModelPattern };
	}

	const modelRegistry = session.modelRegistry;
	if (!modelRegistry) {
		throw new ToolError("图片问答的模型注册表不可用。");
	}

	// Offline mode reads only the active provider's catalog; an empty one reaches the offline error below.
	const offline = cfgOffline.get(session.settings);
	const offlineProvider = offline ? session.getActiveModel?.()?.provider : undefined;
	let availableModels: Model<Api>[] = [];
	if (!offline) {
		availableModels = modelRegistry.getAvailable();
		if (availableModels.length === 0) {
			throw new ToolError("没有可用于图片问答的模型。");
		}
	} else if (offlineProvider) {
		availableModels = modelRegistry.getAvailableForProviders(new Set([offlineProvider]));
	}

	const matchPreferences = getModelMatchPreferences(session.settings);
	const resolvePattern = (pattern: string | undefined): Model<Api> | undefined => {
		if (!pattern) return undefined;
		const expanded = expandRoleAlias(pattern, session.settings);
		return resolveModelFromString(expanded, availableModels, matchPreferences);
	};

	let model: Model<Api> | undefined;
	let selectedPattern: string | undefined;
	for (const pattern of ["@vision", "@default", activeModelPattern]) {
		const resolved = resolvePattern(pattern);
		if (resolved && sendsImageInputOnWire(resolved)) {
			model = resolved;
			selectedPattern = pattern;
			break;
		}
	}

	const activeProvider = resolvePattern(activeModelPattern)?.provider;
	model ??= availableModels.find(
		candidate => candidate.provider === activeProvider && sendsImageInputOnWire(candidate),
	);
	model ??= availableModels.find(candidate => sendsImageInputOnWire(candidate));
	if (!model && offline) {
		throw new ToolError(
			offlineProvider
				? `离线模式（models.offline）让图像问题留在当前模型的服务商（${offlineProvider}），该模型不支持图像。`
				: "离线模式（models.offline）让图像问题留在当前模型的服务商，且当前没有活跃模型。",
		);
	}
	if (!model) {
		const textOnly = resolvePattern("@vision") ?? resolvePattern("@default") ?? resolvePattern(activeModelPattern);
		if (!textOnly) throw new ToolError("无法为图片问答解析模型。");
		throw new ToolError(
			`解析出的模型 ${textOnly.provider}/${textOnly.id} 不支持图片输入。为 modelRoles.vision 配置支持视觉的模型。`,
		);
	}

	return { model, selectedPattern };
}

/** Ask the resolved vision model a question about an already-loaded image. */
export async function askImageQuestion(
	session: ToolSession,
	resolved: ResolvedImageQuestionModel,
	image: LoadedImageInput,
	question: string,
	signal: AbortSignal | undefined,
	completeImpl: typeof completeSimple = completeSimple,
): Promise<ImageQuestionResult> {
	if (cfgImagesBlockImages.get(session.settings)) {
		throw new ToolError(
			"图片提交被设置禁用（images.blockImages=true）。禁用它才能询问图片。",
		);
	}

	const { model, selectedPattern } = resolved;
	const useSessionKey = cfgImagesQuestionRouting.get(session.settings) === "active" && session.getApiKey;
	if (!useSessionKey && !session.modelRegistry) {
		throw new ToolError("图片问答的模型注册表不可用。");
	}
	const apiKey = useSessionKey
		? await useSessionKey(model)
		: session.modelRegistry?.resolver(model, session.getSessionId?.() ?? undefined);
	const initialKey =
		typeof apiKey === "function" ? await apiKey({ lastChance: false, error: undefined, signal }) : apiKey;
	if (!resolvedApiKeyBearer(initialKey)) {
		throw new ToolError(
			`No API key available for ${model.provider}/${model.id} 没有可用 API key。为此服务商配置凭据或另选支持视觉的模型。`,
		);
	}

	const telemetry = resolveTelemetry(session.getTelemetry?.(), session.getSessionId?.() ?? undefined);
	const timeoutMs = cfgImagesQuestionTimeoutMs.get(session.settings);
	const hasTimeout = typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0;
	const timeoutSignal = hasTimeout ? AbortSignal.timeout(timeoutMs) : undefined;
	const effectiveSignal = timeoutSignal ? (signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal) : signal;
	const timedOut = (): boolean => Boolean(timeoutSignal?.aborted) && !signal?.aborted;
	const formatTimeoutMessage = (): string => {
		const seconds = timeoutMs % 1000 === 0 ? `${timeoutMs / 1000}` : (timeoutMs / 1000).toFixed(1);
		return `图片问答在 ${seconds}s 后超时。调大 images.questionTimeoutMs（当前 ${timeoutMs}ms；0 为禁用）或检查视觉模型服务商。`;
	};

	const configuredThinking = concreteThinkingLevel(
		extractExplicitThinkingSelector(selectedPattern, session.settings, {
			isLiteralModelId: (provider, id) =>
				provider !== undefined
					? model.provider === provider && model.id === id
					: model.id.toLowerCase() === id.toLowerCase(),
		}),
	);
	const reasoning = toReasoningEffort(resolveThinkingLevelForModel(model, configuredThinking));

	session.costGate?.admit();
	const journal = journalCompletion(session.sessionManager, { purpose: "image-question" });
	let response: AssistantMessage;
	try {
		response = await instrumentedCompleteSimple(
			model,
			{
				systemPrompt: [prompt.render(imageQuestionSystemPromptTemplate)],
				messages: [
					{
						role: "user",
						content: [
							{ type: "image", data: image.data, mimeType: image.mimeType },
							{ type: "text", text: question },
						],
						timestamp: Date.now(),
					},
				],
			},
			{
				apiKey: typeof apiKey === "function" ? seedApiKeyResolver(initialKey, apiKey) : apiKey,
				signal: effectiveSignal,
				reasoning,
			},
			{ telemetry, oneshotKind: "image_question", completeImpl },
		);
		session.costGate?.record(response.usage.cost.total);
		journal?.(response, question);
	} catch (error) {
		if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
			if (timedOut()) throw new ToolError(formatTimeoutMessage());
		}
		throw error;
	}

	if (response.stopReason === "error") {
		throw new ToolError(response.errorMessage ?? "图像提问请求失败。");
	}
	if (response.stopReason === "aborted") {
		if (timedOut()) throw new ToolError(formatTimeoutMessage());
		throw new ToolError("图片问答请求已中止。");
	}

	const text = extractTextContent(response);
	if (!text) {
		throw new ToolError("视觉模型未返回文本输出。");
	}

	return {
		text,
		model: `${model.provider}/${model.id}`,
		usage: response.usage,
	};
}
