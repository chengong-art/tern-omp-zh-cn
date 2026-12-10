// Gallery fixtures for the web tools (web_search, browser).
import type { GalleryFixture } from "./types";

export const webFixtures: Record<string, GalleryFixture> = {
	web_search: {
		label: "Web 搜索",
		// Streaming: query still being typed, no recency/limit yet.
		streamingArgs: { query: "bun vs node performance" },
		args: {
			query: "Bun vs Node.js performance benchmarks 2026",
			recency: "month",
			limit: 4,
		},
		result: {
			content: [
				{
					type: "text",
					text: [
						"Bun continues to outperform Node.js on raw HTTP throughput and cold-start",
						"time thanks to its JavaScriptCore engine and native-Zig runtime, while",
						"Node.js retains an edge in ecosystem maturity and long-term stability.",
						"For script-heavy workflows Bun's faster startup is the decisive factor.",
					].join("\n"),
				},
			],
			details: {
				response: {
					provider: "perplexity",
					model: "sonar-pro",
					authMode: "api_key",
					requestId: "req_a1b2c3d4e5f6",
					answer: [
						"Bun continues to outperform Node.js on raw HTTP throughput and cold-start",
						"time thanks to its JavaScriptCore engine and native-Zig runtime, while",
						"Node.js retains an edge in ecosystem maturity and long-term stability.",
						"For script-heavy workflows Bun's faster startup is the decisive factor.",
					].join("\n"),
					searchQueries: ["bun vs node.js performance benchmarks 2026", "bun http throughput vs node"],
					sources: [
						{
							title: "Bun 1.2 基准：HTTP、SQLite 与启动时间",
							url: "https://bun.sh/blog/bun-v1.2-benchmarks",
							snippet:
								"在简单 HTTP 服务器上，Bun 的每秒请求数约为 Node.js 的 2.5 倍，并且启动不到 10ms。",
							ageSeconds: 86400 * 12,
							author: "The Bun Team",
						},
						{
							title: "Node.js 对比 Bun：2026 性能深潜",
							url: "https://blog.platformatic.dev/nodejs-vs-bun-2026",
							snippet:
								"在 CPU 密集负载上差距收窄，但 Bun 更快的模块解析让冷启动保持领先。",
							ageSeconds: 86400 * 3,
							author: "Matteo Collina",
						},
						{
							title: "真实 API 延迟：Bun、Deno 与 Node 对比",
							url: "https://www.theregister.com/2026/05/18/js_runtime_latency/",
							snippet:
								"持续负载下 p99 延迟趋同，说明对稳态服务而言运行时选择没那么重要。",
							ageSeconds: 86400 * 19,
						},
						{
							title: "我们为何把 CLI 工具链从 Node 迁到 Bun",
							url: "https://engineering.example.com/posts/bun-cli-migration",
							snippet:
								"启动时间从 180ms 降至 22ms，每次开发者命令调用都省下数秒。",
							ageSeconds: 86400 * 27,
							author: "Dana Whitfield",
						},
					],
					citations: [
						{
							url: "https://bun.sh/blog/bun-v1.2-benchmarks",
							title: "Bun 1.2 基准",
							citedText: "Bun serves roughly 2.5x the requests per second of Node.js",
						},
					],
					usage: {
						inputTokens: 312,
						outputTokens: 248,
						totalTokens: 560,
						searchRequests: 2,
					},
				},
			},
		},
		errorResult: {
			isError: true,
			content: [{ type: "text", text: "Web 搜索失败：服务商返回 HTTP 429（限流）。" }],
			details: {
				response: {
					provider: "perplexity",
					sources: [],
				},
				error: "服务商返回 HTTP 429（限流）。30s 后重试。",
			},
		},
	},

	browser: {
		label: "Browser",
		// Streaming: code body still arriving for a `run` action.
		streamingArgs: {
			action: "run",
			name: "docs",
			code: "const obs = await tab.observe();\n",
		},
		args: {
			action: "run",
			name: "docs",
			code: [
				"const obs = await tab.observe();",
				"const heading = obs.elements.find(e => e.role === 'heading');",
				"print({ url: obs.url, title: obs.title, headings: obs.elements.filter(e => e.role === 'heading').length });",
				"return heading?.name ?? 'no heading found';",
			].join("\n"),
		},
		result: {
			content: [
				{
					type: "text",
					text: [
						'{ url: "https://bun.sh/docs", title: "Bun Documentation", headings: 14 }',
						'"Get started with Bun"',
					].join("\n"),
				},
			],
			details: {
				action: "run",
				name: "docs",
				url: "https://bun.sh/docs",
				browser: "headless",
				viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
				result: '"Get started with Bun"',
			},
		},
		errorResult: {
			isError: true,
			content: [
				{
					type: "text",
					text: [
						"TimeoutError: waiting for selector `aria/Sign in` failed: timeout 30000ms exceeded",
						"    at Tab.waitFor (browser/tab.ts:212:13)",
						"    at run (eval:3:7)",
					].join("\n"),
				},
			],
			details: {
				action: "run",
				name: "docs",
				url: "https://bun.sh/docs",
				browser: "headless",
			},
		},
	},
};
