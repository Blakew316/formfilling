"""Printed text around each ground-truth blank of a flattened fillable form, to write captions from.

usage: python3 -I near.py <slug> [--gt path] [--pages 1,2] [--json out.json]
For every blank (index = position in gt['blanks']) prints page, kind, visual, rect, widget name/tooltip and the
printed phrases left of it (L), above it (A), below it (B) and right of it (R), read from the flattened PDF with
pdfplumber. Coordinates: PDF points, origin top-left, y down. Phrases split at gaps wider than ~1.2 em and at
drawn vertical rules (from work/flat/<slug>.json).
"""
import json
import sys

import pdfplumber

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'


def arg(name, default=None):
    if name in sys.argv:
        return sys.argv[sys.argv.index(name) + 1]
    return default


def norm_text(t):
    return (t.replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"')
            .replace('\u2013', '-').replace('\u2014', '-').replace('\ufb01', 'fi').replace('\ufb02', 'fl'))


def page_rows(page):
    """Rows of upright characters grouped by baseline -> list of {'b', 'chars'} sorted top to bottom."""
    H = page.height
    chars = []
    for c in page.chars:
        m = c.get('matrix')
        if not c.get('upright', True):
            continue
        base = (H - m[5]) if m else c['bottom']
        t = c['text']
        if t.startswith('(cid:'):
            t = '\u25a1'
        chars.append({'t': norm_text(t), 'x0': c['x0'], 'x1': c['x1'], 'b': base, 'size': c['size'], 'top': c['top']})
    rows = []
    for c in sorted(chars, key=lambda c: (c['b'], c['x0'])):
        for r in rows:
            if abs(r['b'] - c['b']) < 1.6:
                r['chars'].append(c)
                break
        else:
            rows.append({'b': c['b'], 'chars': [c]})
    for r in rows:
        r['chars'].sort(key=lambda c: c['x0'])
    return sorted(rows, key=lambda r: r['b'])


def phrases(rows, vlines):
    """Split each row into phrases at wide gaps and at vertical rules crossing the row."""
    out = []
    for r in rows:
        cur = None
        prev = None
        for c in r['chars']:
            if c['t'].strip() == '' and cur is None:
                continue
            split = False
            if prev is not None:
                gap = c['x0'] - prev['x1']
                if gap > 1.2 * max(c['size'], prev['size']):
                    split = True
                elif any(prev['x1'] - 0.5 <= v['x'] <= c['x0'] + 0.5 and v['y1'] <= r['b'] - 2 and v['y2'] >= r['b'] - 2 for v in vlines):
                    split = True
            if split and cur:
                out.append(cur)
                cur = None
            if cur is None:
                cur = {'b': r['b'], 'x1': c['x0'], 'x2': c['x1'], 'text': '', 'size': c['size'], 'top': c['top']}
            elif prev is not None and c['t'] != ' ' and cur['text'] and cur['text'][-1] != ' ' and c['x0'] - prev['x1'] > 0.22 * c['size']:
                cur['text'] += ' '
            cur['text'] += c['t']
            cur['x2'] = max(cur['x2'], c['x1'])
            cur['top'] = min(cur['top'], c['top'])
            prev = c
        if cur:
            out.append(cur)
    for p in out:
        p['text'] = ' '.join(p['text'].split())
    return [p for p in out if p['text']]


def ov(a1, a2, b1, b2):
    return max(0.0, min(a2, b2) - max(a1, b1))


def around(b, phs):
    r = b['rect']
    x, y, w, h = r['x'], r['y'], r['w'], r['h']
    x2, y2 = x + w, y + h
    L = [p for p in phs if y - 2 <= p['b'] <= y2 + 4 and p['x2'] <= x + 3 and x - p['x2'] < 260]
    L = sorted(L, key=lambda p: -p['x2'])[:2][::-1]
    A = [p for p in phs if y - 22 <= p['b'] < y + min(4, h / 2) and ov(p['x1'], p['x2'], x - 6, x2) > 0]
    A = sorted(A, key=lambda p: (-p['b'], p['x1']))[:3]
    B = [p for p in phs if y2 - 1 < p['b'] - p['size'] * 0.7 and p['b'] <= y2 + 14 and ov(p['x1'], p['x2'], x - 6, x2 + 6) > 0]
    B = sorted(B, key=lambda p: (p['b'], p['x1']))[:2]
    R = [p for p in phs if y - 3 <= p['b'] <= y2 + 5 and p['x1'] >= x2 - 2 and p['x1'] - x2 < 120]
    R = sorted(R, key=lambda p: p['x1'])[:2]
    I = [p for p in phs if y <= p['b'] <= y2 + 1 and ov(p['x1'], p['x2'], x, x2) > 0.5 * (p['x2'] - p['x1'])]
    f = lambda ps: ' | '.join(f"{p['text']}" for p in ps)
    return {'L': f(L), 'A': f(A), 'B': f(B), 'R': f(R), 'I': f(I)}


def main():
    slug = sys.argv[1]
    gt = json.load(open(arg('--gt', f'{ROOT}/gt/{slug}.json')))
    dump = json.load(open(f'{ROOT}/work/flat/{slug}.json'))
    only = [int(v) for v in arg('--pages', '').split(',') if v]
    res = []
    with pdfplumber.open(gt['pdf']) as pdf:
        cache = {}
        for i, b in enumerate(gt['blanks']):
            if only and b['page'] not in only:
                continue
            pg = b['page']
            if pg not in cache:
                vl = dump['pages'][pg - 1]['vLines']
                cache[pg] = phrases(page_rows(pdf.pages[pg - 1]), vl)
            a = around(b, cache[pg])
            r = b['rect']
            res.append({'i': i, **a})
            print(f"#{i} p{pg} {b['kind']}/{b.get('visual')} [{r['x']:.0f},{r['y']:.0f} {r['w']:.0f}x{r['h']:.0f}] "
                  f"n={b.get('name')!r} tt={b.get('tooltip')!r}" + (f" opt={b['option']!r}" if 'option' in b else ''))
            for k in ('L', 'A', 'B', 'R', 'I'):
                if a[k]:
                    print(f"     {k}: {a[k][:160]}")
    if arg('--json'):
        json.dump(res, open(arg('--json'), 'w'), indent=1)


main()
