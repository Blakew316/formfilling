"""Draw a fillable form's ground-truth blanks over its flattened pages (110 dpi renders in corpus/img).

usage: python3 -I overlay.py <slug> [--gt path] [--pages 1,2] [--scale 2] [--crop x0,y0,x1,y1 (pt)] [--out dir]
Each blank is outlined in a colour per 'visual' (line blue, box green, comb purple, check orange, none red) and
labelled with its index in gt['blanks'] (0-based). Writes <out>/<slug>-p<page>.png (or -crop.png).
"""
import glob
import json
import re
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
COL = {'line': (0, 90, 255), 'box': (0, 160, 0), 'comb': (150, 0, 200), 'check': (255, 120, 0), 'none': (230, 0, 0)}
DPI = 110


def arg(name, default=None):
    if name in sys.argv:
        return sys.argv[sys.argv.index(name) + 1]
    return default


def page_png(slug, page):
    pngs = glob.glob(f'{ROOT}/img/{slug}-flat-*.png')
    for p in pngs:
        m = re.search(r'-flat-0*(\d+)\.png$', p)
        if m and int(m.group(1)) == page:
            return p
    raise SystemExit(f'no render for {slug} p{page}')


def main():
    slug = sys.argv[1]
    gt = json.load(open(arg('--gt', f'{ROOT}/gt/{slug}.json')))
    scale = float(arg('--scale', '1'))
    out = arg('--out', f'{ROOT}/work/gtfill/ov')
    only = [int(x) for x in arg('--pages', '').split(',') if x]
    crop = [float(v) for v in arg('--crop', '').split(',') if v]
    pages = sorted({b['page'] for b in gt['blanks']})
    if only:
        pages = [p for p in pages if p in only]
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', max(9, int(9 * scale)))
    k = DPI / 72 * scale
    for page in pages:
        im = Image.open(page_png(slug, page)).convert('RGB')
        if scale != 1:
            im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
        ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        for i, b in enumerate(gt['blanks']):
            if b['page'] != page:
                continue
            r = b['rect']
            c = COL.get(b.get('visual'), (120, 120, 120))
            x0, y0, x1, y1 = r['x'] * k, r['y'] * k, (r['x'] + r['w']) * k, (r['y'] + r['h']) * k
            lw = max(1, int(scale))
            g = 2 * scale  # corner marks just outside the rect, so the page's own rules stay visible
            L = max(3.0, min(8 * scale, (x1 - x0) / 3, (y1 - y0) / 2 + 3))
            for (cx, cy, sx, sy) in ((x0 - g, y0 - g, 1, 1), (x1 + g, y0 - g, -1, 1), (x0 - g, y1 + g, 1, -1), (x1 + g, y1 + g, -1, -1)):
                d.line([(cx, cy), (cx + sx * L, cy)], fill=c + (255,), width=lw)
                d.line([(cx, cy), (cx, cy + sy * L)], fill=c + (255,), width=lw)
            t = str(i)
            tw = d.textlength(t, font=font)
            tx, ty = (x0 + 3 * scale, y0 - font.size - 2 * scale) if y0 > font.size + 4 else (x0 + 3 * scale, y1 + 2 * scale)
            d.rectangle([tx - 1, ty, tx + tw + 1, ty + font.size + 1], fill=(255, 255, 255, 150))
            d.text((tx, ty), t, fill=c + (255,), font=font)
        im = Image.alpha_composite(im.convert('RGBA'), ov).convert('RGB')
        if crop:
            im = im.crop([int(v * k) for v in crop])
            im.save(f'{out}/{slug}-p{page}-crop.png')
        else:
            im.save(f'{out}/{slug}-p{page}.png')
        print(f'{out}/{slug}-p{page}{"-crop" if crop else ""}.png', im.size)


main()
