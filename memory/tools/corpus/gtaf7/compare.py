"""Compare detection output with a gt file: list detected fields that overlap no gt blank (possible omissions or
false positives) and gt blanks no detected field overlaps. usage: python3 -I compare.py <slug> <detdir>"""
import json
import sys

S = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
slug, detdir = sys.argv[1], sys.argv[2]
gt = json.load(open(f'{S}/gt/{slug}.json'))['blanks']
det = json.load(open(f'{detdir}/{slug}.json'))['fields']


def inter(a, b):
    x1 = max(a['x'], b['x']); y1 = max(a['y'], b['y'])
    x2 = min(a['x'] + a['w'], b['x'] + b['w']); y2 = min(a['y'] + a['h'], b['y'] + b['h'])
    return max(0, x2 - x1) * max(0, y2 - y1)


def iou(a, b):
    i = inter(a, b)
    u = a['w'] * a['h'] + b['w'] * b['h'] - i
    return i / u if u else 0


used = set()
matched = 0
for gi, g in enumerate(gt):
    best, bj = 0, None
    for j, d in enumerate(det):
        if d['page'] != g['page']:
            continue
        r = {'x': d['x'], 'y': d['y'], 'w': d['w'], 'h': d['h']}
        v = iou(g['rect'], r)
        if v > best:
            best, bj = v, j
    if bj is not None and best >= 0.2:
        used.add(bj)
        matched += 1
    else:
        r = g['rect']
        print('GT-UNMATCHED p%d #%d %-9s %-40s ctx=%s  %.1f,%.1f %.1fx%.1f best=%.2f' % (
            g['page'], gi + 1, g['kind'], g['caption'][:40], (g['context'] or '')[:25], r['x'], r['y'], r['w'], r['h'], best))
for j, d in enumerate(det):
    if j in used:
        continue
    r = {'x': d['x'], 'y': d['y'], 'w': d['w'], 'h': d['h']}
    ov = max([inter(r, g['rect']) / max(1e-6, r['w'] * r['h']) for g in gt if g['page'] == d['page']] or [0])
    print('DET-EXTRA    p%d %-9s %-40s %.1f,%.1f %.1fx%.1f cover=%.2f' % (d['page'], d['kind'], (d['label'] or '')[:40], d['x'], d['y'], d['w'], d['h'], ov))
print(f'{slug}: gt={len(gt)} det={len(det)} matched={matched}')
