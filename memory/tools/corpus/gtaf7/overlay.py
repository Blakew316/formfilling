"""Draw a gt file's blanks over the 110-dpi page images. usage: python3 -I overlay.py <slug> [outdir]"""
import json
import sys
from PIL import Image, ImageDraw

S = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus'
slug = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else f'{S}/work/gtaf7crop'
k = 110 / 72
d = json.load(open(f'{S}/gt/{slug}.json'))
pages = sorted({b['page'] for b in d['blanks']})
import os
n = 1
while os.path.exists(f'{S}/img/{slug}-{n}.png'):
    n += 1
for p in range(1, n):
    im = Image.open(f'{S}/img/{slug}-{p}.png').convert('RGB')
    dr = ImageDraw.Draw(im, 'RGBA')
    idx = 0
    for i, b in enumerate(d['blanks']):
        if b['page'] != p:
            continue
        idx += 1
        r = b['rect']
        col = {'check': (0, 90, 255), 'signature': (200, 0, 200), 'initials': (200, 0, 200)}.get(b['kind'], (255, 0, 0))
        if b['who'] != 'applicant':
            col = (0, 160, 0) if b['kind'] != 'check' else (0, 200, 200)
        dr.rectangle([r['x'] * k, r['y'] * k, (r['x'] + r['w']) * k, (r['y'] + r['h']) * k], outline=col + (255,), fill=col + (40,))
        ca = b.get('captionAt')
        if ca:
            dr.line([ca['x1'] * k, ca['baseline'] * k + 2, ca['x2'] * k, ca['baseline'] * k + 2], fill=(255, 140, 0, 255), width=2)
        dr.text((r['x'] * k + 1, r['y'] * k - 1), str(i + 1), fill=col + (255,))
    im.save(f'{out}/{slug}-ov-{p}.png')
    print(f'{out}/{slug}-ov-{p}.png', idx)
