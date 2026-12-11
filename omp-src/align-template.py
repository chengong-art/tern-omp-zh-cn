#!/usr/bin/env python3
"""Rewrite test assertions whose expected text is a template literal whose interpolated
value appears verbatim in both the English expectation and the Chinese received text.
Rebuilds the literal as leftZh + <same interpolation> + rightZh."""
import re, sys, os, difflib
APPLY = '--apply' in sys.argv
lines = sys.stdin.read().splitlines()
CJK = re.compile(r'[\u4e00-\u9fff]')
pairs = []
loc = None; exp = None
for ln in lines:
    m = re.search(r'at <anonymous> \(([^()]+):(\d+):\d+\)', ln)
    if m: loc = (m.group(1), int(m.group(2)))
    m = re.match(r'^Expected(?: substring or pattern)?: "(.*)"$', ln)
    if m: exp = m.group(1); continue
    m = re.match(r'^Received(?: message)?: "(.*)"$', ln)
    if m and exp and loc:
        pairs.append((loc[0], loc[1], exp, m.group(1))); exp = None
print(f"pairs: {len(pairs)}")
def unescape(s):
    return s.replace('\\"','"').replace("\\'","'").replace('\\n','\n').replace('\\t','\t').replace('\\\\','\\')
changed = 0; skipped = []
for path, line_no, E, R in pairs:
    E, R = unescape(E), unescape(R)
    if not CJK.search(R) or CJK.search(E): continue
    if not os.path.exists(path): skipped.append((path,'missing')); continue
    sm = difflib.SequenceMatcher(None, E, R, autojunk=False)
    blocks = [b for b in sm.get_matching_blocks() if b.size >= 3]
    if not blocks: skipped.append((path,'no anchor')); continue
    b = max(blocks, key=lambda x: x.size)
    C = E[b.a:b.a+b.size].strip('"\' :')
    leftZ, rightZ = None, None
    src = open(path, encoding="utf-8").read().split("\n")
    done = False
    for i in range(max(0, line_no-4), min(len(src), line_no+3)):
        line = src[i]
        # template literal containing an interpolation
        for m in re.finditer(r'`([^`]*)`', line):
            lit = m.group(1)
            if '${' not in lit: continue
            first = lit.index('${')
            last_stop = lit.rindex('}') + 1
            head, mid, tail = lit[:first], lit[first:last_stop], lit[last_stop:]
            if not head or not tail: continue
            if not (E.startswith(head) and E.endswith(tail)): continue
            # locate the interpolated value inside E, then take its neighbours in R
            ei = E.find(C, len(head)) if C else -1
            if ei < 0: continue
            ri = R.find(C, len(head)) if C else -1
            if ri < 0: continue
            leftZ, rightZ = R[:ri], R[ri+len(C):]
            if True:
                newLit = leftZ + mid + rightZ
                src[i] = line[:m.start()] + '`' + newLit + '`' + line[m.end():]
                done = True; changed += 1
                break
        if done: break
    if not done: skipped.append((path,'no template site'))
    else: open(path, "w", encoding="utf-8").write("\n".join(src))
print(f"rewrites: {changed} skipped: {len(skipped)}")
for s in skipped[:6]: print('  skip:', s)
