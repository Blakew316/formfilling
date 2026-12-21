# Compares blanks the app showed in Chromium (scan_app.cjs output) with the scorer's Node run (score.json "fields").
# usage: python3 -I compare_app.py <score.json> <app.json> [<app.json> ...]
import json, sys

score = json.load(open(sys.argv[1]))
docs = {d['file']: d for d in score['docs']}


def iou(a, b):
    ix = max(0, min(a['x'] + a['w'], b['x'] + b['w']) - max(a['x'], b['x']))
    iy = max(0, min(a['y'] + a['h'], b['y'] + b['h']) - max(a['y'], b['y']))
    i = ix * iy
    return i / (a['w'] * a['h'] + b['w'] * b['h'] - i) if i > 0 else 0.0


total = {'node': 0, 'app': 0, 'same': 0, 'close': 0}
for path in sys.argv[2:]:
    for r in json.load(open(path)):
        d = docs.get(r['name'] + '-scan') or docs.get(r['name'])
        if not d or r.get('outcome') != 'workspace':
            print(r['name'], 'skipped', r.get('outcome'), r.get('error'))
            continue
        app = []
        for p in r['pages']:
            pw, ph = d['pageSizes'][p['page']]
            z = p['cssW'] / pw
            for s in p['slots']:
                app.append({'page': p['page'] + 1, 'id': s['id'], 'label': s['label'],
                            'rect': {'x': s['left'] / z, 'y': s['top'] / z, 'w': s['width'] / z, 'h': s['height'] / z}})
        node = d['fieldList']
        pairs = sorted(((iou(a['rect'], n['rect']), i, j) for i, a in enumerate(app) for j, n in enumerate(node) if a['page'] == n['page']), reverse=True)
        ua, un, m = set(), set(), []
        for o, i, j in pairs:
            if o < 0.5 or i in ua or j in un:
                continue
            ua.add(i); un.add(j); m.append((o, app[i], node[j]))
        same = sum(1 for o, a, n in m if o >= 0.98)
        dmax = max([max(abs(a['rect'][k] - n['rect'][k]) for k in 'xywh') for o, a, n in m] or [0])
        ids = sum(1 for o, a, n in m if a['id'] == n['id'])
        # The app's aria-label is the field's label, or "Fill" without one (", already filled" added for filled blanks).
        labels = sum(1 for o, a, n in m if a['label'].replace(', already filled', '') == (n['label'] or 'Fill'))
        print(f"{d['file']}: app={len(app)} node={len(node)} matched={len(m)} iou>=.98={same} max|d|={dmax:.2f}pt sameId={ids} sameLabel={labels} appOnly={len(app) - len(m)} nodeOnly={len(node) - len(m)} appSecs={r['secs']}")
        for i, a in enumerate(app):
            if i not in ua:
                print('   app only ', a['page'], {k: round(v, 1) for k, v in a['rect'].items()}, a['label'])
        for j, n in enumerate(node):
            if j not in un:
                print('   node only', n['page'], n['rect'], n['label'])
        total['node'] += len(node); total['app'] += len(app); total['same'] += same; total['close'] += len(m)
print('TOTAL', total)
