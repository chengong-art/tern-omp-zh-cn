/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

// Auto-Learn (experimental): post-stop nudge to capture lessons to memory
// and mint/enhance isolated managed skills under ~/.omp/agent/managed-skills.
// Master flag is default-off → inert (read live at every stop); sub-flags gate behaviour.
export const cfgAutolearnEnabled = register({
	id: "autolearn.enabled",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Auto-Learn",
		label: "Auto-Learn (experimental)",
		description:
			"agent 停止后，提示它把经验捕获到记忆并创建/增强独立的托管 skill",
	},
});

export const cfgAutolearnAutoContinue = register({
	id: "autolearn.autoContinue",
	type: "boolean",
	default: false,
	ui: {
		tab: "memory",
		group: "Auto-Learn",
		label: "Auto-run capture at stop",
		description:
			"开启时，停止后自动运行一次私有捕获轮次（消耗额外词元）。关闭时，仅保留常驻的 auto-learn 指引。",
		condition: "autolearnActive",
	},
});

// Config-file-only knob (numbers without `options` are hidden from the UI).
export const cfgAutolearnMinToolCalls = register({ id: "autolearn.minToolCalls", type: "number", default: 5 });
// Config-file-only bound on one detached capture run: model requests before it is stopped.
export const cfgAutolearnMaxTurns = register({ id: "autolearn.maxTurns", type: "number", default: 10 });
