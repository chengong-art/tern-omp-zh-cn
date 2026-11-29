// Safety audit: find any translated CJK that landed inside a regex literal, RegExp() call,
// or a protocol-ish position (header keys, comparison operands).
import fs from "node:fs";
import ts from "typescript";

const file = process.argv[2];
const src = fs.readFileSync(file, "utf8");
const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const CJK = /[\u4e00-\u9fff]/;

const findings = { regexLiteral: [], regExpCtor: [], compare: [], splitReplace: [] };

const isCjkStr = (n) =>
  (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && CJK.test(n.text);

function visit(n) {
  if (ts.isRegularExpressionLiteral(n) && CJK.test(n.text)) {
    findings.regexLiteral.push(n.text.slice(0, 120));
  }
  if (ts.isCallExpression(n)) {
    const callee = n.expression.getText(sf);
    if (/^(new\s+)?RegExp$/.test(callee)) {
      for (const a of n.arguments) if (isCjkStr(a)) findings.regExpCtor.push(a.text.slice(0, 120));
    }
    if (/^(\.?split|\.?replace|\.?replaceAll)$/.test(callee)) {
      for (const a of n.arguments.slice(0, 1)) if (isCjkStr(a)) findings.splitReplace.push(a.text.slice(0, 120));
    }
  }
  if (ts.isBinaryExpression(n) && ["===", "!==", "==", "!="].includes(n.operatorToken.getText(sf))) {
    if (isCjkStr(n.left) || isCjkStr(n.right)) {
      const t = (isCjkStr(n.left) ? n.left : n.right).text;
      findings.compare.push(t.slice(0, 120));
    }
  }
  ts.forEachChild(n, visit);
}
visit(sf);

for (const [k, v] of Object.entries(findings)) {
  const uniq = [...new Set(v)];
  console.log(`${k}: ${uniq.length}`);
  for (const s of uniq.slice(0, 8)) console.log("   ", JSON.stringify(s));
}
