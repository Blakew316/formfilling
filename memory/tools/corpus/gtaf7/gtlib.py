"""Helpers for writing ground-truth blank lists from a gt_words dump (detection coordinates: points, top-left, y down)."""
import json
import os

S = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
KINDS = {'text', 'name', 'date', 'phone', 'email', 'money', 'number', 'ssn', 'state', 'zip', 'address', 'city',
         'check', 'signature', 'initials', 'multiline'}
WHO = {'applicant', 'landlord', 'agent', 'company', 'other'}


def r1(v):
    return round(v * 10) / 10


class GT:
    def __init__(self, slug):
        self.slug = slug
        self.dump = json.load(open(f'{S}/work/gtw5/{slug}.json'))
        self.blanks = []

    def words(self, page):
        return self.dump['pages'][page - 1]['words']

    def cap(self, page, phrase, y=None, x=None, nth=None):
        """Find the words of `phrase` in order on one visual line; return {x1,x2,baseline}. Picks the hit nearest (x, y).
        Words compare after stripping edge punctuation (':;$_.,()[]*') and case."""
        def norm(t):
            return t.strip(':;$_.,()[]*#').lower()
        toks = [norm(t) for t in phrase.split()]
        ws = self.words(page)
        hits = []
        for i in range(len(ws)):
            if i + len(toks) > len(ws):
                break
            grp = ws[i:i + len(toks)]
            if any(w['line'] != grp[0]['line'] for w in grp):
                continue
            if all(norm(w['t']) == t for w, t in zip(grp, toks)):
                hits.append((grp[0], grp[-1]))
        if not hits:
            raise KeyError(f'{self.slug} p{page}: caption words not found: {phrase!r}')
        if nth is not None:
            a, b = hits[nth]
        else:
            def dist(h):
                a, b = h
                dy = abs(a['b'] - y) if y is not None else 0
                dx = abs(a['x1'] - x) if x is not None else 0
                return dy * 3 + dx
            a, b = min(hits, key=dist)
        return {'x1': a['x1'], 'x2': b['x2'], 'baseline': a['b']}

    def add(self, page, kind, caption, rect, captionAt, context=None, section=None, who='applicant'):
        assert kind in KINDS, kind
        assert who in WHO, who
        x, y, w, h = rect
        assert w > 0 and h > 0, (caption, rect)
        if captionAt is not None and not isinstance(captionAt, dict):
            captionAt = {'x1': captionAt[0], 'x2': captionAt[1], 'baseline': captionAt[2]}
        if captionAt is not None:
            captionAt = {k: r1(v) for k, v in captionAt.items()}
        self.blanks.append({
            'page': page, 'kind': kind, 'caption': caption, 'context': context, 'section': section,
            'rect': {'x': r1(x), 'y': r1(y), 'w': r1(w), 'h': r1(h)},
            'captionAt': captionAt, 'who': who,
        })

    def line(self, page, kind, caption, x1, x2, y, captionAt, above=14, **kw):
        """A blank written on a drawn line or underscore run at y from x1 to x2."""
        self.add(page, kind, caption, (x1, y - above, x2 - x1, above), captionAt, **kw)

    def box(self, page, kind, caption, x1, y1, x2, y2, captionAt, **kw):
        self.add(page, kind, caption, (x1, y1, x2 - x1, y2 - y1), captionAt, **kw)

    def write(self):
        out = {'file': self.slug, 'family': 'printed', 'pdf': f'{S}/raw/{self.slug}/form.pdf', 'blanks': self.blanks}
        os.makedirs(f'{S}/gt', exist_ok=True)
        with open(f'{S}/gt/{self.slug}.json', 'w') as f:
            json.dump(out, f, indent=1)
        per = {}
        for b in self.blanks:
            per[b['page']] = per.get(b['page'], 0) + 1
        print(self.slug, 'total', len(self.blanks), 'per page', dict(sorted(per.items())))
