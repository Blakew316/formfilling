import json, sys
d = json.load(open(sys.argv[1]))
pg = int(sys.argv[2]) if len(sys.argv) > 2 else None
for p in d['pages']:
    if pg and p['page'] != pg: continue
    print(f"=== page {p['page']} {p['width']}x{p['height']}  segs={len(p['segments'])} h={len(p['hLines'])} v={len(p['vLines'])}")
    items = []
    for s in p['segments']:
        items.append((s['baseline'], s['left'], f"T b={s['baseline']:6.1f} x={s['left']:6.1f}-{s['right']:6.1f} sz={s['size']:4.1f} L{s.get('line')} | {s['text']}"))
    for h in p['hLines']:
        items.append((h['y'], h['x1'], f"H y={h['y']:6.1f} x={h['x1']:6.1f}-{h['x2']:6.1f} (w={h['x2']-h['x1']:.1f})"))
    if '-v' in sys.argv:
        for v in p['vLines']:
            items.append((v['y1'], v['x'], f"V x={v['x']:6.1f} y={v['y1']:6.1f}-{v['y2']:6.1f}"))
    items.sort(key=lambda t: (round(t[0],0), t[1]))
    for it in items: print(it[2])
