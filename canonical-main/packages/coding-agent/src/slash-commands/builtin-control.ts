import { errorMessage } from "@oh-my-pi/pi-utils";
import { AgentRegistry } from "../registry/agent-registry";
import type { AgentSession } from "../session/agent-session";
import type { AgentSessionHandle } from "../session/agent-session-handle";
import { clearApprovalGrants } from "../tools/approval-cache";
import { VibeSessionRegistry } from "../vibe/runtime";
import { clearSubmittedText } from "./helpers/draft";
import { shutdownHandlerTui } from "./builtin-lifecycle";
import { commandConsumed, usage } from "./helpers/parse";
import type { SlashCommandSpec } from "./types";
import { agentPauseGate } from "@oh-my-pi/pi-agent-core";
import { signal } from "@oh-my-pi/pi-tui";
import type { InteractiveModeContext } from "../modes/types";
import { formatCoarseDuration } from "../modes/view-model/chrome/format";
import type { PauseWorkStatus } from "../modes/view-model/overlays/pause-screen";
import { presentFullscreen } from "../ui/apps/fullscreen";
import { PAUSE_SHEET, PauseScreen } from "../ui/overlays/panels/pause-screen";

/** Advisors with review work they can still run (not parked, yielded, or quota-paused). */
function advisorUnsettledCount(session: AgentSessionHandle): number {
	return session
		.getAdvisorStatusOverview()
		.advisors.filter(advisor => advisor.backlog > 0 && !advisor.isPaused && !advisor.yielded).length;
}

function turnIsUnsettled(session: AgentSessionHandle): boolean {
	return !session.agent.isPaused && !VibeSessionRegistry.global().isBlockedOnPausedWorkers(session);
}

/**
 * Outstanding work for the `/pause` screen. A subagent counts as a turn only
 * while it is live and neither parked nor waiting solely on pause-gated vibe
 * workers. Its task job is deduplicated against that same live set, so a
 * pre-live or stale `running` ref still counts through its job. Advisors of the
 * root and every live subagent count.
 */
function pauseWorkStatus(root: AgentSession): PauseWorkStatus {
	const registry = AgentRegistry.global();
	const liveSubagents = registry.list().filter(ref => ref.kind === "sub" && registry.isRunning(ref));
	const liveSubagentIds = new Set(liveSubagents.map(ref => ref.id));
	let unsettledTurns = Number(root.isStreaming && turnIsUnsettled(root)) + advisorUnsettledCount(root);
	for (const ref of liveSubagents) {
		if (!ref.session) continue;
		if (turnIsUnsettled(ref.session)) unsettledTurns++;
		unsettledTurns += advisorUnsettledCount(ref.session);
	}
	const unfinishedJobs =
		root
			.getAsyncJobTree({ recentLimit: 0 })
			?.running.filter(job => job.type !== "task" || job.agentId === undefined || !liveSubagentIds.has(job.agentId))
			.length ?? 0;
	return { unsettledTurns, unfinishedJobs };
}

/** How often the pause screen re-reads outstanding work. */
const PAUSE_WORK_POLL_MS = 1_000;

/**
 * Engage the global pause gate and hold the fullscreen pause screen until the
 * user resumes. No-op when the gate is already engaged. Always releases the
 * gate on the way out (including teardown throws) — a leaked pause would
 * freeze every agent in the process with no UI left to release it.
 */
async function runPauseScreen(ctx: InteractiveModeContext): Promise<void> {
	if (!agentPauseGate.pause()) return;
	try {
		const startedAt = Date.now();
		const work = signal(pauseWorkStatus(ctx.session), {
			equals: (a, b) => a.unsettledTurns === b.unsettledTurns && a.unfinishedJobs === b.unfinishedJobs,
		});
		const timer = setInterval(() => work.set(pauseWorkStatus(ctx.session)), PAUSE_WORK_POLL_MS);
		const resumed = Promise.withResolvers<void>();
		await presentFullscreen(ctx.shell, () => ({
			view: () =>
				PauseScreen({
					sessionName: ctx.sessionName,
					since: () => startedAt,
					work,
					onResume: () => resumed.resolve(),
				}),
			sheet: PAUSE_SHEET,
			done: resumed.promise,
			dispose: () => clearInterval(timer),
		}));
	} finally {
		const heldMs = agentPauseGate.resume();
		if (heldMs !== undefined) {
			ctx.showStatus(`已在 ${formatCoarseDuration(heldMs)} 后恢复 — 代理重新运行。`);
		}
	}
}

export const BUILTIN_CONTROL_SLASH_COMMANDS: ReadonlyArray<SlashCommandSpec> = [
	{
		name: "force",
		icon: "hammer",
		description: "强制下一轮使用指定工具",
		aliases: ["force:"],
		inlineHint: "<tool-name> [prompt]",
		allowArgs: true,
		getTuiAutocompleteDescription: runtime => {
			const count = runtime.ctx.session.getActiveToolNames().length;
			return count === 0 ? "强制：无活跃工具" : `强制：${count} 个启用工具`;
		},
		handle: async (command, runtime) => {
			const spaceIdx = command.args.indexOf(" ");
			const toolName = spaceIdx === -1 ? command.args : command.args.slice(0, spaceIdx);
			const prompt = spaceIdx === -1 ? "" : command.args.slice(spaceIdx + 1).trim();
			if (!toolName) return usage("Usage: /force:<tool-name> [prompt]", runtime);
			try {
				runtime.session.setForcedToolChoice(toolName);
			} catch (err) {
				return usage(errorMessage(err), runtime);
			}
			await runtime.output(`下一轮已强制使用 ${toolName}。`);
			return prompt ? { prompt } : commandConsumed();
		},
		handleTui: (command, runtime) => {
			const spaceIdx = command.args.indexOf(" ");
			const toolName = spaceIdx === -1 ? command.args : command.args.slice(0, spaceIdx);
			const prompt = spaceIdx === -1 ? "" : command.args.slice(spaceIdx + 1).trim();

			if (!toolName) {
				runtime.ctx.showError("Usage: /force:<tool-name> [prompt]");
				clearSubmittedText(runtime);
				return;
			}

			try {
				runtime.ctx.session.setForcedToolChoice(toolName);
				runtime.ctx.showStatus(`下一轮已强制使用 ${toolName}。`);
			} catch (error) {
				runtime.ctx.showError(errorMessage(error));
				clearSubmittedText(runtime);
				return;
			}

			clearSubmittedText(runtime);

			// If a prompt was provided, pass it through as input
			if (prompt) return { prompt };
		},
	},
	{
		name: "live",
		icon: "voice",
		description: "Start Codex-backed realtime voice mode",
		handleTui: async (_command, runtime) => {
			clearSubmittedText(runtime);
			await runtime.ctx.handleLiveCommand();
		},
	},
	{
		name: "record",
		icon: "export",
		description: "开始或停止把此屏幕录制为可回放文件（omp play）",
		handleTui: async (_command, runtime) => {
			clearSubmittedText(runtime);
			await runtime.ctx.toggleRecording();
		},
	},
	{
		name: "pause",
		icon: "pause",
		description: "冻结所有代理（主代理、子代理、advisor）直到恢复",
		handleTui: async (_command, runtime) => {
			clearSubmittedText(runtime);
			await runPauseScreen(runtime.ctx);
		},
	},
	{
		name: "forget-approvals",
		icon: "trash",
		description: "忘记 Ask 和 remember 已记录的所有文件和文件夹批准",
		handle: async (_command, runtime) => {
			clearApprovalGrants(runtime.settings.getAgentDir());
			await runtime.output("已忘记记录的批准；下次读或写将重新询问。");
			return commandConsumed();
		},
	},
	{
		name: "quit",
		aliases: ["q"],
		icon: "power",
		description: "退出应用",
		handleTui: shutdownHandlerTui,
	},
];
