/** Gallery fixtures for the todo / ask / resolve interaction tools. */
import type { GalleryFixture } from "./types";

export const interactionFixtures: Record<string, GalleryFixture> = {
	// The resolution devices: one `reason` decides the latest staged proposal.
	// The details carry the decision only; the proposal's own label is the
	// staging tool's, so the renderer falls back to `pending action`.
	resolve: {
		streamingArgs: { action: "apply", reason: "重命名只触及" },
		args: { action: "apply", reason: "重命名只触及 tokens.ts，符合请求。" },
		result: {
			content: [{ type: "text", text: "已应用暂存的提案。" }],
			details: { action: "apply", reason: "重命名只触及 tokens.ts，符合请求。" },
		},
		errorResult: {
			content: [{ type: "text", text: "错误：暂存的提案已无法干净应用" }],
			isError: true,
			details: { action: "apply", reason: "重命名只触及 tokens.ts，符合请求。" },
		},
	},
	reject: {
		streamingArgs: { action: "reject", reason: "该 patch 还会" },
		args: { action: "reject", reason: "该 patch 还会删掉迁移脚本。" },
		result: {
			content: [{ type: "text", text: "已拒绝暂存的提案。" }],
			details: { action: "reject", reason: "该 patch 还会删掉迁移脚本。" },
		},
		errorResult: {
			content: [{ type: "text", text: "错误：没有待处理的暂存提案" }],
			isError: true,
			details: { action: "reject", reason: "该 patch 还会删掉迁移脚本。" },
		},
	},
	todo: {
		label: "Todo",
		streamingArgs: {
			op: "init",
			list: [{ phase: "Foundation", items: ["搭建 crate 脚手架"] }],
		},
		args: {
			op: "init",
			list: [
				{ phase: "Foundation", items: ["搭建 crate 脚手架", "接入 workspace"] },
				{ phase: "Auth", items: ["移植凭据存储", "接入 OAuth 服务商"] },
			],
		},
		result: {
			content: [{ type: "text", text: "已在 2 个阶段初始化 4 个任务" }],
			details: {
				storage: "session",
				phases: [
					{
						name: "Foundation",
						tasks: [
							{ content: "搭建 crate 脚手架", status: "done" },
							{ content: "接入 workspace", status: "in_progress" },
						],
					},
					{
						name: "Auth",
						tasks: [
							{ content: "移植凭据存储", status: "pending" },
							{ content: "接入 OAuth 服务商", status: "pending" },
						],
					},
				],
				completedTasks: [{ phase: "Foundation", content: "搭建 crate 脚手架" }],
			},
		},
		errorResult: {
			content: [{ type: "text", text: "未知阶段 'Auth' —— 先初始化列表" }],
			isError: true,
		},
	},
};
