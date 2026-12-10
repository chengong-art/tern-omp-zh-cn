import { useMemo, useState } from "react";
import { type ChartSeries, Legend, TimeChart, Waterfall, type WaterfallStep } from "../charts";
import { formatCompact, formatCost, formatInteger } from "../data/formatters";
import { bucketAxis, rangeMeta } from "../data/range";
import { densify } from "../data/series";
import type { SpotlightAdjustedTool, SpotlightDashboardStats, SpotlightToolRow, TimeRange } from "../types";
import { Card, Segmented } from "../ui";
import {
	bucketNoun,
	formatInterval,
	formatShare,
	formatSignedCompact,
	formatSignedCost,
	foldTools,
	OTHER_TOOLS,
	RECOVERY_KIND,
	RECOVERY_KINDS,
	toolIcon,
} from "./meta";

type Unit = "tokens" | "usd";

const UNIT_OPTIONS = [
	{ value: "tokens", label: "Tokens" },
	{ value: "usd", label: "$" },
] as const;

function UnitToggle({ value, onChange }: { value: Unit; onChange: (unit: Unit) => void }) {
	return <Segmented size="sm" aria-label="Unit" options={UNIT_OPTIONS} value={value} onChange={onChange} />;
}

export interface SavingsProps {
	stats: SpotlightDashboardStats;
	range: TimeRange;
	stale: boolean;
}

/** Cumulative gross vs net per bucket, with what recoveries took back hanging below zero. */
export function SavingsOverTime({ stats, range, stale }: SavingsProps) {
	const [unit, setUnit] = useState<Unit>("tokens");
	const meta = rangeMeta(range);

	const chart = useMemo(() => {
		const buckets = bucketAxis(
			range,
			stats.series.map(b => b.timestamp),
			meta.bucketMs,
		);
		const usd = unit === "usd";
		const saved = densify(stats.series, buckets, b => (usd ? b.savedUsd : b.savedTokens));
		const net = densify(stats.series, buckets, b => (usd ? b.netUsd : b.netTokens));
		let grossRun = 0;
		let netRun = 0;
		const series: ChartSeries[] = [
			{
				key: "gross",
				label: "Gross (cumulative)",
				color: "var(--spot-gross)",
				kind: "area",
				values: saved.map(v => (grossRun += v)),
			},
			{
				key: "clawback",
				label: usd ? "取回 + Spotlight 开销" : "Fetched back",
				color: "var(--spot-clawback)",
				kind: "bars",
				values: saved.map((v, i) => net[i] - v),
			},
			{
				key: "net",
				label: "扣除每次取回后的净值（累计）",
				color: "var(--spot-net)",
				kind: "line",
				values: net.map(v => (netRun += v)),
			},
		];
		return { buckets, series };
	}, [stats.series, range, meta.bucketMs, unit]);

	const format = unit === "usd" ? formatSignedCost : formatSignedCompact;
	return (
		<Card
			index={1}
			title="Savings over time"
			description={`每${bucketNoun(meta.bucketMs)}的累计毛值与净值；取回拿走部分挂在零以下`}
			actions={<UnitToggle value={unit} onChange={setUnit} />}
			stale={stale}
			footer={
				unit === "usd"
					? "美元按每个本会携带节省词元的后续请求的缓存读价格（加一次缓存写）计价；取回同法计价。"
					: "毛值是裁剪相对 plain 本会显示的裁掉量；此净值减去每个后来取回隐藏输出的调用，包括 hold-out 结果显示仍会回来的份额（标题数字把它加回）。各自落在自身时间戳的分桶里。"
			}
		>
			<div className="spot-chart-legend">
				<Legend items={chart.series.map(s => ({ key: s.key, label: s.label, color: s.color }))} />
			</div>
			<TimeChart
				buckets={chart.buckets}
				bucketMs={meta.bucketMs}
				series={chart.series}
				stacked={false}
				// Tall enough to sit level with the bridge and per-tool list beside it.
				height={480}
				format={format}
				formatTooltip={
					unit === "usd" ? formatSignedCost : v => (v < 0 ? `−${formatInteger(-v)}` : formatInteger(v))
				}
				showTotal={false}
				emptyLabel="此范围内无缩短结果"
			/>
		</Card>
	);
}

/** Bridge from gross to the holdout-adjusted net: every way the saving was undone, and what would have come back anyway. */
export function WhereSavingsWent({ stats, stale }: Omit<SavingsProps, "range">) {
	const [unit, setUnit] = useState<Unit>("tokens");
	const { gross, clawback, compounding, adjusted } = stats;

	const steps = useMemo((): WaterfallStep[] => {
		const usd = unit === "usd";
		const top = usd ? compounding.savedUsd : gross.savedTokens;
		const share = (v: number) => (top > 0 ? formatShare(v / top) : "");
		const kindSteps = RECOVERY_KINDS.map((kind): WaterfallStep => {
			const totals = clawback.byKind[kind];
			const value = usd ? totals.usd : totals.tokens;
			return {
				key: kind,
				label: (
					<>
						<span className="spot-step-swatch" style={{ background: RECOVERY_KIND[kind].color }} />
						{RECOVERY_KIND[kind].plural}
						<span className="dim num">{formatInteger(totals.events)}</span>
					</>
				),
				kind: "delta",
				value: -value,
				color: RECOVERY_KIND[kind].color,
				note: share(value),
				title: RECOVERY_KIND[kind].rule,
			};
		});
		const steps: WaterfallStep[] = [
			{
				key: "gross",
				label: usd ? "Gross saved" : "Gross vs plain",
				kind: "total",
				value: top,
				color: "var(--spot-gross)",
				title: usd
					? "避免的上下文按每个后续请求的缓存读价格计价，加一次缓存写"
					: "Σ（plain − 缩短）词元，对缩短结果求和；比 plain 展示更多的裁剪计负",
			},
			...kindSteps,
		];
		if (usd) {
			steps.push(
				{
					key: "turns",
					label: (
						<>
							<span className="spot-step-swatch" style={{ background: "var(--spot-turns)" }} />
							Extra turns
							<span className="dim num">{formatInteger(clawback.turns)}</span>
						</>
					),
					kind: "delta",
					value: -clawback.turnsUsd,
					color: "var(--spot-turns)",
					note: share(clawback.turnsUsd),
					title: "只发出取回调用的请求的服务商开销",
				},
				{
					key: "spotlight",
					label: (
						<>
							<span className="spot-step-swatch" style={{ background: "var(--spot-cost)" }} />
							Spotlight cost
						</>
					),
					kind: "delta",
					value: -compounding.spotlightUsd,
					color: "var(--spot-cost)",
					note: share(compounding.spotlightUsd),
					title: "Spotlight 自身评分账单",
				},
			);
		}
		// What the net does not charge the cuts: their fetch-backs the holdout baseline explains, plus fetch-backs of
		// results shaping left whole (all of it without holdouts).
		const unadjusted = usd ? compounding.netUsd : clawback.netTokens;
		const adjustedNet = usd ? adjusted.netUsd.value : adjusted.netTokens.value;
		if (adjustedNet !== null) {
			const anyway = adjustedNet - unadjusted;
			steps.push({
				key: "anyway",
				label: (
					<>
						<span className="spot-step-swatch" style={{ background: "var(--spot-anyway)" }} />
						Back anyway
					</>
				),
				kind: "delta",
				value: anyway,
				color: "var(--spot-anyway)",
				note: share(anyway),
				title: "不属于剪切成本的回取：保底结果（完整显示）显示代理无论如何都会产生的回取，按工具与 plain 是否截断该结果分，再加上整体保留结果的回取",
			});
		}
		const net = adjustedNet ?? unadjusted;
		steps.push({
			key: "net",
			label: adjustedNet === null ? "净值（尚无留底基线）" : "Net",
			kind: "total",
			value: net,
			color: "var(--spot-net-fill)",
			note: share(net),
		});
		return steps;
	}, [unit, gross, clawback, compounding, adjusted]);

	return (
		<Card
			index={2}
			title="节省去向"
			description="毛节省，减去隐藏输出回流的各种途径"
			actions={<UnitToggle value={unit} onChange={setUnit} />}
			stale={stale}
			footer={
				unit === "usd"
					? "恢复量按携带上下文计价；额外轮次是只做了恢复的请求；Spotlight 成本是独立的计分账单。无论如何都会回来的，是按保底结果总会取回的词元占比计出的剪切恢复 $，加上整体保留结果的恢复 $。"
					: `恢复的词元是恢复调用的完整结果（无精确计数时按字符数 ÷ 4 估算）。无论如何都会回来的，按工具计，是单个保底结果被回取的词元乘以剪切数，不计 plain 截断且完整显示的结果，再加上整体保留结果的恢复词元；当一侧剪切数不足 ${formatInteger(adjusted.minHoldouts)} 个保底结果时，该工具的所有剪切按其合并比率计。`
			}
		>
			<Waterfall steps={steps} format={unit === "usd" ? formatCost : formatCompact} />
			<div className="spot-by-tool">
				<div className="section-label">Net by tool, tokens</div>
				<ToolNetList byTool={gross.byTool} adjusted={adjusted.byTool} />
			</div>
		</Card>
	);
}

/** Tools the net-by-tool list names before folding the rest into `other`. */
const NET_LIST_TOOLS = 3;

/** One row of the net-by-tool list: a tool, or the folded rest summed. */
interface ToolNetRow {
	tool: string;
	totals: SpotlightToolRow;
	excess: number | null;
	title: string | undefined;
}

/**
 * Each tool's gross as a bar, its fetch-back beyond the holdout baseline hatched off the end: what is left solid is the
 * tool's net. The top tools by saving are listed; the rest fold into one `other` row.
 */
function ToolNetList({
	byTool,
	adjusted,
}: {
	byTool: readonly SpotlightToolRow[];
	adjusted: readonly SpotlightAdjustedTool[];
}) {
	const adjustedByTool = new Map(adjusted.map(row => [row.tool, row]));
	// Fewer rows than other cards: the list sits under the waterfall, beside the savings chart it should not outgrow.
	const { listed, rest } = foldTools(byTool, NET_LIST_TOOLS);
	const rows: ToolNetRow[] = listed.map(totals => {
		const row = adjustedByTool.get(totals.tool);
		const excessInterval = row === undefined ? "" : formatInterval(row.excessTokens, formatCompact);
		const baseline = row?.baselinePerCut.value ?? null;
		return {
			tool: totals.tool,
			totals,
			excess: row?.excessTokens.value ?? null,
			title:
				row === undefined
					? undefined
					: [
							`${formatInteger(row.cuts)} 处裁剪回取了 ${formatCompact(row.recoveredTokens)} 词元`,
							baseline === null
								? "No held-out baseline yet"
								: `${formatInteger(row.holdouts)} 个保底结果无论如何都各被回取 ${formatCompact(baseline)}，合并计（一旦每侧剪切都有了足够保底，剪切按 plain 是否截断分开计价）`,
							excessInterval === "" ? "" : `超出基线：${excessInterval}（90%）`,
						]
							.filter(Boolean)
							.join("\n"),
		};
	});
	if (rest.length > 0) {
		const totals: SpotlightToolRow = {
			tool: OTHER_TOOLS,
			results: 0,
			shaped: 0,
			inTokens: 0,
			plainTokens: 0,
			outTokens: 0,
			savedTokens: 0,
			fullSavedTokens: 0,
		};
		let excess: number | null = null;
		for (const row of rest) {
			totals.results += row.results;
			totals.shaped += row.shaped;
			totals.savedTokens += row.savedTokens;
			const own = adjustedByTool.get(row.tool)?.excessTokens.value ?? null;
			if (own !== null) excess = (excess ?? 0) + own;
		}
		rows.push({
			tool: OTHER_TOOLS,
			totals,
			excess,
			title: `${formatInteger(rest.length)} more tools: ${rest.map(row => row.tool).join(", ")}`,
		});
	}
	const top = Math.max(0, ...rows.map(row => row.totals.savedTokens));
	return (
		<ul className="spot-tool-net">
			{rows.map(({ tool, totals, excess, title }) => {
				const net = excess === null ? null : totals.savedTokens - excess;
				const Icon = toolIcon(tool);
				// A tool whose cuts showed more than plain nets below zero: no bar.
				const width = top > 0 ? (Math.max(0, totals.savedTokens) / top) * 100 : 0;
				const excessShare =
					excess !== null && totals.savedTokens > 0 ? Math.min(1, excess / totals.savedTokens) : 0;
				return (
					<li key={tool} className="spot-tool-net-row" title={title}>
						<div className="row spot-tool-net-head">
							<Icon size={13} aria-hidden="true" />
							<span className="cell-primary">{tool}</span>
							<span className="dim num">
								{formatInteger(totals.shaped)} of {formatInteger(totals.results)} shortened
							</span>
							<span
								className="spot-tool-net-value num"
								title={net === null ? "No holdout baseline yet" : undefined}
							>
								{formatSignedCompact(net ?? totals.savedTokens)}
							</span>
						</div>
						<div className="spot-tool-net-track" aria-hidden="true">
							<span className="spot-tool-net-bar" style={{ width: `${width}%` }}>
								<span className="spot-tool-net-excess" style={{ width: `${excessShare * 100}%` }} />
							</span>
						</div>
						<div className="micro spot-tool-net-detail">
							{formatSignedCompact(totals.savedTokens)} gross
							{excess !== null && <> − {formatCompact(excess)} beyond baseline</>}
						</div>
					</li>
				);
			})}
		</ul>
	);
}
