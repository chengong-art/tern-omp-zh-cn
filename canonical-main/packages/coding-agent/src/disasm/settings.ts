import { register } from "../config/registry";

/** Backend for explicit analysis through read selectors and eval's dsm namespace; auto prefers idalib. */
export const cfgDisassembler = register({
	id: "disassembler.backend",
	type: "enum",
	values: ["auto", "ghidra", "ida", "binja", "none"] as const,
	default: "auto",
	ui: {
		tab: "tools",
		group: "Available Tools",
		label: "Disassembler",
		description:
			"read 与 eval 的 dsm 命名空间中分析选择器的后端；裸可执行文件读取只显示元数据。Auto 在有 IDA Pro 安装时用 IDA Pro，否则用 Ghidra（首次分析时下载）；Binary Ninja 仅在显式选中时使用",
		options: [
			{
				value: "auto",
				label: "Auto",
				description: "找到带 idalib 的安装时用 IDA Pro，否则 Ghidra；从不用 Binary Ninja",
			},
			{
				value: "ghidra",
				label: "Ghidra",
				description:
					"经 PyGhidra 的 Ghidra；未安装时首次分析会提供 Ghidra 12.2、JDK 25 与 PyGhidra",
			},
			{
				value: "ida",
				label: "IDA Pro",
				description: "经 idalib 的 IDA Pro；未找到安装时分析禁用",
			},
			{
				value: "binja",
				label: "Binary Ninja",
				description:
					"经无头 Python API 的 Binary Ninja（需要支持无头的许可）；Auto 从不选择；未找到安装时分析禁用",
			},
			{ value: "none", label: "None", description: "仅可执行文件元数据；分析禁用" },
		],
	},
});

/** Maximum disassembler hosts per project; another open evicts the least recently used idle host. */
export const cfgDisasmMaxOpen = register({
	id: "disassembler.maxOpen",
	type: "number",
	default: 4,
	ui: {
		tab: "tools",
		group: "Disassembler",
		label: "Max Open Databases",
		description:
			"每个项目同时最多打开的数据库数（每个在 omp ps 中显示为一个 disasm 单元，标注其后端与二进制）；再打开会逐出一个未引用的空闲者。用完请关闭保留的 dsm 句柄",
		options: [
			{ value: "2", label: "2" },
			{ value: "4", label: "4" },
			{ value: "8", label: "8" },
			{ value: "16", label: "16" },
		],
	},
});

/** Unreferenced idle seconds before a database saves and closes; zero disables idle-close. */
export const cfgDisasmIdleCloseSec = register({
	id: "disassembler.idleCloseSec",
	type: "number",
	default: 900,
	ui: {
		tab: "tools",
		group: "Disassembler",
		label: "Idle Close Timeout",
		description:
			"空闲超过此秒数的未引用数据库将被保存并关闭（0 = 从不）；保留的 dsm 句柄保持打开。exec 命名空间在重开时重置",
		options: [
			{ value: "0", label: "Never" },
			{ value: "300", label: "5 minutes" },
			{ value: "900", label: "15 minutes" },
			{ value: "1800", label: "30 minutes" },
			{ value: "3600", label: "1 hour" },
		],
	},
});
