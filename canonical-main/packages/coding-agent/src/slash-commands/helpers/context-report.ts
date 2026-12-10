import { computeSessionContextBreakdownWithSavings } from "../../session/context-usage-runtime";
import type { SlashCommandRuntime } from "../types";
import { renderAsciiBar } from "../../modes/view-model/chrome/format";

/**
 * Build the `/context` ACP-mode text. Tries the rich breakdown first
 * (categories + auto-compact buffer + free slack) and falls back to the
 * minimal "window/used" lines when the breakdown helper throws.
 */
export async function buildContextReportText(runtime: SlashCommandRuntime): Promise<string> {
	try {
		const session = runtime.session;
		const breakdown = await computeSessionContextBreakdownWithSavings(session);
		if (breakdown.contextWindow <= 0) {
			return "上下文用量不可用：此会话未选择模型。";
		}
		const usedPct = Math.round((breakdown.usedTokens / breakdown.contextWindow) * 100);
		const lines = [`上下文窗口：${breakdown.contextWindow} 词元（已用 ${usedPct}%）`];
		for (const category of breakdown.categories) {
			if (category.tokens === 0) continue;
			const fraction = category.tokens / breakdown.contextWindow;
			lines.push(`  ${category.label.padEnd(16)} ${renderAsciiBar(fraction)}  ${category.tokens} 词元`);
		}
		if (breakdown.autoCompactBufferTokens > 0) {
			const fraction = breakdown.autoCompactBufferTokens / breakdown.contextWindow;
			lines.push(
				`  ${"Auto-compact 缓冲".padEnd(16)} ${renderAsciiBar(fraction)}  ${breakdown.autoCompactBufferTokens} tokens`,
			);
		}
		if (breakdown.freeTokens > 0) {
			const fraction = breakdown.freeTokens / breakdown.contextWindow;
			lines.push(`  ${"Free".padEnd(16)} ${renderAsciiBar(fraction)}  ${breakdown.freeTokens} 词元`);
		}
		const snap = breakdown.snapcompact;
		if (snap) {
			if (!snap.visionCapable) {
				lines.push("Snapcompact：未激活（模型无图片输入）");
			} else {
				lines.push("Snapcompact（估算线上节省）：");
				if (snap.systemPrompt) {
					const sp = snap.systemPrompt;
					lines.push(
						sp.applied
							? `  System prompt: ${sp.textTokens} text tokens → ${sp.frames} frame${sp.frames === 1 ? "" : "s"} ≈ ${sp.imageTokens} tokens (saves ~${sp.savedTokens})`
							: "  系统提示：保持文本（无净节省）",
					);
				}
				if (snap.toolResults) {
					const tr = snap.toolResults;
					lines.push(
						tr.swapped > 0
							? `  工具结果：${tr.swapped} of ${tr.total} 已成像，${tr.textTokens} 文本词元 → ${tr.frames} 帧 ≈ ${tr.imageTokens} 词元（省 ~${tr.savedTokens}）`
							: `  工具结果：无成像（历史 ${tr.total} 条）`,
					);
				}
				if (snap.savedTokens > 0) {
					lines.push(`  估算下一请求：线上 ~${breakdown.usedTokens - snap.savedTokens} 词元`);
				}
			}
		}
		return lines.join("\n");
	} catch {
		const fallback = runtime.session.getContextUsage();
		if (!fallback) return "上下文用量不可用。";
		return ["Context", `Window: ${fallback.contextWindow}`, `Used: ${fallback.tokens ?? 0}`].join("\n");
	}
}
