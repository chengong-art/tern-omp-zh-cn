import { type } from "@oh-my-pi/omptype";
import * as AIError from "../error";
import { isDataUrlMimeType } from "../images/shared";
import type { ImageGenerationRequest, ImageGenerationResult } from "../images/types";

const imageJsonRequestSchema = type({
	model: "string > 0",
	prompt: "string > 0",
	"n?": "unknown",
	"size?": "unknown",
	"image_size?": "unknown",
	"aspect_ratio?": "unknown",
	"response_format?": "unknown",
	"stream?": "unknown",
	"input_references?": "unknown",
	"images?": "unknown",
	"image?": "unknown",
});

export type ImageRequestKind = "generations" | "edits";

export interface ImagesParsedRequest {
	modelId: string;
	request: ImageGenerationRequest;
}

export interface ImagesResponseBody {
	created: number;
	data: Array<{ b64_json: string; revised_prompt?: string }>;
	usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number; cost: number };
}

function validation(message: string): never {
	throw new AIError.ValidationError(`images: ${message}`);
}

function optionalString(value: unknown, field: string): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string" || value.length === 0) validation(`${field} 必须为非空字符串`);
	return value;
}

function optionalCount(value: unknown): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1) validation("n 必须是正整数");
	return value;
}

function decodeInputReference(value: unknown): { data: string; mimeType: string } {
	let raw: unknown = value;
	if (value !== null && typeof value === "object") {
		raw = "url" in value ? value.url : undefined;
		if (raw === undefined && "image_url" in value) {
			const imageUrl = value.image_url;
			raw = imageUrl !== null && typeof imageUrl === "object" && "url" in imageUrl ? imageUrl.url : imageUrl;
		}
	}
	if (typeof raw !== "string" || raw.length === 0) validation("输入图像必须是 base64 或 data URL");
	const match = raw.match(/^data:([^;]+);base64,(.+)$/s);
	if (match) {
		const mimeType = match[1] ?? "image/png";
		if (!isDataUrlMimeType(mimeType)) validation("data URL 的 MIME 类型不得包含 '#' 片段标记");
		return { data: match[2] ?? "", mimeType };
	}
	if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return { data: raw, mimeType: "image/png" };
	validation("不支持输入图像 URL；请发送 data URL 或 base64 字节");
}

function parseJson(body: unknown, kind: ImageRequestKind): ImagesParsedRequest {
	const parsed = imageJsonRequestSchema(body);
	if (parsed instanceof type.errors) validation(parsed.summary);
	if (parsed.stream === true) validation("不支持流式图片响应");
	if (parsed.response_format !== undefined && parsed.response_format !== "b64_json") {
		validation('response_format 必须是 "b64_json"；不支持 URL 响应');
	}
	const input = parsed.input_references ?? parsed.images ?? parsed.image;
	const values = input === undefined ? [] : Array.isArray(input) ? input : [input];
	if (kind === "edits" && values.length === 0) validation("图像编辑至少需要一张输入图像");
	const aspectRatio = optionalString(parsed.aspect_ratio, "aspect_ratio");
	const imageSize = optionalString(
		parsed.image_size ?? parsed.size,
		parsed.image_size === undefined ? "size" : "image_size",
	);
	const count = optionalCount(parsed.n);
	return {
		modelId: parsed.model,
		request: {
			prompt: parsed.prompt,
			...(values.length > 0 ? { inputImages: values.map(decodeInputReference) } : {}),
			...(aspectRatio ? { aspectRatio } : {}),
			...(imageSize ? { imageSize } : {}),
			...(count ? { count } : {}),
		},
	};
}

async function parseMultipart(form: FormData): Promise<ImagesParsedRequest> {
	const model = form.get("model");
	const prompt = form.get("prompt");
	if (typeof model !== "string" || model.length === 0) validation("model 必须是非空字符串");
	if (typeof prompt !== "string" || prompt.length === 0) validation("prompt 必须是非空字符串");
	const responseFormat = form.get("response_format");
	if (responseFormat !== null && responseFormat !== "b64_json") {
		validation('response_format 必须是 "b64_json"；不支持 URL 响应');
	}
	const stream = form.get("stream");
	if (stream === "true") validation("不支持流式图片响应");
	const entries = [...form.getAll("image"), ...form.getAll("image[]")];
	if (entries.length === 0) validation("图片编辑至少需要一个图片文件");
	const inputImages: Array<{ data: string; mimeType: string }> = [];
	for (const entry of entries) {
		if (typeof entry === "string") validation("image 必须是文件部件");
		const bytes = new Uint8Array(await entry.arrayBuffer());
		inputImages.push({ data: bytes.toBase64(), mimeType: entry.type || "image/png" });
	}
	const nValue = form.get("n");
	let count: number | undefined;
	if (nValue !== null) {
		if (typeof nValue !== "string" || !/^\d+$/.test(nValue)) validation("n 必须是正整数");
		count = optionalCount(Number(nValue));
	}
	const size = form.get("size");
	if (size !== null && typeof size !== "string") validation("size 必须是字符串");
	return {
		modelId: model,
		request: {
			prompt,
			inputImages,
			...(size ? { imageSize: size } : {}),
			...(count ? { count } : {}),
		},
	};
}

export async function parseRequest(body: unknown | FormData, kind: ImageRequestKind): Promise<ImagesParsedRequest> {
	if (body instanceof FormData) {
		if (kind !== "edits") validation("multipart 请求仅支持图片编辑");
		return parseMultipart(body);
	}
	return parseJson(body, kind);
}

export function encodeResponse(result: ImageGenerationResult, _requestedModelId: string): ImagesResponseBody {
	return {
		created: Math.floor(Date.now() / 1000),
		data: result.images.map(image => ({ b64_json: image.data })),
		usage: {
			prompt_tokens: result.usage.input,
			completion_tokens: result.usage.output,
			total_tokens: result.usage.totalTokens,
			cost: result.usage.cost.total,
		},
	};
}

/** @deprecated Use `codedErrorResponse` from `auth-gateway/http`. */
export { codedErrorResponse as formatError } from "../auth-gateway/http";
