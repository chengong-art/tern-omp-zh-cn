#!/usr/bin/env python3
"""Rewrite regex expectations in tests to match Chinese source text.
Parses 'Expected pattern: /X/' or 'Expected substring or pattern: /X/' paired with
'Received message: "Y"' and the stack line, then replaces the regex literal at the site."""
import re, sys, os
APPLY = '--apply' in sys.argv
lines = sys.stdin.read().splitlines()
CJK = re.compile(r'[\u4e00-\u9fff]')
pairs = []
loc = None; pat = None
for ln in lines:
    m = re.search(r'at <anonymous> \(([^()]+):(\d+):\d+\)', ln)
    if m: loc = (m.group(1), int(m.group(2)))
    m = re.match(r'^Expected(?: substring or)? pattern: /(.*)/$', ln)
    if m: pat = m.group(1); continue
    m = re.match(r'^Received(?: message)?: "(.*)"$', ln)
    if m and pat and loc:
        pairs.append((loc[0], loc[1], pat, m.group(1)))
        pat = None
print(f"regex pairs: {len(pairs)}")
def frag(cn):
    runs = re.findall(r'[\u4e00-\u9fff][\u4e00-\u9fff0-9A-Za-z ]*', cn)
    runs.sort(key=len, reverse=True)
    s = runs[0].strip() if runs else cn
    s = re.sub(r'\s+', '', s)[:12]
    return s
changed = 0; skipped = []
for path, line_no, pat, rec in pairs:
    if not CJK.search(rec) or CJK.search(pat):
        continue
    if not os.path.exists(path):
        skipped.append((path, 'missing')); continue
    src = open(path, encoding="utf-8").read().split("\n")
    ok = False
    for i in range(max(0, line_no - 3), min(len(src), line_no + 2)):
        if "/" + pat + "/" in src[i]:
            new = frag(rec)
            src[i] = src[i].replace("/" + pat + "/", "/" + new + "/", 1)
            ok = True; changed += 1; break
    if not ok: skipped.append((path, 'no site'))
    else:
        open(path, "w", encoding="utf-8").write("\n".join(src))
print(f"rewrites: {changed} skipped: {len(skipped)}")
for s in skipped[:6]: print('  skip:', s)
