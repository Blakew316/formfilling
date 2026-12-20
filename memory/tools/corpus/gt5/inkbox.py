# Ink bounding box (in PDF points, top-left origin) of dark pixels inside given pt-rects on a page.
# usage: inkbox.py pdf page x0,y0,x1,y1 [x0,y0,x1,y1 ...]   (renders the page once at 576 dpi, cached)
import sys, os, subprocess
from PIL import Image
pdf, page = sys.argv[1], int(sys.argv[2])
DPI = 576
S = DPI / 72.0
cache = f"/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/work/gt5/hi-{abs(hash(pdf)) % 10**8}-{page}"
if not os.path.exists(cache + '.png'):
    subprocess.run(['pdftoppm', '-r', str(DPI), '-f', str(page), '-l', str(page), '-png', '-singlefile', '-gray', pdf, cache], check=True)
im = Image.open(cache + '.png').convert('L')
W, H = im.size
px = im.load()
thr = int(sys.argv[-1][4:]) if sys.argv[-1].startswith('thr=') else 128
for spec in sys.argv[3:]:
    if spec.startswith('thr='): continue
    x0, y0, x1, y1 = (float(v) for v in spec.split(','))
    X0, Y0, X1, Y1 = int(x0 * S), int(y0 * S), int(x1 * S), int(y1 * S)
    xs, ys = [], []
    for y in range(max(0, Y0), min(H, Y1)):
        for x in range(max(0, X0), min(W, X1)):
            if px[x, y] < thr:
                xs.append(x); ys.append(y)
    if not xs:
        print(f"{spec}: no ink"); continue
    bx0, by0, bx1, by1 = min(xs) / S, min(ys) / S, (max(xs) + 1) / S, (max(ys) + 1) / S
    print(f"{spec}: ink x={bx0:.1f}-{bx1:.1f} y={by0:.1f}-{by1:.1f} (w={bx1-bx0:.1f} h={by1-by0:.1f})")
