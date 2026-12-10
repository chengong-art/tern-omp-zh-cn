import { ScanSearch } from "lucide-react";
import { useState } from "react";
import { getSpotlightDashboardStats } from "../api";
import { useQuery } from "../data/query";
import { rangeMeta } from "../data/range";
import { Compounding } from "../spotlight/Compounding";
import { Coverage } from "../spotlight/Coverage";
import { Economics } from "../spotlight/Economics";
import { FetchBack, FetchBackGaps } from "../spotlight/FetchBack";
import { SpotlightHero } from "../spotlight/Hero";
import { Overhead } from "../spotlight/Overhead";
import { Ranking } from "../spotlight/Ranking";
import { ResultsFeed } from "../spotlight/ResultsFeed";
import { SavingsOverTime, WhereSavingsWent } from "../spotlight/Savings";
import { ShareTrend } from "../spotlight/ShareTrend";
import { Steps } from "../spotlight/Steps";
import { TimeCost } from "../spotlight/TimeCost";
import type { SpotlightAgentScope, TimeRange } from "../types";
import { Card, ChartSkeleton, PageHeader, QueryView, Segmented } from "../ui";
import "../spotlight/spotlight.css";

export interface SpotlightRouteProps {
	active: boolean;
	range: TimeRange;
}

const AGENT_OPTIONS = [
	{ value: "all", label: "All", title: "每个实验会话，含子代理和 advisor" },
	{ value: "main", label: "Main", title: "你驱动的会话：仅主代理" },
	{ value: "subagent", label: "Subagents", title: "task 工具派生的会话" },
] as const;

/** Prose for the scope in empty states ("main-agent "). */
const AGENT_SCOPE_PROSE: Record<SpotlightAgentScope, string> = { all: "", main: "main-agent ", subagent: "subagent " };

/** The page reads as four questions, in order; each heading opens the cards that answer one. */
function SectionHeading({ id, title, children }: { id: string; title: string; children: string }) {
	return (
		<header className="spot-section rise" id={id}>
			<h2 className="spot-section-title">{title}</h2>
			<p className="spot-section-copy">{children}</p>
		</header>
	);
}

export function SpotlightRoute({ active, range }: SpotlightRouteProps) {
	// Every experiment session shapes, subagents included; scoping keeps their very different workloads apart.
	const [agent, setAgent] = useState<SpotlightAgentScope>("all");
	const stats = useQuery(
		["spotlight", range, agent],
		({ signal }) => getSpotlightDashboardStats(range, agent, signal),
		{ enabled: active },
	);
	const meta = rangeMeta(range);
	const experimentStart = stats.data?.experimentStart ?? null;

	return (
		<div className="page spot-page">
			<PageHeader
				title="Spotlight"
				description={`What shaping tool output saved in ${meta.windowLabel} 内 shaping 工具输出相对 pi 未 shaping 时本应展示的内容节省了多少，已扣除代理因截断而重新抓取的部分。`}
				actions={<Segmented aria-label="Sessions" options={AGENT_OPTIONS} value={agent} onChange={setAgent} />}
			/>

			<QueryView
				query={stats}
				skeleton={<ChartSkeleton height={220} />}
				isEmpty={data => data.sessions === 0 && data.recent.length === 0}
				empty={
					<Card>
						<div className="spot-empty">
							<span className="spot-empty-icon" aria-hidden="true">
								<ScanSearch size={20} />
							</span>
							<h2 className="spot-empty-title">
								{experimentStart === null
									? "Spotlight 实验尚未运行"
									: `No ${AGENT_SCOPE_PROSE[agent]}实验会话不存在于 ${meta.windowLabel}`}
							</h2>
							<p className="spot-empty-hint">
								{experimentStart === null ? (
									<>
										Turn it on with <code>spotlight.experiment.enabled</code> in your settings or{" "}
										<code>PI_SPOTLIGHT_EXPERIMENT=1</code>. Every session then shapes tool output, a random
										share of results is held out unshaped as the counterfactual, and this page tracks what the
										cuts save as you work.
									</>
								) : agent === "all" ? (
									"试试更长的范围，或开启实验后起一个会话。"
								) : (
									"试试更长的范围，或切到所有会话。"
								)}
							</p>
						</div>
					</Card>
				}
			>
				{data => (
					<>
						<SpotlightHero stats={data} windowLabel={meta.windowLabel} stale={stats.stale} />

						<SectionHeading id="spot-saved" title="What it saved">
							Where the saving came from, what fetch-backs took back, and what later requests no longer carry.
						</SectionHeading>
						<div className="grid grid-main-side">
							<SavingsOverTime stats={data} range={range} stale={stats.stale} />
							<WhereSavingsWent stats={data} stale={stats.stale} />
						</div>
						<Compounding stats={data} active={active} stale={stats.stale} />
						<ShareTrend stats={data} range={range} stale={stats.stale} />

						<SectionHeading id="spot-cost" title="What it cost">
							Agent time, Spotlight's latency and failures, and whether shaped sessions got worse.
						</SectionHeading>
						<TimeCost stats={data} stale={stats.stale} />
						<Overhead stats={data} stale={stats.stale} />

						<SectionHeading id="spot-work" title="Spotlight 在起作用吗？">
							Whether its heat finds the lines the agent needs, and whether its cuts come back less than cuts
							made without it.
						</SectionHeading>
						<Ranking stats={data} stale={stats.stale} />
						<FetchBack stats={data} stale={stats.stale} />
						<FetchBackGaps stats={data} stale={stats.stale} />

						<SectionHeading id="spot-tune" title="调优方向">
							Which steps, sizes and tools pay, and which tools Spotlight doesn't shape yet.
						</SectionHeading>
						<Steps stats={data} stale={stats.stale} />
						<Economics stats={data} stale={stats.stale} />
						<Coverage stats={data} stale={stats.stale} />
						<ResultsFeed rows={data.recent} stale={stats.stale} />
					</>
				)}
			</QueryView>
		</div>
	);
}
