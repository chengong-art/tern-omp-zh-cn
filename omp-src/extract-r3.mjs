#!/usr/bin/env bun
// Round-3 extraction: English literals in user-visible semantic positions.
// - object property values of UI-ish keys (description/title/label/message/hint/legend/usage/help/summary/tooltip/text/heading/subtitle/placeholder)
// - throw new Error(...) single literals
// - logger.*/console.* direct literals
// - any literal >= 40 chars with >= 5 words
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = (process.env.OMP_REPO || process.cwd());
const hasCJK = s => /[一-鿿]/.test(s);
const UIKEYS = new Set(['description','title','label','message','hint','legend','usage','help','summary','tooltip','heading','subtitle','placeholder','emptyText','confirm','warning','note','detail']);
const isNoiseFile = f => ['/bench','.bench.','scripts/','/test','testing/','gallery','examples/','/fixtures'].some(k => f.includes(k));

const isCodey = s => {
  if (/^\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b/i.test(s)) return true;
  if (/^'[^']*'(\s*\|\s*'[^']*')+\s*(\|\s*null)?$/.test(s.trim())) return true;
  if (/^[./@]/.test(s.trim())) return true; // import paths
  if (/^\s*(import|export)\s/.test(s)) return true;
  if (/^[\w-]+(\s+[\w-]+){0,5}$/.test(s.trim()) && !/\s(the|a|an|is|are|was|to|of|for|in|on|with|not|no|you|your|this|that)\s/i.test(s)) return true;
  return false;
};
const wordCount = s => (s.replace(/\$\{[^}]*\}/g, '').match(/[A-Za-z][a-z]+/g) || []).length;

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
function add(v, file) {
  if (!v || v.length < 8) return;
  if (hasCJK(v)) return;
  if (isCodey(v)) return;
  if (wordCount(v) < 2) return;
  if (!out.has(v)) out.set(v, file);
}

for (const path of files) {
  const rel = relative(repo, path);
  if (isNoiseFile(rel)) continue;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  function litText(n) {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) return [n.head, ...n.templateSpans.map(s => s.literal)].map(p => p.text).join('${}');
    return null;
  }
  function visit(n) {
    // object property with UI key
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name)) {
      if (UIKEYS.has(n.name.text)) {
        const v = litText(n.initializer);
        if (v) add(v, rel);
      }
    }
    // throw new Error("...") / Error(...)
    if (ts.isNewExpression(n) && n.expression.getText(sf) === 'Error' && n.arguments?.length === 1) {
      const v = litText(n.arguments[0]);
      if (v) add(v, rel);
    }
    // logger.x("...") console.x("...")
    if (ts.isCallExpression(n) && n.arguments.length) {
      const callee = n.expression.getText(sf);
      if (/^(logger|console)\.(error|warn|info|log|debug)$/.test(callee)) {
        const v = litText(n.arguments[0]);
        if (v) add(v, rel);
      }
    }
    // long prose literals anywhere (catch-all)
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (n.text.length >= 40 && wordCount(n.text) >= 5) add(n.text, rel);
    } else if (ts.isTemplateExpression(n)) {
      const v = litText(n);
      if (v && v.length >= 40 && wordCount(v) >= 5) add(v, rel);
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
}
const arr = [...out.entries()].map(([en, file]) => ({ en, file }));
writeFileSync('r3-candidates.json', JSON.stringify(arr, null, 1));
console.log('r3 candidates:', arr.length);
