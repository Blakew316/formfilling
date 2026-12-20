# Words (pdfplumber) with x0/x1 and the baseline of the pagedump segment they belong to; plus rects/curves.
# usage: python3 -I gtwords.py <form.pdf> <pagedump.json> <page> [rects]
import json, sys
import pdfplumber
pdf_path, dump_path, pageno = sys.argv[1], sys.argv[2], int(sys.argv[3])
show_rects = len(sys.argv) > 4
d = json.load(open(dump_path))
segs = d['pages'][pageno - 1]['segments']
with pdfplumber.open(pdf_path) as pdf:
    page = pdf.pages[pageno - 1]
    print('page bbox', page.bbox, 'mediabox', page.mediabox, 'rotation', page.rotation)
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False, extra_attrs=['size'])
    rows = []
    for w in words:
        best = None
        for s in segs:
            if s['left'] - 2 <= w['x0'] and w['x1'] <= s['right'] + 2 and w['top'] - 2 <= s['baseline'] <= w['bottom'] + 3:
                best = s; break
        bl = best['baseline'] if best else None
        rows.append((bl if bl is not None else w['bottom'], w['x0'], w, bl))
    rows.sort(key=lambda r: (round(r[0], 0), r[1]))
    for _, _, w, bl in rows:
        print(f"W {w['x0']:6.1f}-{w['x1']:6.1f} top{w['top']:6.1f} bot{w['bottom']:6.1f} bl{bl if bl is not None else '  ?  '} s{w['size']:.1f} | {w['text']}")
    if show_rects:
        for r in sorted(page.rects, key=lambda r: (r['top'], r['x0'])):
            print(f"R x{r['x0']:6.1f}-{r['x1']:6.1f} y{r['top']:6.1f}-{r['bottom']:6.1f} w{r['width']:5.1f} h{r['height']:5.1f} fill={r.get('fill')} stroke={r.get('stroke')} nsc={r.get('non_stroking_color')}")
        for c in sorted(page.curves, key=lambda r: (r['top'], r['x0'])):
            print(f"Q x{c['x0']:6.1f}-{c['x1']:6.1f} y{c['top']:6.1f}-{c['bottom']:6.1f} w{c['width']:5.1f} h{c['height']:5.1f} fill={c.get('fill')} stroke={c.get('stroke')} pts={len(c.get('pts', []))}")
        for l in sorted(page.lines, key=lambda r: (r['top'], r['x0'])):
            print(f"L x{l['x0']:6.1f}-{l['x1']:6.1f} y{l['top']:6.1f}-{l['bottom']:6.1f} lw{l.get('linewidth')}")
