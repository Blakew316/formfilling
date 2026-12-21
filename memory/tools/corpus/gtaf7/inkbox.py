"""Measure the ink bounding box (in points) of glyph boxes in a page image.
usage: python3 -I inkbox.py <png> x1 y1 x2 y2 [x1 y1 x2 y2 ...]   (search windows in points)
Prints the tight bbox of dark pixels inside each window, in points (110 dpi)."""
import sys
import numpy as np
from PIL import Image

k = 110 / 72
im = np.asarray(Image.open(sys.argv[1]).convert('L')).astype(int)
a = [float(v) for v in sys.argv[2:]]
for i in range(0, len(a), 4):
    x1, y1, x2, y2 = a[i:i + 4]
    X1, Y1, X2, Y2 = int(x1 * k), int(y1 * k), int(x2 * k) + 1, int(y2 * k) + 1
    sub = im[Y1:Y2, X1:X2]
    ys, xs = np.nonzero(sub < 128)
    if len(xs) == 0:
        print('none', x1, y1, x2, y2)
        continue
    bx1, bx2 = (X1 + xs.min()) / k, (X1 + xs.max() + 1) / k
    by1, by2 = (Y1 + ys.min()) / k, (Y1 + ys.max() + 1) / k
    print('win %.1f,%.1f-%.1f,%.1f -> x=%.1f y=%.1f x2=%.1f y2=%.1f (w=%.1f h=%.1f)' % (x1, y1, x2, y2, bx1, by1, bx2, by2, bx2 - bx1, by2 - by1))
