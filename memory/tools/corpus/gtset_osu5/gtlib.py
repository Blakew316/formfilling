# Ground-truth builder helpers. Coordinates: PDF points, origin top-left, y down (same as pagedump / detection).
import json, re, os
import pdfplumber

BASE = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
r1 = lambda v: round(v * 10) / 10

def norm(t):
    t = t.replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"').lower()
    t = re.sub(r'^[^\w#$%&@(]+|[^\w#%)?]+$', '', t)
    return t

CID = re.compile(r'^\(cid:(\d+)\)$')

def chars_to_words(chars, cid_shift=29):
    # decode '(cid:N)' glyphs (subset fonts without ToUnicode) as chr(N + shift), then split into words
    out, cur = [], []
    def flush():
        if cur:
            out.append(dict(text=''.join(c['t'] for c in cur), x0=cur[0]['x0'], x1=cur[-1]['x1'],
                            top=min(c['top'] for c in cur), bottom=max(c['bottom'] for c in cur), chars=list(cur)))
        cur.clear()
    seq = []
    for c in chars:
        m = CID.match(c['text'])
        t = chr(int(m.group(1)) + cid_shift) if m else c['text']
        seq.append(dict(t=t, x0=c['x0'], x1=c['x1'], top=c['top'], bottom=c['bottom']))
    seq.sort(key=lambda c: (round(c['bottom']), c['x0']))
    prev = None
    for c in seq:
        if prev is not None and (abs(c['bottom'] - prev['bottom']) > 2 or c['x0'] - prev['x1'] > 1.6 or c['x0'] < prev['x0'] - 0.5):
            flush()
        if c['t'].isspace():
            flush()
        else:
            cur.append(c)
        prev = c
    flush()
    return out

class GT:
    def __init__(self, slug, dump=None, decode_cid=False):
        self.slug = slug
        self.pdf_path = f'{BASE}/raw/{slug}/form.pdf'
        self.dump = json.load(open(dump or f'{BASE}/pagedump/{slug}.json'))
        self.full = None
        fd = f'{BASE}/work/gtset_osu5_dump/{slug}.json'
        if os.path.exists(fd):
            self.full = json.load(open(fd))
        self.words = {}
        with pdfplumber.open(self.pdf_path) as pdf:
            for i, page in enumerate(pdf.pages):
                segs = self.dump['pages'][i]['segments']
                out = []
                toks = []
                src = chars_to_words(page.chars) if decode_cid else page.extract_words(keep_blank_chars=False, use_text_flow=False, return_chars=True)
                if decode_cid:
                    for w0 in src:
                        w0['chars'] = [dict(text=c['t'], x0=c['x0'], x1=c['x1'], top=c['top'], bottom=c['bottom']) for c in w0['chars']]
                for w0 in src:
                    cur = []
                    for ch in w0['chars'] + [None]:
                        if ch is None or ch['text'] == '_':
                            if cur:
                                toks.append(dict(text=''.join(c['text'] for c in cur), x0=cur[0]['x0'], x1=cur[-1]['x1'],
                                                 top=min(c['top'] for c in cur), bottom=max(c['bottom'] for c in cur)))
                            cur = []
                        else:
                            cur.append(ch)
                for w in toks:
                    bl = None
                    for s in segs:
                        if s['left'] - 2 <= w['x0'] and w['x1'] <= s['right'] + 2 and w['top'] - 2 <= s['baseline'] <= w['bottom'] + 3:
                            bl = s['baseline']; break
                    if bl is None:
                        bl = w['bottom'] - (w['bottom'] - w['top']) * 0.2
                    out.append(dict(text=w['text'], n=norm(w['text']), x0=w['x0'], x1=w['x1'], top=w['top'], bottom=w['bottom'], bl=bl))
                # rows
                out.sort(key=lambda w: (round(w['bl'] / 2), w['x0']))
                self.words[i + 1] = out
        self.blanks = []

    def rows(self, page):
        rows = []
        for w in self.words[page]:
            if rows and abs(rows[-1][0]['bl'] - w['bl']) < 1.5:
                rows[-1].append(w)
            else:
                rows.append([w])
        for r in rows:
            r.sort(key=lambda w: w['x0'])
        return rows

    def find(self, page, phrase, near=None, nth=None):
        toks = [norm(t) for t in phrase.split()]
        toks = [t for t in toks if t]
        cands = []
        for row in self.rows(page):
            row = [w for w in row if w['n']]
            ns = [w['n'] for w in row]
            for i in range(len(row) - len(toks) + 1):
                if all(ns[i + k] == toks[k] for k in range(len(toks))):
                    seg = row[i:i + len(toks)]
                    cands.append(dict(x1=r1(seg[0]['x0']), x2=r1(seg[-1]['x1']), baseline=r1(seg[0]['bl'])))
        if not cands:
            raise ValueError(f'caption not found p{page}: {phrase!r}')
        if nth is not None:
            return cands[nth]
        if near is None:
            if len(cands) > 1:
                raise ValueError(f'ambiguous caption p{page}: {phrase!r} {cands}')
            return cands[0]
        nx, ny = near
        def dist(c):
            dx = 0 if c['x1'] <= nx <= c['x2'] else min(abs(c['x1'] - nx), abs(c['x2'] - nx))
            return dx + 3 * abs(c['baseline'] - ny)
        cands.sort(key=dist)
        return cands[0]

    def add(self, page, rect, kind, caption, find=None, near=None, context=None, section=None, who='applicant', capAt=None, nth=None):
        if capAt is None:
            capAt = self.find(page, find or caption, near=near or (rect[0], rect[1] + rect[3]), nth=nth)
        elif isinstance(capAt, (tuple, list)):
            capAt = dict(x1=r1(capAt[0]), x2=r1(capAt[1]), baseline=r1(capAt[2]))
        b = dict(page=page, kind=kind, caption=caption, context=context, section=section,
                 rect=dict(x=r1(rect[0]), y=r1(rect[1]), w=r1(rect[2]), h=r1(rect[3])), captionAt=capAt, who=who)
        self.blanks.append(b)
        return b

    def cliptop(self, page, x1, x2, y, h):
        # writing area of a line: up to 14pt above it, but not above a drawn line or printed words right over it
        top = y - h
        if self.full:
            pl = self.full['pages'][page - 1]
            for l in pl['hLines'] + pl.get('unders', []):
                ly = l['y'] + (1.0 if l in pl.get('unders', []) else 0)
                if top - 0.01 <= ly <= y - 2 and min(x2, l['x2']) - max(x1, l['x1']) > 2:
                    top = max(top, ly + 0.5)
        for w in self.words[page]:
            if not re.search(r'[A-Za-z0-9]', w['text']):
                continue
            if top - 0.01 <= w['bl'] <= y - 3 and min(x2, w['x1']) - max(x1, w['x0']) > 2:
                top = max(top, w['bl'] + 1.5)
        return top

    def line(self, page, x1, x2, y, kind, caption, h=14, top=None, clip=True, **kw):
        if top is None and clip:
            top = self.cliptop(page, x1, x2, y, h)
        if top is not None:
            h = y - top
        return self.add(page, (x1, y - h, x2 - x1, h), kind, caption, **kw)

    def split(self, page, x1, x2, y, parts, **kw):
        # one drawn line holding several answers named by captions under/over it: parts = [(caption, kind, end_x, extra_kw), ...]
        x = x1
        out = []
        for part in parts:
            cap, kind, end = part[0], part[1], part[2]
            extra = dict(kw)
            if len(part) > 3:
                extra.update(part[3])
            e = x2 if end is None else end
            out.append(self.line(page, x, e, y, kind, cap, **extra))
            x = e
        return out

    def under(self, page, x1, x2, baseline, kind, caption, h=14, off=1.0, **kw):
        # an underscore run: the drawn stroke sits about 1pt under the text baseline (font dependent: off)
        y = baseline + off
        if kw.get('top') is not None:
            h = y - kw.pop('top')
        elif kw.pop('clip', True):
            h = y - self.cliptop(page, x1, x2, y, h)
        kw.pop('top', None)
        if 'near' not in kw and 'capAt' not in kw:
            kw['near'] = (x1, baseline)
        return self.add(page, (x1, y - h, x2 - x1, h), kind, caption, **kw)

    def box(self, page, x, y, w, h, kind, caption, **kw):
        return self.add(page, (x, y, w, h), kind, caption, **kw)

    def write(self):
        out = dict(file=self.slug, family='printed', pdf=self.pdf_path, blanks=self.blanks)
        os.makedirs(f'{BASE}/gt', exist_ok=True)
        with open(f'{BASE}/gt/{self.slug}.json', 'w') as f:
            json.dump(out, f, indent=1, ensure_ascii=False)
        pages = {}
        for b in self.blanks:
            pages[b['page']] = pages.get(b['page'], 0) + 1
        print(f"{self.slug}: total={len(self.blanks)} perPage={dict(sorted(pages.items()))}")
        kinds = {}
        for b in self.blanks:
            kinds[b['kind']] = kinds.get(b['kind'], 0) + 1
        print('kinds', kinds)

    def uncovered(self, tol=3):
        # drawn hLines / underscore runs / small boxes in the full dump that the blanks' rects do not cover
        if not self.full:
            return
        for p in self.full['pages']:
            pg = p['page']
            rects = [b['rect'] for b in self.blanks if b['page'] == pg]
            def cov(x1, x2, y):
                iv = sorted((max(x1, r['x']), min(x2, r['x'] + r['w'])) for r in rects
                            if r['y'] - tol <= y <= r['y'] + r['h'] + tol and min(x2, r['x'] + r['w']) > max(x1, r['x']))
                tot, cur = 0.0, x1
                for a, b in iv:
                    a = max(a, cur)
                    if b > a:
                        tot += b - a; cur = b
                return tot / max(0.1, x2 - x1)
            for l in p['hLines']:
                c = cov(l['x1'], l['x2'], l['y'])
                if c < 0.8:
                    print(f"  p{pg} uncovered H {l['x1']}-{l['x2']} y{l['y']} (cov {c:.2f})")
            for u in p.get('unders', []):
                c = cov(u['x1'], u['x2'], u['y'] + 1)
                if c < 0.8:
                    print(f"  p{pg} uncovered U {u['x1']}-{u['x2']} y{u['y']} (cov {c:.2f})")
            for b in p.get('boxes', []):
                cx, cy = b['x'] + b['w'] / 2, b['y'] + b['h'] / 2
                if not any(r['x'] - tol <= cx <= r['x'] + r['w'] + tol and r['y'] - tol <= cy <= r['y'] + r['h'] + tol for r in rects):
                    print(f"  p{pg} uncovered B x{b['x']} y{b['y']} w{b['w']} h{b['h']}")
