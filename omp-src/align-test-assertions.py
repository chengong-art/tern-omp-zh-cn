#!/usr/bin/env python3
"""Rewrite English message literals that appear on assertion lines of test files to the
translated text the source now emits. Line-scoped so fixtures/inputs are untouched."""
import json, os, re, sys

dict_path, root = sys.argv[1], sys.argv[2]
dry = "--dry" in sys.argv
pairs = {}
for f, entries in json.load(open(dict_path)).items():
    for e in entries:
        if len(e["en"]) >= 8:
            pairs.setdefault(e["en"], e["zh"])

ASSERT = re.compile(r'\b(expect|toContain|StringContaining|toMatchObject|toMatch|toThrow|toEqual|toBe|startsWith|endsWith|includes|captureLogs|message|errorMessage)\b')
changed = files = 0
for dp, dn, fn in os.walk(root):
    if "node_modules" in dp: continue
    for name in fn:
        if not (name.endswith(".ts") or name.endswith(".tsx")): continue
        p = os.path.join(dp, name)
        if "/test" not in p: continue
        src = open(p, encoding="utf-8").read()
        lines = src.split("\n")
        hit = False
        for i, line in enumerate(lines):
            if not ASSERT.search(line): continue
            for en, zh in pairs.items():
                for q in ('"', "'", '`'):
                    if q + en + q in line:
                        lines[i] = line = line.replace(q + en + q, q + zh + q)
                        hit = True
        if hit:
            files += 1
            changed += sum(1 for a, b in zip(src.split("\n"), lines) if a != b)
            if not dry:
                open(p, "w", encoding="utf-8").write("\n".join(lines))
print(f"assertion lines rewritten: {changed} in {files} files{' (dry)' if dry else ''}")
