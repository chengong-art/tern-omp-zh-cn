import json, re, glob, sys
from collections import defaultdict

has_cjk = lambda s: bool(re.search(r'[一-鿿㐀-䶿]', s))
ph = lambda s: re.findall(r'\$\{[^}]*\}', s)

merged = defaultdict(dict)  # file -> {en: zh}
stats = dict(total=0, zh_missing=0, no_cjk=0, identical=0, ph_count=0, ph_seq=0, dup_conflict=0, kept=0)
drops = defaultdict(list)
warns = []

for path in sorted(glob.glob('tr-results/batch-*.json')):
    n = re.search(r'batch-(\d+)\.json', path).group(1)
    src = {e['id']: e for e in json.load(open(f'tbatches/batch-{n}.json'))}
    out = {t['id']: t for t in json.load(open(path))['translations']}
    for i, inp in src.items():
        stats['total'] += 1
        t = out.get(i)
        if t is None or not t.get('zh'):
            stats['zh_missing'] += 1; drops[n].append(('missing', inp['en'][:60])); continue
        zh, en = t['zh'], inp['en']
        if zh == en and not has_cjk(en):
            stats['identical'] += 1; drops[n].append(('identical', en[:60])); continue
        if not has_cjk(zh) and has_cjk(en) is False and zh.strip() == en.strip():
            stats['no_cjk'] += 1; drops[n].append(('no-cjk-echo', en[:60])); continue
        if not has_cjk(zh):
            stats['no_cjk'] += 1; drops[n].append(('no-cjk', en[:60]+' -> '+zh[:40])); continue
        phe, phz = ph(en), ph(zh)
        if len(phe) != len(phz):
            stats['ph_count'] += 1; drops[n].append(('ph-count', en[:60])); continue
        # placeholder literal order must match where names exist
        if phe != phz and any(p != '${}' for p in phe):
            stats['ph_seq'] += 1; drops[n].append(('ph-order', en[:60])); continue
        # leading/trailing whitespace shape
        for tag, a, b in (('lead', en[:1].isspace(), zh[:1].isspace()), ('trail', en[-1:].isspace(), zh[-1:].isspace())):
            if a != b:
                warns.append(f'{n}#{i} ws-{tag}: {en[:50]!r} -> {zh[:50]!r}')
        f, e = inp['file'], inp['en']
        if e in merged[f] and merged[f][e] != zh:
            stats['dup_conflict'] += 1; drops[n].append(('dup-conflict', en[:60])); continue
        merged[f][e] = zh
        stats['kept'] += 1

print(json.dumps(stats, indent=1))
print('files:', len(merged))
for n, ds in sorted(drops.items()):
    print(f'batch-{n} drops: {len(ds)}')
    for why, s in ds[:8]: print('  ', why, s)
print('ws warns:', len(warns))
for w in warns[:10]: print('  ', w)

out = {f: [{'en': e, 'zh': z} for e, z in entries.items()] for f, entries in sorted(merged.items())}
json.dump(out, open('merge-delta.json','w'), ensure_ascii=False, indent=0)
print('merge-delta.json written, files:', len(out))
