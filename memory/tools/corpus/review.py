"""Contact sheets for checking ground truth by eye. Run with python3 -I.
usage: review.py <corpus_dir> <slug> <dis|all|ids=1,2,3> [cols]
Each tile: the flattened page around one blank (rendered at 144 dpi), the blank's rect in red, and a caption
"<index> <vec>/<pix>" (or the final visual when work/final/<slug>.json exists).
Also: review.py <corpus_dir> <slug> page=<n> draws every blank on that page, coloured by visual.
"""
import glob
import json
import re
import sys

from PIL import Image, ImageDraw

ROOT, SLUG, MODE = sys.argv[1], sys.argv[2], sys.argv[3]
COLS = int(sys.argv[4]) if len(sys.argv) > 4 else 4
S = 2.0
cls = json.load(open(f'{ROOT}/work/cls/{SLUG}.json'))
pngs = sorted(glob.glob(f'{ROOT}/work/render/{SLUG}/p-*.png'), key=lambda p: int(re.search(r'-(\d+)\.png$', p).group(1)))
final = {}
try:
    for b in json.load(open(f'{ROOT}/work/final/{SLUG}.json'))['blanks']:
        final[b['i']] = b['visual']
except FileNotFoundError:
    pass
COL = {'line': (0, 160, 0), 'box': (0, 0, 255), 'comb': (200, 0, 200), 'check': (230, 120, 0), 'none': (255, 0, 0)}

if MODE.startswith('page='):
    n = int(MODE[5:])
    im = Image.open(pngs[n - 1]).convert('RGB')
    d = ImageDraw.Draw(im)
    for b in cls['blanks']:
        if b['page'] != n:
            continue
        v = final.get(b['i'], b.get('visual', 'none'))
        r = b['rect']
        c = COL.get(v, (255, 0, 0))
        d.rectangle([r['x'] * S, r['y'] * S, (r['x'] + r['w']) * S, (r['y'] + r['h']) * S], outline=c, width=2)
        d.text((r['x'] * S + 2, r['y'] * S - 10), str(b['i']) + ('?' if b.get('flags') and b['i'] not in final else ''), fill=c)
    out = f'{ROOT}/work/review/{SLUG}-page{n}.png'
    im.save(out)
    print(out)
    sys.exit(0)

if MODE == 'dis':
    sel = [b for b in cls['blanks'] if b.get('flags')]
elif MODE == 'all':
    sel = cls['blanks']
else:
    ids = {int(v) for v in MODE.split('=')[1].split(',')}
    sel = [b for b in cls['blanks'] if b['i'] in ids]
TW, TH = 360, 150
pages = {}
tiles = []
for b in sel:
    if b['page'] not in pages:
        pages[b['page']] = Image.open(pngs[b['page'] - 1]).convert('RGB')
    im = pages[b['page']]
    r = b['rect']
    cx, cy = (r['x'] + r['w'] / 2) * S, (r['y'] + r['h'] / 2) * S
    w = max(TW, r['w'] * S + 60)
    h = max(TH - 18, r['h'] * S + 60)
    box = (int(cx - w / 2), int(cy - h / 2), int(cx + w / 2), int(cy + h / 2))
    crop = Image.new('RGB', (box[2] - box[0], box[3] - box[1]), 'white')
    crop.paste(im.crop((max(0, box[0]), max(0, box[1]), min(im.width, box[2]), min(im.height, box[3]))), (max(0, -box[0]), max(0, -box[1])))
    d = ImageDraw.Draw(crop)
    d.rectangle([r['x'] * S - box[0] - 4, r['y'] * S - box[1] - 4, (r['x'] + r['w']) * S - box[0] + 4, (r['y'] + r['h']) * S - box[1] + 4], outline=(255, 0, 0), width=1)
    crop.thumbnail((TW, TH - 18))
    tile = Image.new('RGB', (TW, TH), 'white')
    tile.paste(crop, (0, 18))
    td = ImageDraw.Draw(tile)
    lab = f"{b['i']} {b['kind'][:5]} {b.get('visual')} {','.join(b.get('flags', []))} {b['name'].split('.')[-1][:24]}" + (f" F={final[b['i']]}" if b['i'] in final else '')
    td.text((2, 2), lab, fill=(0, 0, 0))
    tiles.append(tile)
per = COLS * 6
for k in range(0, len(tiles), per):
    chunk = tiles[k:k + per]
    rows = (len(chunk) + COLS - 1) // COLS
    sheet = Image.new('RGB', (COLS * TW, rows * TH), (180, 180, 180))
    for j, t in enumerate(chunk):
        sheet.paste(t, ((j % COLS) * TW, (j // COLS) * TH))
    out = f'{ROOT}/work/review/{SLUG}-{MODE.replace("=", "")[:20]}-{k // per}.png'
    sheet.save(out)
    print(out, len(chunk))
