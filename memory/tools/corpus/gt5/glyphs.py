# List chars from non-text (symbol/dingbat) fonts, or a given char, with positions (top-left origin).
import sys, pdfplumber
from collections import Counter
path = sys.argv[1]
mode = sys.argv[2] if len(sys.argv) > 2 else 'fonts'
with pdfplumber.open(path) as pdf:
    for i, page in enumerate(pdf.pages, 1):
        H = page.height
        if mode == 'fonts':
            c = Counter((ch['fontname'], round(ch['size'], 1)) for ch in page.chars)
            print(f"=== page {i}")
            for k, v in sorted(c.items(), key=lambda kv: -kv[1]): print(f"  {k} {v}")
            continue
        print(f"=== page {i}")
        for ch in page.chars:
            if mode.startswith('font:'):
                if mode[5:].lower() not in ch['fontname'].lower(): continue
            elif ch['text'] != mode: continue
            m = ch.get('matrix'); base = H - m[5] if m else ch['bottom']
            # next chars on the same line to show what follows
            print(f"{ch['text']!r} x={ch['x0']:6.1f}-{ch['x1']:6.1f} top={ch['top']:6.1f} bot={ch['bottom']:6.1f} base={base:6.1f} sz={ch['size']:.1f} font={ch['fontname']}")
