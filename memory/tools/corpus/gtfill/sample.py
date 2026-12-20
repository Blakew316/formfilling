"""Pick N blanks from a fillable ground-truth file (seeded by slug) and draw each on a zoomed crop of its 110 dpi
flattened page render, stacked into one sheet: work/gtfill/sample/<slug>.png (+ <slug>.json listing the picks).

usage: python3 -I sample.py <slug> [--n 5] [--seed S]
The sampled blank gets magenta corner marks drawn just outside its rect; other blanks on the crop get thin gray
marks. Each crop is labelled '#i kind/visual name | tooltip' so a reviewer can judge whether the blank marks a real
place on the printed page and whether 'visual' (line/box/comb/check/none) describes what is drawn there.
"""
import argparse
import glob
import json
import os
import random

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DPI_SCALE = 110 / 72


def page_image(slug, page, npages):
    """The pdftoppm render for a page; documents of 10+ pages use zero-padded page numbers."""
    names = [f'{slug}-flat-{page}.png', f'{slug}-flat-{page:02d}.png', f'{slug}-flat-{page:03d}.png']
    for n in names:
        p = os.path.join(ROOT, 'img', n)
        if os.path.exists(p):
            return Image.open(p).convert('RGB')
    raise FileNotFoundError(f'no render for {slug} p{page} ({npages} pages)')


def corners(d, x0, y0, x1, y1, color, w, k=7):
    """Corner marks just outside a rectangle (keeps the page's own rules visible)."""
    for (cx, cy, sx, sy) in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
        d.line([(cx, cy), (cx + sx * k, cy)], fill=color, width=w)
        d.line([(cx, cy), (cx, cy + sy * k)], fill=color, width=w)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('slug')
    ap.add_argument('--n', type=int, default=5)
    ap.add_argument('--seed', default=None)
    a = ap.parse_args()
    g = json.load(open(os.path.join(ROOT, 'gt', a.slug + '.json')))
    bl = g['blanks']
    rnd = random.Random(a.seed or a.slug)
    picks = sorted(rnd.sample(range(len(bl)), min(a.n, len(bl))))
    npages = max(b['page'] for b in bl)
    font = ImageFont.load_default()
    crops = []
    zoom = 2
    for i in picks:
        b = bl[i]
        r = b['rect']
        img = page_image(a.slug, b['page'], npages)
        mx, my = max(70, r['w'] * 0.4), max(28, r['h'] * 1.2)
        X0, Y0 = max(0, r['x'] - mx), max(0, r['y'] - my)
        X1, Y1 = r['x'] + r['w'] + mx, r['y'] + r['h'] + my
        box = [int(v * DPI_SCALE) for v in (X0, Y0, X1, Y1)]
        box[2], box[3] = min(box[2], img.width), min(box[3], img.height)
        c = img.crop(box).resize(((box[2] - box[0]) * zoom, (box[3] - box[1]) * zoom), Image.LANCZOS)
        d = ImageDraw.Draw(c)
        s = DPI_SCALE * zoom
        for j, o in enumerate(bl):
            if o['page'] != b['page'] or j == i:
                continue
            q = o['rect']
            if q['x'] + q['w'] < X0 or q['x'] > X1 or q['y'] + q['h'] < Y0 or q['y'] > Y1:
                continue
            corners(d, (q['x'] - X0) * s - 2, (q['y'] - Y0) * s - 2, (q['x'] + q['w'] - X0) * s + 2,
                    (q['y'] + q['h'] - Y0) * s + 2, (150, 150, 150), 1, 5)
        corners(d, (r['x'] - X0) * s - 3, (r['y'] - Y0) * s - 3, (r['x'] + r['w'] - X0) * s + 3,
                (r['y'] + r['h'] - Y0) * s + 3, (230, 0, 200), 3, 9)
        label = f"#{i} p{b['page']} {b['kind']}/{b['visual']} {b.get('name', '')[:60]} | {b.get('tooltip', '')[:70]}"
        if b.get('option'):
            label += f" opt={str(b['option'])[:30]}"
        head = Image.new('RGB', (max(c.width, 900), 16), (255, 255, 210))
        ImageDraw.Draw(head).text((3, 2), label, fill=(0, 0, 0), font=font)
        crops.append((head, c))
    W = max(max(h.width, c.width) for h, c in crops)
    H = sum(h.height + c.height + 6 for h, c in crops)
    sheet = Image.new('RGB', (W, H), (90, 90, 90))
    y = 0
    for h, c in crops:
        sheet.paste(h, (0, y))
        y += h.height
        sheet.paste(c, (0, y))
        y += c.height + 6
    out = os.path.join(ROOT, 'work', 'gtfill', 'sample')
    os.makedirs(out, exist_ok=True)
    sheet.save(os.path.join(out, a.slug + '.png'))
    json.dump({'slug': a.slug, 'picks': picks}, open(os.path.join(out, a.slug + '.json'), 'w'))
    print(a.slug, picks, sheet.size)


if __name__ == '__main__':
    main()
