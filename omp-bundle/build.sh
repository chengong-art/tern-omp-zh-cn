#!/usr/bin/env bash
# Compile the patched dist bundle into a standalone binary.
#
# Usage: ./build.sh <dist-dir> <outfile>
#   <dist-dir>  contains cli.js.zh.js (from patch-zh.mjs) + the *.zst assets + docs-index.generated.txt
#   <outfile>   e.g. ~/.omp/work/omp-zh-19.3.0/omp-zh-darwin-arm64
#
# The native addon is NOT embedded: the binary looks for pi_natives.darwin-arm64.node in
#   ~/.omp/natives/<ver>/, ~/.local/bin/, $bunfs/native/, and next to the binary.
# Ship it in ~/.omp/natives/<ver>/ (the official on-demand location) and/or beside the binary.
set -euo pipefail

DIST=${1:?usage: build.sh <dist-dir> <outfile>}
OUT=${2:?usage: build.sh <dist-dir> <outfile>}

cd "$DIST"
[ -f cli.js.zh.js ] || { echo "missing cli.js.zh.js (run patch-zh.mjs first)" >&2; exit 1; }
# node_modules may live in the package root above dist/
found=""
d="$PWD"
for _ in 1 2 3; do
  if [ -d "$d/node_modules" ]; then found=1; break; fi
  d=$(dirname "$d")
done
[ -n "$found" ] || { echo "missing node_modules (run bun install --production in the package root)" >&2; exit 1; }

bun build --compile --target=bun-darwin-arm64 --outfile="$OUT" cli.js.zh.js
echo "built: $OUT ($(stat -f%z "$OUT" 2>/dev/null || stat -c%s "$OUT") bytes)"
