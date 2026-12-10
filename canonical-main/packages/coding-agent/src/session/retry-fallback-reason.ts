import type { AssistantMessage, ModelUsageHealth } from "@oh-my-pi/pi-ai";
import { formatDuration } from "@oh-my-pi/pi-utils";
import type { ModelFallbackCause } from "./session-entries";

/** A fallback cause before the switch adds the model it leaves. */
export type RetryFallbackCause = Omit<ModelFallbackCause, "from">;

/** Why a failed turn moves the session off its model: a turn the agent loop stopped itself, or a failed request. */
export function failedTurnFallbackCause(message: AssistantMessage): RetryFallbackCause {
	return { trigger: message.errorFromAgentLoop ? "agent-loop" : "request-error", reason: message.errorMessage };
}

/** The reason `retry_fallback_applied` shows for a cause. */
export function describeFallbackCause(cause: RetryFallbackCause): string | undefined {
	switch (cause.trigger) {
		case "request-error":
			return `请求失败：${cause.reason ?? "服务商返回了无详情的错误"}`;
		case "agent-loop":
			return `轮次停止：${cause.reason ?? "智能体循环未给出详情"}`;
		default:
			return cause.reason;
	}
}

/** Describe the health snapshot that actually caused a preflight switch. */
export function describeUsageFallback(health: ModelUsageHealth, reservePercent: number): string {
	const condition =
		health.state === "reserve"
			? `可用配额已达到或低于 ${reservePercent}% 的保留量`
			: health.accounts.length === 0
				? "没有账号满足此模型的计划要求"
				: "所有符合条件的账号都已配额耗尽或被临时封禁";
	const now = Date.now();
	let earliestReset = Infinity;
	for (const account of health.accounts) {
		const reset = account.resetsAt;
		if (reset !== undefined && Number.isFinite(reset) && reset > now && reset < earliestReset) {
			earliestReset = reset;
		}
	}
	const reset = Number.isFinite(earliestReset)
		? ` 最早报告的重置在 ${formatDuration(earliestReset - now)}。`
		: "";
	return `用量预检：${condition}。${reset} 本次尝试未向源模型发送请求。`;
}
