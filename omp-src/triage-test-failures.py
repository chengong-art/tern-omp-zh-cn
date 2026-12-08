#!/usr/bin/env python3
"""Classify bun-test failures after a zh-CN localization pass.

A: test pins an English display string, source now emits Chinese  -> update the test
B: test pins Chinese, source emits English (protocol/structural)  -> keep source English, update the test to English
C: other (behavioral / logic)                                     -> investigate
Usage: bun test ... 2>&1 | ./triage-test-failures.py
"""
import re, sys, collections

def cjk(s): return bool(re.search(r'[\u4e00-\u9fff]', s))
def ascii_words(s): return len(re.findall(r'\b[A-Za-z][A-Za-z\'-]{1,}\b', s)) >= 3

text = sys.stdin.read()
lines = text.splitlines()
buckets = collections.Counter()
per_file = collections.Counter()
examples = collections.defaultdict(list)
cur_file = '?'
exp = rec = None
for i, ln in enumerate(lines):
    m = re.match(r'^(\S+\.tsx?):$', ln.strip())
    if m: cur_file = m.group(1); continue
    m = re.search(r'(?:Expected to contain|Expected substring|Expected):\s*"(.+)"\s*$', ln)
    if m: exp = m.group(1); continue
    m = re.search(r'^Received(?: message)?:\s*"?(.+?)"?$', ln)
    if m: rec = m.group(1); continue
    if ln.startswith('(fail)'):
        name = ln[6:].strip()
        if exp and rec and exp != rec:
            if cjk(rec) and not cjk(exp) and ascii_words(exp):
                k = 'A: update test to Chinese'
            elif cjk(exp) and not cjk(rec):
                k = 'B: source should be English, update test to English'
            else:
                k = 'C: other'
        else:
            k = 'C: other'
        buckets[k] += 1; per_file[cur_file] += 1
        if len(examples[k]) < 5: examples[k].append((name[:80], (exp or '')[:70], (rec or '')[:70]))
        exp = rec = None
print('== buckets ==')
for k, v in buckets.most_common(): print(f'{v:6d}  {k}')
print('\n== top files ==')
for f, v in per_file.most_common(12): print(f'{v:6d}  {f}')
print('\n== examples ==')
for k, exs in examples.items():
    print(f'-- {k}')
    for name, e, r in exs: print(f'   {name}\n     expected: {e}\n     received: {r}')
