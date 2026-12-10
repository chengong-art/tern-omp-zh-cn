import { type } from "@oh-my-pi/omptype";
import * as AIError from "../error";
import { readBoundedRequestBody } from "../utils/request-body";
import type { RerankRequest, RerankResult } from "../rerank/types";

export const MAX_RERANK_BODY_BYTES = 8 * 1024 * 1024;

const rerankRequestSchema = type({
	model: "string > 0",
	query: "string",
	documents: "unknown[]",
	"top_n?": "unknown",
	"return_documents?": "unknown",
});

export interface RerankObjectDocument {
	text: string;
}

export type RerankWireDocument = string | RerankObjectDocument;

export interface RerankParsedRequest {
	modelId: string;
	request: RerankRequest;
	originalDocuments: RerankWireDocument[];
}

export class RerankWireError extends AIError.ValidationError {
	readonly status: number;

	constructor(status: number, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "RerankWireError";
		this.status = status;
	}
}

function validation(message: string): never {
	throw new RerankWireError(400, `rerank: ${message}`);
}

function parseTopN(value: unknown): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
		validation("top_n 必须是正整数");
	}
	return value;
}

function parseReturnDocuments(value: unknown): boolean | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "boolean") validation("return_documents 必须是布尔值");
	return value;
}

function parseDocument(value: unknown, index: number): RerankWireDocument {
	if (typeof value === "string") return value;
	if (value === null || typeof value !== "object" || !("text" in value) || typeof value.text !== "string") {
		validation(`documents[${index}] 必须是字符串或含 text 字符串的对象`);
	}
	return { text: value.text };
}

/** Parse an OpenRouter-compatible JSON rerank request. */
export async function parseRequest(req: Request): Promise<RerankParsedRequest> {
	const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
	if (!contentType.startsWith("application/json")) {
		throw new RerankWireError(400, "Content-Type 必须是 application/json");
	}
	const bytes = await readBoundedRequestBody(
		req,
		MAX_RERANK_BODY_BYTES,
		() => new RerankWireError(413, "请求体超过 8 MiB 上限"),
	);
	let body: unknown;
	try {
		body = JSON.parse(new TextDecoder().decode(bytes));
	} catch (error) {
		throw new RerankWireError(400, "无效 JSON 请求体", { cause: error });
	}
	const parsed = rerankRequestSchema(body);
	if (parsed instanceof type.errors) validation(parsed.summary);
	if (parsed.documents.length === 0) validation("documents 至少要有一个文档");
	const originalDocuments = parsed.documents.map(parseDocument);
	const topN = parseTopN(parsed.top_n);
	const returnDocuments = parseReturnDocuments(parsed.return_documents);
	return {
		modelId: parsed.model,
		request: {
			query: parsed.query,
			documents: originalDocuments.map(document => (typeof document === "string" ? document : document.text)),
			...(topN !== undefined && { topN }),
			...(returnDocuments !== undefined && { returnDocuments }),
		},
		originalDocuments,
	};
}

export interface RerankResponseBody {
	model: string;
	results: Array<{
		index: number;
		relevance_score: number;
		document?: RerankObjectDocument;
	}>;
	usage: { total_tokens: number; cost: number };
}

/** Encode a canonical result as the OpenRouter rerank response shape. */
export function encodeResponse(
	result: RerankResult,
	requestedModelId: string,
	originalDocuments: readonly RerankWireDocument[],
	returnDocuments: boolean,
): RerankResponseBody {
	return {
		model: requestedModelId,
		results: result.results.map(item => {
			const original = originalDocuments[item.index];
			const document =
				typeof original === "string"
					? { text: original }
					: (original ?? (item.document ? { text: item.document } : undefined));
			return {
				index: item.index,
				relevance_score: item.relevanceScore,
				...(returnDocuments && document !== undefined && { document }),
			};
		}),
		usage: { total_tokens: result.usage.totalTokens, cost: result.usage.cost.total },
	};
}

/** @deprecated Use `codedErrorResponse` from `auth-gateway/http`. */
export { codedErrorResponse as formatError } from "../auth-gateway/http";
