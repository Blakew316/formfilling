# Dump words with baseline (top-left origin) using pdfplumber. usage: words.py pdf page [filter-substring]
import sys, pdfplumber
path, pg = sys.argv[1], int(sys.argv[2])
flt = sys.argv[3].lower() if len(sys.argv) > 3 else None
with pdfplumber.open(path) as pdf:
    page = pdf.pages[pg - 1]
    H = page.height
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False, extra_attrs=['size', 'upright'], return_chars=True)
    for w in words:
        ch = w['chars'][0]
        m = ch.get('matrix')
        base = (H - m[5]) if m else w['bottom']
        if flt and flt not in w['text'].lower(): continue
        print(f"{w['text']!r:40} x={w['x0']:6.1f}-{w['x1']:6.1f} base={base:6.1f} top={w['top']:6.1f} bot={w['bottom']:6.1f} sz={w['size']:.1f} up={w['upright']}")
