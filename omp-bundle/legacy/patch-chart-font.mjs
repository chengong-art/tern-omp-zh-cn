// Point chart/figure text at a CJK-capable family first.
//
// usvg/resvg (pi-natives' `rasterizeSvg`) picks one family for the whole text
// run and only then falls back per glyph. With a Latin-only stack the run is
// laid out in e.g. Arial and every CJK glyph comes from fontdb's fallback list,
// which on macOS hands back a *heavy* CJK face: at the 11-13 px the charts use,
// the strokes smear into what looks like doubled text. Naming a CJK family
// first makes the run itself CJK, so the regular weight is used and the labels
// stay sharp.
//
// usage: bun patch-chart-font.mjs <cli.js> [--check]

import { readFileSync, writeFileSync } from "node:fs";

/** Regular-weight CJK families (the first installed one wins), then Latin. */
const STACK = [
	"'PingFang SC'",
	"'Hiragino Sans'",
	"'Noto Sans CJK SC'",
	"'Source Han Sans SC'",
	"'Microsoft YaHei'",
	"'WenQuanYi Micro Hei'",
	"Geist",
	"-apple-system",
	"system-ui",
	"Inter",
	"Roboto",
	"'Helvetica Neue'",
	"Arial",
	"'Noto Sans'",
	"'DejaVu Sans'",
	"'Segoe UI'",
	"sans-serif",
].join(", ");

const OLD_STACK =
	"Geist, -apple-system, system-ui, 'SF Pro Text', Inter, 'Segoe UI', Roboto, 'Noto Sans', 'DejaVu Sans', Arial, 'Helvetica Neue', sans-serif";

const escaped = STACK.replaceAll("'", "\\'");

/** The chart SVG's font stack is bound to a minified identifier that drifts per
 *  release (jNu in 19.3.x, $gp in 19.4.2). Match whichever identifier assigns
 *  OLD_STACK so the patch keeps applying; return [] when already patched. */
function chartStackEdits(src) {
	const m = src.match(new RegExp(`([A-Za-z_$][\\w$]*)="${OLD_STACK}"`));
	if (!m) return [];
	const ident = m[1];
	return [[`${ident}="${OLD_STACK}"`, `${ident}="${escaped}"`, `chart svg font stack (${ident})`]];
}

const FIGURE_EDITS = [
	[
		`font-family="sans-serif"`,
		`font-family="${escaped}"`,
		"figure svg default font (prepareSvg)",
	],
];

const path = process.argv[2];
const check = process.argv.includes("--check");
if (!path) {
	console.error("usage: patch-chart-font.mjs <cli.js> [--check]");
	process.exit(2);
}
let src = readFileSync(path, "utf8");
let changed = 0;
for (const [from, to, label] of [...chartStackEdits(src), ...FIGURE_EDITS]) {
	const hits = src.split(from).length - 1;
	if (hits === 0) {
		console.log(`skip  ${label}: already patched or literal changed`);
		continue;
	}
	console.log(`patch ${label}: ${hits} site${hits === 1 ? "" : "s"}`);
	src = src.replaceAll(from, to);
	changed += hits;
}
if (check) {
	console.log(changed === 0 ? "ok: chart fonts already point at CJK" : `not patched: ${changed} site(s)`);
	process.exit(changed === 0 ? 0 : 1);
}
if (changed > 0) writeFileSync(path, src);
console.log(`done: ${changed} replacement${changed === 1 ? "" : "s"}`);
