# Print a page's text rows, drawn lines, boxes in detection coords (pt, top-left origin, y down).
# usage: python3 -I gtview.py <dump.json from corpus_gt test> [page]
import json, sys
d = json.load(open(sys.argv[1]))
only = int(sys.argv[2]) if len(sys.argv) > 2 else None
for p in d['pages']:
    if only and p['page'] != only: continue
    print(f"=== page {p['page']} {p['width']}x{p['height']}")
    items = []
    for s in p['segments']:
        items.append((s['baseline'], 0, f"T {s['left']:6.1f}-{s['right']:6.1f} b{s['baseline']:6.1f} s{s['size']:4.1f} | {s['text']}"))
    for l in p['hLines']:
        items.append((l['y'], 1, f"H {l['x1']:6.1f}-{l['x2']:6.1f} y{l['y']:6.1f}  (w{l['x2']-l['x1']:.1f})"))
    for u in p.get('unders', []):
        items.append((u['y'], 2, f"U {u['x1']:6.1f}-{u['x2']:6.1f} y{u['y']:6.1f}"))
    for b in p.get('boxes', []):
        items.append((b['y'] + b['h'], 3, f"B x{b['x']:6.1f} y{b['y']:6.1f} w{b['w']:5.1f} h{b['h']:5.1f}"))
    for c in p.get('cells', []):
        items.append((c['y'] + c['h'], 4, f"C x{c['x']:6.1f} y{c['y']:6.1f} w{c['w']:5.1f} h{c['h']:5.1f}"))
    for v in p['vLines']:
        items.append((v['y2'], 5, f"V x{v['x']:6.1f} y{v['y1']:6.1f}-{v['y2']:6.1f}"))
    items.sort(key=lambda t: (t[0], t[1]))
    for _, _, s in items:
        print(s)
