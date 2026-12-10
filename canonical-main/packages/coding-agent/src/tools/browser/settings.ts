/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../../config/registry";

export const cfgBrowserEnabled = register({
	id: "browser.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "可用工具",
		label: "Browser",
		description: "启用浏览器 eval 前奏以支持脚本化浏览器自动化",
	},
});

export const cfgBrowserCdpUrl = register({
	id: "browser.cdpUrl",
	type: "string",
	default: undefined,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器 CDP URL",
		description:
			"默认的 HTTP CDP 发现端点（例如 http://127.0.0.1:9222），用于连接而非启动浏览器。工具调用中显式指定的 app 优先。",
	},
});

export const cfgBrowserRelay = register({
	id: "browser.relay",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器 Relay",
		description:
			'通过 omp browser relay 驱动你自己的 Chrome 标签页。扩展只需安装一次（`omp browser-relay install`）；Chrome 运行期间由其 native host 提供 relay。优先于 Browser CDP URL；用 PI_BROWSER_RELAY=0 或 PI_BROWSER_RELAY=1 覆盖，或设 PI_BROWSER_RELAY=only 使其成为唯一浏览器（从扩展侧边栏启动的会话）。子代理默认跳过，除非 open 传 app: "relay" 或 relay 是唯一浏览器。',
	},
});

export const cfgBrowserRelayUrl = register({
	id: "browser.relayUrl",
	type: "string",
	default: undefined,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器 Relay URL",
		description:
			"覆盖本地浏览器 relay 发现，例如连接从其他机器转发过来的 relay。",
	},
});

/** Chromium browsers `omp browser-relay` can install into and restart, as `browser.relayBrowser` names them. */
export const RELAY_BROWSER_IDS = [
	"chrome",
	"chrome-beta",
	"chrome-dev",
	"chrome-canary",
	"chromium",
	"brave",
	"helium",
] as const;

/** A browser `browser.relayBrowser` names. */
export type RelayBrowserId = (typeof RELAY_BROWSER_IDS)[number];

/** `browser.relayBrowser`: one browser, or `auto`. */
export type RelayBrowserPreference = "auto" | RelayBrowserId;

export const cfgBrowserRelayBrowser = register({
	id: "browser.relayBrowser",
	type: "enum",
	values: ["auto", ...RELAY_BROWSER_IDS] as const,
	default: "auto",
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器中继浏览器",
		description:
			"浏览器 `omp browser-relay install` 会在其中注册扩展，`omp browser-relay chill` 会重启。自动模式在已安装时选择 Google Chrome，否则选择找到的第一个受支持的浏览器；指定了名称但未安装的浏览器会被报告，绝不会被其他浏览器替代。",
		options: [
			{ value: "auto", label: "Auto", description: "已安装时使用 Google Chrome，否则使用找到的第一个浏览器" },
			{ value: "chrome", label: "Google Chrome" },
			{ value: "chrome-beta", label: "Google Chrome Beta" },
			{ value: "chrome-dev", label: "Google Chrome Dev" },
			{ value: "chrome-canary", label: "Google Chrome Canary" },
			{ value: "chromium", label: "Chromium" },
			{ value: "brave", label: "Brave" },
			{ value: "helium", label: "Helium" },
		],
	},
});

export const cfgBrowserHeadless = register({
	id: "browser.headless",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "无头浏览器",
		description:
			"无窗口运行浏览器（禁用则显示）。omp 的 WebKit 标签在引擎附带查看器的平台（macOS）统一得失窗口；其他平台可见浏览器为 Chromium，由下一次 open 以新模式启动。",
	},
});

export const cfgBrowserCmux = register({
	id: "browser.cmux",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "cmux 浏览器",
		description:
			"有 cmux socket 时用 cmux WKWebView surface 做浏览器自动化（不用于子代理）。设 PI_BROWSER_CMUX=0 或 PI_BROWSER_CMUX=1 覆盖。",
	},
});

export const cfgBrowserTern = register({
	id: "browser.tern",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "Tern 浏览器",
		description:
			'在 Tern 窗格内，把浏览器标签页以画中画形式浮在 omp 窗格上打开（原生 web 视图），而不是用 omp 自带的无头浏览器；无 Tern 窗口可承载时回退到自带浏览器。子代理默认跳过，除非 open 传 app: "tern"。显式 app、relay 与 Browser CDP URL 优先；app "own" 让单次 open 退出此模式。用 PI_BROWSER_TERN=0 或 PI_BROWSER_TERN=1 覆盖。',
	},
});

export const cfgBrowserWebKit = register({
	id: "browser.webkit",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "WebKit 浏览器",
		description:
			'当引擎已安装时，在 omp 自带的 headless WebKit 引擎中打开浏览器标签页，而不是使用受管 Chromium（未安装浏览器时，omp 会在 Chrome for Testing 之前将其下载到 ~/.o2/lib/abkit；见 Browser WebKit Path）。在引擎不提供查看器、以及引擎启动标签页失败的情况下，Chromium 仍会打开可见浏览器；显式指定的 app、relay、Browser CDP URL、Tern 和 cmux 优先；app "chromium" 可让某次打开退出此行为。设置 PI_BROWSER_WEBKIT=0 或 PI_BROWSER_WEBKIT=1 可覆盖。',
	},
});

export const cfgBrowserWebKitPath = register({
	id: "browser.webkitPath",
	type: "string",
	default: undefined,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器 WebKit 路径",
		description:
			"omp 的 WebKit 引擎：其宿主可执行文件，或 ABKit 引擎目录（其中以 ABHost 存放，Windows 上为 ABHost.exe）。未设置时，omp 运行已安装的引擎 ~/.o2/lib/abkit/ABHost（Windows 上为 ABHost.exe）。支持 ~。PI_BROWSER_WEBKIT_PATH 会覆盖它。",
	},
});

export const cfgBrowserFreezeOnTurnEnd = register({
	id: "browser.freezeOnTurnEnd",
	type: "boolean",
	default: true,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "回合结束时冻结浏览器标签页",
		description:
			"一轮结束时冻结 OMP 所有的 headless Chromium 标签页，使带动画的页面在空闲时不再消耗 CPU/GPU。WebKit 标签页不会被冻结：其页面会持续动画，直到关闭或被 browser.idleCloseSec 回收。标签页在下次使用时自动解冻；打开时传 persist:true 可使某个标签页豁免。",
	},
});

export const cfgBrowserIdleCloseSec = register({
	id: "browser.idleCloseSec",
	type: "number",
	default: 1800,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "浏览器空闲关闭超时",
		description:
			"关闭空闲超过此秒数的 OMP 持有的无头浏览器标签与 Tern 浏览器画中画（0 = 从不；会话销毁仍会回收）。绝不触碰 relay/CDP/自行启动的浏览器或其他会话的标签页。",
		options: [
			{ value: "0", label: "Never" },
			{ value: "900", label: "15 minutes" },
			{ value: "1800", label: "30 分钟" },
			{ value: "3600", label: "1 小时" },
		],
	},
});

export const cfgBrowserScreenshotDir = register({
	id: "browser.screenshotDir",
	type: "string",
	default: undefined,
	ui: {
		tab: "tools",
		group: "Grep 与浏览器",
		label: "截图目录",
		description:
			"截图保存目录。未设置则存到临时文件。支持 ~。例如：~/Downloads、~/Desktop、/sdcard/Download（Android）",
	},
});
