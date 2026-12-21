"""Ground-truth candidates for one fillable form: which widgets are blanks, their kind, and what the FLATTENED page
shows at each one: 'line' (rule or underscores along its bottom), 'box' (a rectangle or cell around it), 'comb'
(cells or ticks, one per character), 'check' (a square or circle for a tick) or 'none' (empty space).
Judged from the dump of the flattened copy (drawn lines, underscore runs, small squares and cells), keeping only lines
that actually show on the rendered page, with the rendered pixels as a fallback for dotted rules, glyph boxes and
circles. Run with python3 -I.

usage: classify.py <corpus_dir> <slug>
reads  work/orig/<slug>.json (extractor output of the original), work/flat/<slug>.json (dump of the flattened copy),
       work/render/<slug>/p-*.png (flattened pages at 144 dpi, gray)
writes work/cls/<slug>.json
"""
import glob
import json
import re
import sys
from collections import Counter

import numpy as np
from PIL import Image

ROOT, SLUG = sys.argv[1], sys.argv[2]
SCALE = 2.0  # px per pt (144 dpi)
DARK = 200

orig = json.load(open(f'{ROOT}/work/orig/{SLUG}.json'))
flat = json.load(open(f'{ROOT}/work/flat/{SLUG}.json'))
pngs = sorted(glob.glob(f'{ROOT}/work/render/{SLUG}/p-*.png'), key=lambda p: int(re.search(r'-(\d+)\.png$', p).group(1)))
assert len(pngs) == len(flat['pages']), (len(pngs), len(flat['pages']))
images = [None] * len(pngs)


def page_img(i):
    if images[i] is None:
        images[i] = np.asarray(Image.open(pngs[i]).convert('L'))
    return images[i]


SIG_RE = re.compile(r'signature|^sig\b|\bsig\b|\bsign\b|signhere|sign_here|signed\b', re.I)
NOT_SIG_RE = re.compile(r'date|print|name|title|typed|phone|email|address', re.I)


def kind_of(w):
    t = w['type']
    if t == 'checkbox':
        return 'check'
    if t == 'radio':
        return 'radio'
    if t == 'select':
        return 'select'
    if t == 'signature':
        return 'signature'
    hint = f"{w['name'].split('.')[-1]} {w.get('label') or ''}"
    if SIG_RE.search(hint) and not NOT_SIG_RE.search(hint):
        return 'signature'
    if w.get('comb'):
        return 'comb'
    if w.get('multiline'):
        return 'multiline'
    return 'text'


# ---------- candidate blanks ----------
cands = [dict(w) for w in orig['widgets']]
for r in orig['raw']:
    if r['fieldType'] == 'Sig' and not r['hidden']:
        cands.append({'id': f"sig-p{r['page']}-{len(cands)}", 'page': r['page'], 'rect': r['rect'], 'type': 'signature',
                      'name': r['name'] or '', 'label': r['alt'] or '', 'readOnly': r['readOnly'], 'comb': False,
                      'maxLength': None, 'multiline': False, 'exportValue': None})
skipped = Counter()
sizes = [(p['width'], p['height']) for p in orig['pages']]
blanks = []
for w in cands:
    pw, ph = sizes[w['page']]
    x, y, ww, hh = w['rect']['x'], w['rect']['y'], w['rect']['w'], w['rect']['h']
    if w.get('readOnly'):
        skipped['readOnly'] += 1
        continue
    if ww < 1.5 or hh < 1.5:
        skipped['zero'] += 1
        continue
    ix = max(0, min(x + ww, pw) - max(x, 0))
    iy = max(0, min(y + hh, ph) - max(y, 0))
    if ix * iy < 0.5 * ww * hh:
        skipped['offpage'] += 1
        continue
    blanks.append(w)


def overlap(a1, a2, b1, b2):
    return max(0.0, min(a2, b2) - max(a1, b1))


# ---------- pixel helpers ----------
def h_visible(img, y, xa, xb):
    H, W = img.shape
    r0, r1 = max(0, int(round(y * SCALE)) - 2), min(H, int(round(y * SCALE)) + 3)
    c0, c1 = max(0, int(xa * SCALE)), min(W, int(xb * SCALE))
    if r1 <= r0 or c1 - c0 < 2:
        return False
    return bool(((img[r0:r1, c0:c1] < DARK).mean(axis=1)).max() >= 0.5)


def v_visible(img, x, ya, yb):
    H, W = img.shape
    c0, c1 = max(0, int(round(x * SCALE)) - 2), min(W, int(round(x * SCALE)) + 3)
    r0, r1 = max(0, int(ya * SCALE)), min(H, int(yb * SCALE))
    if c1 <= c0 or r1 - r0 < 2:
        return False
    return bool(((img[r0:r1, c0:c1] < DARK).mean(axis=0)).max() >= 0.5)


def longest_run(row):
    best = cur = 0
    for v in row:
        cur = cur + 1 if v else 0
        best = max(best, cur)
    return best


def closed_cov(row, gap=4):
    idx = np.flatnonzero(row)
    if idx.size == 0:
        return 0.0
    filled = idx.size
    for g in np.diff(idx):
        if 1 < g <= gap + 1:
            filled += g - 1
    return filled / row.size


def pix_hline(img, ya, yb, xa, xb):
    """A horizontal rule between rows ya..yb (pt) across xa..xb (pt): solid (one long dark run) or dotted (sparse but
    regular, with empty rows right above and below). Returns its y in pt or None. Text rows fail both tests."""
    H, W = img.shape
    c0, c1 = max(0, int(xa * SCALE)), min(W, int(xb * SCALE))
    r0, r1 = max(0, int(ya * SCALE)), min(H - 1, int(yb * SCALE))
    if c1 - c0 < 4 or r1 < r0:
        return None
    dark = img[:, c0:c1] < DARK
    span = c1 - c0
    raw = {r: dark[r].mean() for r in range(max(0, r0 - 4), min(H, r1 + 5))}
    for r in range(r0, r1 + 1):
        row = dark[r]
        if raw[r] >= 0.5 and longest_run(row) >= 0.5 * span:
            return r / SCALE
        iso = [raw[k] for k in (r - 2, r - 3, r + 2, r + 3) if k in raw]
        if raw[r] >= 0.2 and closed_cov(row) >= 0.75 and len(iso) == 4 and max(iso) < 0.12:
            return r / SCALE
    return None


def pix_run(img, y, xc):
    """Length in pt of the dark run along row y (pt) through x = xc, bridging gaps up to 3 px (dotted rules)."""
    H, W = img.shape
    best = 0.0
    for r in range(max(0, int(round(y * SCALE)) - 1), min(H, int(round(y * SCALE)) + 2)):
        row = img[r] < DARK
        c = min(W - 1, max(0, int(xc * SCALE)))
        lo = hi = c
        gap = 0
        while lo > 0 and gap <= 3:
            lo -= 1
            gap = 0 if row[lo] else gap + 1
        gap = 0
        while hi < W - 1 and gap <= 3:
            hi += 1
            gap = 0 if row[hi] else gap + 1
        best = max(best, (hi - lo - 8) / SCALE)
    return round(best, 1)


def pix_ring(img, x, y, ww, hh):
    """A square or circle outline around a small widget (glyph boxes, round radio buttons)."""
    size = max(ww, hh)
    if size > 30:
        return False
    e = max(2.0, 0.3 * size)
    s = SCALE
    rx0, ry0 = max(0, int((x - e) * s)), max(0, int((y - e) * s))
    rx1, ry1 = int((x + ww + e) * s), int((y + hh + e) * s)
    sub = img[ry0:ry1, rx0:rx1] < DARK
    if not sub.size:
        return False
    cyc, cxc = (y + hh / 2) * s - ry0, (x + ww / 2) * s - rx0
    yy, xx = np.nonzero(sub)
    if not yy.size:
        return False
    r = np.hypot(yy - cyc, xx - cxc)
    ang = np.arctan2(yy - cyc, xx - cxc)
    rad = min(ww, hh) / 2 * s
    band = (r >= 0.45 * rad) & (r <= rad + e * s)
    bins = np.unique(((ang[band] + np.pi) / (2 * np.pi) * 24).astype(int) % 24)
    centre = (r < 0.25 * rad).sum()
    return bool(len(bins) >= 20 and centre <= 0.3 * max(1.0, np.pi * (0.25 * rad) ** 2))


def pix_ticks(img, x, y, ww, hh):
    """Thin dark columns standing in the lower part of the widget, evenly spaced (comb dividers)."""
    s = SCALE
    H, W = img.shape
    ya, yb = int((y + hh - 0.4 * hh) * s), int((y + hh - 0.08 * hh) * s)
    xa, xb = max(0, int((x + 0.04 * ww) * s)), min(W, int((x + ww - 0.04 * ww) * s))
    ticks = []
    if yb - ya >= 2 and xb - xa >= 4 and ya >= 0 and yb <= H:
        on = (img[ya:yb, xa:xb] < DARK).mean(axis=0) >= 0.7
        k = 0
        while k < on.size:
            if on[k]:
                j = k
                while j + 1 < on.size and on[j + 1]:
                    j += 1
                if j - k <= 4:
                    ticks.append((k + j) / 2)
                k = j + 1
            else:
                k += 1
    regular = False
    if len(ticks) >= 2:
        gaps = np.diff(ticks)
        regular = bool(gaps.std() <= 0.2 * gaps.mean() + 1.5)
    return len(ticks), regular


def join_lines(pieces):
    """Join collinear pieces (within 2.6 pt of each other in y, gaps up to 3 pt) into one line: (y, x1, x2, kind),
    y of the longest piece, kind 'under' if any piece is an underscore run."""
    out = []
    for l in sorted(pieces, key=lambda l: l[1]):
        for k, m in enumerate(out):
            if abs(m[0] - l[0]) <= 2.6 and l[1] <= m[2] + 3 and l[2] >= m[1] - 3:
                longest = m if (m[2] - m[1]) >= (l[2] - l[1]) else l
                out[k] = (longest[0], min(m[1], l[1]), max(m[2], l[2]), 'under' if 'under' in (m[3], l[3]) else 'rule')
                break
        else:
            out.append(l)
    return out


def contrast(img, x, y, ww, hh):
    """Median gray inside the widget minus the median of a thin band just outside it: a filled field, or a white field
    on a tinted panel, shows as a box even with no rule around it."""
    s = SCALE
    H, W = img.shape
    i0, i1 = int((y + 0.2 * hh) * s), int((y + hh - 0.2 * hh) * s)
    j0, j1 = int((x + 0.15 * ww) * s), int((x + ww - 0.15 * ww) * s)
    inside = img[max(0, i0):min(H, i1), max(0, j0):min(W, j1)]
    e0, e1 = 1.5, 4.0
    band = np.zeros(img.shape, dtype=bool)
    oy0, oy1 = max(0, int((y - e1) * s)), min(H, int((y + hh + e1) * s))
    ox0, ox1 = max(0, int((x - e1) * s)), min(W, int((x + ww + e1) * s))
    band[oy0:oy1, ox0:ox1] = True
    band[max(0, int((y - e0) * s)):min(H, int((y + hh + e0) * s)), max(0, int((x - e0) * s)):min(W, int((x + ww + e0) * s))] = False
    outside = img[band]
    if not inside.size or not outside.size:
        return 0
    return int(np.median(inside)) - int(np.median(outside))


def components(mask):
    """8-connected components of a small boolean crop: list of (rows, cols) index arrays."""
    seen = np.zeros(mask.shape, dtype=bool)
    H, W = mask.shape
    out = []
    for r0, c0 in zip(*np.nonzero(mask)):
        if seen[r0, c0]:
            continue
        stack = [(r0, c0)]
        seen[r0, c0] = True
        rr, cc = [], []
        while stack:
            r, c = stack.pop()
            rr.append(r)
            cc.append(c)
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < H and 0 <= nc < W and mask[nr, nc] and not seen[nr, nc]:
                        seen[nr, nc] = True
                        stack.append((nr, nc))
        out.append((np.array(rr), np.array(cc)))
    return out


def pix_hollow(img, x, y, ww, hh):
    """A closed square or round outline (a drawn tick box, a box glyph, a radio circle) centred near a small widget,
    even when the widget rect is offset from it or larger than it."""
    size = max(ww, hh)
    if size > 30:
        return False
    s = SCALE
    e = max(3.0, 0.5 * size)
    H, W = img.shape
    ry0, ry1 = max(0, int((y - e) * s)), min(H, int((y + hh + e) * s))
    rx0, rx1 = max(0, int((x - e) * s)), min(W, int((x + ww + e) * s))
    for thr in (DARK, 235):
        sub = img[ry0:ry1, rx0:rx1] < thr
        for rr, cc in components(sub):
            r0, r1, c0, c1 = rr.min(), rr.max(), cc.min(), cc.max()
            bh, bw = r1 - r0 + 1, c1 - c0 + 1
            if not (6 <= bw <= (size + 6) * s and 6 <= bh <= (size + 6) * s and 0.6 <= bw / bh <= 1.67):
                continue
            mx, my = (c0 + c1) / 2 / s + rx0 / s, (r0 + r1) / 2 / s + ry0 / s
            if not (x - 3 <= mx <= x + ww + 3 and y - 3 <= my <= y + hh + 3):
                continue
            # hollow: little ink in the middle half of its box
            ir0, ir1, ic0, ic1 = r0 + bh // 4, r1 - bh // 4, c0 + bw // 4, c1 - bw // 4
            inner = ((rr >= ir0) & (rr <= ir1) & (cc >= ic0) & (cc <= ic1)).sum()
            if inner > 0.25 * max(1, (ir1 - ir0 + 1) * (ic1 - ic0 + 1)):
                continue
            edge = lambda m, n: m.sum() >= 0.6 * n
            square = (edge(rr <= r0 + 1, bw) and edge(rr >= r1 - 1, bw) and edge(cc <= c0 + 1, bh) and edge(cc >= c1 - 1, bh))
            ang = np.arctan2(rr - (r0 + r1) / 2, cc - (c0 + c1) / 2)
            bins = np.unique(((ang + np.pi) / (2 * np.pi) * 24).astype(int) % 24)
            if square or len(bins) >= 22:
                return True
    return False


def vec_edges(p, img, x, y, ww, hh):
    """How many of the widget's four edges have a visible drawn rule within 4 pt (a box drawn as four lines)."""
    x2, y2 = x + ww, y + hh
    hs = [l for l in p['hLines'] if overlap(l['x1'], l['x2'], x, x2) >= 0.5 * ww and h_visible(img, l['y'], max(l['x1'], x), min(l['x2'], x2))]
    vs = [l for l in p['vLines'] if overlap(l['y1'], l['y2'], y, y2) >= 0.5 * hh and v_visible(img, l['x'], max(l['y1'], y), min(l['y2'], y2))]
    n = 0
    n += any(abs(l['y'] - y) <= 4 for l in hs)
    n += any(abs(l['y'] - y2) <= 4 for l in hs)
    n += any(abs(l['x'] - x) <= 4 for l in vs)
    n += any(abs(l['x'] - x2) <= 4 for l in vs)
    return n


# ---------- features ----------
def features(w):
    p = flat['pages'][w['page']]
    img = page_img(w['page'])
    x, y, ww, hh = w['rect']['x'], w['rect']['y'], w['rect']['w'], w['rect']['h']
    x2, y2 = x + ww, y + hh
    hl = [(l['y'], l['x1'], l['x2'], 'rule') for l in p['hLines']] + [(u['y'] + 1.0, u['x1'], u['x2'], 'under') for u in p['unders']]
    # Visible pieces near the widget, then joined: a blank's line is often drawn as underscore runs and short rules
    # end to end (or split where the field's text once sat), none of which spans half the widget alone.
    hl = [l for l in hl if overlap(l[1], l[2], x - 4, x2 + 4) > 0 and h_visible(img, l[0], max(l[1], x - 4), min(l[2], x2 + 4))]
    hl = [l for l in join_lines(hl) if overlap(l[1], l[2], x, x2) >= 0.5 * ww]
    near = lambda lo, hi: [l for l in hl if lo <= l[0] <= hi]
    bots = near(y2 - 0.4 * hh - 1, y2 + max(3.0, 0.3 * hh))
    bottom = min(bots, key=lambda l: abs(l[0] - y2)) if bots else None
    tops = near(y - max(36.0, 2.0 * hh), y + 0.4 * hh)
    tops = [l for l in tops if not bottom or l[0] < bottom[0] - 3]
    top = max(tops, key=lambda l: l[0]) if tops else None
    pbottom = None if bottom else pix_hline(img, y2 - 0.4 * hh - 1, y2 + max(3.0, 0.3 * hh), x + 0.1 * ww, x2 - 0.1 * ww)
    by = bottom[0] if bottom else pbottom
    ty = top[0] if top else None
    # Sides: visible vertical rules that close the cell between its top and bottom rule (or span the widget).
    # A top rule far above (a caption row inside the cell) does not have to be reached: the side has to span the
    # widget's own band down to its bottom rule.
    lo = ty if (ty is not None and y - ty <= max(12.0, 0.75 * hh)) else y
    hi = by if by is not None else y2
    need = max(0.6 * hh, 0.8 * (hi - lo))
    vl = [(l['x'], l['y1'], l['y2']) for l in p['vLines'] if overlap(l['y1'], l['y2'], lo, hi) >= need]
    vl = [l for l in vl if v_visible(img, l[0], max(l[1], lo), min(l[2], hi))]
    left = any(x - 8 <= lx <= x + min(8.0, 0.3 * ww) for lx, _, _ in vl)
    right = any(x2 - min(8.0, 0.3 * ww) <= lx <= x2 + 8 for lx, _, _ in vl)
    inner = sorted({round(l['x']) for l in p['vLines'] if x + 0.04 * ww < l['x'] < x2 - 0.04 * ww and overlap(l['y1'], l['y2'], y, y2) >= 0.25 * hh
                    and v_visible(img, l['x'], max(l['y1'], y), min(l['y2'], y2))})
    ticks = []
    for v in inner:
        if not ticks or v - ticks[-1] > 1.5:
            ticks.append(v)
    cells = [c for c in p['cells'] if overlap(c['x'], c['x'] + c['w'], x, x2) >= 0.6 * c['w'] and overlap(c['y'], c['y'] + c['h'], y - 3, y2 + 3) >= 0.6 * c['h']]
    cx, cy = x + ww / 2, y + hh / 2
    sq = [b for b in p['boxes'] + p['cells'] if b['x'] - 3 <= cx <= b['x'] + b['w'] + 3 and b['y'] - 3 <= cy <= b['y'] + b['h'] + 3
          and b['w'] <= max(ww, hh) * 2.2 + 4 and (h_visible(img, b['y'], b['x'], b['x'] + b['w']) or h_visible(img, b['y'] + b['h'], b['x'], b['x'] + b['w']))]
    pt, preg = pix_ticks(img, x, y, ww, hh)
    ia = img[int((y + 0.25 * hh) * SCALE):int((y2 - 0.25 * hh) * SCALE), int((x + 0.1 * ww) * SCALE):int((x2 - 0.1 * ww) * SCALE)]
    return {
        'bottom': bottom[3] if bottom else ('pix' if pbottom is not None else None),
        'bottomGap': round(by - y2, 1) if by is not None else None,
        'bottomLen': round(bottom[2] - bottom[1], 1) if bottom else (pix_run(img, pbottom, x + ww / 2) if pbottom is not None else None),
        'top': ty is not None, 'topGap': round(y - ty, 1) if ty is not None else None,
        'left': left, 'right': right, 'ticks': len(ticks), 'cells': len(cells), 'square': bool(sq),
        'ring': pix_ring(img, x, y, ww, hh), 'pticks': pt, 'pregular': preg,
        'shade': int(np.median(ia)) if ia.size else 255,
        'contrast': contrast(img, x, y, ww, hh),
        'hollow': pix_hollow(img, x, y, ww, hh) if max(ww, hh) <= 30 else False,
        'edges': vec_edges(p, img, x, y, ww, hh) if max(ww, hh) <= 30 else 0,
    }


def judge(w, f):
    flags = []
    bottom, top, left, right = f['bottom'] is not None, f['top'], f['left'], f['right']
    if w['type'] in ('checkbox', 'radio'):
        if f['square'] or (top and bottom and left and right and max(w['rect']['w'], w['rect']['h']) <= 24):
            return 'check', flags
        if f['edges'] >= 3:
            return 'check', flags + ['edges']
        if f['ring']:
            return 'check', flags + ['ring']
        if f['hollow']:
            return 'check', flags + ['hollow']
        if f['shade'] < 240 or abs(f['contrast']) >= 15:
            return 'check', flags + ['fill']
        # A short rule right under a tick target is its line ("___ Yes"); a long one is just the row's border.
        if bottom and (f['bottomLen'] is None or f['bottomLen'] <= max(40.0, 3 * w['rect']['w'])):
            return 'line', flags + (['bottom:pix'] if f['bottom'] == 'pix' else [])
        return 'none', flags + (['rowrule'] if bottom else [])
    if f['bottom'] == 'pix':
        flags.append('bottom:pix')
    n = w.get('maxLength') or 0
    need = max(1, round(0.5 * (n - 1))) if (w.get('comb') and n >= 2) else 2
    if f['cells'] >= 3 or f['ticks'] >= need:
        return 'comb', flags
    if f['pticks'] >= max(3, need) and f['pregular']:
        return 'comb', flags + ['comb:pix']
    if (top and bottom and (left or right)) or (bottom and left and right):
        return 'box', flags
    if bottom:
        return 'line', flags
    if f['shade'] < 240:
        return 'box', flags + ['shade']
    if abs(f['contrast']) >= 15:
        return 'box', flags + ['fill']
    if top and left and right:
        return 'box', flags + ['nobottom']
    return 'none', flags


res = []
for i, w in enumerate(blanks):
    f = features(w)
    v, flags = judge(w, f)
    res.append({
        'i': i, 'id': w['id'], 'page': w['page'] + 1, 'rect': w['rect'], 'type': w['type'], 'kind': kind_of(w),
        'name': w['name'], 'tooltip': w.get('label') or '', 'maxLength': w.get('maxLength'),
        'exportValue': w.get('exportValue'), 'visual': v, 'flags': flags, 'f': f,
    })
json.dump({'slug': SLUG, 'skipped': dict(skipped), 'blanks': res}, open(f'{ROOT}/work/cls/{SLUG}.json', 'w'), indent=1)
print(SLUG, 'blanks', len(res), 'skipped', dict(skipped), 'visual', dict(Counter(r['visual'] for r in res)),
      'flagged', sum(1 for r in res if r['flags']), 'kinds', dict(Counter(r['kind'] for r in res)))
