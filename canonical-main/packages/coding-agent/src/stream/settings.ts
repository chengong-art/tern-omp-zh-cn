/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";
import { DEFAULT_STREAM_URL } from "@oh-my-pi/pi-wire";

const EMPTY_STRING_ARRAY: string[] = [];

// Live streaming (omp stream)
export const cfgStreamServerUrl = register({
	id: "stream.serverUrl",
	type: "string",
	default: DEFAULT_STREAM_URL,
	ui: {
		tab: "interaction",
		group: "Stream",
		label: "Stream Server",
		description:
			"`omp stream` 使用的直播流服务器（https://host[:port]）；观众在 <base>/<你的 Stencil 用户名> 观看",
	},
});

export const cfgStreamRedactPatterns = register({
	id: "stream.redactPatterns",
	type: "array",
	default: EMPTY_STRING_ARRAY,
	ui: {
		tab: "interaction",
		group: "Stream",
		label: "Extra Redaction Patterns",
		description:
			"额外从每条直播行中脱敏的正则表达式，叠加在 env/secrets.yml 值和内置凭据形状之上",
	},
});
