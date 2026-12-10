import type { GalleryFixture } from "./types";

const service = {
	name: "web",
	id: "web",
	state: "ready",
	pid: 4123,
	createdAt: Date.now() - 10_000,
	startedAt: Date.now() - 9_000,
	readyAt: Date.now() - 8_000,
	restartCount: 0,
	outputBytes: 64,
	persist: true,
	detached: false,
};
const job = { id: "build-42", type: "bash", status: "cancelled", label: "构建产物", durationMs: 2000 };
const failure = (text: string) => ({ content: [{ type: "text", text }], isError: true });

export const coordinationFixtures: Record<string, GalleryFixture> = {
	write_agent: {
		label: "Peer 消息",
		renderer: "write",
		streamingArgs: { path: "agent://Reviewer", content: "Please review" },
		args: { path: "agent://Reviewer", content: "Please review the parser.\nCheck the error boundary." },
		result: {
			content: [{ type: "text", text: "已送达 Reviewer。" }],
			details: { message: { op: "send", to: "Reviewer", receipts: [{ to: "Reviewer", outcome: "injected" }] } },
		},
		errorResult: failure("此会话不可用 peer 消息。"),
	},
	write_agent_broadcast: {
		label: "Peer 广播",
		renderer: "write",
		streamingArgs: { path: "agent://all", content: "知会一下" },
		args: { path: "agent://all", content: "知会一下：测试已就绪。" },
		result: {
			content: [{ type: "text", text: "广播已送达 3 个 peer 中的 2 个。" }],
			details: {
				message: {
					op: "send",
					to: "all",
					receipts: [
						{ to: "A", outcome: "injected" },
						{ to: "B", outcome: "revived" },
						{ to: "C", outcome: "failed", error: "not running" },
					],
				},
			},
		},
		errorResult: failure("没有接收方接受此广播。"),
	},
	write_agent_failed_receipt: {
		label: "未送达消息",
		renderer: "write",
		streamingArgs: { path: "agent://Missing", content: "能帮一下吗？" },
		args: { path: "agent://Missing", content: "能帮一下吗？" },
		result: {
			content: [{ type: "text", text: "失败：Missing 未在运行。" }],
			details: {
				message: {
					op: "send",
					to: "Missing",
					receipts: [{ to: "Missing", outcome: "failed", error: "not running" }],
				},
			},
		},
		errorResult: failure("此会话不可用 peer 消息。"),
	},
	write_proc_cancel: {
		label: "取消任务",
		renderer: "write",
		streamingArgs: { path: "proc://build-42/kill" },
		args: { path: "proc://build-42/kill", content: "" },
		result: {
			content: [{ type: "text", text: "已取消后台任务 build-42。" }],
			details: { proc: { op: "cancel", jobs: [job], cancelled: [{ id: "build-42", status: "cancelled" }] } },
		},
		errorResult: failure("未找到后台任务或服务：build-42"),
	},
	write_proc_stdin: {
		label: "服务输入",
		renderer: "write",
		streamingArgs: { path: "proc://web", content: "reload" },
		args: { path: "proc://web", content: "reload\n" },
		result: {
			content: [{ type: "text", text: "已向 web 发送输入" }],
			details: { proc: { action: "stdin", daemon: service, input: "reload\n" } },
		},
		errorResult: failure("无法向已退出的服务 web 发输入"),
	},
	write_proc_stop: {
		label: "停止服务",
		renderer: "write",
		streamingArgs: { path: "proc://web/kill" },
		args: { path: "proc://web/kill", content: "" },
		result: {
			content: [{ type: "text", text: "已停止 web" }],
			details: { proc: { action: "stop", daemon: { ...service, state: "exited", exitedAt: Date.now() } } },
		},
		errorResult: failure("未找到服务：web"),
	},
	write_proc_mode: {
		label: "服务模式",
		renderer: "write",
		streamingArgs: { path: "proc://web/mode", content: "persist" },
		args: { path: "proc://web/mode", content: "persist" },
		result: {
			content: [{ type: "text", text: "web; mode=persist" }],
			details: { proc: { action: "mode", daemon: service, mode: "persist" } },
		},
		errorResult: failure("服务模式必须是 persist、session 或 detached"),
	},
	read_proc_list: {
		label: "后台活动",
		renderer: "read",
		streamingArgs: { path: "proc://" },
		args: { path: "proc://" },
		result: {
			content: [{ type: "text", text: "build-42 [bash] cancelled\nweb [service] ready" }],
			details: { proc: { jobs: [job], daemons: [service] } },
		},
		errorResult: failure("proc:// requires a tool session"),
	},
	read_proc_job: {
		label: "任务状态",
		renderer: "read",
		streamingArgs: { path: "proc://build-42" },
		args: { path: "proc://build-42" },
		result: {
			content: [{ type: "text", text: "build-42 [bash] — cancelled" }],
			details: { proc: { job: { ...job, resultText: "构建已被用户取消。" } } },
		},
		errorResult: failure("未找到后台任务或服务：build-42"),
	},
	read_proc_service: {
		label: "服务日志",
		renderer: "read",
		streamingArgs: { path: "proc://web" },
		args: { path: "proc://web" },
		result: {
			content: [{ type: "text", text: "web [service] ready\nListening on 5173" }],
			details: { proc: { daemon: service, log: "Starting server\nListening on 5173" } },
		},
		errorResult: failure("未找到服务：web"),
	},
};
