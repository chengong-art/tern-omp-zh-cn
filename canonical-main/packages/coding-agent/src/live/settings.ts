/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register, type ScopeLike } from "../config/registry";
import { DEFAULT_LIVE_VOICE, LIVE_VOICE_OPTIONS } from "./voices";

export const cfgLiveVoice = register({
	id: "live.voice",
	type: "string",
	default: DEFAULT_LIVE_VOICE,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Live Voice",
		description: "实时语音会话的音色；自定义 live 端点可能使用其他名字（在配置中设置）",
		options: LIVE_VOICE_OPTIONS,
	},
});

function validateLiveEndpoint(raw: unknown): void {
	if (typeof raw !== "string" || !raw.trim()) return;
	let protocol: string;
	try {
		protocol = new URL(raw.trim()).protocol;
	} catch {
		throw new Error(`live.endpoint must be an http(s) URL, got ${JSON.stringify(raw)}`);
	}
	if (protocol !== "http:" && protocol !== "https:") {
		throw new Error(`live.endpoint must be an http(s) URL, got ${JSON.stringify(raw)}`);
	}
}

export const cfgLiveEndpoint = register({
	id: "live.endpoint",
	type: "string",
	default: undefined,
	validate: validateLiveEndpoint,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Live Endpoint",
		description:
			"与 OpenAI Realtime WebRTC 兼容的服务器基础 URL（如 http://127.0.0.1:8080/v1），用于代替 Codex 做 live 语音；留空用 Codex",
	},
});

export const cfgLiveApiKey = register({
	id: "live.apiKey",
	type: "string",
	default: undefined,
	credential: true,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Live Endpoint API Key",
		description: "只发给 live 端点的 Bearer key：字面量、环境变量名，或 !command",
	},
});

export const cfgLiveSleepPrevention = register({
	id: "live.sleepPrevention",
	type: "enum",
	values: ["off", "idle", "display"] as const,
	default: "off",
	ui: {
		tab: "providers",
		group: "Services",
		label: "Live Sleep Prevention",
		description:
			"在已连接实时通话全程保持机器唤醒，包括聆听与轮次间隙；手动锁屏仍然有效",
		options: [
			{ value: "off", label: "Off", description: "代理轮次期间除 power.sleepPrevention 外不持有任何唤醒" },
			{ value: "idle", label: "Prevent Idle Sleep", description: "保持系统唤醒（macOS `caffeinate -i`）" },
			{
				value: "display",
				label: "Prevent Display Sleep",
				description: "同时防止显示器空闲睡眠（macOS `caffeinate -i -d`）",
			},
		],
	},
});

/** The voice a live session uses: an explicit choice, else the `live.voice` setting, else the default. */
export function resolveLiveVoice(scope: ScopeLike, voice?: string): string {
	return voice?.trim() || cfgLiveVoice.get(scope).trim() || DEFAULT_LIVE_VOICE;
}
