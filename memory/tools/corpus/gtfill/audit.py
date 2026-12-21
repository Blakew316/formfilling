"""Mechanical checks of a fillable form's widget ground truth (no judgement): for each blank, the raw widget's flags
(hidden, NoView, not printed), whether another blank sits on the same spot, stacked line widgets, tiny or huge rects,
and widgets with a default value. usage: python3 -I audit.py [slug ...]   (default: every fillable gt file)
"""
import glob
import json
import os
import sys
from collections import Counter

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'


def iou(a, b):
    ix = max(0.0, min(a['x'] + a['w'], b['x'] + b['w']) - max(a['x'], b['x']))
    iy = max(0.0, min(a['y'] + a['h'], b['y'] + b['h']) - max(a['y'], b['y']))
    inter = ix * iy
    u = a['w'] * a['h'] + b['w'] * b['h'] - inter
    return inter / u if u > 0 else 0.0


def inside(a, b):
    """share of a's area inside b"""
    ix = max(0.0, min(a['x'] + a['w'], b['x'] + b['w']) - max(a['x'], b['x']))
    iy = max(0.0, min(a['y'] + a['h'], b['y'] + b['h']) - max(a['y'], b['y']))
    return ix * iy / max(1e-6, a['w'] * a['h'])


def main():
    slugs = sys.argv[1:] or sorted(os.path.basename(p)[:-5] for p in glob.glob(f'{ROOT}/gt/*.json')
                                   if json.load(open(p)).get('family') == 'fillable')
    for slug in slugs:
        gt = json.load(open(f'{ROOT}/gt/{slug}.json'))
        orig = json.load(open(f'{ROOT}/work/orig/{slug}.json'))
        raw = orig['raw']
        wid = orig['widgets']
        notes = []
        for i, b in enumerate(gt['blanks']):
            r = b['rect']
            cands = [w for w in raw if w['page'] + 1 == b['page'] and iou(w['rect'], r) > 0.8]
            for w in cands:
                fl = w['flags']
                bad = []
                if fl & 2:
                    bad.append('hidden')
                if fl & 32:
                    bad.append('noview')
                if not fl & 4:
                    bad.append('noprint')
                if w['hidden']:
                    bad.append('hiddenAttr')
                if bad:
                    notes.append(f'#{i} flags {bad} {w["name"]}')
            ws = [w for w in wid if w['page'] + 1 == b['page'] and iou(w['rect'], r) > 0.8]
            for w in ws:
                v = w.get('value')
                if v not in (None, '', 'Off', False, [], 'off') and b['kind'] not in ('check', 'radio'):
                    notes.append(f'#{i} value={v!r}')
            if r['w'] < 4 or r['h'] < 4:
                notes.append(f'#{i} tiny {r}')
            for j in range(i):
                o = gt['blanks'][j]
                if o['page'] != b['page']:
                    continue
                v = iou(o['rect'], r)
                if v > 0.5:
                    notes.append(f'#{i} overlaps #{j} iou={v:.2f} kinds {o["kind"]}/{b["kind"]}')
                elif inside(r, o['rect']) > 0.8 or inside(o['rect'], r) > 0.8:
                    notes.append(f'#{i} contains/inside #{j}')
        vis = Counter(b.get('visual') for b in gt['blanks'])
        print(f'== {slug} blanks={len(gt["blanks"])} visual={dict(vis)} notes={len(notes)}')
        for n in notes[:40]:
            print('   ', n)
        if len(notes) > 40:
            print('    ...', len(notes) - 40, 'more')


main()
