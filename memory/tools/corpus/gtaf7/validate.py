"""Validate gt files and list their blanks compactly. usage: python3 -I validate.py <slug> [--list]"""
import json
import sys

S = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
KINDS = {'text', 'name', 'date', 'phone', 'email', 'money', 'number', 'ssn', 'state', 'zip', 'address', 'city',
         'check', 'signature', 'initials', 'multiline'}
slug = sys.argv[1]
d = json.load(open(f'{S}/gt/{slug}.json'))
dump = json.load(open(f'{S}/work/gtw5/{slug}.json'))
assert set(d.keys()) == {'file', 'family', 'pdf', 'blanks'}, d.keys()
assert d['file'] == slug and d['family'] == 'printed'
prob = 0
for i, b in enumerate(d['blanks']):
    assert set(b.keys()) == {'page', 'kind', 'caption', 'context', 'section', 'rect', 'captionAt', 'who'}, b.keys()
    pg = dump['pages'][b['page'] - 1]
    r, ca = b['rect'], b['captionAt']
    msgs = []
    if b['kind'] not in KINDS:
        msgs.append('kind')
    if not (0 <= r['x'] and r['x'] + r['w'] <= pg['width'] + 0.5 and 0 <= r['y'] and r['y'] + r['h'] <= pg['height'] + 0.5):
        msgs.append('rect off page')
    if ca is None:
        msgs.append('no captionAt')
    else:
        if not (ca['x1'] < ca['x2']):
            msgs.append('captionAt x')
        cy = ca['baseline']
        dy = min(abs(cy - r['y']), abs(cy - (r['y'] + r['h'])), 0 if r['y'] <= cy <= r['y'] + r['h'] else 1e9)
        if dy > 40 and b['kind'] != 'text':
            msgs.append(f'caption far dy={dy:.0f}')
    if not b['caption'] or b['caption'] != b['caption'].strip() or b['caption'].endswith(':'):
        msgs.append('caption format')
    if msgs:
        prob += 1
        print('PROBLEM', i + 1, b['caption'], msgs)
    if '--list' in sys.argv:
        print('%3d p%d %-9s %-44s ctx=%-28s sec=%-22s who=%-9s r=%.1f,%.1f,%.1f,%.1f cap@%.1f-%.1f/%.1f' % (
            i + 1, b['page'], b['kind'], b['caption'][:44], (b['context'] or '')[:28], (b['section'] or '')[:22], b['who'],
            r['x'], r['y'], r['w'], r['h'], ca['x1'], ca['x2'], ca['baseline']))
# duplicate rects
seen = {}
for i, b in enumerate(d['blanks']):
    k = (b['page'], round(b['rect']['x']), round(b['rect']['y']), round(b['rect']['w']), round(b['rect']['h']))
    if k in seen:
        print('DUPLICATE rect', seen[k] + 1, i + 1)
        prob += 1
    seen[k] = i
# overlapping blanks (same page, IoU > 0.3)
bl = d['blanks']
for i in range(len(bl)):
    for j in range(i + 1, len(bl)):
        a, c = bl[i], bl[j]
        if a['page'] != c['page']:
            continue
        A, C = a['rect'], c['rect']
        x1 = max(A['x'], C['x']); y1 = max(A['y'], C['y'])
        x2 = min(A['x'] + A['w'], C['x'] + C['w']); y2 = min(A['y'] + A['h'], C['y'] + C['h'])
        inter = max(0, x2 - x1) * max(0, y2 - y1)
        if inter > 0.3 * min(A['w'] * A['h'], C['w'] * C['h']):
            print('OVERLAP', i + 1, j + 1, a['caption'], '|', c['caption'])
            prob += 1
per = {}
for b in bl:
    per[b['page']] = per.get(b['page'], 0) + 1
print(slug, 'blanks', len(bl), 'per page', dict(sorted(per.items())), 'problems', prob)
