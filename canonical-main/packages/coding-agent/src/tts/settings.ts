/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";
import {
	DEFAULT_TTS_SPEED,
	DEFAULT_TTS_VOICE,
	TTS_LOCAL_VOICE_OPTIONS,
	TTS_LOCAL_VOICE_VALUES,
	TTS_SPEED_OPTIONS,
} from "./models";

export const cfgTtsLocalVoice = register({
	id: "tts.localVoice",
	type: "enum",
	values: TTS_LOCAL_VOICE_VALUES,
	default: DEFAULT_TTS_VOICE,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Local TTS Voice",
		description: "本地 TTS 后端使用的 Phonon 音色（美式/英式，女声/男声）",
		options: TTS_LOCAL_VOICE_OPTIONS,
	},
});

export const cfgTtsLocalSpeed = register({
	id: "tts.localSpeed",
	type: "number",
	default: DEFAULT_TTS_SPEED,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Local TTS Speed",
		description: "本地 TTS 后端（tts 工具、omp say）的语速。1 = 正常；钳制在 0.8–1.3",
		options: TTS_SPEED_OPTIONS,
	},
});

export const cfgSpeechEnabled = register({
	id: "speech.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Speech Vocalization",
		description: "边流式输出边通过扬声器朗读助手输出",
	},
});

export const cfgSpeechCloud = register({
	id: "speech.cloud",
	type: "boolean",
	default: false,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Cloud Speech Vocalization",
		description:
			"Vocalize through the configured cloud speech models (openai-speech/xai-tts) in modelRoles.speech and its fallbacks, sending each spoken segment to that endpoint. Off keeps vocalization on local Phonon",
	},
});

export const cfgSpeechMode = register({
	id: "speech.mode",
	type: "enum",
	values: ["all", "assistant", "yield"] as const,
	default: "assistant",
	ui: {
		tab: "providers",
		group: "Services",
		label: "Speech Vocalization Mode",
		description:
			"朗读什么：all = 助手消息 + 思考；assistant = 仅消息；yield = 仅回合末的最终消息",
		options: [
			{ value: "all", label: "All (messages + thinking)" },
			{ value: "assistant", label: "Assistant messages" },
			{ value: "yield", label: "Final message only" },
		],
	},
});

export const cfgSpeechEnhanced = register({
	id: "speech.enhanced",
	type: "boolean",
	default: false,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Enhanced Speech Rewriting",
		description:
			"合成前用 tiny/smol 模型把助手输出改写成自然口语散文（描述代码、去掉链接和 markdown）。失败时回退为机械清理",
	},
});

export const cfgSpeechVoice = register({
	id: "speech.voice",
	type: "enum",
	values: TTS_LOCAL_VOICE_VALUES,
	default: DEFAULT_TTS_VOICE,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Speech Vocalization Voice",
		description: "朗读助手输出时使用的 Phonon 音色",
		options: TTS_LOCAL_VOICE_OPTIONS,
	},
});

export const cfgSpeechSpeed = register({
	id: "speech.speed",
	type: "number",
	default: DEFAULT_TTS_SPEED,
	ui: {
		tab: "providers",
		group: "Services",
		label: "Speech Vocalization Speed",
		description: "朗读助手输出时的语速。1 = 正常；钳制在 0.8–1.3",
		options: TTS_SPEED_OPTIONS,
	},
});
