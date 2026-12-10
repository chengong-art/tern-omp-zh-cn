/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

/** Binary Ninja install directory holding the core library; blank auto-detects. */
export const cfgBinjaInstallDir = register({
	id: "binja.installDir",
	type: "string",
	default: "",
	ui: {
		tab: "tools",
		group: "Binary Ninja",
		label: "Binary Ninja Install Dir",
		description:
			"包含 Binary Ninja 核心库的目录或 macOS .app bundle；留空用 $BN_INSTALL_DIR、Binary Ninja 用户文件夹中的 lastrun 文件，然后是默认安装位置",
	},
});

/** Python interpreter that runs the Binary Ninja worker; blank auto-detects. */
export const cfgBinjaPython = register({
	id: "binja.python",
	type: "string",
	default: "",
	ui: {
		tab: "tools",
		group: "Binary Ninja",
		label: "Binary Ninja Python",
		description:
			"能从安装的 python 目录加载 Binary Ninja API 的 Python 3 解释器；留空自动检测",
	},
});
