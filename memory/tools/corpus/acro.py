# Lists AcroForm fields with /TU (tooltip), /T, /FT, flags, and checks for /Perms, /UR3, /ByteRange, XFA, NeedsRendering, /Rotate.
import sys
from pypdf import PdfReader
from pypdf.generic import IndirectObject
def r(o):
    return o.get_object() if isinstance(o, IndirectObject) else o
for path in sys.argv[1:]:
    rd = PdfReader(path)
    root = r(rd.trailer['/Root'])
    acro = r(root.get('/AcroForm')) if '/AcroForm' in root else None
    perms = r(root.get('/Perms')) if '/Perms' in root else None
    print('==', path.split('/')[-2] if path.endswith('form.pdf') else path.split('/')[-1])
    print('  encrypted', rd.is_encrypted, 'pages', len(rd.pages), 'rotates', sorted({int(r(p.get('/Rotate', 0))) for p in rd.pages}))
    print('  Perms', list(perms.keys()) if perms else None, 'NeedsRendering', root.get('/NeedsRendering'))
    if acro is None:
        print('  no AcroForm'); continue
    print('  AcroForm keys', list(acro.keys()), 'XFA' , '/XFA' in acro, 'fields', len(r(acro.get('/Fields', []))), 'SigFlags', acro.get('/SigFlags'))
    n = tu = 0
    out = []
    def walk(f, parent=''):
        global n, tu
        f = r(f)
        t = f.get('/T')
        name = (parent + '.' if parent and t else parent) + (str(t) if t else '')
        kids = f.get('/Kids')
        if kids and any('/T' in r(k) for k in r(kids)):
            for k in r(kids): walk(k, name)
            return
        n += 1
        if '/TU' in f: tu += 1
        out.append((name, f.get('/FT') or '(inh)', f.get('/TU'), f.get('/Ff'), f.get('/MaxLen')))
    for f in r(acro.get('/Fields', [])): walk(f)
    print('  terminal fields', n, 'with /TU', tu)
    for row in out[:int(sys.argv[0] and 400)]:
        if '-v' in sys.argv[0]: pass
    for row in out[:12]:
        print('   ', row[0][-45:], row[1], repr(str(row[2])[:90]) if row[2] else None, 'Ff', row[3], 'MaxLen', row[4])
