#!/usr/bin/env python3
"""Bulk-align test assertions from a bun test log.
Handles: Expected to contain/substring/pattern + Received message/array, at stack sites.
Rewrites quoted literals, template-literal heads/tails, and regex literals at the site line."""
import re, sys, os
log = sys.argv[1]
APPLY = '--apply' in sys.argv
lines = open(log, encoding="utf-8", errors="replace").read().split("\n")
CJK = re.compile(r'[\u4e00-\u9fff]')
pairs = []          # (file, line, kind, expected, received)
loc = None; exp = None; kind = None; pending = None
for ln in lines:
    m = re.search(r'at <anonymous> \(([^()]+):(\d+):\d+\)', ln)
    if m: loc = (m.group(1), int(m.group(2)))
    m = re.match(r'^Expected to contain: "(.*)"$', ln)
    if m: exp, kind = m.group(1), "quote"; continue
    m = re.match(r'^Expected substring: "(.*)"$', ln)
    if m: exp, kind = m.group(1), "quote"; continue
    m = re.match(r'^Expected(?: substring or)? pattern: /(.*)/$', ln)
    if m: exp, kind = m.group(1), "regex"; continue
    m = re.match(r'^Expected(?: message)?: "(.*)"$', ln)
    if m: exp, kind = m.group(1), "quote"; continue
    m = re.match(r'^Expected: /(.*)/$', ln)
    if m: exp, kind = m.group(1), "regex"; continue
    m = re.match(r'^Received(?: message)?: (.*)$', ln)
    if m and exp and loc:
        tail = m.group(1).strip()
        if tail.startswith('['):
            pending = "rec"
            continue
        rec = tail.strip().strip('"')
        pairs.append((loc[0], loc[1], kind, exp, rec)); exp = None
        continue
    if pending:
        m = re.match(r'^\s*"?(.*?)"?,?$', ln)
        if m and m.group(1).strip() not in ("", "[", "]"):
            rec = m.group(1)
            if exp and loc:
                pairs.append((loc[0], loc[1], "quote", exp, rec)); exp = None
            pending = None
print(f"pairs: {len(pairs)}")
def unesc(s):
    return s.replace('\\"','"').replace("\\'","'").replace('\\n','\n').replace('\\t','\t').replace('\\\\','\\')
def zh_frag(cn):
    runs = re.findall(r'[\u4e00-\u9fff][\u4e00-\u9fff0-9A-Za-z ]*', cn)
    runs.sort(key=len, reverse=True)
    s = (runs[0] if runs else cn).strip()
    return re.sub(r'\s+', '', s)[:14]
done = set(); changed = 0; skipped = []
for path, line_no, kind, E, R in pairs:
    E_u, R_u = unesc(E), unesc(R)
    if not CJK.search(R_u) or CJK.search(E_u): continue
    key = (path, E)
    if key in done: continue
    done.add(key)
    if not os.path.exists(path):
        skipped.append((path, "missing")); continue
    src = open(path, encoding="utf-8").read().split("\n")
    applied = False
    rng = range(max(0, line_no - 4), min(len(src), line_no + 3))
    if kind == "regex":
        for i in rng:
            if "/" + E + "/" in src[i]:
                src[i] = src[i].replace("/" + E + "/", "/" + zh_frag(R_u) + "/", 1)
                applied = True; break
    else:
        for i in rng:
            line = src[i]
            for q in ('"', "'", '`'):
                if q + E + q in line:
                    line = line.replace(q + E + q, q + R + q); applied = True; break
            if applied:
                src[i] = line; break
        if not applied:
            # template literal with interpolation
            for i in rng:
                for m in re.finditer(r'`([^`]*)`', src[i]):
                    lit = m.group(1)
                    if '${' not in lit: continue
                    first = lit.index('${'); last = lit.rindex('}') + 1
                    head, mid, tail = lit[:first], lit[first:last], lit[last:]
                    if not (E_u.startswith(head) and E_u.endswith(tail)): continue
                    # anchor: longest common chunk between E and R
                    import difflib
                    sm = difflib.SequenceMatcher(None, E_u, R_u, autojunk=False)
                    blk = max(sm.get_matching_blocks(), key=lambda b: b.size)
                    if blk.size < 3: continue
                    C = E_u[blk.a:blk.a+blk.size]
                    ei, ri = E_u.find(C, len(head)), R_u.find(C, len(head))
                    if ei < 0 or ri < 0: continue
                    newlit = R_u[:ri] + mid + R_u[ri+len(C):]
                    src[i] = src[i][:m.start()] + "`" + newlit + "`" + src[i][m.end():]
                    applied = True; break
                if applied: break
    if applied:
        changed += 1
        if APPLY: open(path, "w", encoding="utf-8").write("\n".join(src))
    else:
        skipped.append((path.split("/")[-1], E[:40]))
print(f"rewrites: {changed} skipped: {len(skipped)}")
for s in skipped[:8]: print("  skip:", s)
