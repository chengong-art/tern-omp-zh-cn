import { CornerDownRight, Scissors } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import {
	formatCompact,
	formatCost,
	formatDurationMs,
	formatElapsed,
	formatInteger,
	formatRelativeTime,
	formatTimestamp,
} from "../data/formatters";
import type { SpotlightRecoveryKind, SpotlightResultRow } from "../types";
import { Badge, Card, type Column, Drawer, KeyValues, Table } from "../ui";
import { KindBadge } from "./chips";
import { formatSignedCompact, RECOVERY_KIND, RECOVERY_KINDS, toolIcon } from "./meta";

function rowKey(row: SpotlightResultRow): string {
	return `${row.sessionFile}\u0000${row.toolCallId}`;
}

function NetCell({ value }: { value: number }) {
	return (
		<span className={value < 0 ? "条语气不佳" : value > 0 ? "条语气正常" : "num"}>
			{formatSignedCompact(value)}
		</span>
	);
}

/** Plain → out with a bar of what survived the cut (would have, when held out). */
function ShrinkCell({ row }: { row: SpotlightResultRow }) {
	const { plainTokens, outTokens } = row;
	const kept = plainTokens > 0 ? Math.min(1, outTokens / plainTokens) : 1;
	return (
		<div
			className="spot-shrink"
			data-holdout={row.holdout}
			title={`plain 会显示 ${formatInteger(plainTokens)} 词元，裁剪后 ${row.holdout ? "会显示" : "showed"} ${formatInteger(outTokens)}（shaping 读取 ${formatInteger(row.inTokens)}）`}
		>
			<span className="num">
				{formatCompact(plainTokens)}
				<span className="dim"> → </span>
				{formatCompact(outTokens)}
			</span>
			<span className="spot-shrink-bar" aria-hidden="true">
				<span className="spot-shrink-kept" style={{ width: `${kept * 100}%` }} />
			</span>
		</div>
	);
}

function kindCounts(row: SpotlightResultRow): [SpotlightRecoveryKind, number][] {
	const counts = new Map<SpotlightRecoveryKind, number>();
	for (const r of row.recoveries) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
	return RECOVERY_KINDS.flatMap(kind => {
		const count = counts.get(kind);
		return count ? [[kind, count]] : [];
	});
}

const COLUMNS: Column<SpotlightResultRow>[] = [
	{
		key: "target",
		header: "Result",
		width: "40%",
		sort: row => row.timestamp,
		render: row => {
			const Icon = toolIcon(row.tool);
			return (
				<div className="spot-result">
					<span className="spot-tool" title={row.tool}>
						<Icon size={14} aria-hidden="true" />
						<span className="sr-only">{row.tool}</span>
					</span>
					<div className="stack spot-result-text">
						<span className="spot-target truncate" title={row.target}>
							{row.target}
						</span>
						<span className="row spot-result-meta">
							{row.holdout && <HoldoutBadge />}
							{row.scoreFree && <ScoreFreeBadge />}
							<span className="dim" title={formatTimestamp(row.timestamp)}>
								{formatRelativeTime(row.timestamp)}
							</span>
						</span>
					</div>
				</div>
			);
		},
	},
	{
		key: "shrink",
		header: "Plain → 输出",
		align: "right",
		sort: row => (row.plainTokens > 0 ? row.outTokens / row.plainTokens : 1),
		title: "pi 未 shape 本会显示的（plain）与裁剪后显示的；柱是存活比例",
		render: row => <ShrinkCell row={row} />,
	},
	{
		key: "saved",
		header: "Saved",
		align: "right",
		sort: row => row.savedTokens,
		render: row =>
			row.holdout ? (
				<span className="spot-would-save" title="Hold-out：裁剪本会节省的">
					<span className="dim">would save </span>
					<span className="num">{formatSignedCompact(row.savedTokens)}</span>
				</span>
			) : (
				<span className="num">{formatSignedCompact(row.savedTokens)}</span>
			),
	},
	{
		key: "hidden",
		header: "Hidden lines",
		align: "right",
		sort: row => row.hiddenLines,
		render: row =>
			row.hiddenLines > 0 ? (
				<span className="num">{formatInteger(row.hiddenLines)}</span>
			) : (
				<span className="dim">–</span>
			),
	},
	{
		key: "recoveries",
		header: "Fetched back",
		sort: row => row.recoveries.length,
		render: row => {
			const counts = kindCounts(row);
			return counts.length === 0 ? (
				<span className="dim" title="Nothing fetched back">
					–
				</span>
			) : (
				<span className="row spot-kinds">
					{counts.map(([kind, count]) => (
						<KindBadge key={kind} kind={kind} count={count} />
					))}
				</span>
			);
		},
	},
	{
		key: "net",
		header: "Net",
		align: "right",
		sort: row => row.netTokens,
		title: "节省词元减去取回隐藏输出的调用词元",
		render: row =>
			row.holdout ? (
				<span className="dim" title="Hold-out：模型看到了完整结果，所以没省">
					–
				</span>
			) : (
				<NetCell value={row.netTokens} />
			),
	},
];

function HoldoutBadge() {
	return (
		<span title="随机 hold-out：模型看到了原始未缩短的结果">
			<Badge>held out</Badge>
		</span>
	);
}

function ScoreFreeBadge() {
	return (
		<span title="随机硬币跳过了 Spotlight：无评分回退规则做了这次裁剪">
			<Badge>score-free</Badge>
		</span>
	);
}

/** The 60 newest shortened results; a row opens its recovery timeline. */
export function ResultsFeed({ rows, stale }: { rows: readonly SpotlightResultRow[]; stale: boolean }) {
	const [selected, setSelected] = useState<string | null>(null);
	const close = useCallback(() => setSelected(null), []);
	const current = useMemo(() => rows.find(row => rowKey(row) === selected) ?? null, [rows, selected]);

	return (
		<>
			<Card
				index={6}
				title="最近结果"
				description="最新的缩短与 hold-out 工具结果及代理取回的内容"
				flush
				stale={stale}
				footer="已省 = plain 本会显示的减去裁剪后显示的（hold-out 用本应裁剪，不省）；取回词元是取回调用的结果（无精确计数时按字符 ÷ 4）。"
			>
				<Table
					rows={rows}
					rowKey={rowKey}
					columns={COLUMNS}
					onRowClick={row => setSelected(rowKey(row))}
					selectedKey={selected}
					limit={15}
					empty={<div className="empty">No shortened or held-out results in this range.</div>}
				/>
			</Card>
			<RecoveryDrawer row={current} onClose={close} />
		</>
	);
}

function RecoveryDrawer({ row, onClose }: { row: SpotlightResultRow | null; onClose: () => void }) {
	if (row === null) return null;
	const Icon = toolIcon(row.tool);
	const recovered = row.savedTokens - row.netTokens;
	return (
		<Drawer
			open
			onClose={onClose}
			width={600}
			title={
				<span className="spot-drawer-title" title={row.target}>
					{row.target}
				</span>
			}
			subtitle={
				<span className="row spot-drawer-subtitle">
					<Icon size={13} aria-hidden="true" />
					{row.tool}
					{row.holdout && <HoldoutBadge />}
					{row.scoreFree && <ScoreFreeBadge />}
					<span>{formatTimestamp(row.timestamp)}</span>
				</span>
			}
		>
			<div className="spot-drawer-summary">
				<div>
					<div className="spot-eyebrow">{row.holdout ? "Would save" : "Saved"}</div>
					<div className="spot-drawer-figure num">{formatSignedCompact(row.savedTokens)}</div>
				</div>
				<div>
					<div className="spot-eyebrow">Fetched back</div>
					<div className={recovered > 0 ? "spot-drawer-figure num tone-warn" : "spot-drawer-figure num"}>
						{formatCompact(recovered)}
					</div>
				</div>
				<div>
					<div className="spot-eyebrow">Net</div>
					{row.holdout ? (
						<div className="spot-drawer-figure dim" title="Hold-out：模型看到了完整结果">
							–
						</div>
					) : (
						<div
							className={
								row.netTokens < 0 ? "spot-drawer-figure num tone-bad" : "spot-drawer-figure num tone-ok"
							}
						>
							{formatSignedCompact(row.netTokens)}
						</div>
					)}
				</div>
			</div>

			<KeyValues
				items={[
					{ key: "plain", label: "Plain 会显示", value: formatInteger(row.plainTokens) },
					{ key: "out", label: "Tokens out", value: formatInteger(row.outTokens) },
					{ key: "in", label: "Full output read", value: formatInteger(row.inTokens) },
					{
						key: "hidden",
						label: row.holdout ? "Lines it would hide" : "Hidden lines",
						value: formatInteger(row.hiddenLines),
					},
					{ key: "steps", label: "Steps", value: row.steps.length > 0 ? row.steps.join(" → ") : "–" },
					{ key: "cost", label: "Spotlight 开销", value: formatCost(row.spotlightUsd) },
					{ key: "ms", label: "Shaping time", value: formatDurationMs(row.shapeMs) },
				]}
			/>

			<div>
				<div className="section-label">Call</div>
				<pre className="code-block spot-drawer-call">{row.target}</pre>
			</div>

			<div>
				<div className="section-label">Recovery timeline</div>
				<ol className="spot-timeline">
					<li className="spot-timeline-item" data-kind={row.holdout ? "holdout" : "cut"}>
						<span className="spot-timeline-node" aria-hidden="true">
							<Scissors size={12} />
						</span>
						<div className="spot-timeline-body">
							<div className="row spot-timeline-head">
								<span className="cell-primary">
									{row.holdout ? "Hold-out：模型看到了原始内容" : "Shortened"}
								</span>
								<span className="dim num">
									{row.holdout && "本应为 "}
									{formatCompact(row.plainTokens)} → {formatCompact(row.outTokens)} tokens
									{row.hiddenLines > 0 && `, ${formatInteger(row.hiddenLines)} 行`}
								</span>
							</div>
						</div>
					</li>
					{row.recoveries.map(r => (
						<li
							key={r.toolCallId}
							className="spot-timeline-item"
							data-kind={r.kind}
							style={{ "--kind": RECOVERY_KIND[r.kind].color }}
						>
							<span className="spot-timeline-node" aria-hidden="true">
								<CornerDownRight size={12} />
							</span>
							<div className="spot-timeline-body">
								<div className="row spot-timeline-head">
									<KindBadge kind={r.kind} />
									{r.turn && <Badge tone="warn">extra turn</Badge>}
									<span className="spot-timeline-spacer" />
									<span className="num tone-warn">+{formatCompact(r.tokens)}</span>
								</div>
								<code className="spot-timeline-target" title={r.target}>
									<span className="dim">{r.tool} </span>
									{r.target}
								</code>
								<div className="micro">
									{r.after === 0
										? "下一次调用"
										: `${formatInteger(r.after)} ${r.after === 1 ? "call" : "calls"} 后`}
									{` · ${formatElapsed(Math.max(0, r.timestamp - row.timestamp))} after the cut`}
								</div>
							</div>
						</li>
					))}
					<li className="spot-timeline-item" data-kind="net">
						<span className="spot-timeline-node" aria-hidden="true" />
						<div className="spot-timeline-body">
							<div className="row spot-timeline-head">
								<span className="cell-primary">
									{row.holdout
										? row.recoveries.length === 0
											? "Nothing fetched back"
											: "尽管看到了全部仍取回更多"
										: row.recoveries.length === 0
											? "无取回：完整节省成立"
											: "Net"}
								</span>
								<span className="spot-timeline-spacer" />
								{row.holdout ? <span className="dim">saves nothing</span> : <NetCell value={row.netTokens} />}
							</div>
						</div>
					</li>
				</ol>
			</div>
		</Drawer>
	);
}
