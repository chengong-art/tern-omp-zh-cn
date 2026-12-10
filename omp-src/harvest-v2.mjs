#!/usr/bin/env bun
// v2 harvester: mine correct zh whole-form translations by AST-position alignment.
// For each file present in both trees:
//   en side (pristine upstream): every extractable whole node in source order
//   zh side (fixed build tree):  every node occupying the same ordinal position in the same-shaped AST walk
// Alignment strategy: walk both trees in parallel by node position is impossible (strings changed).
// Instead: align by STRUCTURAL ordinal — collect extractable nodes in order from BOTH trees;
// when counts match, pair by ordinal. When counts differ (manual rewrites merged/split strings),
// fall back to key-shape matching for templates (same slot count) and skip plain mismatches.
// Output: entries {en, zh, kind, slots?, indexed: true} — zh templates rewritten with ${k} indices
// by matching which original expression lands in which zh position is UNKNOWN from zh side alone;
// so we only harvest zh templates whose slot count matches AND re-index by ordinal position
// of occurrence (position i in zh = position i in en) — UNLESS the zh text was reordered,
// which we cannot detect automatically. Entries so harvested are marked trusted only when
// the en/zh slot count matches; reorder correctness must come from human or compile+test verification.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync, writeFileSync, existsSync } from 'fs';

const enRepo = process.argv[2];   // pristine upstream tree
const zhRepo = process.argv[3];   // fixed zh build tree
const extractPath = process.argv[4]; // v2 extraction of the en tree (defines which keys exist)
const dict = JSON.parse(readFileSync(extractPath, 'utf8'));
const hasCJK = s => /[一-鿿]/.test(s);

function collectWholeForms(text, rel) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  function concatText(node) {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isParenthesizedExpression(node)) return concatText(node.expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = concatText(node.left);
      const r = concatText(node.right);
      if (l !== null && r !== null) return l + r;
    }
    return null;
  }
  function visit(n) {
    if (ts.isTemplateExpression(n)) {
      if (!(n.parent && ts.isTemplateSpan(n.parent))) {
        const parts = [n.head, ...n.templateSpans.map(s => s.literal)];
        out.push({
          kind: 'template',
          key: parts.map(p => p.text).join('${}'),
          slots: n.templateSpans.length,
          exprs: n.templateSpans.map(sp => sp.expression.getText(sf).replace(/\s+/g, ' ').trim()),
        });
      }
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      out.push({ kind: 'plain', key: n.text, slots: 0 });
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      if (!(n.parent && ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
        const full = concatText(n);
        if (full !== null) out.push({ kind: 'concat', key: full, slots: 0 });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  return out;
}

let harvested = 0, skipped = 0, filesAligned = 0;
const result = {};
for (const [rel, entries] of Object.entries(dict)) {
  const enPath = `${enRepo}/${rel}`;
  const zhPath = `${zhRepo}/${rel}`;
  if (!existsSync(enPath) || !existsSync(zhPath)) continue;
  const enText = readFileSync(enPath, 'utf8');
  const zhText = readFileSync(zhPath, 'utf8');
  const enForms = collectWholeForms(enText, rel);
  const zhForms = collectWholeForms(zhText, rel);
  filesAligned++;
  // index zh forms by slot-count for templates, and collect zh plains in order
  const zhTemplatesBySlots = new Map();
  const zhPlainQueue = [];
  for (const z of zhForms) {
    if (z.kind === 'template') {
      if (!zhTemplatesBySlots.has(z.slots)) zhTemplatesBySlots.set(z.slots, []);
      zhTemplatesBySlots.get(z.slots).push(z);
    } else {
      zhPlainQueue.push(z);
    }
  }
  // STRICT ordinal pairing only: elementwise same-kind sequence, equal counts.
  // Files where manual fixes merged/split strings are SKIPPED entirely for templates —
  // a wrong pairing is worse than a missing translation (error/format.ts Ollama/OpenCode proof).
  const shapeSeq = xs => xs.map(x => x.kind + ':' + (x.slots ?? 0)).join('|');
  const strictAligned = enForms.length === zhForms.length && shapeSeq(enForms) === shapeSeq(zhForms);
  const outEntries = [];
  for (const e of entries) {
    const enOrd = enForms.findIndex(x => x.key === e.en && x.kind === (e.kind === 'concat' ? 'concat' : e.kind));
    if (enOrd < 0) { skipped++; continue; }
    let z = null;
    if (strictAligned) {
      const cand = zhForms[enOrd];
      if (cand && hasCJK(cand.key)) z = cand;
    } else if (e.kind === 'plain' || e.kind === 'concat') {
      // plain literals are safer: pair only when the zh form at same ordinal is CJK
      // AND the file's plain-count matches (templates may still diverge)
      const enPlains = enForms.filter(x => x.kind !== 'template');
      const zhPlains = zhForms.filter(x => x.kind !== 'template');
      if (enPlains.length === zhPlains.length) {
        const po = enPlains.findIndex(x => x.key === e.en);
        if (po >= 0 && zhPlains[po] && hasCJK(zhPlains[po].key)) z = zhPlains[po];
      }
    }
    if (!z) { skipped++; continue; }
    let zh = z.key;
    let indexed = false;
    if (e.kind === 'template' && (e.slots ?? 0) > 0) {
      const zparts = zh.split('${}');
      if (zparts.length - 1 !== e.slots) { skipped++; continue; }
      // exact slot alignment: the zh template's own expression sources identify which en slot
      // occupies each zh position. en expr list comes from the pristine tree at the same ordinal.
      const enForm = enForms[enOrd];
      const enExprs = enForm?.exprs ?? [];
      const zhExprs = z.exprs ?? [];
      if (enExprs.length !== e.slots || zhExprs.length !== e.slots) { skipped++; continue; }
      const used = new Set();
      const indices = [];
      let ok = true;
      for (const zx of zhExprs) {
        let found = -1;
        for (let j = 0; j < enExprs.length; j++) {
          if (!used.has(j) && enExprs[j] === zx) { found = j; break; }
        }
        if (found < 0) { ok = false; break; }
        used.add(found);
        indices.push(found + 1);
      }
      if (!ok) { skipped++; continue; }
      let rebuilt = zparts[0];
      for (let i = 1; i < zparts.length; i++) rebuilt += '${' + indices[i - 1] + '}' + zparts[i];
      zh = rebuilt;
      indexed = true;
    }
    outEntries.push({ en: e.en, zh, kind: e.kind, ...(e.slots ? { slots: e.slots } : {}), ...(indexed ? { indexed: true } : {}) });
    harvested++;
  }
  if (outEntries.length) result[rel] = outEntries;
}
writeFileSync(process.argv[5] || 'v2-harvested.json', JSON.stringify(result, null, 1));
console.log('harvested:', harvested, 'skipped:', skipped, 'files aligned:', filesAligned,
  'out entries:', Object.values(result).reduce((a, e) => a + e.length, 0));
