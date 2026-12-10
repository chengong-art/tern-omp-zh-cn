// Gallery fixtures for agentic orchestration (task, wait, goal, yield).
import type { Usage } from "@oh-my-pi/pi-ai";
import type { TaskToolDetails, YieldItem } from "../../task/task-details";
import type { GalleryFixture } from "./types";

/** Plausible cumulative usage for a fixture subagent run. */
const fixtureUsage = (tokens: { input: number; output: number }, costTotal: number): Usage => ({
	input: tokens.input,
	output: tokens.output,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: tokens.input + tokens.output,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: costTotal },
});

/** A subagent's structured result, as `yield` submits it. */
const YIELD_DATA = {
	summary: "会话存储 flush 路径里的两处竞态。\n两者都需要在读取期间持有 store 锁。",
	confidence: 0.85,
	findings: [
		{ file: "src/session/store.ts", line: 142, issue: "flush() 读条目时未持锁" },
		{ file: "src/session/store.ts", line: 188, issue: "并发 flush 可能把同一批次写两次" },
	],
};

export const agenticFixtures: Record<string, GalleryFixture> = {
	task: {
		label: "Task",
		// Streaming: agent chosen, assignment still landing. The args follow the
		// tool schema `renderCall` reads (`agent`, `name`, `task`).
		streamingArgs: {
			agent: "task",
			name: "AuthLoader",
			task: "阅读 packages/server/src/auth/*.ts 并总结 session-cookie",
		},
		args: {
			agent: "task",
			name: "AuthLoader",
			task: "阅读 packages/server/src/auth/session.ts 与 middleware.ts，然后记录 session-cookie 校验流程与所有 TODO。",
		},
		result: {
			content: [
				{
					type: "text",
					text: "Agent AuthLoader 已完成。",
				},
			],
			details: {
				projectAgentsDir: null,
				totalDurationMs: 48_200,
				usage: fixtureUsage({ input: 52_600, output: 8_800 }, 0.12),
				progress: [
					{
						index: 0,
						id: "AuthLoader",
						agent: "task",
						agentSource: "bundled",
						status: "completed",
						task: "Read packages/server/src/auth/session.ts and middleware.ts",
						description: "加载 auth 中间件",
						lastIntent: "正在记录 session-cookie 流程",
						recentTools: [
							{ tool: "read", args: "packages/server/src/auth/session.ts", endMs: 1_749_200_040_000 },
							{ tool: "read", args: "packages/server/src/auth/middleware.ts", endMs: 1_749_200_052_000 },
						],
						recentOutput: ["会话校验在 middleware.ts:42 经 verifySessionCookie() 运行。"],
						toolCount: 9,
						requests: 6,
						tokens: 61_400,
						contextTokens: 23_100,
						contextWindow: 200_000,
						cost: 0.12,
						durationMs: 41_900,
						resolvedModel: "anthropic/claude-sonnet",
					},
				],
				results: [
					{
						index: 0,
						id: "AuthLoader",
						agent: "task",
						agentSource: "bundled",
						description: "加载 auth 中间件",
						task: "Read packages/server/src/auth/session.ts and middleware.ts",
						assignment:
							"阅读 packages/server/src/auth/session.ts 与 middleware.ts，然后记录 session-cookie 校验流程与所有 TODO。",
						exitCode: 0,
						output: [
							"会话校验在 middleware.ts:42 经 verifySessionCookie() 运行。",
							"Cookies are HMAC-signed (SHA-256) and checked against the session store.",
							"TODO at session.ts:88 — sliding-expiration refresh is stubbed.",
						].join("\n"),
						stderr: "",
						truncated: false,
						durationMs: 41_900,
						tokens: 61_400,
						requests: 6,
						contextTokens: 23_100,
						contextWindow: 200_000,
						resolvedModel: "anthropic/claude-sonnet",
						usage: fixtureUsage({ input: 52_600, output: 8_800 }, 0.12),
						outputMeta: { lineCount: 3, charCount: 214 },
					},
				],
			} satisfies TaskToolDetails,
		},
		errorResult: {
			isError: true,
			content: [
				{
					type: "text",
					text: "Agent RateLimiter 失败。",
				},
			],
			details: {
				projectAgentsDir: null,
				totalDurationMs: 9_800,
				usage: fixtureUsage({ input: 10_900, output: 1_400 }, 0.1),
				results: [
					{
						index: 0,
						id: "RateLimiter",
						agent: "task",
						agentSource: "bundled",
						description: "审计 rate limiter",
						task: "Inspect packages/server/src/auth/rate-limit.ts",
						assignment:
							"检查 packages/server/src/auth/rate-limit.ts。确认 429 路径设置了 Retry-After 并报告缺口。",
						exitCode: 1,
						output: "",
						stderr: "ENOENT: packages/server/src/auth/rate-limit.ts",
						truncated: false,
						durationMs: 9_800,
						tokens: 12_300,
						requests: 3,
						contextTokens: 6_400,
						contextWindow: 200_000,
						resolvedModel: "anthropic/claude-sonnet",
						usage: fixtureUsage({ input: 10_900, output: 1_400 }, 0.1),
						error: "子代理退出码 1：目标文件 packages/server/src/auth/rate-limit.ts 不存在。",
						outputMeta: { lineCount: 0, charCount: 0 },
					},
				],
			} satisfies TaskToolDetails,
		},
	},

	goal: {
		label: "Goal",
		// Streaming: op is "create"; objective text still being typed.
		streamingArgs: { op: "create", objective: "交付 auth 加固" },
		args: {
			op: "create",
			objective: "交付 auth 加固：按账号限流与会话滑动过期。",
			token_budget: 500_000,
		},
		result: {
			content: [
				{
					type: "text",
					text: "目标已设定。努力方向：交付 auth 加固。",
				},
			],
			details: {
				op: "create",
				remainingTokens: 451_800,
				completionBudgetReport: null,
				goal: {
					id: "goal_8f2a",
					objective: "交付 auth 加固：按账号限流与会话滑动过期。",
					status: "active",
					tokenBudget: 500_000,
					tokensUsed: 48_200,
					timeUsedSeconds: 312,
					createdAt: 1_749_200_000_000,
					updatedAt: 1_749_200_312_000,
				},
			},
		},
		errorResult: {
			isError: true,
			content: [{ type: "text", text: "Goal 工具失败：op=create 时 objective 必填。" }],
			details: { op: "create" },
		},
	},

	think: {
		label: "Think",
		// Streaming: scratchpad thoughts still arriving.
		streamingArgs: {
			thoughts: "重试循环每次失败后重读配置，这解释了翻倍的延迟。",
		},
		args: {
			thoughts:
				"The retry loop re-reads the config after every failure, which explains the doubled latency. Cache the parsed config outside the loop, then re-check the invalidation path.",
		},
		result: {
			content: [{ type: "text", text: "------" }],
			details: { recorded: true },
		},
	},

	wait: {
		label: "等待任务",
		streamingArgs: {},
		args: {},
		result: {
			content: [{ type: "text", text: "3 个任务已落定。" }],
			details: {
				op: "wait",
				jobs: [
					{
						id: "job_a1",
						type: "bash",
						status: "completed",
						label: "bun test packages/server/test/auth.test.ts",
						durationMs: 18_400,
						resultText: "42 pass, 0 fail (18.4s)",
					},
					{
						id: "job_b2",
						type: "task",
						status: "completed",
						label: "把 rate limiter 迁移为滑动窗口",
						durationMs: 96_700,
						resultText: "已将 rate-limit.ts 改为令牌桶；新增按账号键。",
					},
					{
						id: "job_c3",
						type: "bash",
						status: "failed",
						label: "bunx biome check packages/server/src/auth",
						durationMs: 4_100,
						errorText: "biome：tokens.ts 有 2 个错误 —— noUnusedVariables、useConst",
					},
				],
			},
		},
		errorResult: {
			isError: true,
			content: [{ type: "text", text: "1 个任务失败。" }],
			details: {
				op: "wait",
				jobs: [
					{
						id: "job_d4",
						type: "task",
						status: "failed",
						label: "把会话存储重构到 Redis",
						durationMs: 52_300,
						errorText: "子代理退出码 1：缺少 Redis 连接串。",
					},
				],
			},
		},
	},

	yield: {
		label: "提交结果",
		// Streaming: the payload object is still arriving.
		streamingArgs: { data: { summary: "会话存储 flush 路径里的两处竞态。" } },
		args: { data: YIELD_DATA },
		result: {
			content: [{ type: "text", text: "结果已提交。" }],
			details: { status: "success", data: YIELD_DATA } satisfies YieldItem,
		},
		errorResult: {
			isError: true,
			content: [
				{
					type: "text",
					text: "输出不符合 schema：/confidence 必须是 number。用修正后的形状再调 yield —— schema 约束被放弃前还剩 2 次重试。",
				},
			],
		},
	},
};
