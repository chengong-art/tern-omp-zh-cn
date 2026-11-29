// Emit the exact literal texts that render as English prose in --help, for manual translation.
import fs from "node:fs";
import ts from "typescript";

const cliPath = process.argv[2];
const helpPath = process.argv[3];
const dictPath = process.argv[4];
const outPath = process.argv[5];

const dict = JSON.parse(fs.readFileSync(dictPath, "utf8"));
const en2zh = new Map();
for (const entries of Object.values(dict)) for (const e of entries) if (e.zh) en2zh.set(e.en, e.zh);

const help = fs.readFileSync(helpPath, "utf8");
const src = fs.readFileSync(cliPath, "utf8");
const sf = ts.createSourceFile(cliPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

const CJK = /[\u4e00-\u9fff]/;
const found = new Map(); // text -> kind

function considerText(text, kind) {
  if (!text || text.length < 8) return;
  if (CJK.test(text)) return;
  if (en2zh.has(text)) return;
  const words = text.match(/[A-Za-z][A-Za-z'’-]+/g) || [];
  if (words.length < 3) return;
  if (text.includes("${")) return;
  // must be rendered in help
  const probe = text.trim();
  if (!probe) return;
  if (!help.includes(probe)) {
    // try first line only (blocks get interleaved with interpolations)
    const first = probe.split("\n").find((l) => l.trim().length > 8);
    if (!first || !help.includes(first.trim())) return;
  }
  found.set(text, kind);
}

function visit(n) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) considerText(n.text, "str");
  else if (ts.isTemplateExpression(n)) {
    considerText(n.head.text, "chunk");
    for (const s of n.templateSpans) considerText(s.literal.text, "chunk");
  }
  ts.forEachChild(n, visit);
}
visit(sf);

// group multi-line chunks into per-line entries so each line can be translated independently
const entries = [];
for (const [text, kind] of found) {
  const lines = text.split("\n");
  if (lines.length <= 1) entries.push({ kind, en: text });
  else for (const line of lines) {
    if (!line.trim()) continue;
    if (en2zh.has(line)) continue;
    if (CJK.test(line)) continue;
    if ((line.match(/[A-Za-z][A-Za-z'’-]+/g) || []).length < 2) continue;
    entries.push({ kind: kind + "-line", en: line });
  }
}
entries.sort((a, b) => a.en.localeCompare(b.en));
fs.writeFileSync(outPath, JSON.stringify(entries, null, 1));
console.log("candidates:", entries.length);
