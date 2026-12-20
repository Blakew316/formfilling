# Ground-truth builder helpers for printed forms. Coordinates: PDF points, origin top-left, y down.
# Run builders with: python3 -I build_<slug>.py  (this file is imported via sys.path insert by the builder).
import json, os, re, sys
import pdfplumber

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
KINDS = {'text', 'name', 'date', 'phone', 'email', 'money', 'number', 'ssn', 'state', 'zip', 'address', 'city',
         'check', 'signature', 'initials', 'multiline'}
WHO = {'applicant', 'landlord', 'agent', 'company', 'other'}
LINE_H = 14.0
UNDER_DROP = 1.5  # an underscore glyph's stroke sits about 1.5pt under the text baseline


def r1(v):
    return round(v * 10) / 10


class Doc:
    def __init__(self, slug):
        self.slug = slug
        self.pdf = f'{ROOT}/raw/{slug}/form.pdf'
        self.dump = json.load(open(f'{ROOT}/pagedump/{slug}.json'))
        self.blanks = []
        self.circles = []
        self.words = {}
        self.rows = {}
        with pdfplumber.open(self.pdf) as pdf:
            for i, page in enumerate(pdf.pages, 1):
                H = page.height
                chars = []
                for c in page.chars:
                    m = c.get('matrix')
                    base = (H - m[5]) if m else c['bottom']
                    t = c['text']
                    if t.startswith('(cid:'):
                        t = '\u25a1'  # a glyph from a symbol font (a box) -> placeholder
                    chars.append({'t': t, 'x0': c['x0'], 'x1': c['x1'], 'b': base, 'size': c['size'],
                                  'up': c.get('upright', True)})
                rows = []
                for c in sorted(chars, key=lambda c: c['b']):
                    if not c['up']:
                        continue
                    for r in rows:
                        if abs(r['b'] - c['b']) < 1.6:
                            r['c'].append(c)
                            break
                    else:
                        rows.append({'b': c['b'], 'c': [c]})
                built = []
                for r in rows:
                    cs = sorted(r['c'], key=lambda c: c['x0'])
                    text, xs, bs = '', [], []
                    prev = None
                    for c in cs:
                        if prev is not None and c['t'] != ' ' and text and text[-1] != ' ' and c['x0'] - prev['x1'] > 0.22 * c['size']:
                            text += ' '
                            xs.append((prev['x1'], c['x0']))
                            bs.append(prev['b'])
                        for ch in c['t']:
                            text += ch
                            xs.append((c['x0'], c['x1']))
                            bs.append(c['b'])
                        prev = c
                    text = text.replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"')
                    built.append({'b': r['b'], 'text': text, 'xs': xs, 'bs': bs})
                self.rows[i] = built

    # ---- caption lookup -------------------------------------------------------------------------
    def find(self, page, phrase, near=None, upright=True):
        """Locate a phrase on one printed row (spaces flexible, whole words). Returns {'x1','x2','baseline'};
        `near`=(x,y) picks the closest match when the phrase repeats."""
        import re as _re
        toks = [_re.escape(t) for t in phrase.split()]
        pat = r'\s*'.join(toks)
        if phrase[0].isalnum():
            pat = r'(?<![A-Za-z0-9])' + pat
        if phrase[-1].isalnum():
            pat = pat + r'(?![A-Za-z0-9])'
        hits = []
        for r in self.rows[page]:
            for m in _re.finditer(pat, r['text']):
                a, b = m.start(), m.end() - 1
                while r['text'][a] == ' ':
                    a += 1
                # baseline of the matched glyphs themselves (a row may merge glyphs up to 1.6pt apart)
                gb = sorted(r['bs'][i] for i in range(a, b + 1) if r['text'][i] != ' ')
                # captionAt covers the words only: a trailing ':' or '$' is left out of x2 ('end' keeps it, for layout)
                t = b
                while t > a and r['text'][t] in ' :$':
                    t -= 1
                hits.append({'x1': r1(r['xs'][a][0]), 'x2': r1(r['xs'][t][1]), 'baseline': r1(gb[len(gb) // 2]),
                             'end': r1(r['xs'][b][1])})
        if not hits:
            raise KeyError(f'p{page}: phrase not found: {phrase!r}')
        if near is None:
            if len(hits) > 1:
                raise KeyError(f'p{page}: phrase {phrase!r} found {len(hits)} times; pass near=')
            return hits[0]
        nx, ny = near
        hits.sort(key=lambda h: (abs((h['x1'] + h['x2']) / 2 - nx) + 2 * abs(h['baseline'] - ny)))
        return hits[0]

    def cap(self, page, *phrases, near=None, base='last'):
        """Union of several phrases (e.g. a caption over two rows). baseline = last row's unless base='first'."""
        found = []
        for p in phrases:
            if isinstance(p, dict):
                found.append(p)
            else:
                found.append(self.find(page, p, near=near))
        x1 = min(f['x1'] for f in found)
        x2 = max(f['x2'] for f in found)
        end = max(f.get('end', f['x2']) for f in found)
        bl = sorted(f['baseline'] for f in found)
        return {'x1': x1, 'x2': x2, 'baseline': bl[-1] if base == 'last' else bl[0], 'end': end}

    # ---- blanks ---------------------------------------------------------------------------------
    def _add(self, lst, page, kind, caption, rect, cap, context=None, section=None, who='applicant'):
        assert kind in KINDS, kind
        assert who in WHO, who
        assert rect['w'] > 0 and rect['h'] > 0, rect
        caption = caption.strip()
        caption = re.sub(r'[\s:$]+$', '', caption)
        if cap is not None:
            cap = {'x1': cap['x1'], 'x2': cap['x2'], 'baseline': cap['baseline']}
        lst.append({'page': page, 'kind': kind, 'caption': caption, 'context': context, 'section': section,
                    'rect': {k: r1(v) for k, v in rect.items()},
                    'captionAt': cap, 'who': who})
        return lst[-1]

    def line(self, page, x1, x2, y, kind, caption, cap, **kw):
        """A drawn rule at y (or an underscore stroke): the writing area is the 14pt above it."""
        return self._add(self.blanks, page, kind, caption, {'x': x1, 'y': y - LINE_H, 'w': x2 - x1, 'h': LINE_H}, cap, **kw)

    def under(self, page, x1, x2, baseline, kind, caption, cap, **kw):
        """An underscore run whose text baseline is `baseline`."""
        return self.line(page, x1, x2, baseline + UNDER_DROP, kind, caption, cap, **kw)

    def box(self, page, x1, y1, x2, y2, kind, caption, cap, **kw):
        return self._add(self.blanks, page, kind, caption, {'x': x1, 'y': y1, 'w': x2 - x1, 'h': y2 - y1}, cap, **kw)

    def circle(self, page, word_hit, caption, cap=None, pad=1.5, **kw):
        """An option printed to be circled (no drawn box): the rect is the word's box, padded."""
        w = word_hit
        top = w['baseline'] - 9.0
        rect = {'x': w['x1'] - pad, 'y': top - pad, 'w': (w['x2'] - w['x1']) + 2 * pad, 'h': 11.5 + 2 * pad}
        return self._add(self.circles, page, 'check', caption, rect, cap or w, **kw)

    # ---- output ---------------------------------------------------------------------------------
    def order(self):
        """Reading order: by page, then rows (rect centre), left to right; rows group within 4pt."""
        pass

    def write(self):
        out = {'file': self.slug, 'family': 'printed', 'pdf': self.pdf, 'blanks': self.blanks}
        if self.circles:
            out['circleChoices'] = self.circles
        os.makedirs(f'{ROOT}/gt', exist_ok=True)
        with open(f'{ROOT}/gt/{self.slug}.json', 'w') as f:
            json.dump(out, f, indent=1)
        pages = {}
        for b in self.blanks:
            pages[b['page']] = pages.get(b['page'], 0) + 1
        cp = {}
        for b in self.circles:
            cp[b['page']] = cp.get(b['page'], 0) + 1
        print(f'{self.slug}: blanks={len(self.blanks)} perPage={dict(sorted(pages.items()))} circles={len(self.circles)} {dict(sorted(cp.items()))}')


def symbol_chars(pdf_path, page_no, font_sub):
    """Glyphs drawn from a symbol font (e.g. ZapfDingbats boxes): [{'x0','x1','b','size','t'}], top-left origin."""
    out = []
    with pdfplumber.open(pdf_path) as pdf:
        page = pdf.pages[page_no - 1]
        H = page.height
        for c in page.chars:
            if font_sub.lower() not in c['fontname'].lower():
                continue
            m = c.get('matrix')
            out.append({'x0': c['x0'], 'x1': c['x1'], 'b': (H - m[5]) if m else c['bottom'], 'size': c['size'], 't': c['text']})
    return out
