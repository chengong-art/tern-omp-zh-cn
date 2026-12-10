/**
 * Settings declared by this domain (see `config/registry.ts`). Declaration order is the
 * settings-panel order; `config/all-settings.ts` registers every domain.
 */
import { register } from "../config/registry";

/** Background CPU sampling of every thread while a run is active; see `./sampler`. */
export const cfgDevPerfSampling = register({
	id: "dev.perfSampling",
	env: "PI_PERF_SAMPLING",
	type: "boolean",
	default: false,
	ui: {
		tab: "tools",
		group: "Developer",
		label: "Background CPU Sampling",
		description:
			"当代理运行处于活动状态时，以随机间隔对每个线程进行 5-20 秒的 CPU 性能分析；守护进程将 CPU 热点与事件循环停顿聚合到代理目录下的 perf/perf.db",
	},
});
