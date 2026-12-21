# Sort every miss, phantom and duplicate of a scorer run into failure patterns, by the page's own geometry.
#   python3 -I patterns.py <OUT>/score.json <geometry dump dir> [<OUT>/patterns.json]
# Geometry dump (words with per-character x, merged h-rules, v-rules, small squares, comb cells), one JSON per GT name:
#   cd <worktree> && PDFS="$(ls $S/corpus/geom/links/*.pdf | tr '\n' ':')" OUT=$S/corpus/geom/dump \
#     npx vitest run tests/local/score_dump.test.ts        (S = the session scratchpad; links are named after the GT files)
# Scan documents have no dump (their words come from OCR), so their misses are sorted from score.json alone.
# Texas blanks are scored on x1..x2, y-14..y+2; for the geometry tests here their writing band is taken as
# y-9..y+2 so the row above does not read as text inside the blank.
import collections, json, os, re, sys

score = json.load(open(sys.argv[1]))
dump_dir = sys.argv[2]
out_path = sys.argv[3] if len(sys.argv) > 3 else None
GT_DIRS = os.environ.get('GT_DIRS', '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/gt:/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/gt').split(':')


def gt_blanks(doc):
    for d in GT_DIRS:
        path = os.path.join(d, doc + '.json')
        if os.path.exists(path):
            out = []
            for b in json.load(open(path))['blanks']:
                r = b.get('rect') or {'x': b['line']['x1'], 'y': b['line']['y'] - 14, 'w': b['line']['x2'] - b['line']['x1'], 'h': 16}
                out.append({'page': b['page'], 'rect': r})
            return out
    return []

GLYPHS = set('□■☐☑☒❑❒❏◻◼○●◯•©¨❍')
LETTER_GLYPHS = set('oqnlmR')  # Wingdings / Wingdings 2 / ZapfDingbats squares that extract as plain letters
LABEL_RE = re.compile(r'^\s*([A-Za-z][A-Za-z./-]*(?: [A-Za-z./-]+){0,2}):\s*$')  # detect.ts "trailing" label


def pua(ch):
    return 0xF000 <= ord(ch) <= 0xF8FF


def words_of(seg):
    # Words split at spaces; inside a word, unmapped glyphs (control characters such as \x03) split it too.
    # A word made only of control characters is an unmapped glyph standing alone ("\x00 Yes"): kept as a glyph.
    out, t = [], seg['text']
    def emit(i, j, glyph=False):
        out.append({'text': t[i:j], 'x0': seg['x0'][i], 'x1': seg['x1'][j - 1], 'base': seg['baseline'], 'size': seg['size'], 'seg': seg, 'end': j, 'ctl': glyph})
    i = 0
    while i < len(t):
        if t[i].isspace():
            i += 1
            continue
        j = i
        while j < len(t) and not t[j].isspace():
            j += 1
        if all(ord(c) < 32 for c in t[i:j]):
            emit(i, j, True)
        else:
            k = i
            while k < j:
                if ord(t[k]) < 32:
                    k += 1
                    continue
                m = k
                while m < j and ord(t[m]) >= 32:
                    m += 1
                emit(k, m)
                k = m
        i = j
    return out


def is_glyph(w):
    t = w['text']
    return w['ctl'] or (len(t) == 1 and (pua(t) or t in GLYPHS or t in LETTER_GLYPHS))


cache = {}


def page_geom(doc, page):
    if (doc, page) not in cache:
        path = os.path.join(dump_dir, doc + '.json')
        if not os.path.exists(path):
            cache[(doc, page)] = None
        else:
            P = json.load(open(path))['pages'][page - 1]
            cache[(doc, page)] = {'words': [w for s in P['segments'] for w in words_of(s)], 'h': P['h'], 'v': P['v'], 'boxes': P['boxes'], 'cells': P['cells']}
    return cache[(doc, page)]


def hov(a0, a1, b0, b1):
    return max(0.0, min(a1, b1) - max(a0, b0))


def norm(s):
    return re.sub(r'[^a-z0-9]+', ' ', (s or '').lower()).strip()


def features(g, r, caption, checky):
    x, y, w, h = r['x'], r['y'], r['w'], r['h']
    X1, Y1 = x + w, y + h
    mid = min(y + h / 2, Y1 - 4)
    words = [q for q in g['words'] if not is_glyph(q)]
    glyphs = [q for q in g['words'] if is_glyph(q)]
    inside = [q for q in words if q['base'] > y + 1 and q['base'] - q['size'] * 0.7 < Y1 and hov(q['x0'], q['x1'], x, X1) > 0.5 * (q['x1'] - q['x0'])]
    left = [q for q in words if q['x1'] <= x + 2 and x - q['x1'] < 80 and abs((q['base'] - q['size'] * 0.35) - mid) < max(6, h * 0.6)]
    above = [q for q in words if q not in inside and y - 14 <= q['base'] <= y + 3 and hov(q['x0'], q['x1'], x - 4, X1) > 0]
    below = [q for q in words if Y1 - 2 <= q['base'] - q['size'] * 0.75 <= Y1 + 10 and hov(q['x0'], q['x1'], x, X1) > 0]
    right = [q for q in words if q['x0'] >= X1 - 2 and q['x0'] - X1 < 40 and abs((q['base'] - q['size'] * 0.35) - mid) < max(6, h * 0.6)]
    if checky:  # a box's own edges: short strokes about as long as the box
        hs = [l for l in g['h'] if 0.6 * w <= l[1] - l[0] <= 2.5 * w + 4 and hov(l[0], l[1], x, X1) >= 0.6 * w]
        vs = [l for l in g['v'] if 0.6 * h <= l[2] - l[1] <= 2.5 * h + 4 and hov(l[1], l[2], y, Y1) >= 0.6 * h]
        tol = 2.5
    else:
        hs = [l for l in g['h'] if hov(l[0], l[1], x, X1) >= 0.5 * w]
        vs = [l for l in g['v'] if hov(l[1], l[2], y, Y1) >= 0.5 * h]
        tol = 3.5
    bottom = any(abs(l[2] - Y1) <= tol for l in hs)
    top = any(abs(l[2] - y) <= tol for l in hs)
    lside = any(abs(l[0] - x) <= tol for l in vs)
    rside = any(abs(l[0] - X1) <= tol for l in vs)
    box = any(hov(b[0], b[0] + b[2], x - 3, X1 + 3) > 0 and hov(b[1], b[1] + b[3], y - 3, Y1 + 3) > 0 for b in g['boxes'])
    glyph = any(hov(q['x0'] - 3, q['x1'] + 3, x - 3, X1 + 3) > 0 and y - 3 <= q['base'] <= Y1 + 7 for q in glyphs)
    cw = set(norm(caption).split())
    zones = (('inside', inside), ('left', left), ('above', above), ('below', below), ('right', right))
    zone = next((n for n, ws in zones if cw and any(norm(q['text']) in cw for q in ws)), None)
    if zone is None:
        zone = next((n for n, ws in zones if ws), 'none')
    capw = dict(zones).get(zone, [])
    if zone == 'left':
        capw = sorted(left, key=lambda q: -q['x1'])[:1]
    close = zone == 'inside' or (zone == 'left' and any(x - q['x1'] < 25 for q in capw)) or (zone == 'above' and any(q['base'] >= y - 12 for q in capw)) or zone in ('below', 'right')
    label_text = ''
    if zone == 'left' and capw:
        q = capw[0]
        tail = q['seg']['text'][:q['end']]
        label_text = re.split(r'_{2,}', tail)[-1]
    return {'zone': zone, 'close': close, 'colon': any(q['text'].endswith(':') for q in capw), 'capSize': max([q['size'] for q in capw], default=0),
            'labelText': label_text, 'labelRegex': bool(LABEL_RE.match(label_text)) if label_text else None,
            'bottom': bottom, 'top': top, 'lside': lside, 'rside': rside, 'box': box, 'glyph': glyph, 'wordRight': bool(right), 'inside': bool(inside)}


def table_cell(blanks, page, r):
    # Another blank in the same column within 30pt above or below, and another flush beside it in the row.
    same = [b for b in blanks if b['page'] == page and b['rect'] is not r]
    vert = any(abs(b['rect']['x'] - r['x']) < 3 and abs(b['rect']['w'] - r['w']) < 3 and (-3 <= b['rect']['y'] - (r['y'] + r['h']) <= 30 or -3 <= r['y'] - (b['rect']['y'] + b['rect']['h']) <= 30) for b in same)
    horiz = any(abs(b['rect']['y'] - r['y']) < 3 and abs(b['rect']['h'] - r['h']) < 3 and (-3 <= b['rect']['x'] - (r['x'] + r['w']) <= 10 or -3 <= r['x'] - (b['rect']['x'] + b['rect']['w']) <= 10) for b in same)
    return vert and horiz


def miss_pattern(fam, m, f, tabley):
    v, k = m['visual'], m['kind']
    checky = v == 'check' or k in ('check', 'radio')
    if m['reason'] == 'merged':
        return 'merged: one field spans several blanks', None
    if fam == 'scan':
        return 'scan: ' + ('check' if checky else 'box/cell' if v in ('box', 'comb') else 'line' if v == 'line' else 'open area'), None
    if checky:
        if f['glyph'] and not f['box']:
            return 'check: printed as a font glyph', None
        if f['box']:
            return ('check: square with no word right of it' if not f['wordRight'] else 'check: square with a word beside, still missed'), None
        if sum((f['bottom'], f['top'], f['lside'], f['rside'])) >= 2:
            return 'check: square drawn as separate strokes', None
        return 'check: nothing square drawn (circle, image, appearance only)', None
    z = f['zone']
    if z == 'none' or (tabley and z != 'inside' and not f['close']):
        return ('table: cells with no caption of their own' if tabley else 'no caption nearby'), None
    if v == 'line' or fam == 'texas':
        if z == 'left':
            if not f['colon']:
                return 'line: caption left, no colon', ('type > 9.5pt' if f['capSize'] > 9.5 else 'type <= 9.5pt')
            return 'line: caption left with colon', ('label text matches detect.ts label rule (kind unknown)' if f['labelRegex'] else 'label text fails detect.ts label rule')
        return {'below': 'line: caption under the line', 'right': 'line: caption right of the line', 'above': 'line: caption above the line', 'inside': 'line: printed text inside the blank'}[z], None
    if v in ('box', 'comb'):
        if z == 'left':
            return 'box: label cell (or caption) left of the box', None
        if z == 'above' and f['top']:
            return 'box: caption above the box\'s top rule', None
        if z in ('above', 'inside'):
            sub = []
            if f['capSize'] > 9.5:
                sub.append('caption type > 9.5pt')
            if not f['bottom']:
                sub.append('no rule under')
            return 'box: captioned cell (caption at its top) missed', '; '.join(sub) or 'other'
        return {'below': 'box: caption under the box', 'right': 'box: caption right of the box'}.get(z, 'box: caption ' + z), None
    return 'open area (nothing drawn): caption ' + z, None


def phantom_pattern(p, blanks):
    r = p['rect']
    if p['reason'] in ('partial-v', 'partial-h'):
        return 'phantom: misplaced copy of a real blank'
    below = [b for b in blanks if b['page'] == p['page'] and 0 <= b['rect']['y'] - (r['y'] + r['h']) < 25 and hov(b['rect']['x'], b['rect']['x'] + b['rect']['w'], r['x'], r['x'] + r['w']) > 0.5 * min(r['w'], b['rect']['w'])]
    beside = [b for b in blanks if b['page'] == p['page'] and 0 <= b['rect']['x'] - (r['x'] + r['w']) < 15 and hov(b['rect']['y'], b['rect']['y'] + b['rect']['h'], r['y'], r['y'] + r['h']) > 0]
    if p['source'] == 'cell' and (below or beside):
        return 'phantom: thin cell on a caption, next to the real box'
    if not any(b['page'] == p['page'] for b in blanks):
        return 'phantom: field on a page with no blanks (instructions)'
    if p['kind'] == 'check':
        return 'phantom: check square that is not an answer box'
    return 'phantom: %s field where there is no blank' % p['source']


patterns, subs = collections.Counter(), collections.defaultdict(collections.Counter)
examples, byfam = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
exrect = {}
items = []
for d in score['docs']:
    fam, doc = d['family'], d['file']
    allb = gt_blanks(doc)
    assert len(allb) == d['blanks'], (doc, len(allb), d['blanks'])

    def add(pat, sub, page, rect, item):
        patterns[pat] += 1
        examples[pat][(doc, page)] += 1
        byfam[pat][fam] += 1
        exrect.setdefault((pat, doc, page), rect)
        if sub:
            subs[pat][sub] += 1
        items.append(dict(item, doc=doc, family=fam, pattern=pat, sub=sub, page=page, rect=rect))

    for m in d['missList']:
        checky = m['visual'] == 'check' or m['kind'] in ('check', 'radio')
        g = page_geom(doc, m['page']) if fam != 'scan' else None
        rr = dict(m['rect'], y=m['rect']['y'] + 5, h=11) if fam == 'texas' and not checky else m['rect']
        f = features(g, rr, m['caption'], checky) if g else None
        pat, sub = miss_pattern(fam, m, f, table_cell(allb, m['page'], m['rect']))
        add(pat, sub, m['page'], m['rect'], {'type': 'miss', 'kind': m['kind'], 'visual': m['visual'], 'caption': m['caption'], 'features': f and {k: v for k, v in f.items() if k != 'labelText'}})
    for p in d['phantomList']:
        add(phantom_pattern(p, allb), None, p['page'], p['rect'], {'type': 'phantom', 'kind': p['kind'], 'source': p['source'], 'label': p['label']})
    for u in d['duplicateList']:
        add('duplicate: second field on a taken blank (%s)' % u['field']['source'], None, u['page'], u['field']['rect'], {'type': 'duplicate', 'source': u['field']['source']})

print('%-58s %5s  %-36s %s' % ('pattern', 'n', 'families', 'top examples (doc page: n)'))
for pat, n in patterns.most_common():
    fams = ' '.join('%s %d' % kv for kv in byfam[pat].most_common())
    ex = ', '.join('%s p%d: %d' % (k[0], k[1], c) for k, c in examples[pat].most_common(3))
    print('%-58s %5d  %-36s %s' % (pat[:58], n, fams[:36], ex))
    for s, c in subs[pat].most_common():
        print('%60s %5d  %s' % ('', c, s))
if out_path:
    json.dump({'patterns': [{'pattern': p, 'count': n, 'families': dict(byfam[p]), 'sub': dict(subs[p]),
                             'examples': [{'doc': k[0], 'page': k[1], 'n': c, 'rect': exrect[(p, k[0], k[1])]} for k, c in examples[p].most_common(5)]}
                            for p, n in patterns.most_common()], 'items': items}, open(out_path, 'w'), indent=1)
