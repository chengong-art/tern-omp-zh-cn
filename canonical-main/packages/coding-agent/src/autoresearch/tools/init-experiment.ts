import { HARNESS_FILENAME, DEFAULT_HARNESS_COMMAND, type InitExperimentDetails } from "../tool-details";
import * as path from "node:path";
import { type } from "@oh-my-pi/omptype";
import * as vcs from "@oh-my-pi/pi-natives/vcs";

import type { ToolDefinition } from "../../extensibility/extensions";

import { parseWorkDirDirtyPaths } from "../git";
import { dedupeStrings, normalizePathSpec } from "../helpers";
import { buildExperimentState } from "../state";
import { openAutoresearchStorage, type SessionRow } from "../storage";
import type { AutoresearchToolFactoryOptions } from "../types";

const HARNESS_COMMIT_TITLE = "autoresearch：harness 搭建";

const initExperimentSchema = type({
	name: type("string").describe("experiment name"),
	"goal?": type("string").describe("session goal"),
	primary_metric: type("string").describe("primary metric name"),
	"metric_unit?": type("string").describe("metric unit (e.g. ms, µs, mb)"),
	"direction?": type("'lower' | 'higher'").describe("better direction (default lower)"),
	"secondary_metrics?": type("string[]").describe("secondary metric names"),
	"scope_paths?": type("string[]").describe("expected-to-modify paths"),
	"off_limits?": type("string[]").describe("off-limits paths"),
	"constraints?": type("string[]").describe("free-form constraints"),
	"max_iterations?": type("number").describe("soft iteration cap per segment"),
	"new_segment?": type("boolean").describe("bump to a new segment in existing session"),
});

export function createInitExperimentTool(
	options: AutoresearchToolFactoryOptions,
): ToolDefinition<typeof initExperimentSchema, InitExperimentDetails> {
	return {
		name: "init_experiment",
		label: "初始化实验",
		description:
			"Initialize or reconfigure the autoresearch session. On first call (Phase 1 → Phase 2 transition), requires `./autoresearch.sh` to exist and pending harness changes are auto-committed on an autoresearch branch. Pass `new_segment: true` to start a fresh baseline within an existing session.",
		parameters: initExperimentSchema,
		defaultInactive: true,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const storage = await openAutoresearchStorage(ctx.cwd);
			const runtime = options.getRuntime(ctx);
			const repository = vcs.git(ctx.cwd);

			const direction = params.direction ?? "lower";
			const metricUnit = params.metric_unit ?? "";
			const scopePaths = dedupeStrings((params.scope_paths ?? []).map(normalizePathSpec));
			const offLimits = dedupeStrings((params.off_limits ?? []).map(normalizePathSpec));
			const constraints = dedupeStrings(params.constraints ?? []);
			const secondaryMetrics = dedupeStrings(params.secondary_metrics ?? []);
			const goal = params.goal?.trim() || null;
			const maxIterations =
				params.max_iterations !== undefined && Number.isFinite(params.max_iterations) && params.max_iterations > 0
					? Math.floor(params.max_iterations)
					: null;
			const branch = (await repository?.currentBranch()) ?? null;
			const onAutoresearchBranch = branch?.startsWith("autoresearch/") ?? false;

			const existing = storage.getActiveSessionForBranch(branch);
			const isNewSegmentInit = existing !== null && params.new_segment === true;
			const requiresHarness = !existing || isNewSegmentInit;

			if (requiresHarness) {
				const harnessExists = await Bun.file(path.join(ctx.cwd, HARNESS_FILENAME)).exists();
				if (!harnessExists) {
					return {
						content: [
							{
								type: "text",
								text: `错误：./${HARNESS_FILENAME} 不存在。autoresearch 第 1 阶段是 harness 搭建 —— 写 \`./${HARNESS_FILENAME}\` 使其退出码为 0 并打印 \`METRIC <name>=<value>\`，用 \`bash ${HARNESS_FILENAME}\` 验证，然后再调 init_experiment。`,
							},
						],
					};
				}
			}

			let harnessCommitted = false;
			let commitWarning: string | null = null;
			if (requiresHarness && onAutoresearchBranch && repository) {
				const dirty = await detectPendingChanges(ctx.cwd);
				if (dirty) {
					try {
						await repository.stageFiles([]);
						const message = buildHarnessCommitMessage(goal, params.name);
						await repository.commitCreate(message, {});
						harnessCommitted = true;
					} catch (err) {
						commitWarning = `自动提交 harness 更改失败：${err instanceof Error ? err.message : String(err)}。在当前 HEAD 记录基线；discard 可能不会保留未提交的 harness 文件。`;
					}
				}
			}

			const baselineCommit = await tryReadHeadSha(ctx.cwd);

			let session: SessionRow;
			let createdSession = false;
			let bumpedSegment = false;
			let abandonedRuns = 0;

			if (!existing) {
				session = storage.openSession({
					name: params.name,
					goal,
					primaryMetric: params.primary_metric,
					metricUnit,
					direction,
					preferredCommand: DEFAULT_HARNESS_COMMAND,
					branch,
					baselineCommit,
					maxIterations,
					scopePaths,
					offLimits,
					constraints,
					secondaryMetrics,
				});
				createdSession = true;
			} else {
				abandonedRuns = storage.abandonPendingRuns(existing.id);
				const updates: Parameters<typeof storage.updateSession>[1] = {
					goal,
					maxIterations,
					scopePaths,
					offLimits,
					constraints,
					secondaryMetrics,
					primaryMetric: params.primary_metric,
					metricUnit,
					direction,
					branch,
				};
				if (isNewSegmentInit) {
					updates.baselineCommit = baselineCommit;
				}
				let updated = storage.updateSession(existing.id, updates);
				if (isNewSegmentInit) {
					updated = storage.bumpSegment(existing.id);
					bumpedSegment = true;
				}
				session = updated;
			}

			const loggedRuns = storage.listLoggedRuns(session.id);
			const state = buildExperimentState(session, loggedRuns);
			runtime.state = state;
			runtime.goal = session.goal;
			runtime.autoresearchMode = true;
			runtime.autoResumeArmed = true;
			runtime.lastAutoResumePendingRunNumber = null;
			runtime.lastRunDuration = null;
			runtime.lastRunAsi = null;
			runtime.lastRunArtifactDir = null;
			runtime.lastRunNumber = null;
			runtime.lastRunSummary = null;
			options.dashboard.updateWidget(ctx, runtime);
			options.dashboard.requestRender();

			const lines: string[] = [];
			if (abandonedRuns > 0) {
				lines.push(`Abandoned ${abandonedRuns} pending run${abandonedRuns === 1 ? "" : "s"} before reconfiguring.`);
			}
			if (harnessCommitted && session.baselineCommit) {
				lines.push(`已在 ${session.baselineCommit.slice(0, 12)}。`);
			}
			if (commitWarning) {
				lines.push(commitWarning);
			}
			if (createdSession) {
				lines.push(`已启动会话 #${session.id}: ${session.name}`);
			} else if (bumpedSegment) {
				lines.push(`已提升段到 ${session.currentSegment}（会话 #${session.id}: ${session.name}）`);
			} else {
				lines.push(`已更新会话 #${session.id}（段 ${session.currentSegment}）: ${session.name}`);
			}
			lines.push(
				`指标：${session.primaryMetric} (${session.metricUnit || "unitless"}, ${session.direction} 更优）`,
			);
			lines.push(`Benchmark 入口：${DEFAULT_HARNESS_COMMAND}`);
			if (session.scopePaths.length > 0) {
				lines.push(`范围内文件：${session.scopePaths.join(", ")}`);
			}
			if (session.offLimits.length > 0) {
				lines.push(`禁区：${session.offLimits.join(", ")}`);
			}
			if (session.maxIterations !== null) {
				lines.push(`每段最大迭代数：${session.maxIterations}`);
			}
			if (session.branch) {
				lines.push(`活动分支：${session.branch}`);
			}
			if (session.baselineCommit) {
				lines.push(`基线提交：${session.baselineCommit.slice(0, 12)}`);
			}
			if (createdSession) {
				lines.push(
					"第 2 阶段：迭代循环已激活。用 `run_experiment` 跑基线实验并记录。",
				);
			} else if (bumpedSegment) {
				lines.push("为新段跑一个新基线。");
			}
			if (requiresHarness && !onAutoresearchBranch) {
				lines.push(
					"注意：不在专用 `autoresearch/*` 分支 —— `log_experiment discard` 只回滚运行修改的文件，不会重置到基线。",
				);
			}

			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: {
					state,
					createdSession,
					bumpedSegment,
					abandonedRuns,
					harnessCommitted,
					baselineCommit: session.baselineCommit,
				},
			};
		},
	};
}

async function tryReadHeadSha(cwd: string): Promise<string | null> {
	try {
		return (await vcs.repo(cwd)?.headId()) ?? null;
	} catch {
		return null;
	}
}

async function detectPendingChanges(cwd: string): Promise<boolean> {
	try {
		const repository = vcs.requireGit(cwd);
		const statusText = await repository.statusPorcelain({ untracked: "all", nulTerminated: true });
		const workDirPrefix = repository.prefixOf(cwd) ?? "";
		return parseWorkDirDirtyPaths(statusText, workDirPrefix).length > 0;
	} catch {
		return false;
	}
}

function buildHarnessCommitMessage(goal: string | null, name: string): string {
	const lines = [HARNESS_COMMIT_TITLE, "", `Benchmark 入口：${DEFAULT_HARNESS_COMMAND}`];
	if (goal) {
		lines.push(`目标：${goal}`);
	} else {
		lines.push(`会话：${name}`);
	}
	return lines.join("\n");
}
