import { useMemo } from "react";
import { type ChartSeries, Legend, type SlotMarker, TimeChart } from "../charts";
import { formatPercent } from "../data/formatters";
import { bucketAxis, formatBucket, rangeMeta } from "../data/range";
import { densify } from "../data/series";
import type { SpotlightDashboardStats, SpotlightSharePoint, TimeRange } from "../types";
import { Card } from "../ui";
import { bucketNoun, formatShare } from "./meta";

/** Trailing buckets in each rolling share. */
const ROLLING_WINDOW = 7;

type ShareGroup = SpotlightSharePoint["group"];

const GROUPS: readonly { group: ShareGroup; label: string; color: string }[] = [
	{ group: "shaped", label: "Shaped sessions", color: "var(--spot-shaped)" },
	{ group: "outside", label: "实验之外", color: "var(--spot-outside)" },
];

export interface ShareTrendProps {
	stats: SpotlightDashboardStats;
	range: TimeRange;
	stale: boolean;
}

/** Share of context that is tool output, per session group, raw per bucket and as a rolling ratio. */
export function ShareTrend({ stats, range, stale }: ShareTrendProps) {
	const meta = rangeMeta(range);
	const chart = useMemo(() => {
		const buckets = bucketAxis(
			range,
			stats.share.map(p => p.timestamp),
			meta.bucketMs,
		);
		const series: ChartSeries[] = [];
		const legend: { key: string; label: string; color: string; value?: string }[] = [];
		for (const { group, label, color } of GROUPS) {
			const points = stats.share.filter(p => p.group === group);
			const tool = densify(points, buckets, p => p.toolTokens);
			const ctx = densify(points, buckets, p => p.contextTokens);
			let toolSum = 0;
			let ctxSum = 0;
			const rolling = buckets.map((_, i) => {
				let t = 0;
				let c = 0;
				for (let j = Math.max(0, i - ROLLING_WINDOW + 1); j <= i; j++) {
					t += tool[j];
					c += ctx[j];
				}
				toolSum += tool[i];
				ctxSum += ctx[i];
				return c > 0 ? t / c : null;
			});
			if (ctxSum === 0) continue;
			series.push(
				{
					key: `${group}:raw`,
					label: `${label} · bucket`,
					color,
					kind: "dots",
					values: buckets.map((_, i) => (ctx[i] > 0 ? tool[i] / ctx[i] : null)),
				},
				{ key: `${group}:avg`, label: `${label} · rolling`, color, kind: "line", values: rolling },
			);
			legend.push({ key: group, label, color, value: formatShare(toolSum / ctxSum) });
		}
		const markers: SlotMarker[] = [];
		if (stats.experimentStart !== null) {
			const start = Math.floor(stats.experimentStart / meta.bucketMs) * meta.bucketMs;
			const index = buckets.indexOf(start);
			if (index >= 0) markers.push({ index, label: "experiment starts" });
		}
		return { buckets, series, legend, markers };
	}, [stats.share, stats.experimentStart, range, meta.bucketMs]);

	return (
		<Card
			index={4}
			title="上下文中工具输出占比"
			description={
				stats.experimentStart !== null && chart.markers.length === 0
					? `自 ${formatBucket(stats.experimentStart, 86_400_000)} 起，塑形会话应携带更少工具输出`
					: "塑形会话的工具输出应少于你其余历史"
			}
			actions={<Legend items={chart.legend} />}
			stale={stale}
			footer={`工具词元 = 结果字符 ÷ 4；上下文加上助手输出、你的 prompt（字符 ÷ 4）和每个会话的首个 prompt。点是单个分桶（一${bucketNoun(meta.bucketMs)}）；线是尾部 ${ROLLING_WINDOW} 个分桶之和的比率。`}
		>
			<TimeChart
				buckets={chart.buckets}
				bucketMs={meta.bucketMs}
				series={chart.series}
				markers={chart.markers}
				stacked={false}
				height={260}
				format={v => formatPercent(v, 0)}
				formatTooltip={v => formatPercent(v)}
				showTotal={false}
				emptyLabel="此范围内无工具调用"
			/>
		</Card>
	);
}
