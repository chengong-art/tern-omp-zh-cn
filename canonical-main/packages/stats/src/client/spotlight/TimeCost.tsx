import { Legend } from "../charts";
import { formatElapsed, formatInteger } from "../data/formatters";
import type { SpotlightDashboardStats } from "../types";
import { Card } from "../ui";
import { formatShare } from "./meta";

const LEGEND = [
	{ key: "fetch", label: "Fetch-back turns", color: "var(--spot-turns)" },
	{ key: "shape", label: "Shaping", color: "var(--spot-cost)" },
];

/** Share of the experiment's agent time spent on requests that only fetched cut output back, and on shaping. */
export function TimeCost({ stats, stale }: { stats: SpotlightDashboardStats; stale: boolean }) {
	const row = stats.timeCost;
	const fetchShare = row.agentMs > 0 ? row.fetchBackMs / row.agentMs : 0;
	const shapeShare = row.agentMs > 0 ? row.shapeMs / row.agentMs : 0;
	// Shares are a few percent: scale the bars to the total (with headroom) so they stay readable.
	const top = fetchShare + shapeShare;
	const scale = top > 0 ? top * 1.15 : 1;
	const fetchWidth = (fetchShare / scale) * 100;
	const shapeWidth = (shapeShare / scale) * 100;

	return (
		<Card
			index={3}
			title="Time cost"
			description="实验会话模型时间中花在只取回被裁输出的请求上的占比，加上工具调用花在 shaping 的时间"
			actions={<Legend items={LEGEND} />}
			stale={stale}
			footer={`模型时间是实验会话请求的时长之和。取回轮次指其每个工具调用都取回了被裁隐藏输出的请求；shaping 是工具调用花在 shaping 的墙钟时间（含 Spotlight 的请求，也含 hold-out 结果）。柱到模型时间的 ${formatShare(scale)}。`}
		>
			{row.agentMs === 0 ? (
				<div className="empty">No experiment requests in this range.</div>
			) : (
				<ul className="spot-time">
					<li className="spot-time-row">
						<span className="spot-time-label">Shaped sessions</span>
						<span className="spot-time-track" aria-hidden="true">
							<span
								className="spot-time-fill"
								style={{ width: `${fetchWidth}%`, background: "var(--spot-turns)" }}
							/>
							<span
								className="spot-time-fill"
								style={{ width: `${shapeWidth}%`, background: "var(--spot-cost)" }}
							/>
						</span>
						<span className="spot-time-share num">{formatShare(top)}</span>
						<span className="spot-time-detail">
							<span className="num">{formatElapsed(row.fetchBackMs)}</span> in{" "}
							<span className="num">{formatInteger(row.fetchBackTurns)}</span>{" "}
							{row.fetchBackTurns === 1 ? "turn" : "turns"} ·{" "}
							<span className="num">{formatElapsed(row.shapeMs)}</span> shaping
							<span className="dim">
								{" "}
								of <span className="num">{formatElapsed(row.agentMs)}</span>
							</span>
						</span>
					</li>
				</ul>
			)}
		</Card>
	);
}
