#!/usr/bin/env bun
// v2 application: whole-form replacement only.
//   plain    — replaces a complete string literal (quote style preserved, zh re-escaped)
//   template — rebuilds the entire template expression; zh placeholders ${1}..${n} are INDEXED:
//              the zh text may reorder slots freely; each ${k} splices the k-th original expression source.
//              Legacy positional zh (bare '${}') is accepted when slots are in original order.
//   concat   — replaces a whole adjacent-concatenation chain with ONE zh plain literal
// NEVER touches template parts individually. A key that doesn't match a whole node is skipped (never partial).
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';

const dictPath = process.argv[2];
const repo = process.argv[3] || (process.env.OMP_REPO || process.cwd());
const dict = JSON.parse(readFileSync(dictPath, 'utf8'));
const escTpl = s => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
const escPlain = (zh, q) => {
  let s = zh.replace(/\\/g, '\\\\');
  s = q === "'" ? s.replace(/'/g, "\\'") : s.replace(/"/g, '\\"');
  return s.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
};
const IDX = /\$\{(\d+)\}/g;

function concatText(node, sf) {
  if (ts.isStringLiteral(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return concatText(node.expression, sf);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = concatText(node.left, sf);
    const r = concatText(node.right, sf);
    if (l !== null && r !== null) return l + r;
  }
  return null;
}

let totalApplied = 0, totalMissed = 0;
const missLog = [];
for (const [rel, entries] of Object.entries(dict)) {
  const map = new Map();
  for (const e of entries) if (e.zh) map.set(e.en, e);
  if (!map.size) continue;
  const path = `${repo}/${rel}`;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  function visit(n) {
    if (ts.isTemplateExpression(n)) {
      if (!(n.parent && ts.isTemplateSpan(n.parent))) {
        const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
        const key = parts.map(p => p.text).join('${}');
        const e = map.get(key);
        if (e) {
          const exprSrcs = n.templateSpans.map(s => s.expression.getText(sf));
          const zh = e.zh;
          const idxSlots = [...zh.matchAll(IDX)].map(m => Number(m[1]));
          if (idxSlots.length > 0) {
            // indexed form: escape literal segments FIRST, then splice exprs unescaped
            const maxIdx = Math.max(...idxSlots);
            if (maxIdx <= exprSrcs.length) {
              // manual segmenting: String.split with a capturing regex leaks the captured digits
              const slots = [];
              const segs = [];
              let cursor = 0;
              for (const m of zh.matchAll(IDX)) {
                segs.push(zh.slice(cursor, m.index));
                slots.push(Number(m[1]));
                cursor = m.index + m[0].length;
              }
              segs.push(zh.slice(cursor));
              let rebuilt = '`' + escTpl(segs[0]);
              for (let i = 0; i < slots.length; i++) {
                rebuilt += '${' + exprSrcs[slots[i] - 1] + '}' + escTpl(segs[i + 1]);
              }
              rebuilt += '`';
              edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt });
            }
          } else {
            // positional legacy form: slots must be in original order
            const zparts = zh.split(/\$\{[^}]*\}/g);
            const zphs = zh.match(/\$\{[^}]*\}/g) || [];
            if (zphs.length === exprSrcs.length) {
              let rebuilt = '`';
              for (let i = 0; i < zparts.length; i++) {
                rebuilt += escTpl(zparts[i]);
                if (i < exprSrcs.length) rebuilt += '${' + exprSrcs[i] + '}';
              }
              rebuilt += '`';
              edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt });
            }
          }
        }
      }
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const e = map.get(n.text);
      if (e && e.kind !== 'concat') {
        const raw = text.slice(n.getStart(sf), n.getEnd());
        const q = raw[0];
        if (q === '`') {
          edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt: '`' + escTpl(e.zh) + '`' });
        } else {
          edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt: q + escPlain(e.zh, q) + q });
        }
      }
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      if (!(n.parent && ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
        const full = concatText(n, sf);
        if (full !== null) {
          const e = map.get(full);
          if (e) {
            edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt: '"' + escPlain(e.zh, '"') + '"' });
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  // overlap resolution: outermost-first
  edits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const clean = []; let lastEnd = -1;
  for (const e of edits) if (e.start >= lastEnd) { clean.push(e); lastEnd = e.end; }
  clean.sort((a, b) => b.start - a.start);
  let applied = 0;
  for (const e of clean) {
    text = text.slice(0, e.start) + e.rebuilt + text.slice(e.end);
    applied++;
  }
  if (applied) { writeFileSync(path, text); totalApplied += applied; }
  const missed = map.size - applied;
  if (missed > 0) { totalMissed += missed; missLog.push(`${rel}: ${missed} missed`); }
  if (applied || map.size) console.log(`${rel}: applied=${applied}/${map.size}`);
}
console.log('TOTAL v2 applied =', totalApplied, 'missed =', totalMissed);
if (missLog.length) console.log('missed files:', missLog.length);
