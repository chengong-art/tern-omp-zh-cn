import { sanitizeText } from "@oh-my-pi/pi-utils";
import { replaceTabs, truncateToWidth } from "../utils/text-width";
import { shortenPath, TRUNCATE_LENGTHS } from "../utils/render-utils";
import type { SessionContinuation } from "../session/session-listing";
import type { SessionPersistenceNotice } from "../session/session-manager";

/**
 * First-failure notice. The store keeps the unlanded entries in memory and
 * retries the whole transcript on the next write, so this reports a retryable
 * condition and claims nothing about durability — the write may still land.
 * `sanitizeText` leaves tabs and newlines intact, so both are normalized here
 * to keep the result on one line.
 */
export function formatPersistenceFailure(message: string): string {
	const detail = truncateToWidth(replaceTabs(sanitizeText(message)).replace(/[\r\n]+/g, " "), TRUNCATE_LENGTHS.LINE);
	return `会话持久化失败：${detail}。写入会重试；未保存的条目会保留在内存中，直到存储再次接受它们。`;
}

/**
 * Teardown-time durability claim, emitted only while the store failure is
 * still latched at dispose: the retry never landed, so the transcript is not
 * durable and the in-memory entries are gone with the process.
 */
export function formatPersistenceDurabilityFailure(message: string): string {
	const detail = truncateToWidth(replaceTabs(sanitizeText(message)).replace(/[\r\n]+/g, " "), TRUNCATE_LENGTHS.LINE);
	return `会话持久化在关闭时仍然失败：${detail}。会话记录无法持久保存；未保存的条目将丢失。`;
}

/**
 * Write one persistence diagnostic line to stderr and resolve once it is handed off: `process.stderr.write` is
 * fire-and-forget, so a line buffered behind a backpressured pipe would otherwise be lost when the process exits.
 * Rejects when the write itself throws (EPIPE).
 */
export async function writeStderrLineFlushed(line: string): Promise<void> {
	if (process.stderr.write(`${line}\n`)) return;
	const { promise, resolve } = Promise.withResolvers<void>();
	// A closed stream never emits `drain`; resolve on error/close too so an undeliverable line cannot strand the caller.
	const settle = (): void => {
		process.stderr.off("drain", settle);
		process.stderr.off("error", settle);
		process.stderr.off("close", settle);
		resolve();
	};
	process.stderr.on("drain", settle);
	process.stderr.on("error", settle);
	process.stderr.on("close", settle);
	await promise;
}

/**
 * A {@link SessionPersistenceNotice}: saving continues, so this claims no
 * failure. Not truncated, because the notice names the session files the user
 * may need to find.
 */
export function formatPersistenceNotice(notice: SessionPersistenceNotice): string {
	const from = shortenPath(notice.from);
	const to = shortenPath(notice.to);
	let message: string;
	switch (notice.reason) {
		case "open-elsewhere":
			message = `会话 ${from} 已在另一个 omp 进程中打开用于写入，因此本会话现在改为保存到 ${to}，而不是把它的条目混入该文件。`;
			break;
		case "replaced":
			message = `会话 ${from} 在磁盘上已更改，不再读取为本会话；它保持不动，本会话现在改为保存到 ${to}。`;
			break;
		case "contested":
			message = `另一个程序持续写入会话 ${from}；该文件交由该写入者，本会话现在改为保存到 ${to}。`;
			break;
	}
	return replaceTabs(sanitizeText(message)).replace(/[\r\n]+/g, " ");
}

/**
 * Resume of a session file whose conversation went on in another file (see
 * {@link SessionContinuation}). Names both files, so the user sees that the
 * file they asked for was not the one opened.
 */
export function formatSessionContinuationNotice(continuation: SessionContinuation): string {
	const from = shortenPath(continuation.from);
	const to = shortenPath(continuation.session.path);
	// A session moves off its file for every SessionPersistenceNotice reason, not only another process's hold.
	let message: string;
	if (continuation.relation === "earlier") {
		message = `会话 ${to}（由 ${from} 继续）有他们对话的最新一轮；正在恢复 ${to}。`;
	} else if (continuation.relation === "other") {
		message = `会话 ${to}，位于 ${from} 的另一份会话拷贝含有最新一轮；正在恢复 ${to}。`;
	} else if (continuation.copies > 2) {
		message = `会话 ${from} 延续到了 ${continuation.copies - 1} 个文件；正在恢复含最新一轮的 ${to}。`;
	} else {
		message = `会话 ${from} 延续到了 ${to}；正在恢复 ${to}。`;
	}
	return replaceTabs(sanitizeText(message)).replace(/[\r\n]+/g, " ");
}
