/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";
import { DEFAULT_RELAY_URL } from "./protocol";

// Collab
export const cfgCollabRelayUrl = register({
	id: "collab.relayUrl",
	type: "string",
	default: DEFAULT_RELAY_URL,
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Relay URL",
		description: "/collab 使用的 relay（wss://host[:port]）",
	},
});

export const cfgCollabWebUrl = register({
	id: "collab.webUrl",
	type: "string",
	default: "",
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Web UI URL",
		description:
			"/collab 链接使用的浏览器 UI；留空则从 collab.relayUrl 推导；显式 http:// 仅限 localhost",
	},
});

export const cfgCollabDisplayName = register({
	id: "collab.displayName",
	type: "string",
	default: "",
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Display Name",
		description: "向其他 collab 参与者显示的名字（默认：OS 用户名）",
	},
});

export const cfgCollabAutoStart = register({
	id: "collab.autoStart",
	type: "enum",
	values: ["off", "view", "control"] as const,
	default: "off",
	ui: {
		tab: "interaction",
		group: "Collab",
		label: "Auto Start",
		description:
			"每个交互会话启动时经 collab.relayUrl 托管并发布到本地注册表（omp collab list）；会话切换时轮换房间",
		options: [
			{ value: "off", label: "Off", description: "仅在运行 /collab 时共享" },
			{
				value: "view",
				label: "View",
				description: "自动托管；registry 发放只读链接（omp collab link --view）",
			},
			{
				value: "control",
				label: "Control",
				description: "自动托管；registry 发放可向会话发指令的控制链接",
			},
		],
	},
});
