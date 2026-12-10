#!/usr/bin/env bun
// v2 extraction: whole-literal-only, corruption-proof by construction.
// Entry kinds:
//   plain    — a complete string literal or no-substitution template literal
//   template — a complete template expression, key = parts joined by '${}', slots indexed at apply time
//   concat   — a complete adjacent string concatenation ("a" + "b"), key = concatenated full text
// NEVER emits template-part fragments: translating a part without its siblings is the v1 corruption source.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = (process.env.OMP_REPO || process.cwd());
const hasCJK = s => /[一-鿿]/.test(s);
const isNoiseFile = f => ['/bench','.bench.','scripts/','/test','testing/','gallery','examples/','/fixtures'].some(k => f.includes(k));

const isCodey = s => {
  if (/^\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b/i.test(s)) return true;
  if (/^'[^']*'(\s*\|\s*'[^']*')+\s*(\|\s*null)?$/.test(s.trim())) return true;
  if (/^[./@]/.test(s.trim())) return true;
  if (/^\s*(import|export)\s/.test(s)) return true;
  if (/^[\w-]+(\s+[\w-]+){0,5}$/.test(s.trim()) && !/\s(the|a|an|is|are|was|to|of|for|in|on|with|not|no|you|your|this|that)\s/i.test(s)) return true;
  return false;
};
const wordCount = s => (s.replace(/\$\{[^}]*\}/g, '').match(/[A-Za-z][a-z]+/g) || []).length;
const looksProse = s => /[a-z] [a-z]/i.test(s) && wordCount(s) >= 3;
// CLI help section titles that carry no lowercase and so slip past looksProse.
// Add a new one here when a renderer gains a header; shape-based rules over-capture code tokens.
const CAPS_HEADERS = new Set(['USAGE']);

// collect the full text of a concatenation chain consisting solely of string literals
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
function isConcatChain(node) {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
}

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git', 'dist', 'build'].includes(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) files.push(p);
  }
}
walk(join(repo, 'packages'));

const out = {};
let stats = { plain: 0, template: 0, concat: 0 };
for (const abs of files) {
  const rel = relative(repo, abs).replace(/\\/g, '/');
  if (isNoiseFile(rel)) continue;
  const text = readFileSync(abs, 'utf8');
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const entries = new Map();
  const concatCovered = new Set(); // literals inside a concat chain: not standalone entries

  // pass 1: mark concat-chain members
  function markConcats(n) {
    if (isConcatChain(n)) {
      const full = concatText(n, sf);
      if (full !== null && full.length >= 24 && looksProse(full) && !hasCJK(full) && !isCodey(full)) {
        // only treat as concat entry when the parent is not itself part of a bigger concat
        if (!(n.parent && isConcatChain(n.parent))) {
          entries.set(full, { en: full, zh: '', kind: 'concat' });
          stats.concat++;
          n.forEachChild(function mark(c) {
            if (ts.isStringLiteral(c)) concatCovered.add(c.getStart(sf));
            c.forEachChild(mark);
          });
        }
      }
    }
    ts.forEachChild(n, markConcats);
  }
  markConcats(sf);

  function visit(n) {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))) {
      if (!concatCovered.has(n.getStart(sf))) {
        const t = n.text;
        // throw/error-constructor context: even short strings are user-visible error text and
        // classifier pairing depends on them — no length/prose threshold.
        let throwCtx = false;
        let p = n.parent;
        for (let d = 0; p && d < 4; d++) {
          if (ts.isNewExpression(p) && /Error|Exception/.test(p.expression.getText(sf))) { throwCtx = true; break; }
          p = p.parent;
        }
        // throw context bypasses the identifier-shaped isCodey heuristic: "Anthropic compaction
        // aborted" is three lowercase words (identifier-shaped) yet user-visible error prose.
        // All-caps short headers ("USAGE") fail looksProse (no lowercase) yet are user-visible
        // CLI help titles. Shape rules over-capture (POST/GET/SIGKILL/ENOENT), so: allowlist.
        const isCapsHeader = CAPS_HEADERS.has(t);
        const pass = throwCtx
          ? (t.length >= 6 && /[A-Za-z]{3} [a-z]/.test(t) && !hasCJK(t) && !/^\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b/i.test(t) && !/^[./@]/.test(t.trim()))
          : (t.length >= 8 && looksProse(t) && !hasCJK(t) && !isCodey(t)) || (isCapsHeader && !hasCJK(t));
        if (pass) {
          if (!entries.has(t)) { entries.set(t, { en: t, zh: '', kind: 'plain' }); stats.plain++; }
        }
      }
    } else if (ts.isTemplateExpression(n)) {
      // outermost templates only: nested templates are re-spliced by the outer rebuild
      if (!(n.parent && ts.isTemplateSpan(n.parent))) {
        const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
        const key = parts.map(p => p.text).join('${}');
        if (key.replaceAll('${}', '').length >= 8 && looksProse(key) && !hasCJK(key) && !isCodey(key)) {
          if (!entries.has(key)) {
            entries.set(key, { en: key, zh: '', kind: 'template', slots: n.templateSpans.length });
            stats.template++;
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  if (entries.size) out[rel] = [...entries.values()];
}

writeFileSync(process.argv[2] || 'v2-extract.json', JSON.stringify(out, null, 1));
console.log('v2 extraction:', JSON.stringify(stats), 'files:', Object.keys(out).length,
  'entries:', Object.values(out).reduce((a, e) => a + e.length, 0));
