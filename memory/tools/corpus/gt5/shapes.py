# List vector shapes (rects, curves, lines) on a page with pdfplumber, top-left origin.
import sys, pdfplumber
path, pg = sys.argv[1], int(sys.argv[2])
kind = sys.argv[3] if len(sys.argv) > 3 else 'all'
with pdfplumber.open(path) as pdf:
    page = pdf.pages[pg - 1]
    if kind in ('all', 'rect'):
        for r in page.rects:
            print(f"R x={r['x0']:6.1f}-{r['x1']:6.1f} y={r['top']:6.1f}-{r['bottom']:6.1f} w={r['width']:5.1f} h={r['height']:5.1f} fill={r.get('fill')} stroke={r.get('stroke')} lw={r.get('linewidth')}")
    if kind in ('all', 'curve'):
        for c in page.curves:
            print(f"C x={c['x0']:6.1f}-{c['x1']:6.1f} y={c['top']:6.1f}-{c['bottom']:6.1f} w={c['width']:5.1f} h={c['height']:5.1f} fill={c.get('fill')} stroke={c.get('stroke')} n={len(c.get('pts', []))}")
    if kind in ('all', 'line'):
        for l in page.lines:
            print(f"L x={l['x0']:6.1f}-{l['x1']:6.1f} y={l['top']:6.1f}-{l['bottom']:6.1f} lw={l.get('linewidth')}")
    print('images:', [(round(i['x0'],1), round(i['top'],1), round(i['x1'],1), round(i['bottom'],1)) for i in page.images])
