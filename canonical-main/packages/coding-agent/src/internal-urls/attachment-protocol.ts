/**
 * Protocol handler for `attachment://<N>` URLs: image attachments of the
 * calling session, backed by their content-addressed source files.
 */
import { ToolError } from "../tools/tool-errors";
import type { InternalResource, InternalUrl, ProtocolHandler, ResolveContext, SchemeSpec } from "./types";

/** Canonical `attachment://<N>` form (no query/hash) as listed by `getImageAttachments`. */
function attachmentUri(url: InternalUrl): string {
	return `attachment://${url.rawHost}${url.rawPathname ?? ""}`;
}

/** Session image attachments (`attachment://1`), located at their original image files. */
export class AttachmentProtocolHandler implements ProtocolHandler {
	readonly scheme = "attachment";
	readonly spec: SchemeSpec = {
		backing: "file",
		selectors: "none",
		immutable: true,
		imageQuestion: true,
	};

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const uri = attachmentUri(url);
		const attachments = context?.session?.getImageAttachments?.() ?? [];
		const attachment = attachments.find(entry => entry.uri === uri);
		if (!attachment) {
			const availableUris = attachments.map(entry => entry.uri).join(", ") || "none";
			throw new ToolError(
				`无法解析图片附件 '${uri}'。可用附件 URI：${availableUris}。请使用列出的附件 URI，或在无可用时先附加图片。`,
			);
		}
		const content = `${attachment.label}: ${attachment.image.mimeType} 图片附件存于 ${attachment.sourcePath}`;
		return {
			url: uri,
			content,
			contentType: "text/plain",
			size: Buffer.byteLength(content, "utf-8"),
			sourcePath: attachment.sourcePath,
		};
	}

	async locate(url: InternalUrl, context?: ResolveContext): Promise<string | null> {
		const uri = attachmentUri(url);
		const attachments = context?.session?.getImageAttachments?.() ?? [];
		return attachments.find(entry => entry.uri === uri)?.sourcePath ?? null;
	}
}
