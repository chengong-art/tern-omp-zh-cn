import json, re, glob
from collections import defaultdict

has_cjk = lambda s: bool(re.search(r'[一-鿿㐀-䶿]', s))
ph = lambda s: re.findall(r'\$\{[^}]*\}', s)

merged = defaultdict(dict)
stats = dict(total=0, missing=0, identical=0, no_cjk=0, ph_count=0, ph_seq=0, dup_conflict=0, kept=0)
drops = defaultdict(list)

for path in sorted(glob.glob('tr2-results/batch-r2-*.json')):
    n = re.search(r'batch-r2-(\d+)\.json', path).group(1)
    src = {e['id']: e for e in json.load(open(f'tb2/batch-r2-{n}.json'))}
    out = {t['id']: t for t in json.load(open(path))['translations']}
    for i, inp in src.items():
        stats['total'] += 1
        t = out.get(i)
        if t is None or not t.get('zh'):
            stats['missing'] += 1; drops[n].append(('missing', inp['en'][:60])); continue
        zh, en = t['zh'], inp['en']
        if zh == en and not has_cjk(en):
            stats['identical'] += 1; drops[n].append(('identical', en[:60])); continue
        if not has_cjk(zh):
            stats['no_cjk'] += 1; drops[n].append(('no-cjk', en[:60])); continue
        phe, phz = ph(en), ph(zh)
        if len(phe) != len(phz):
            stats['ph_count'] += 1; drops[n].append(('ph-count', en[:60])); continue
        if phe != phz and any(p != '${}' for p in phe):
            stats['ph_seq'] += 1; drops[n].append(('ph-order', en[:60])); continue
        f, e = inp['file'], inp['en']
        if e in merged[f] and merged[f][e] != zh:
            stats['dup_conflict'] += 1; drops[n].append(('dup-conflict', en[:60])); continue
        merged[f][e] = zh
        stats['kept'] += 1

print(json.dumps(stats, indent=1))
for n, ds in sorted(drops.items()):
    print(f'batch-r2-{n} drops: {len(ds)}')
    for why, s in ds[:5]: print('  ', why, s)

out = {f: [{'en': e, 'zh': z} for e, z in entries.items()] for f, entries in sorted(merged.items())}
json.dump(out, open('merge-r2-delta.json', 'w'), ensure_ascii=False, indent=0)
print('merge-r2-delta.json written, files:', len(out), 'entries:', sum(len(v) for v in out.values()))
