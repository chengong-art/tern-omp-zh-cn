#!/usr/bin/env bun
// Whole-template replacement: for dict keys that are synthesized whole forms
// (template parts joined by '${}'), replace the entire template expression,
// splicing the ORIGINAL expression sources into the zh segments positionally.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';

const dictPath = process.argv[2];
const repo = process.argv[3] || (process.env.OMP_REPO || process.cwd());
const dict = JSON.parse(readFileSync(dictPath, 'utf8'));

const escTpl = s => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
const PH = /\$\{[^}]*\}/g;

let totalApplied = 0, totalMissed = 0;
for (const [rel, entries] of Object.entries(dict)) {
  // only whole-form keys (2+ placeholders); 1-placeholder keys are covered by parts in apply-delta
  const map = new Map();
  for (const e of entries) {
    if (!e.zh) continue;
    if (e.en.includes('${}')) map.set(e.en, e.zh);
  }
  if (!map.size) continue;
  const path = `${repo}/${rel}`;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  function visit(n) {
    if (ts.isTemplateExpression(n)) {
      const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
      const key = parts.map(p => p.text).join('${}');
      if (map.has(key)) {
        const zh = map.get(key);
        const exprs = ts.isTemplateExpression(n)
          ? [n.head, ...n.templateSpans].length && [...(n.templateSpans.map(s => s.expression))]
          : [];
        // original expression sources in order
        const exprSrcs = n.templateSpans.map(s => s.expression.getText(sf));
        const zparts = zh.split(PH);
        const zphs = zh.match(PH) || [];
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
    ts.forEachChild(n, visit);
  }
  visit(sf);
  // non-overlapping greedy, outermost-first (earlier start wins)
  edits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const clean = []; let lastEnd = -1;
  for (const e of edits) if (e.start >= lastEnd) { clean.push(e); lastEnd = e.end; }
  clean.sort((a, b) => b.start - a.start);
  let applied = 0;
  const missed = [];
  for (const e of clean) {
    text = text.slice(0, e.start) + e.rebuilt + text.slice(e.end);
    applied++;
  }
  if (applied) {
    writeFileSync(path, text);
    totalApplied += applied;
  }
  if (applied < map.size) {
    // count keys not represented (approximate: key absent from original text post-edit)
    totalMissed += map.size - applied;
  }
  if (applied || map.size) console.log(`${rel}: whole applied=${applied}/${map.size}`);
}
console.log('TOTAL whole-form applied =', totalApplied);
