# Print decoded rows and underscore runs of the OSU page (subset fonts without ToUnicode).
import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT, CID
import pdfplumber
g = GT('pr-vendor-osuipc', decode_cid=True)
for row in g.rows(1):
    print(f"bl{row[0]['bl']:6.1f} | " + '  '.join(f"{w['text']}[{w['x0']:.1f}-{w['x1']:.1f}]" for w in row))
print('--- underscore runs')
with pdfplumber.open(g.pdf_path) as pdf:
    ch = pdf.pages[0].chars
    seq = []
    for c in ch:
        m = CID.match(c['text'])
        t = chr(int(m.group(1)) + 29) if m else c['text']
        seq.append((round(c['bottom'], 1), c['x0'], c['x1'], t, c['size'], c['top']))
    seq.sort()
    run = None
    for b, x0, x1, t, sz, top in seq:
        if t in '_/':
            if run and abs(run[0] - b) < 1 and x0 - run[2] < 1.5:
                run[2] = x1; run[3] += t
            else:
                if run: print(run)
                run = [b, x0, x1, t, sz, top]
        else:
            if run: print(run); run = None
    if run: print(run)
