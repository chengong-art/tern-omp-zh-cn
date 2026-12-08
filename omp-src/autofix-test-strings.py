#!/usr/bin/env python3
"""Rewrite test assertions that still expect English text the source now emits in Chinese.

Parses `bun test` output. Prefers the assertion's stack-trace line so the edit is precise;
falls back to a file-wide unique literal. Skips anything ambiguous and reports it.

Usage: cd <pkg> && bun test ./test 2>&1 | python3 ../../autofix-test-strings.py [--apply]
"""
import re, sys, os, collections

APPLY = '--apply' in sys.argv
lines = sys.stdin.read().splitlines()

pairs = []           # (file, line, expected, received)
cur_file, cur_line = None, None
exp = rec = None
CJK = re.compile(r'[\u4e00-\u9fff]')
for ln in lines:
    m = re.search(r'\(\s*(\S*/test/[\w./-]+\.tsx?):(\d+):\d+\s*\)', ln)
    if m:
        cur_file, cur_line = m.group(1), int(m.group(2)); continue
    m = re.match(r'^(\S*/test/[\w./-]+\.tsx?):$', ln.strip())
    if m: cur_file = m.group(1); cur_line = None; continue
    m = re.search(r'(?:Expected to contain|Expected substring|Expected):\s*"(.+?)"\s*$', ln)
    if m: exp = m.group(1); continue
    m = re.search(r'^Received(?: message)?:\s*"?(.+?)"?$', ln)
    if m: rec = m.group(1); continue
    if ln.startswith('(fail)') and cur_file and exp and rec:
        if CJK.search(rec) and not CJK.search(exp) and len(exp.strip()) > 3:
            pairs.append((cur_file, cur_line, exp, rec))
        exp = rec = None

print(f'candidate rewrites: {len(pairs)}')
skipped = collections.Counter(); done = set()
seen_pairs = set()
for path, line_no, expected, received in pairs:
    if not os.path.exists(path): skipped['missing file'] += 1; continue
    key = (path, expected)
    if key in seen_pairs: continue
    seen_pairs.add(key)
    src = open(path, encoding='utf-8').read()
    src_lines = src.splitlines(keepends=True)
    variants = [f'"{expected}"', f"'{expected}'", f'`{expected}`']

    def esc(q):
        return q + received.replace('\\', '\\\\').replace(q, '\\' + q) + q

    target_idx, target_var = None, None
    if line_no and 1 <= line_no <= len(src_lines):
        ln = src_lines[line_no - 1]
        for v in variants:
            if v in ln: target_idx, target_var = line_no - 1, v; break
    if target_idx is not None:
        src_lines[target_idx] = src_lines[target_idx].replace(target_var, esc(target_var[0]), 1)
    else:
        hits = [(v, src.count(v)) for v in variants if src.count(v)]
        if len(hits) != 1 or hits[0][1] != 1:
            skipped[f'ambiguous({sum(n for _, n in hits)})'] += 1; continue
        v = hits[0][0]
        src = src.replace(v, esc(v[0]), 1)
        src_lines = src.splitlines(keepends=True)
    new = ''.join(src_lines)
    if APPLY:
        open(path, 'w', encoding='utf-8').write(new); done.add(path)
    else:
        print(f'  would fix {os.path.basename(path)}:{line_no}: {expected[:46]!r} -> {received[:46]!r}')
print('files rewritten:', len(done), 'skipped:', dict(skipped))
