# Print the words, rules, small squares and comb cells around a rect, from a score_dump.test.ts dump.
# python3 -I near.py <geometry dump dir> <doc> <page 1-based> <x> <y> <w> <h> [margin]
import json, sys
d, doc, page = sys.argv[1], sys.argv[2], int(sys.argv[3])
x, y, w, h = map(float, sys.argv[4:8])
m = float(sys.argv[8]) if len(sys.argv) > 8 else 12
P = json.load(open(f'{d}/{doc}.json'))['pages'][page - 1]
X0, X1, Y0, Y1 = x - m, x + w + m, y - m, y + h + m
print(f'{doc} p{page} x{x} y{y} w{w} h{h}')
for s in P['segments']:
    if s['right'] >= X0 and s['left'] <= X1 and Y0 <= s['baseline'] <= Y1 + 8:
        print(f"  T {s['left']:6.1f}-{s['right']:6.1f} base {s['baseline']:6.1f} sz {s['size']:4.1f} {s['text'][:80]!r}")
for a, b, yy in P['h']:
    if b >= X0 and a <= X1 and Y0 <= yy <= Y1: print(f'  H y {yy:6.1f} x {a:6.1f}-{b:6.1f}')
for xx, a, b in P['v']:
    if X0 <= xx <= X1 and b >= Y0 and a <= Y1: print(f'  V x {xx:6.1f} y {a:6.1f}-{b:6.1f}')
for k in ('boxes', 'cells'):
    for bx, by, bw, bh in P[k]:
        if bx + bw >= X0 and bx <= X1 and by + bh >= Y0 and by <= Y1: print(f'  {k[:-1].upper()} x{bx} y{by} w{bw} h{bh}')
