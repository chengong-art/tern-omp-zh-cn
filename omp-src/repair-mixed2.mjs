#!/usr/bin/env bun
// Repair half-translated templates: parts mixing CJK + ASCII latin.
// Strategy A: drop pure-English noise tails (no placeholder, all-lowercase short words, no content).
// Strategy B: piecewise-realign against whole-form dict entries (main vocab + delta),
//             allowing parts that are CJK-clean to match zh segments with English noise stripped.
import ts from '/Users/cechen/.omp/work/omp-zh-build/i18n-tool/node_modules/typescript/lib/typescript.js';
import { readFileSync, writeFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = process.argv[2] || '/Users/cechen/.omp/work/omp-zh-build/oh-my-pi';
const escTpl = s => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
const PH = /\$\{[^}]*\}/g;
const hasCJK = s => /[一-鿿㐀-䶿]/.test(s);

const wholeMap = new Map();
for (const dictPath of ['tern-omp-zh-cn/omp-src/zh-CN-src.json', 'merge-delta.json']) {
  const dict = JSON.parse(readFileSync('/Users/cechen/.omp/work/omp-zh-build/' + dictPath, 'utf8'));
  for (const entries of Object.values(dict)) {
    for (const e of entries) {
      if (e.zh && e.en.includes('${}')) wholeMap.set(e.en, e.zh);
    }
  }
}
console.log('whole keys:', wholeMap.size);

// noise tail detector: english-only short fragment, lowercase-ish words, no digits/placeholders/quotes-content
const noiseTail = s => {
  if (!s.trim()) return false;
  if (hasCJK(s)) return false;
  // must be short, plain english words only
  if (s.length > 45) return false;
  if (!/^[a-zA-Z ,.()'"\-:;·]+$/.test(s)) return false;
  const words = s.trim().split(/\s+/).length;
  return words <= 5;
};

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git', 'dist', 'build'].includes(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts') && !name.endsWith('.test.ts')) files.push(p);
  }
}
walk(join(repo, 'packages'));

// index zh whole forms by (count of placeholders) for lookup
const byCount = new Map();
for (const [en, zh] of wholeMap) {
  const n = (zh.match(PH) || []).length;
  if (!byCount.has(n)) byCount.set(n, []);
  byCount.get(n).push([en, zh]);
}

let scanned = 0, fixedA = 0, fixedB = 0, unresolved = 0;
const samplesUnresolved = [];
const samplesFixed = [];

for (const path of files) {
  const rel = relative(repo, path);
  if (rel.includes('/test/')) continue;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  function visit(n) {
    if (!ts.isTemplateExpression(n)) { ts.forEachChild(n, visit); return; }
    scanned++;
    const parts = [n.head, ...n.templateSpans.map(s => s.literal)].map(p => p.text);
    const joined = parts.join('');
    if (!hasCJK(joined)) { ts.forEachChild(n, visit); return; }
    // suspect: some part is pure-ASCII latin noise after CJK appears elsewhere
    const suspectIdx = [];
    for (let i = 0; i < parts.length; i++) {
      if (!hasCJK(parts[i]) && noiseTail(parts[i])) suspectIdx.push(i);
    }
    if (!suspectIdx.length) { ts.forEachChild(n, visit); return; }

    // Strategy B first: whole-form realign.
    // Normalize current parts: strip noise tails that are at edges of parts.
    const exprCount = parts.length - 1;
    const cands = byCount.get(exprCount) || [];
    let hit = null;
    for (const [en, zh] of cands) {
      const zsegs = zh.split(PH);
      if (zsegs.length !== parts.length) continue;
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] === zsegs[i]) continue;
        // current part may have english noise appended/prepended to the zh segment
        if (hasCJK(parts[i])) {
          const stripped = parts[i].replace(/[a-zA-Z ,.()'"\-:;·]+$/, '').replace(/^[a-zA-Z ,.()'"\-:;·]+/, '');
          if (stripped === zsegs[i] || stripped.trim() === zsegs[i].trim()) continue;
        }
        // pure noise part whose zh segment is empty-ish
        if (!hasCJK(parts[i]) && noiseTail(parts[i]) && !zsegs[i].trim()) continue;
        ok = false; break;
      }
      if (ok) { hit = { en, zh }; break; }
    }
    if (hit) {
      const zsegs = hit.zh.split(PH);
      const exprSrcs = n.templateSpans.map(s => s.expression.getText(sf));
      let rebuilt = '`';
      for (let i = 0; i < zsegs.length; i++) {
        rebuilt += escTpl(zsegs[i]);
        if (i < exprSrcs.length) rebuilt += '${' + exprSrcs[i] + '}';
      }
      rebuilt += '`';
      edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt });
      fixedB++;
      if (samplesFixed.length < 6) samplesFixed.push('B: ' + rel + ' :: ' + JSON.stringify(parts.join('${}').slice(0, 70)));
    } else if (suspectIdx.length === 1 && suspectIdx[0] === parts.length - 1) {
      // Strategy A: single pure-English noise TAIL (last part), drop it.
      // keep everything else verbatim.
      const exprSrcs = n.templateSpans.map(s => s.expression.getText(sf));
      let rebuilt = '`';
      for (let i = 0; i < parts.length; i++) {
        const seg = i === parts.length - 1 ? '' : parts[i];
        rebuilt += escTpl(seg);
        if (i < exprSrcs.length) rebuilt += '${' + exprSrcs[i] + '}';
      }
      rebuilt += '`';
      edits.push({ start: n.getStart(sf), end: n.getEnd(), rebuilt });
      fixedA++;
      if (samplesFixed.length < 6) samplesFixed.push('A: ' + rel + ' :: ' + JSON.stringify(parts.join('${}').slice(0, 70)));
    } else {
      unresolved++;
      if (samplesUnresolved.length < 12) samplesUnresolved.push(rel + ' :: ' + JSON.stringify(parts.join('${}').slice(0, 95)));
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  edits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const clean = []; let lastEnd = -1;
  for (const e of edits) if (e.start >= lastEnd) { clean.push(e); lastEnd = e.end; }
  clean.sort((a, b) => b.start - a.start);
  let applied = 0;
  for (const e of clean) {
    text = text.slice(0, e.start) + e.rebuilt + text.slice(e.end);
    applied++;
  }
  if (applied) writeFileSync(path, text);
}
console.log(`scanned=${scanned} fixedA(drop-tail)=${fixedA} fixedB(realign)=${fixedB} unresolved=${unresolved}`);
for (const s of samplesFixed) console.log('FIXED', s);
for (const s of samplesUnresolved) console.log('UNRES', s);
