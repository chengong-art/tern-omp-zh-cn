#!/usr/bin/env bun
// User-visible extraction: only literals whose CONTEXT reaches a user
// (throw/new Error, logger.warn|error|info, CLI/help renderers), and never code payloads.
// Output: { file: [{en, zh:"", kind, slots?, ctx}] } — same shape apply-v2 consumes.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { writeFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const repo = (process.env.OMP_REPO || process.cwd());
const hasCJK = s => /[一-鿿]/.test(s);
const isNoiseFile = f => ['/bench','.bench.','scripts/','/test','testing/','gallery','examples/','/fixtures','.d.ts'].some(k => f.includes(k));
const isCodey = s => {
  if (/^\s*(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA)\b/i.test(s)) return true;
  if (/^'[^']*'(\s*\|\s*'[^']*')+\s*(\|\s*null)?$/.test(s.trim())) return true;
  if (/^[./@~]/.test(s.trim())) return true;
  if (/^\s*(import|export)\s/.test(s)) return true;
  if (/^[\w-]+(\s+[\w-]+){0,5}$/.test(s.trim()) && !/\s(the|a|an|is|are|was|to|of|for|in|on|with|not|no|you|your|this|that)\s/i.test(s)) return true;
  return false;
};
// code payloads must stay byte-identical: they are executed, not displayed
const isPayload = s => {
  if (/=>|\bfunction\b|\bconst\b\s+\w+\s*=|\breturn\b\s*\(|getComputedStyle|globalThis|document\.|JSON\.(parse|stringify)|new Promise|addEventListener|querySelector/.test(s)) return true;
  if (/^\s*[[{]/.test(s)) return true;
  if (/;\s*$/m.test(s) && s.split('\n').length > 1) return true;
  if (/\\n\\t|\\t+/.test(s)) return true;
  if (s.length > 400) return true;
  return false;
};
// text addressed to the model, not the user — never translate (behavior contract)
const isPromptish = s => /\bYou are\b|\byou must\b|\bDo not\b|\bRespond with\b|\bReturn (?:JSON|only)\b|\bTool call\b|\bUse the [\w .-]+ tool\b|\bYour task\b|\bInstructions:\b/i.test(s);
const wordCount = s => (s.replace(/\$\{[^}]*\}/g, '').match(/[A-Za-z][a-z]+/g) || []).length;
const looksProse = s => /[a-z] [a-z]/i.test(s) && wordCount(s) >= 3;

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

const HELP_FILE = /\/(cli|o2ctl|modes|tui)\//;
const out = {};
let n = 0, dropped = { cjk: 0, payload: 0, prompt: 0, codey: 0, weak: 0 };
const push = (rel, text, kind, slots, ctx) => {
  if (!text || !text.trim()) return;
  if (hasCJK(text)) { dropped.cjk++; return; }
  if (isPayload(text)) { dropped.payload++; return; }
  if (isPromptish(text)) { dropped.prompt++; return; }
  if (isCodey(text) && wordCount(text) < 4) { dropped.codey++; return; }
  const prose = looksProse(text) || (ctx !== 'help' && wordCount(text) >= 2);
  if (!prose) { dropped.weak++; return; }
  if (!out[rel]) out[rel] = [];
  if (out[rel].some(e => e.en === text)) return;
  out[rel].push({ en: text, zh: '', kind, ...(slots ? { slots } : {}), ctx });
  n++;
};

for (const abs of files) {
  const rel = relative(repo, abs).replace(/\\/g, '/');
  if (isNoiseFile(rel)) continue;
  const src = ts.createSourceFile(rel, require('fs').readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const callText = node => { try { return node.expression?.getText?.(src) ?? ''; } catch { return ''; } };
  const visit = node => {
    const ctxOf = n0 => {
      let p = n0.parent, ctx = null, callee = null;
      for (let d = 0; p && d < 5; d++) {
        if (ts.isThrowStatement(p)) { ctx = 'throw'; break; }
        if (ts.isCallExpression(p)) {
          const t = callText(p);
          if (/logger\.(warn|error|info)/.test(t) || /console\.(warn|error)/.test(t)) { ctx = 'warn'; callee = t; break; }
          if (/\.(push|unshift|log)\b/.test(t) && HELP_FILE.test(rel)) { ctx = 'help'; break; }
          break;
        }
        p = p.parent;
      }
      if (!ctx) {
        let p2 = n0.parent;
        for (let d = 0; p2 && d < 4; d++) {
          if (ts.isNewExpression(p2) && /Error|Exception/.test(p2.expression.getText(src))) { ctx = 'error'; break; }
          p2 = p2.parent;
        }
      }
      return ctx;
    };
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const ctx = ctxOf(node);
      if (ctx) push(rel, node.text, 'plain', 0, ctx);
    } else if (ts.isTemplateExpression(node)) {
      if (!(node.parent && ts.isTemplateSpan(node.parent))) {
        const ctx = ctxOf(node);
        if (ctx) {
          const parts = [node.head.text, ...node.templateSpans.map(s => s.literal.text)];
          const joined = parts.join('${}');
          push(rel, joined, 'template', node.templateSpans.length, ctx);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
}
writeFileSync(process.argv[2] || 'v2-user-extract.json', JSON.stringify(out, null, 1));
console.log(`user-visible extraction: entries=${n} files=${Object.keys(out).length} dropped=${JSON.stringify(dropped)}`);
