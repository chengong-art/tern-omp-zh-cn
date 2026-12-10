/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * The account picker for `/usage reset`: provider accounts with their saved
 * rate-limit resets. A reset is a scarce, irreversible credit, so spending
 * takes two activations: the first turns the selected row into a confirm
 * strip (what the reset covers reads in the subtitle), the second spends it.
 * Moving to another account, ⎋, or the strip's `cancel` drops the pending
 * confirmation; ⎋ with nothing pending (or `close`) cancels the picker.
 */
import { batch, type JSXNode, type KeyEvent, signal } from "@oh-my-pi/pi-tui";
import { formatDuration, sanitizeText } from "@oh-my-pi/pi-utils";
import type { TspPickerAction, TspPickerItem, TspPickerProps, TspSpan } from "@oh-my-pi/pi-wire";
import type { ResetUsageAccount } from "../../../modes/view-model/overlays/reset-usage-selector";
import { formatUsageResetWindow } from "../../../session/usage-display";
import { closeAction, PICKER_KEY, pickerAction } from "./select-sheet";
import { confirmKbd } from "../../keys/hints";
import { matchesSelectCancel, selectKeyId } from "../../../config/keybindings/matchers";
import { bindingGlyph, selectNavGlyphs } from "../../styles/panels/common";

export interface ResetUsageSelectorProps {
	readonly accounts: readonly ResetUsageAccount[];
	onSelect(account: ResetUsageAccount): void;
	onCancel(): void;
	/** The clock expiries are measured against (default `Date.now`). */
	now?(): number;
}

const SUBTITLE = "使用已存重置立即刷新账户的速率限额";
const actions = (): TspPickerAction[] => [
	pickerAction("confirm", "使用重置", confirmKbd(), { primary: true }),
	closeAction(),
];
/** The key hint, in the user's bindings. */
const hintText = (): string =>
	`${selectNavGlyphs()} 选择 · ${bindingGlyph("tui.select.confirm", "enter")} 使用一次重置 · ${bindingGlyph("tui.select.cancel", "escape")} 取消`;

const oneLine = (value: string): string => sanitizeText(value.replace(/[\r\n\t]+/g, " "));

/** The account's picker id: provider, credential and credit. */
export function resetAccountKey(account: ResetUsageAccount): string {
	return `${account.provider}:${account.target.credentialId}:${account.target.creditId ?? ""}`;
}

/** Reset count, usability, expiry and unavailability of an account row, or its error. */
function countLabel(account: ResetUsageAccount, now: number): string {
	if (account.error) return oneLine(account.error);
	let label = `${account.availableCount} saved reset${account.availableCount === 1 ? "" : "s"}`;
	if (account.redeemableCount !== account.availableCount) label += ` · ${account.redeemableCount} 当前可用`;
	const expiry = account.expiresAt ? Date.parse(account.expiresAt) : Number.NaN;
	if (!Number.isNaN(expiry)) label += expiry > now ? ` · 在 ${formatDuration(expiry - now)} 后过期` : " · 已过期";
	if (account.redeemableCount <= 0 && account.unavailableReason) label += ` · ${oneLine(account.unavailableReason)}`;
	return label;
}

/** The picker row of an account: provider mark, identity, its resets as a fact, unusable ones disabled with the reason. */
function pickerItem(account: ResetUsageAccount, now: number): TspPickerItem {
	const redeemable = account.redeemableCount > 0;
	const detail: TspSpan[] = [{ t: `${oneLine(account.providerLabel)} · #${account.target.credentialId}` }];
	const reason = account.error ?? (redeemable ? undefined : (account.unavailableReason ?? "当前没有可用的重置"));
	if (reason) detail.push({ t: ` · ${oneLine(reason)}`, s: account.error ? "error" : "warning" });
	let resets: TspSpan;
	if (account.error) resets = { t: "unavailable", s: "error" };
	else if (!redeemable) resets = { t: `${account.availableCount} saved`, s: "dim" };
	else if (account.redeemableCount === account.availableCount)
		resets = { t: `${account.redeemableCount} 个`, s: "success" };
	else resets = { t: `${account.redeemableCount} of ${account.availableCount} 个`, s: "success" };
	const facts: Record<string, TspSpan[]> = { resets: [resets] };
	const expiry = account.expiresAt ? Date.parse(account.expiresAt) : Number.NaN;
	if (!Number.isNaN(expiry)) {
		facts.expires = [
			expiry > now ? { t: `expires in ${formatDuration(expiry - now)}`, s: "dim" } : { t: "expired", s: "warning" },
		];
	}
	return {
		id: resetAccountKey(account),
		label: oneLine(account.label),
		detail,
		mark: { text: account.providerLabel, seed: account.provider },
		facts,
		...(reason ? { disabled: oneLine(reason) } : {}),
	};
}

/** The terminal row of an account: `[Provider · #id] label (active)  counts`. */
function terminalRow(account: ResetUsageAccount, now: number): TspSpan[] {
	const redeemable = account.redeemableCount > 0;
	const spans: TspSpan[] = [
		{ t: `[${oneLine(account.providerLabel)} · #${account.target.credentialId}] `, s: "muted" },
		// Unusable accounts stay dim even when selected; the selection colors the rest.
		redeemable ? { t: oneLine(account.label) } : { t: oneLine(account.label), s: "dim" },
	];
	if (account.active) spans.push({ t: " (active)", s: "muted" });
	spans.push({ t: "  ", s: "text" });
	spans.push({ t: countLabel(account, now), s: account.error ? "error" : redeemable ? "success" : "dim" });
	return spans;
}

/** What a reset of `account` spends and covers, without key instructions. */
function confirmationNotes(account: ResetUsageAccount): { subject: string; notes: string[] } {
	const subject = account.credit?.title ? `“${account.credit.title}”` : "1 个已存重置";
	const notes: string[] = [];
	if (account.credit?.program === "juniper_tide") {
		notes.push("仅重置 Claude 的 5 小时会话限额；每周限额不变。");
	} else if (account.credit?.clears?.length) {
		notes.push(`覆盖 ${account.credit.clears.map(formatUsageResetWindow).join(", ")}。`);
	}
	if (account.credit?.requiresLimit === false) {
		notes.push("可选提前使用：可在达到所覆盖限额前使用。");
	}
	return { subject, notes };
}

export function ResetUsageSelector(props: ResetUsageSelectorProps): JSXNode {
	const now = props.now?.() ?? Date.now();
	const accounts = props.accounts;
	const byKey = new Map(accounts.map(account => [resetAccountKey(account), account]));
	const keys = accounts.map(resetAccountKey);
	const first = accounts.find(account => account.redeemableCount > 0);
	const selected = signal<string | null>(first ? resetAccountKey(first) : null);
	/** The account awaiting its second activation. */
	const pending = signal<string | null>(null);
	/** Why the last activation could not spend. */
	const status = signal<string | null>(null);
	const items = accounts.map(account => pickerItem(account, now));
	const rows: Record<string, TspSpan[]> = {};
	for (const account of accounts) rows[resetAccountKey(account)] = terminalRow(account, now);

	const moveTo = (key: string): void =>
		batch(() => {
			pending.set(null);
			status.set(null);
			selected.set(key);
		});
	const activate = (): void => {
		const account = byKey.get(selected() ?? "");
		if (!account) return;
		if (account.error) {
			status.set(`无法加载该账户已保存的重置信息：${account.error}`);
			return;
		}
		if (account.redeemableCount <= 0) {
			status.set(
				account.unavailableReason
					? `该账户已保存的重置信息不可用：${account.unavailableReason}`
					: "该账户目前没有可用的已存重置。",
			);
			return;
		}
		const key = resetAccountKey(account);
		if (pending() !== key) {
			batch(() => {
				pending.set(key);
				status.set(null);
			});
			return;
		}
		// Spent: the sheet closes; what it shows meanwhile stays as it was.
		props.onSelect(account);
	};
	const pick = (key: string, spend: boolean): void => {
		if (!byKey.has(key)) return;
		if (selected() !== key) moveTo(key);
		if (spend) activate();
	};
	const step = (delta: number, wrap: boolean): void => {
		if (keys.length === 0) return;
		const at = keys.indexOf(selected() ?? "");
		let next = at + delta;
		if (next < 0 || next >= keys.length)
			next = wrap ? (delta < 0 ? keys.length - 1 : 0) : Math.max(0, Math.min(keys.length - 1, next));
		moveTo(keys[next]!);
	};
	const onKey = (key: KeyEvent): boolean => {
		if (matchesSelectCancel(key)) {
			if (pending() !== null) {
				pending.set(null);
				status.set(null);
			} else props.onCancel();
			return true;
		}
		switch (selectKeyId(key)) {
			// Moving always drops a pending confirmation, even when the selection stays.
			case "up":
				step(-1, true);
				return true;
			case "down":
				step(1, true);
				return true;
			case "pageUp":
				step(-10, false);
				return true;
			case "pageDown":
				step(10, false);
				return true;
			default:
				return false;
		}
	};

	const confirm = (): TspPickerProps["confirm"] => {
		const account = byKey.get(pending() ?? "");
		if (!account) return null;
		const { subject } = confirmationNotes(account);
		return { text: `花费 ${subject} 在 ${oneLine(account.label)}?`, act: "confirm", label: "Spend" };
	};
	const subtitle = (): TspPickerProps["subtitle"] => {
		const message = status();
		if (message) return [{ t: oneLine(message), s: "warning" }];
		const account = byKey.get(pending() ?? "");
		const notes = account ? confirmationNotes(account).notes : [];
		return notes.length > 0 ? oneLine(notes.join(" ")) : SUBTITLE;
	};
	const term = () => {
		const account = byKey.get(pending() ?? "");
		let hint: string | TspSpan[] = hintText();
		if (account) {
			const { subject, notes } = confirmationNotes(account);
			const message = [
				`再次按 ${bindingGlyph("tui.select.confirm", "enter")} 以花费 ${subject} 换取 ${account.label} (${account.providerLabel})。`,
				...notes,
				`${bindingGlyph("tui.select.cancel", "escape")} cancels.`,
			].join(" ");
			hint = [{ t: oneLine(message), s: "warning" }];
		}
		const message = status();
		return {
			title: "使用一个已存的限流重置",
			rows,
			empty: [{ t: "没有已存重置的服务商账号", s: "muted" }],
			hint,
			hintWrap: true,
			notes: message ? ["", [{ t: oneLine(message), s: "warning" }]] : undefined,
		};
	};

	return (
		<col>
			<picker
				key={PICKER_KEY}
				title="限流重置"
				subtitle={subtitle}
				icon="refresh"
				noun="accounts"
				size="md"
				layout="cards"
				preview="none"
				query={null}
				columns={[
					{ id: "expires", priority: 1 },
					{ id: "resets", priority: 2 },
				]}
				items={items}
				current={accounts.filter(account => account.active).map(resetAccountKey)}
				selected={selected}
				empty="没有已存重置的服务商账号"
				actions={actions}
				confirm={confirm}
				term={term}
				onKey={onKey}
				onSelect={key => pick(key, false)}
				onActivate={key => pick(key, true)}
				onAction={act => {
					if (act === "confirm") activate();
					else if (act === "cancel" && pending() !== null) {
						pending.set(null);
						status.set(null);
					} else if (act === "close" || act === "cancel") props.onCancel();
				}}
			/>
		</col>
	);
}
