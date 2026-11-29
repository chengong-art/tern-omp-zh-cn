// Census: what user-facing English in 19.3.0 stays untranslated, and is 19.3.0 at parity with 19.2.1?
import fs from "node:fs";
import ts from "typescript";

const files = {
  old: process.argv[2], // npm 19.2.1 cli.js
  new: process.argv[3], // npm 19.3.0 cli.js
};
const dictPath = process.argv[4];

function literals(file) {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const out = new Map(); // text -> count
  const add = (t) => out.set(t, (out.get(t) || 0) + 1);
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text);
    else if (ts.isTemplateExpression(n)) {
      add(n.head.text);
      for (const s of n.templateSpans) add(s.literal.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const dict = JSON.parse(fs.readFileSync(dictPath, "utf8"));
const en2zh = new Map();
for (const entries of Object.values(dict)) for (const e of entries) if (e.zh) en2zh.set(e.en, e.zh);

const Lold = literals(files.old);
const Lnew = literals(files.new);

const prosey = (t) =>
  t.length >= 12 &&
  /[a-z]/.test(t) &&
  t.includes(" ") &&
  !/^[a-z0-9_.:/@-]+$/i.test(t.trim()) &&
  !/^["'`]+$/.test(t);

const common = [...Lnew.keys()].filter((t) => Lold.has(t));
const isNew = [...Lnew.keys()].filter((t) => !Lold.has(t));
const translatedCommon = common.filter((t) => en2zh.has(t));
const untranslatedCommon = common.filter((t) => !en2zh.has(t) && prosey(t));
const newProse = isNew.filter((t) => prosey(t));
const newTranslatable = newProse.filter((t) => !en2zh.has(t));

console.log(JSON.stringify({
  literalsOld: Lold.size,
  literalsNew: Lnew.size,
  common: common.length,
  newIn19_3_0: isNew.length,
  translatedCommon: translatedCommon.length,
  untranslatedCommonProse: untranslatedCommon.length,
  newProseStrings: newProse.length,
  newProseNotInDict: newTranslatable.length,
}, null, 1));

fs.writeFileSync(new URL("./new-prose.json", import.meta.url), JSON.stringify(newTranslatable, null, 1));
fs.writeFileSync(new URL("./untranslated-common.json", import.meta.url), JSON.stringify(untranslatedCommon, null, 1));
console.log("samples new-prose:");
for (const s of newTranslatable.slice(0, 15)) console.log("  ", JSON.stringify(s.slice(0, 100)));
