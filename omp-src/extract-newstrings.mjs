#!/usr/bin/env bun
// AST-extract string literals in 19.4.9 prod files that have NO dict entry anywhere.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = process.argv[2];
const dict = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const known = new Set();
for (const entries of Object.values(dict)) for (const e of entries) known.add(e.en);

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (['node_modules','.git','dist','build','.omp','test','tests'].includes(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts') && !name.endsWith('.test.ts')) files.push(p);
  }
}
walk(join(repo, 'packages'));

const out = [];
for (const path of files) {
  const rel = relative(repo, path);
  if (rel.includes('/test/')) continue;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  function visit(n) {
    const vals = [];
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) vals.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
      vals.push(parts.map(p => p.text).join('${}'));
      for (const p of parts) vals.push(p.text);
    }
    for (const v of vals) {
      if (!known.has(v) && v.length > 12 && (v.includes(' ') || v.includes('\n'))) {
        out.push({ file: rel, en: v });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
}
// dedupe by (en) keeping first file
const seen = new Map();
for (const r of out) if (!seen.has(r.en)) seen.set(r.en, r);
console.log('new uncovered user-facing-ish strings:', seen.size);
writeFileSync('newstrings.json', JSON.stringify([...seen.values()], null, 1));
