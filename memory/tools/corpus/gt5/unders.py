# Print underscore runs (x0,x1,bottom/baseline approx) per page with pdfplumber, plus rect objects.
import sys, pdfplumber
path = sys.argv[1]
pages = [int(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 and sys.argv[2] != 'all' else None
with pdfplumber.open(path) as pdf:
    for i, page in enumerate(pdf.pages, 1):
        if pages and i not in pages: continue
        print(f"=== page {i} size={page.width}x{page.height} rot={page.rotation} bbox={page.bbox}")
        chars = page.chars
        # group by line (top rounded) and find runs of '_'
        runs = []
        cur = None
        for c in sorted(chars, key=lambda c: (round(c['bottom'], 0), c['x0'])):
            if c['text'] == '_':
                if cur and abs(c['bottom'] - cur['bottom']) < 1.5 and c['x0'] - cur['x1'] < 2.0:
                    cur['x1'] = c['x1']; cur['n'] += 1
                else:
                    if cur: runs.append(cur)
                    cur = {'x0': c['x0'], 'x1': c['x1'], 'bottom': c['bottom'], 'top': c['top'], 'n': 1, 'size': c['size']}
            else:
                if cur: runs.append(cur); cur = None
        if cur: runs.append(cur)
        for r in runs:
            if r['n'] >= 2:
                print(f"U x={r['x0']:6.1f}-{r['x1']:6.1f} top={r['top']:6.1f} bottom={r['bottom']:6.1f} n={r['n']} sz={r['size']:.1f}")
        if '-r' in sys.argv:
            for r in page.rects:
                print(f"R x={r['x0']:6.1f}-{r['x1']:6.1f} y={r['top']:6.1f}-{r['bottom']:6.1f} w={r['width']:.1f} h={r['height']:.1f} fill={r.get('fill')} stroke={r.get('stroke')} ncol={r.get('non_stroking_color')}")
