# Draw a GT file's rects over the 110 dpi page images. usage: python3 -I overlay.py <slug> [outdir]
import json, sys, os
from PIL import Image, ImageDraw, ImageFont
BASE = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
slug = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else f'{BASE}/work/gtset_osu5_crops'
os.makedirs(out, exist_ok=True)
d = json.load(open(f'{BASE}/gt/{slug}.json'))
K = 110 / 72
pages = sorted({b['page'] for b in d['blanks']})
n = 1
while os.path.exists(f'{BASE}/img/{slug}-{n}.png'):
    im = Image.open(f'{BASE}/img/{slug}-{n}.png').convert('RGB')
    dr = ImageDraw.Draw(im, 'RGBA')
    for i, b in enumerate(d['blanks']):
        if b['page'] != n: continue
        r = b['rect']
        col = (0, 90, 255, 255) if b['kind'] == 'check' else (230, 0, 0, 255)
        fill = (0, 90, 255, 40) if b['kind'] == 'check' else (255, 0, 0, 40)
        dr.rectangle([r['x'] * K, r['y'] * K, (r['x'] + r['w']) * K, (r['y'] + r['h']) * K], outline=col, fill=fill, width=1)
        c = b['captionAt']
        dr.line([c['x1'] * K, c['baseline'] * K + 1, c['x2'] * K, c['baseline'] * K + 1], fill=(0, 170, 0, 255), width=1)
        dr.text((r['x'] * K + 1, r['y'] * K - 1), str(i), fill=(160, 0, 160, 255))
    im.save(f'{out}/{slug}-ov-{n}.png')
    n += 1
print('ok', n - 1)
