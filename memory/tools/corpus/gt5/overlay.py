# Draw a gt file's blanks on the page images: blue = blank rect (index label), green = captionAt, red = circle choice.
# usage: python3 -I overlay.py <slug> [page] [crop WxH+X+Y in px] [scale]
import json, sys
from PIL import Image, ImageDraw, ImageFont

ROOT = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
OUT = f'{ROOT}/work/gt5'
S = 110 / 72.0
slug = sys.argv[1]
only = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2] != 'all' else None
crop = sys.argv[3] if len(sys.argv) > 3 else None
scale = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
gt = json.load(open(f'{ROOT}/gt/{slug}.json'))
pages = sorted({b['page'] for b in gt['blanks']} | {b['page'] for b in gt.get('circleChoices', [])})
import glob
allpages = sorted(int(p.rsplit('-', 1)[1].split('.')[0]) for p in glob.glob(f'{ROOT}/img/{slug}-*.png'))
try:
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 11)
except Exception:
    font = ImageFont.load_default()
for pg in allpages:
    if only and pg != only:
        continue
    im = Image.open(f'{ROOT}/img/{slug}-{pg}.png').convert('RGB')
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    for i, b in enumerate(gt['blanks']):
        if b['page'] != pg:
            continue
        r = b['rect']
        x0, y0, x1, y1 = r['x'] * S, r['y'] * S, (r['x'] + r['w']) * S, (r['y'] + r['h']) * S
        d.rectangle([x0, y0, x1, y1], fill=(0, 90, 255, 50), outline=(0, 60, 255, 255), width=1)
        c = b.get('captionAt')
        if c:
            d.line([c['x1'] * S, c['baseline'] * S + 1, c['x2'] * S, c['baseline'] * S + 1], fill=(0, 170, 0, 255), width=2)
        d.text((x0 + 1, y0 + 1), str(i), fill=(200, 0, 120, 255), font=font)
    for i, b in enumerate(gt.get('circleChoices', [])):
        if b['page'] != pg:
            continue
        r = b['rect']
        d.ellipse([r['x'] * S, r['y'] * S, (r['x'] + r['w']) * S, (r['y'] + r['h']) * S], outline=(255, 0, 0, 255), width=2)
    im = Image.alpha_composite(im.convert('RGBA'), ov).convert('RGB')
    if crop:
        wh, x, y = crop.split('+')[0], int(crop.split('+')[1]), int(crop.split('+')[2])
        w, h = (int(v) for v in wh.split('x'))
        im = im.crop((x, y, x + w, y + h))
    if scale != 1.0:
        im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
    suffix = f'-c{crop.replace("+", "_")}' if crop else ''
    path = f'{OUT}/ov-{slug}-{pg}{suffix}.png'
    im.save(path)
    print(path)
