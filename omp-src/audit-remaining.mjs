#!/usr/bin/env bun
// Audit: literals in the zh-CN tree still in English that look user-visible.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = (process.env.OMP_REPO || process.cwd());
const hasCJK = s => /[一-鿿]/.test(s);
// CLI help section titles that carry no lowercase and so slip past word counting.
const CAPS_HEADERS = new Set(['USAGE']);
// user-visible-ish: natural language words (>=2 english words with vowels), no heavy code syntax
const looksProse = s => {
  if (!/[a-zA-Z]/.test(s)) return false;
  if (CAPS_HEADERS.has(s)) return true; // CLI help titles carry no lowercase words
  const words = s.replace(/\$\{[^}]*\}/g, '').match(/[A-Za-z][a-z]+/g) || [];
  if (words.length < 2) return false;
  return true;
};
const isCode = s => {
  if (/^\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b/i.test(s)) return true;
  if (/^'[^']*'(\s*\|\s*'[^']*')+\s*\|?\s*null?$/.test(s.trim())) return true; // enum unions
  if (/^\s*(import|export|const|function|return|typeof)\s/.test(s)) return true;
  if (/^\s*[\w.-]+(\s+[\w.-]+){0,4}\s*$/.test(s) && !/\s(the|a|an|is|are|was|to|of|for|in|on|with|not|no)\s/i.test(s) && s.split(/\s+/).length <= 6) return true; // bare identifier lists
  if (/^[\w/_.-]+\.[\w]+$/.test(s.trim())) return true; // paths
  if (/^\s*[\w.-]+\s*[=:]\s*/.test(s) && !/\s/.test(s.trim().split(/[=:]/)[1] || '')) return true;
  return false;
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

const out = new Map();
for (const path of files) {
  const rel = relative(repo, path);
  if (rel.includes('/test/') || rel.includes('gallery-fixtures')) continue;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  function visit(n) {
    const vals = [];
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) vals.push({ v: n.text, whole: false });
    else if (ts.isTemplateExpression(n)) {
      const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
      vals.push({ v: parts.map(p => p.text).join('${}'), whole: true });
    }
    for (const { v, whole } of vals) {
      if (v.length < 15) continue;
      if (hasCJK(v)) continue;
      if (!looksProse(v)) continue;
      if (isCode(v)) continue;
      // skip template literal PIECES: only whole forms and plain literals, since pieces are not independently translatable
      if (!out.has(v)) out.set(v, rel);
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
}
const arr = [...out.entries()].map(([en, file]) => ({ en, file }));
arr.sort((a, b) => a.file.localeCompare(b.file));
writeFileSync('audit-remaining.json', JSON.stringify(arr, null, 1));
console.log('remaining english user-visible-ish literals:', arr.length);
