// Make runtime-loaded assets (dist/*.zst, dist/docs-index.generated.txt) statically importable,
// so `bun build --compile` embeds them into $bunfs.
//
// Why: Bun.build({ files }) cannot intercept a path assembled at runtime
// (readFileSync(resolve(import.meta.dir, "./x.zst"))) — the compiled binary then dies with
// ENOENT /$bunfs/root/x.zst. Only a static `import … with { type: "file" }` is embedded, and the
// runtime `resolve`/`readFileSync` keep working because the import yields an absolute $bunfs path.
//
// Usage: bun patch-assets.mjs <path/to/dist/cli.js>
import fs from "node:fs";
import path from "node:path";

const target = process.argv[2];
if (!target) {
  console.error("usage: bun patch-assets.mjs <dist/cli.js>");
  process.exit(2);
}
let s = fs.readFileSync(target, "utf8");
const MARK = "__OMPASSET";
if (s.includes(MARK)) {
  console.log("already patched: assets");
  process.exit(0);
}

// 1. find every resolve(import.meta.dir, <literal|ident>) whose payload is an asset we ship
const identToLiteral = new Map();
for (const m of s.matchAll(/var ([A-Za-z_$][\w$]*)\s*=\s*"([^"]+\.(?:zst|txt))"/g)) {
  identToLiteral.set(m[1], m[2]);
}

const sites = []; // { start, end, file }
const re = /[A-Za-z_$][\w$]*\.resolve\(\s*import\.meta\.dir\s*,\s*("([^"]+)"|([A-Za-z_$][\w$]*))\s*\)/g;
for (const m of s.matchAll(re)) {
  const file = m[2] ?? identToLiteral.get(m[3]);
  if (!file || !/\.(zst|txt)$/.test(file)) continue;
  sites.push({ start: m.index, end: m.index + m[0].length, file, ident: m[3] });
}
if (!sites.length) throw new Error("no runtime asset loads found — layout changed?");

// 2. one static import per distinct asset, keyed by basename (both ./x.zst and ../../dist/x.zst
//    resolve to the same file shipped next to cli.js)
const byBase = new Map(); // basename -> import ident
const decls = [];
for (const file of new Set(sites.map((x) => x.file))) {
  const base = path.basename(file);
  const ident = `${MARK}${byBase.size}`;
  byBase.set(base, ident);
  decls.push(`import ${ident} from ${JSON.stringify("./" + base)} with { type: "file" };`);
}

// 3. rewrite sites (last first) and drop now-unused literal declarations
sites.sort((a, b) => b.start - a.start);
for (const site of sites) {
  const ident = byBase.get(path.basename(site.file));
  s = s.slice(0, site.start) + ident + s.slice(site.end);
}
for (const [ident, file] of identToLiteral) {
  const base = path.basename(file);
  if (!byBase.has(base)) continue;
  const decl = `var ${ident}="${file}"`;
  if (s.includes(decl)) s = s.replace(decl, `var ${ident}=${byBase.get(base)}`);
}

// 4. insert imports after the "// @bun" marker
const mi = s.indexOf("// @bun");
if (mi < 0) throw new Error("no // @bun marker — not a bun dist bundle?");
const eol = s.indexOf("\n", mi);
s = s.slice(0, eol + 1) + decls.join("\n") + "\n" + s.slice(eol + 1);

fs.writeFileSync(target, s);
console.log(`assets patched: ${sites.length} load sites -> ${byBase.size} imports`);
for (const d of decls) console.log("  " + d);
