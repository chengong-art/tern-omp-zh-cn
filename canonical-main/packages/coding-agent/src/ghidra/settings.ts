import { register } from "../config/registry";

/** Ghidra 12+ install override; blank discovers an install or provisions the managed release. */
export const cfgGhidraInstallDir = register({
	id: "ghidra.installDir",
	type: "string",
	default: "",
	ui: {
		tab: "tools",
		group: "Ghidra",
		label: "Ghidra Install Dir",
		description:
			"Ghidra 12+ 安装目录（含 Ghidra/application.properties）；留空用 $GHIDRA_INSTALL_DIR、Homebrew，否则在 ~/.omp/ghidra 下受管下载",
	},
});

/** Python override that imports PyGhidra; blank provisions a venv from the install's wheels. */
export const cfgGhidraPython = register({
	id: "ghidra.python",
	type: "string",
	default: "",
	ui: {
		tab: "tools",
		group: "Ghidra",
		label: "Ghidra Python",
		description:
			"能 import pyghidra 的 Python 解释器；留空用由安装附带 wheel 构建的受管 venv",
	},
});
