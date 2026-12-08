import json, re, glob, unicodedata

def norm(s):
    # fullwidth -> ascii, unify whitespace/quotes
    out = []
    for ch in s:
        o = unicodedata.east_asian_width(ch)
        if o in ('F','W') and unicodedata.category(ch) != 'Lo':
            try:
                c = unicodedata.normalize('NFKC', ch)
                if len(c) == 1 and ord(c) < 128: out.append(c); continue
            except Exception: pass
        out.append(ch)
    return ''.join(out)

hits = []
for path in sorted(glob.glob('tr-results/batch-*.json')):
    n = re.search(r'batch-(\d+)\.json', path).group(1)
    src = {e['id']: e for e in json.load(open(f'tbatches/batch-{n}.json'))}
    for t in json.load(open(path))['translations']:
        inp = src.get(t['id'])
        if not inp: continue
        en, zh = inp['en'], t.get('zh','')
        if not zh: continue
        # corruption: zh differs from en but normalizes to en, and en has NO CJK
        if zh != en and not re.search(r'[一-鿿]', en) and not re.search(r'[一-鿿]', zh):
            if norm(zh) == en or norm(zh).replace(' ', '') == en.replace(' ', ''):
                hits.append((n, t['id'], en[:80], zh[:80], inp['file']))
print('near-identical corruption entries:', len(hits))
for h in hits: print(h[0], '#'+str(h[1]), h[4].split('/')[-1], '|', repr(h[2]), '->', repr(h[3]))
