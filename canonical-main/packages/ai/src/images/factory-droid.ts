import type { Model } from "@oh-my-pi/pi-catalog/types";
import { prompt, readSseJson } from "@oh-my-pi/pi-utils";
import { type ApiKey, isApiKeyResolver, resolvedApiKeyBearer, withAuth } from "../auth-retry";
import type { OAuthRequestIdentity } from "../auth/types";
import * as AIError from "../error";
import { factoryDroidImageRoute } from "../providers/factory-droid";
import { googleStreamChunkError } from "../providers/google-shared";
import type { GenerateContentResponse } from "../providers/google-types";
import geminiSystemTemplate from "./factory-droid-gemini-system.md" with { type: "text" };
import { type GeminiImageResponse, geminiImageResult } from "./google-generative-ai";
import {
	decodeImageResponse,
	errorMessage,
	ImageApiError,
	modelHeaders,
	parseImageApiResponse,
	validateImageInput,
} from "./shared";
import type { ImageGenerationOptions, ImageGenerationRequest, ImageGenerationResult } from "./types";

/** Reference images Factory's JSON edits contract accepts per request. */
export const FACTORY_DROID_MAX_EDIT_IMAGES = 16;
/** Decoded bytes the CLI accepts per reference image. */
export const FACTORY_DROID_MAX_REFERENCE_BYTES = 5 * 1024 * 1024;
const FACTORY_DROID_EDIT_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp"];

type GeminiImageChunk = GeminiImageResponse &
	Pick<GenerateContentResponse, "error"> & { promptFeedback?: { blockReason?: string } };

/**
 * Wrap a credential resolver so each bearer it hands out keeps the account
 * identity it came with: `withAuth` passes attempts only the bearer, and a
 * sibling rotation may move to an account on another host or region.
 */
function trackIdentities(apiKey: ApiKey): {
	apiKey: ApiKey;
	identityOf: (bearer: string) => OAuthRequestIdentity | undefined;
} {
	const identities = new Map<string, OAuthRequestIdentity>();
	if (!isApiKeyResolver(apiKey)) return { apiKey, identityOf: () => undefined };
	return {
		apiKey: async context => {
			const resolved = await apiKey(context);
			const bearer = resolvedApiKeyBearer(resolved);
			if (bearer && typeof resolved === "object" && resolved.oauthIdentity) {
				identities.set(bearer, resolved.oauthIdentity);
			}
			return resolved;
		},
		identityOf: bearer => identities.get(bearer),
	};
}

/** Reject references the proxy would refuse, before any bytes leave. */
function validateReferences(model: Model, request: ImageGenerationRequest, openAIEdit: boolean): void {
	const inputImages = request.inputImages ?? [];
	if (openAIEdit && inputImages.length > FACTORY_DROID_MAX_EDIT_IMAGES) {
		throw new AIError.ValidationError(
			`${model.provider} 图像编辑最多接受 ${FACTORY_DROID_MAX_EDIT_IMAGES} 张参考图；收到 ${inputImages.length}`,
		);
	}
	for (const [index, image] of inputImages.entries()) {
		validateImageInput(image);
		const bytes = Buffer.byteLength(image.data, "base64");
		if (bytes > FACTORY_DROID_MAX_REFERENCE_BYTES) {
			throw new AIError.ValidationError(
				`${model.provider} 参考图 ${index + 1} 为 ${bytes} 字节；上限为 ${FACTORY_DROID_MAX_REFERENCE_BYTES}（5 MiB）`,
			);
		}
		if (openAIEdit && !FACTORY_DROID_EDIT_MEDIA_TYPES.includes(image.mimeType.toLowerCase())) {
			throw new AIError.ValidationError(
				`${model.provider} 图像编辑接受 ${FACTORY_DROID_EDIT_MEDIA_TYPES.join(", ")} 张参考图；收到 ${image.mimeType}`,
			);
		}
	}
}

/**
 * Factory Droid `generate_image` transport, mirroring the CLI: GPT Image
 * models call the proxy's OpenAI Images routes, a prompt alone on
 * `/images/generations` and reference images inline on `/images/edits`
 * (Factory converts `input_images` to upstream multipart); Gemini image
 * models call the native Gemini route asking for TEXT and IMAGE output. Both
 * carry chat's client identity. The Droid identity rides the proxy-only
 * `instructions` field, or opens the Gemini system instruction ahead of the
 * CLI's generate or edit directive.
 *
 * A 200 without an image (a Gemini prompt block, an empty data array) throws
 * a response error, which ends the tool's chain like other malformed
 * responses; HTTP rejections throw provider HTTP errors, which advance it.
 */
export async function generateFactoryDroidImage(
	model: Model<"factory-droid-agent">,
	request: ImageGenerationRequest,
	options: ImageGenerationOptions,
): Promise<ImageGenerationResult> {
	const fetchImpl = options.fetch ?? fetch;
	const inputImages = request.inputImages ?? [];
	const auth = trackIdentities(options.apiKey);
	const result = await withAuth(
		auth.apiKey,
		async (token): Promise<ImageGenerationResult & { blockReason?: string }> => {
			const route = factoryDroidImageRoute(model, token, options.sessionId, auth.identityOf(token));
			validateReferences(model, request, route.wire === "openai-responses" && inputImages.length > 0);
			const headers = {
				...(await modelHeaders(model, options.signal)),
				...route.headers,
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			};
			const wireModel = model.requestModelId ?? model.id;
			if (route.wire === "google-generate") {
				const response = await fetchImpl(`${route.baseUrl}/generate`, {
					method: "POST",
					headers: { ...headers, Accept: "*/*" },
					body: JSON.stringify({
						model: wireModel,
						// The prompt leads and the references follow it, as the system instruction says.
						contents: [
							{
								role: "user",
								parts: [{ text: request.prompt }, ...inputImages.map(image => ({ inlineData: image }))],
							},
						],
						systemInstruction: {
							parts: [
								{
									text: prompt.render(geminiSystemTemplate, {
										identity: route.identity,
										edit: inputImages.length > 0,
									}),
								},
							],
						},
						generationConfig: {
							temperature: 1,
							topP: 0.95,
							topK: 64,
							responseModalities: ["TEXT", "IMAGE"],
							...(request.aspectRatio || request.imageSize
								? { imageConfig: { aspectRatio: request.aspectRatio, imageSize: request.imageSize } }
								: {}),
						},
					}),
					signal: options.signal,
				});
				if (!response.ok) {
					throw new ImageApiError(
						`${model.provider}/${model.id} 图像请求失败（${response.status}）: ${errorMessage(await response.text())}`,
						response.status,
						{ headers: response.headers },
					);
				}
				if (!response.body) {
					throw new AIError.ProviderResponseError("Factory Gemini 图像响应没有 body", {
						provider: model.provider,
						kind: "empty-body",
					});
				}
				const chunks: GeminiImageChunk[] = [];
				let blockReason: string | undefined;
				let finishReason: string | undefined;
				for await (const chunk of readSseJson<GeminiImageChunk>(response.body, options.signal)) {
					if (chunk.error) throw googleStreamChunkError(chunk.error, model.provider);
					blockReason = chunk.promptFeedback?.blockReason ?? blockReason;
					finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason;
					chunks.push(chunk);
				}
				// A prompt block ends without candidates; anything else must reach a terminal STOP.
				if (!blockReason && finishReason !== "STOP") {
					throw new AIError.ProviderResponseError(
						finishReason
							? `Factory Gemini 图像生成以 ${finishReason}`
							: "Factory Gemini 图像流在给出结束原因前结束",
						{ provider: model.provider, kind: finishReason ? "output" : "incomplete-stream" },
					);
				}
				return { ...geminiImageResult(chunks), blockReason };
			}

			const body = {
				model: wireModel,
				prompt: request.prompt,
				n: request.count ?? 1,
				instructions: route.identity,
				...(inputImages.length > 0 && {
					input_images: inputImages.map(image => ({ media_type: image.mimeType.toLowerCase(), data: image.data })),
				}),
			};
			const response = await fetchImpl(
				`${route.baseUrl}${inputImages.length > 0 ? "/images/edits" : "/images/generations"}`,
				{ method: "POST", headers, body: JSON.stringify(body), signal: options.signal },
			);
			return decodeImageResponse(await parseImageApiResponse(model, response), fetchImpl, options.signal);
		},
		{ signal: options.signal },
	);
	if (result.images.length > 0) {
		const { blockReason: _blockReason, ...images } = result;
		return images;
	}
	const detail = result.blockReason
		? `提示词被拦截（${result.blockReason}）`
		: result.text
			? `模型只回答了文本：${result.text}`
			: "响应中没有图像";
	throw new AIError.ProviderResponseError(`${model.provider}/${model.id} 未返回图像：${detail}`, {
		provider: model.provider,
		kind: result.blockReason ? "content-blocked" : "empty-output",
	});
}
