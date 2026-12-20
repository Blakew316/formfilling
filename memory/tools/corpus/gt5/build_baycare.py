import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gt5')
from gtlib import Doc, symbol_chars

d = Doc('pr-med-baycare')
boxes = {p: [g for g in symbol_chars(d.pdf, p, 'zapf') if g['size'] >= 11.5] for p in (1, 2)}


def gbox(p, gx, b, caption, **kw):
    """A ZapfDingbats box glyph whose advance starts near gx on baseline b; its ink square is 8.4pt."""
    g = min(boxes[p], key=lambda g: abs(g['x0'] - gx) + abs(g['b'] - b))
    assert abs(g['x0'] - gx) < 1 and abs(g['b'] - b) < 1, (gx, b, g)
    cap = d.find(p, caption, near=(g['x1'] + 4 + 3 * len(caption), b))
    assert 0 < cap['x1'] - g['x1'] < 8, (caption, cap, g)
    return d.box(p, g['x0'] + 0.2, g['b'] - 8.5, g['x0'] + 8.6, g['b'] - 0.1, 'check', caption, cap, **kw)


def u(p, x1, x2, b, kind, caption, near=None, **kw):
    return d.under(p, x1, x2, b, kind, caption, d.find(p, caption, near=near or (x1 - 30, b)), **kw)


# ---------------- page 1 ----------------
p = 1
S = 'Patient Information'
u(p, 64.1, 333.1, 144.0, 'name', 'Name', section=S)
u(p, 420.1, 577.1, 144.0, 'name', 'Preferred first name', section=S)
u(p, 60.1, 261.1, 165.6, 'date', 'DOB', section=S)
gbox(p, 271.9, 165.6, 'Female', section=S)
gbox(p, 316.6, 165.6, 'Male', section=S)
u(p, 376.1, 577.1, 165.6, 'ssn', 'SSN', section=S)
u(p, 100.1, 229.1, 187.2, 'phone', 'Primary phone', section=S)
for gx, c in [(257.8, 'Home'), (299.0, 'Cell'), (331.6, 'Work')]:
    gbox(p, gx, 187.2, c, context='Primary phone Type', section=S)
u(p, 436.1, 577.1, 187.2, 'text', 'Marital status', section=S)
gbox(p, 79.7, 208.8, 'Hispanic or Latino', context='Ethnicity', section=S)
gbox(p, 171.8, 208.8, 'Not Hispanic or Latino', context='Ethnicity', section=S)
for gx, b, c in [(62.2, 230.4, 'American Indian or Alaska Native'), (215.9, 230.4, 'Asian'),
                 (255.8, 230.4, 'Black or African American'), (62.2, 251.0, 'Native Hawaiian or Other Pacific Islander'),
                 (245.6, 251.0, 'White'), (287.3, 251.0, 'Other')]:
    gbox(p, gx, b, c, context='Race', section=S)
u(p, 112.1, 249.1, 269.2, 'text', 'Primary language', section=S)
u(p, 108.1, 577.1, 290.8, 'address', 'Primary address', section=S)
for b, ctx in [(312.4, 'Primary address'), (355.6, 'Secondary address')]:
    if ctx == 'Secondary address':
        u(p, 116.1, 577.1, 334.0, 'address', 'Secondary address', section=S)
    u(p, 56.1, 345.1, b, 'city', 'City', context=ctx, section=S)
    u(p, 372.1, 465.1, b, 'state', 'State', context=ctx, section=S)
    u(p, 484.1, 577.1, b, 'zip', 'Zip', context=ctx, section=S)
u(p, 112.1, 437.1, 377.2, 'phone', 'Alternative phone', section=S)
for gx, c in [(472.5, 'Home'), (511.5, 'Cell'), (541.8, 'Work')]:
    gbox(p, gx, 377.2, c, context='Alternative phone Type', section=S)
S = 'Employment Information'
u(p, 121.2, 306.1, 428.8, 'text', 'Employment status', section=S)
u(p, 356.1, 576.0, 428.8, 'text', 'Employer', section=S)
u(p, 112.1, 577.1, 450.4, 'address', 'Employer address', section=S)
u(p, 56.1, 345.1, 472.0, 'city', 'City', context='Employer address', section=S)
u(p, 372.1, 465.1, 472.0, 'state', 'State', context='Employer address', section=S)
u(p, 484.1, 577.1, 472.0, 'zip', 'Zip', context='Employer address', section=S)
u(p, 66.2, 431.2, 493.6, 'phone', 'Phone', section=S)
u(p, 451.1, 576.1, 493.6, 'number', 'Ext', section=S)
d.under(p, 104.1, 361.1, 515.2, 'email', 'Personal email', d.find(p, 'Personal email', near=(60, 515.2)), section=S)
gbox(p, 497.6, 515.2, 'Phone', context='Preferred method of notification', section=S)
gbox(p, 540.2, 515.2, 'Email', context='Preferred method of notification', section=S)
S = 'Additional Patient Information'
u(p, 132.1, 577.1, 579.8, 'name', 'Primary care physician', section=S)
u(p, 160.1, 341.1, 601.4, 'name', 'Person financially responsible', section=S)
u(p, 396.1, 576.1, 601.4, 'text', 'Relationship', context='Person financially responsible', section=S)
# two emergency contacts side by side with the same printed captions: context names the column (not printed)
E1, E2 = 'Emergency contact 1', 'Emergency contact 2'
u(p, 116.1, 313.1, 623.0, 'name', 'Emergency contact', context=E1, section=S)
u(p, 396.1, 577.1, 623.0, 'name', 'Emergency contact', context=E2, section=S)
u(p, 132.1, 297.1, 644.6, 'text', 'Relationship to contact', context=E1, section=S)
u(p, 396.1, 577.1, 644.6, 'text', 'Relationship to contact', context=E2, section=S)
u(p, 100.1, 329.1, 666.2, 'phone', 'Contact phone', context=E1, section=S)
u(p, 396.1, 577.1, 666.2, 'phone', 'Contact phone', context=E2, section=S)
u(p, 244.1, 373.1, 687.8, 'name', 'Referring physician (if different from primary care)', section=S)
u(p, 148.1, 373.1, 709.4, 'text', 'How did you hear about us?', section=S)

# ---------------- page 2 ----------------
p = 2
S = 'Insurance Information'
u(p, 72.1, 289.1, 157.9, 'text', 'Primary', section=S)
u(p, 340.1, 573.1, 157.9, 'text', 'Secondary', section=S)
for b, kind, c, xl, xr in [(180.5, 'text', 'Policy holder ID', 108.1, 364.1), (203.1, 'name', 'Policy holder name', 116.1, 376.1),
                           (225.7, 'date', 'Policy holder DOB', 116.1, 376.1),
                           (248.3, 'text', 'Patient relationship to policy holder', 184.1, 444.1)]:
    u(p, xl, 289.1, b, kind, c, near=(80, b), context='Primary', section=S)
    u(p, xr, 573.1, b, kind, c, near=(340, b), context='Secondary', section=S)
gbox(p, 108.5, 270.9, 'Female', context='Policy holder sex (Primary)', section=S)
gbox(p, 154.3, 270.9, 'Male', context='Policy holder sex (Primary)', section=S)
gbox(p, 367.3, 270.9, 'Female', context='Policy holder sex (Secondary)', section=S)
gbox(p, 413.1, 270.9, 'Male', context='Policy holder sex (Secondary)', section=S)
u(p, 104.1, 289.1, 293.5, 'money', 'Co-pay amount', section=S)
u(p, 81.2, 351.1, 316.1, 'text', 'Pharmacy', section=S)
u(p, 396.1, 577.1, 316.1, 'text', 'Location', context='Pharmacy', section=S)
u(p, 108.1, 577.1, 338.7, 'phone', 'Pharmacy phone', section=S)
S = 'Extended Information'
qs = [(393.3, 453.6, 483.1, 'Do you have a visual impairment that will prevent you from reading written material from your doctor?'),
      (415.9, 430.5, 460.0, 'Do you have a hearing impairment that will complicate spoken communication with your doctor?'),
      (438.5, 348.6, 378.1, 'Have you seen a specialist since your last visit with your primary care doctor?')]
for b, gy, gn, q in qs:
    gbox(p, gy, b, 'Yes', context=q, section=S)
    gbox(p, gn, b, 'No', context=q, section=S)
u(p, 76.1, 573.1, 483.7, 'name', 'Provider', section=S)
u(p, 76.1, 573.1, 506.3, 'name', 'Provider', section=S)
u(p, 108.1, 485.1, 528.9, 'signature', 'Patient signature', section=S)
u(p, 508.7, 572.1, 528.9, 'date', 'Date', near=(495, 528.9), section=S)
u(p, 96.1, 397.1, 551.5, 'name', 'Printed name', section=S)

d.write()
