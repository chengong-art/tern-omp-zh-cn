#!/usr/bin/env bash
# Compile the patched dist bundle into a standalone binary.
#
# Usage: ./build.sh <dist-dir> <outfile> [<entry>]
#   <dist-dir>  contains cli.js.zh.js (from patch-zh.mjs) + the *.zst assets + docs-index.generated.txt
#   <outfile>   e.g. ~/.omp/work/omp-zh-19.3.0/omp-zh-darwin-arm64
#   <entry>     optional; defaults to a cli*.js.entry.js wrapper (patch-runtime-requires.mjs),
#               else cli.js.zh.js
#
# The native addon is NOT embedded: the binary looks for pi_natives.darwin-arm64.node in
#   ~/.omp/natives/<ver>/, ~/.local/bin/, $bunfs/native/, and next to the binary.
# Ship it in ~/.omp/natives/<ver>/ (the official on-demand location) and/or beside the binary.
set -euo pipefail

DIST=${1:?usage: build.sh <dist-dir> <outfile> [<entry>]}
OUT=${2:?usage: build.sh <dist-dir> <outfile> [<entry>]}
ENTRY=${3:-}

cd "$DIST"
if [ -z "$ENTRY" ]; then
  # Prefer the runtime-requires patched bundle (embeds @babel/parser via anchor import),
  # else the plain zh bundle. The bundle itself must stay the entrypoint: a separate
  # wrapper module makes Bun's import.meta.main false and the CLI never runs.
  for cand in cli*.rr.js cli.js.zh.js; do
    if [ -f "$cand" ]; then ENTRY=$cand; break; fi
  done
fi
[ -n "$ENTRY" ] && [ -f "$ENTRY" ] || {
  echo "missing entry: run patch-zh.mjs and patch-runtime-requires.mjs first" >&2; exit 1;
}
# node_modules may live in the package root above dist/
found=""
d="$PWD"
for _ in 1 2 3; do
  if [ -d "$d/node_modules" ]; then found=1; break; fi
  d=$(dirname "$d")
done
[ -n "$found" ] || { echo "missing node_modules (run bun install --production in the package root)" >&2; exit 1; }

echo "entry: $ENTRY"
bun build --compile --target=bun-darwin-arm64 --outfile="$OUT" "$ENTRY"
echo "built: $OUT ($(stat -f%z "$OUT" 2>/dev/null || stat -c%s "$OUT") bytes)"
