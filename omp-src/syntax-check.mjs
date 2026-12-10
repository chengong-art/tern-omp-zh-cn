#!/usr/bin/env bun
// Syntax-parse every ts/tsx file under packages/: catches splice corruption.
import { createRequire } from 'module';
const require2 = createRequire(import.meta.url);
const ts = require2(process.env.TS_LIB || 'typescript');
import { readFileSync } from 'fs';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

const repo = process.argv[2] || process.cwd();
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
let bad = 0, total = 0;
const errors = [];
for (const abs of files) {
  total++;
  const text = readFileSync(abs, 'utf8');
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true,
    abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const diags = sf.parseDiagnostics || [];
  if (diags.length) {
    bad++;
    if (errors.length < 10) {
      const d = diags[0];
      const pos = sf.getLineAndCharacterOfPosition(d.start);
      errors.push(`${abs.replace(repo + '/', '')}:${pos.line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 90)}`);
    }
  }
}
console.log(`syntax-check: ${total} files, ${bad} with parse errors`);
for (const e of errors) console.log(' ', e);
process.exit(bad ? 1 : 0);
