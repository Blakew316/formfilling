"""Print one page of a gt_words dump in a readable form.
usage: python3 -I gtview.py <dump.json> <page> [what...]   what in: seg words h rawh v boxes cells unders images (default: seg h v boxes cells unders images)
optional region filter: y0=.. y1=.. x0=.. x1=..
"""
import json
import sys

d = json.load(open(sys.argv[1]))
pn = int(sys.argv[2])
args = sys.argv[3:]
flt = {}
what = []
for a in args:
    if '=' in a:
        k, v = a.split('=')
        flt[k] = float(v)
    else:
        what.append(a)
if not what:
    what = ['seg', 'h', 'v', 'boxes', 'cells', 'unders', 'images']
p = d['pages'][pn - 1]
print('PAGE', p['page'], p['width'], p['height'])
y0 = flt.get('y0', -1e9)
y1 = flt.get('y1', 1e9)
x0 = flt.get('x0', -1e9)
x1 = flt.get('x1', 1e9)


def iny(y):
    return y0 <= y <= y1


def inx(a, b):
    return b >= x0 and a <= x1


if 'seg' in what:
    for s in p['segments']:
        if iny(s['baseline']) and inx(s['left'], s['right']):
            print('S L%-3d b=%6.1f [%6.1f-%6.1f] sz%4.1f |%s|' % (s['line'], s['baseline'], s['left'], s['right'], s['size'], s['text']))
if 'words' in what:
    for w in p['words']:
        if iny(w['b']) and inx(w['x1'], w['x2']):
            print('W L%-3d b=%6.1f [%6.1f-%6.1f] %s' % (w['line'], w['b'], w['x1'], w['x2'], w['t']))
if 'h' in what:
    for h in p['hLines']:
        if iny(h['y']) and inx(h['x1'], h['x2']):
            print('H y=%6.1f x=%6.1f-%6.1f (w=%.1f)' % (h['y'], h['x1'], h['x2'], h['x2'] - h['x1']))
if 'rawh' in what:
    for h in p['rawH']:
        if iny(h['y']) and inx(h['x1'], h['x2']):
            print('RH y=%6.1f x=%6.1f-%6.1f (w=%.1f)' % (h['y'], h['x1'], h['x2'], h['x2'] - h['x1']))
if 'v' in what:
    for v in p['vLines']:
        if (v['y2'] >= y0 and v['y1'] <= y1) and inx(v['x'], v['x']):
            print('V x=%6.1f y=%6.1f-%6.1f (h=%.1f)' % (v['x'], v['y1'], v['y2'], v['y2'] - v['y1']))
for k in ('boxes', 'cells', 'images'):
    if k in what:
        for r in p[k]:
            if (r['y'] + r['h'] >= y0 and r['y'] <= y1) and inx(r['x'], r['x'] + r['w']):
                print('%s x=%6.1f y=%6.1f w=%5.1f h=%5.1f  (x2=%.1f y2=%.1f)' % (k[:3].upper(), r['x'], r['y'], r['w'], r['h'], r['x'] + r['w'], r['y'] + r['h']))
if 'unders' in what:
    for u in p['unders']:
        if iny(u['y']) and inx(u['x1'], u['x2']):
            print('U y=%6.1f x=%6.1f-%6.1f' % (u['y'], u['x1'], u['x2']))
