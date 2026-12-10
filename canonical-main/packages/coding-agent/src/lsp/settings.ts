/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { combine, operatorValue, register } from "../config/registry";

// LSP
export const cfgLspEnabled = register({
	id: "lsp.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "LSP",
		description:
			"语言服务器集成：lsp 工具、write/edit 时诊断与保存时格式化（--no-lsp 本次运行禁用）",
	},
});

export const cfgLspLazy = register({
	id: "lsp.lazy",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Lazy LSP Startup",
		description:
			"首次使用时启动语言服务器（lsp 工具或编辑匹配的文件类型），而非会话启动时",
	},
});

export const cfgLspShared = register({
	id: "lsp.shared",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Shared Language Servers",
		description:
			"通过每项目守护 broker 启动语言服务器。每个连接有自己的服务器。项目中另一个 omp 实例运行时，释放的服务器保持热备，下个连接复用它而非冷启动（不可用时回退私有服务器）",
	},
});

export const cfgLspProjectConfig = register({
	id: "lsp.projectConfig",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Project LSP Config",
		description:
			"Load language-server definitions from the project (lsp.json/.lsp.* in the working directory, lsp.* under .omp/, .claude/ and other project config dirs, project-scoped plugins). Off: only user-level config applies. Project settings cannot set this",
		// The editor writes the global layer; hide it while a project layer supplies a (disregarded) value.
		condition: "lspProjectConfigNotProject",
	},
});

export const cfgLspLocalBinaries = register({
	id: "lsp.localBinaries",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Project-Local LSP Binaries",
		description:
			"Prefer language-server binaries from project directories (node_modules/.bin, .venv/bin, venv/bin, vendor/bundle/bin, bin, …) over PATH. Off: servers resolve from PATH only. Project settings cannot set this",
		condition: "lspLocalBinariesNotProject",
	},
});

export const cfgLspWorkspaceDiagnostics = register({
	id: "lsp.workspaceDiagnostics",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Workspace Diagnostics",
		description:
			'Let lsp diagnostics with file "*" run the project\'s checkers (cargo check, npx tsc --noEmit, go build, pyright), which execute project-controlled code and config. Project settings cannot set this',
		condition: "lspWorkspaceDiagnosticsNotProject",
	},
});

/** Where LSP server definitions and binaries may come from, as the operator configured it (never a project layer). */
export const cfgOperatorLspSources = operatorValue(
	combine({ projectConfig: cfgLspProjectConfig, localBinaries: cfgLspLocalBinaries }),
);

/** `lsp.workspaceDiagnostics` from operator layers only; a repository never turns its own checkers on. */
export const cfgOperatorLspWorkspaceDiagnostics = operatorValue(cfgLspWorkspaceDiagnostics);

export const cfgLspFormatOnWrite = register({
	id: "lsp.formatOnWrite",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "LSP",
		label: "写入时格式化",
		description: "写入后自动用 LSP 格式化代码文件",
	},
});

export const cfgLspDiagnosticsOnWrite = register({
	id: "lsp.diagnosticsOnWrite",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "写入时返回诊断",
		description: "写入代码文件后返回 LSP 诊断",
	},
});

export const cfgLspDiagnosticsOnEdit = register({
	id: "lsp.diagnosticsOnEdit",
	type: "boolean",
	default: false,
	ui: {
		tab: "files",
		group: "LSP",
		label: "编辑时返回诊断",
		description: "编辑代码文件后返回 LSP 诊断",
	},
});

export const cfgLspDiagnosticsDeduplicate = register({
	id: "lsp.diagnosticsDeduplicate",
	type: "boolean",
	default: true,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Deduplicate Diagnostics",
		description: "抑制编辑后对同一文件已显示过的 LSP 诊断；只显示新增或有变化的",
	},
});

export const cfgLspRequestTimeout = register({
	id: "lsp.requestTimeout",
	type: "number",
	default: 10,
	ui: {
		tab: "files",
		group: "LSP",
		label: "Request Timeout",
		description:
			"代理未设超时时，等待语言服务器诊断、悬停等回答的秒数；编辑后迟到的诊断至少等这么久。冷启动慢的服务器可调大。lsp 工具的 timeout 参数仍可逐次调大调小",
		options: [
			{ value: "10", label: "10 seconds", description: "Default" },
			{ value: "20", label: "20 seconds" },
			{ value: "30", label: "30 seconds" },
			{ value: "60", label: "1 minute" },
			{ value: "120", label: "2 minutes" },
			{ value: "300", label: "5 minutes" },
		],
	},
});
