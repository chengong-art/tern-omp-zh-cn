// Step 2: apply zh-CN dictionary onto the bundled dist/cli.js via exact source-span replacement.
// Guards (mirroring the maintainer's apply-global.mjs):
//  - only entries whose English contains a space or newline are applied (single-word entries lack
//    file attribution in a bundle and can colide with identifiers/protocol literals)
//  - skip string literals that are object property names, JSX attributes, import specifiers,
//    element-access keys, or console/debug channels
//  - non-ASCII is emitted as uppercase \uXXXX (matches the shipped zh binary, keeps bytes ASCII)
import fs from "node:fs";
import ts from "typescript";

const cliPath = process.argv[2];
const dictPath = process.argv[3];
const suppPath = process.argv[4] || null;
const reportPath = process.argv[5] || null;

const dict = JSON.parse(fs.readFileSync(dictPath, "utf8"));
const en2zh = new Map();
const conflicts = new Set();
for (const entries of Object.values(dict)) {
  for (const e of entries) {
    if (!e.zh) continue;
    if (en2zh.has(e.en) && en2zh.get(e.en) !== e.zh) conflicts.add(e.en);
    else en2zh.set(e.en, e.zh);
  }
}
for (const c of conflicts) en2zh.delete(c);

const isGlobal = (en) => en.includes(" ") || en.includes("\n");
const globalMap = new Map();
for (const [en, zh] of en2zh) if (isGlobal(en)) globalMap.set(en, zh);

// protocol / machine-string denylist: multi-word but never user-visible prose
const DENY = [
  /^(Bearer|Basic|Digest) /,
  /^[a-z]+\/[a-z0-9.+-]+$/i, // mime types
  /^UTF-8$/i,
];
const denied = (en) => DENY.some((r) => r.test(en));

// line-level supplemental map (help text changed in this release)
let lineMap = new Map();
if (suppPath) {
  const supp = JSON.parse(fs.readFileSync(suppPath, "utf8"));
  lineMap = new Map(Object.entries(supp));
}
function linewise(text) {
  if (!lineMap.size) return null;
  const lines = text.split("\n");
  let hit = 0;
  const out = lines.map((l) => {
    const z = lineMap.get(l);
    if (z) { hit++; return z; }
    return l;
  });
  return hit ? { text: out.join("\n"), hit } : null;
}

const src = fs.readFileSync(cliPath, "utf8");
const sf = ts.createSourceFile(cliPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

const edits = []; // {start,end,text}
const applied = [];
const skipped = [];

function escPlain(zh, quote) {
  let out = "";
  for (const ch of zh) {
    const c = ch.codePointAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === quote) out += "\\" + quote;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (c < 0x20) out += "\\u" + c.toString(16).toUpperCase().padStart(4, "0");
    else if (c > 0x7e) out += "\\u" + c.toString(16).toUpperCase().padStart(4, "0");
    else out += ch;
  }
  return out;
}
function escTpl(zh) {
  let out = "";
  for (const ch of zh) {
    const c = ch.codePointAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === "`") out += "\\`";
    else if (ch === "$") out += "$";
    else if (ch === "\r") out += "\\r";
    else if (c < 0x20 && ch !== "\n") out += "\\u" + c.toString(16).toUpperCase().padStart(4, "0");
    else if (c > 0x7e) out += "\\u" + c.toString(16).toUpperCase().padStart(4, "0");
    else out += ch;
  }
  return out.replace(/\$\{/g, "\\${");
}

function parentIsKey(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isPropertyDeclaration(p) && p.name === node) return true;
  if (ts.isMethodDeclaration(p) && p.name === node) return true;
  if (ts.isElementAccessExpression(p) && p.argumentExpression === node) return true;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return true;
  if (ts.isJsxAttribute(p) && p.name === node) return true;
  if (ts.isCaseClause(p)) return false;
  if (ts.isBindingElement(p) && p.propertyName === node) return true;
  return false;
}

function consider(node, rawStart, rawEnd, cooked, isTemplate, quoteChar) {
  let zh = globalMap.get(cooked);
  if (!zh) {
    const lw = linewise(cooked);
    if (!lw) return;
    zh = lw.text;
    skipped.push(["partial-lines", `lines=${lw.hit}`, cooked.slice(0, 60)]);
  }
  if (denied(cooked)) {
    skipped.push(["denied", cooked]);
    return;
  }
  if (parentIsKey(node)) {
    skipped.push(["key-position", cooked]);
    return;
  }
  const body = isTemplate ? escTpl(zh) : escPlain(zh, quoteChar);
  edits.push({ start: rawStart, end: rawEnd, text: body });
  applied.push(cooked);
}

function visit(node) {
  if (ts.isStringLiteral(node)) {
    const st = node.getStart(sf);
    consider(node, st + 1, node.getEnd() - 1, node.text, false, src[st]);
  } else if (ts.isNoSubstitutionTemplateLiteral(node)) {
    consider(node, node.getStart(sf) + 1, node.getEnd() - 1, node.text, true, "`");
  } else if (ts.isTemplateExpression(node)) {
    const head = node.head;
    consider(head, head.getStart(sf) + 1, head.getEnd() - 2, head.text, true, "`");
    for (const span of node.templateSpans) {
      const lit = span.literal;
      const isTail = ts.isTemplateTail(lit);
      consider(lit, lit.getStart(sf) + 1, lit.getEnd() - (isTail ? 1 : 2), lit.text, true, "`");
    }
  }
  ts.forEachChild(node, visit);
}
visit(sf);

// apply from the end so earlier offsets stay valid
edits.sort((a, b) => b.start - a.start);
let out = src;
for (const e of edits) {
  out = out.slice(0, e.start) + e.text + out.slice(e.end);
}

fs.writeFileSync(cliPath + ".zh.js", out);
const stats = {
  dictUnique: en2zh.size,
  globalCandidates: globalMap.size,
  applied: applied.length,
  skippedKeyPosition: skipped.filter((s) => s[0] === "key-position").length,
  skippedDenied: skipped.filter((s) => s[0] === "denied").length,
  uniqueApplied: new Set(applied).size,
};
console.log(JSON.stringify(stats, null, 1));
if (reportPath) fs.writeFileSync(reportPath, JSON.stringify({ stats, applied, skipped }, null, 1));
