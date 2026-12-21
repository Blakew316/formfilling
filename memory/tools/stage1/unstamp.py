# Writes a copy of a PDF without the draws of one image (a "SAMPLE" stamp) on the given pages.
# usage: python3 -I unstamp.py <in.pdf> <out.pdf> <image name, e.g. /Im2> <pages, 1-based, comma-separated>
import re, sys
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
src, out, name, pages = sys.argv[1], sys.argv[2], sys.argv[3].encode(), [int(n) - 1 for n in sys.argv[4].split(',')]
r = PdfReader(src)
w = PdfWriter()
w.append(r)
for i in pages:
    p = w.pages[i]
    data = p.get_contents().get_data()
    # One draw is "q <matrix> cm /Im2 Do Q"; take the whole group out, or the bare operator where it stands alone.
    group = re.compile(rb'q\s+(?:[-\d.]+\s+){6}cm\s+' + re.escape(name) + rb'\s+Do\s+Q')
    cut, n = group.subn(b'', data)
    cut, m = re.subn(re.escape(name) + rb'\s+Do', b'', cut)
    s = DecodedStreamObject()
    s.set_data(cut)
    p[NameObject('/Contents')] = w._add_object(s)
    print('page', i + 1, 'draws removed:', n + m)
w.write(out)
