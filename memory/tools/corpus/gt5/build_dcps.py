import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gt5')
from gtlib import Doc, symbol_chars

d = Doc('pr-school-dcps')
p = 1
G = symbol_chars(d.pdf, p, 'wingdings')


def gbox(gx, b, caption, near=None, cap=None, **kw):
    """A Wingdings box glyph (U+F071) whose advance starts near gx on baseline b; its ink square is 0.725 em."""
    g = min(G, key=lambda g: abs(g['x0'] - gx) + abs(g['b'] - b))
    assert abs(g['x0'] - gx) < 1 and abs(g['b'] - b) < 1, (gx, b, g)
    s = g['size']
    if cap is None:
        cap = d.find(p, caption, near=near or (g['x1'] + 3 + 2.5 * len(caption), g['b']))
        assert -1 < cap['x1'] - g['x1'] < 12, (caption, cap, g)
    return d.box(p, g['x0'] + 0.078 * s, g['b'] - 0.725 * s, g['x0'] + 0.803 * s, g['b'], 'check', caption, cap, **kw)


def incell(x1, y1, x2, y2, kind, caption, near=None, right=None, **kw):
    """A cell whose caption is printed at its left ("First Name:"): the writing area is the rest of the cell."""
    cap = d.find(p, caption, near=near)
    try:
        withcolon = d.find(p, caption + ':', near=near or (cap['x1'], cap['baseline']))
        end = withcolon['end']
    except KeyError:
        end = cap['x2']
    return d.box(p, end + 1.5, y1 + 0.5, right or x2, y2, kind, caption, cap, **kw)


def ordinal(gx, b, num, sup, **kw):
    cap = d.find(p, num, near=(gx + 20, b))
    s = d.find(p, sup, near=(cap['x2'] + 2, cap['baseline'] - 3))
    return gbox(gx, b, num + sup, cap={'x1': cap['x1'], 'x2': s['x2'], 'baseline': cap['baseline']}, **kw)


S = 'DCPS Student'
incell(30.4, 74.2, 223.6, 90.0, 'name', 'First Name', near=(56, 85.3), section=S)
incell(223.6, 74.2, 434.9, 90.0, 'name', 'Last Name', near=(249, 85.3), section=S)
incell(434.9, 74.2, 592.1, 90.0, 'date', 'Date of Birth', near=(466, 85.3), section=S)
incell(30.4, 90.0, 223.6, 107.0, 'text', 'Country of Birth', section=S)
incell(223.6, 90.0, 371.9, 107.0, 'number', 'Student ID', section=S)
for gx, c in [(416.8, 'Male'), (462.0, 'Female'), (516.0, 'Non-Binary')]:
    gbox(gx, 102.8, c, context='Gender', section=S)
incell(30.4, 107.0, 286.4, 123.4, 'address', 'Address', near=(50, 118.4), section=S)
incell(286.4, 107.0, 340.4, 123.4, 'text', 'Apt', near=(299, 118.4), section=S)
incell(340.4, 107.0, 510.5, 123.4, 'city', 'City/State', near=(366, 118.4), section=S)
incell(510.5, 107.0, 592.1, 123.4, 'zip', 'ZIP', near=(522, 118.4), section=S)
incell(30.4, 123.4, 434.9, 139.7, 'text', 'SY 2022/2023 School or Early Childhood Program', section=S)
incell(434.9, 123.4, 592.1, 139.7, 'city', 'City/State', near=(460, 134.8), context='SY 2022/2023 School or Early Childhood Program', section=S)
incell(30.4, 139.7, 340.4, 155.8, 'text', 'SY 2023/2024 School', section=S)
incell(340.4, 139.7, 592.1, 155.8, 'email', 'Student Email', section=S)
GR = 'Grade Level for School Year 2023/2024'
for gx, c in [(155.3, 'Pre-K3'), (209.2, 'Pre-K4'), (259.1, 'Kindergarten')]:
    gbox(gx, 168.8, c, context=GR, section=S)
for gx, n, s in [(340.3, '1', 'st'), (380.8, '2', 'nd'), (420.5, '3', 'rd'), (463.7, '4', 'th'), (504.1, '5', 'th')]:
    ordinal(gx, 171.4, n, s, context=GR, section=S)
for gx, b, n in [(155.3, 188.2, '6'), (209.2, 188.2, '7'), (259.1, 188.2, '8'), (340.3, 188.2, '9'),
                 (380.8, 185.6, '10'), (420.5, 185.6, '11'), (463.7, 185.6, '12')]:
    ordinal(gx, b, n, 'th', context=GR, section=S)
gbox(504.1, 185.6, 'Adult Education', context=GR, section=S)
for gx, c in [(191.3, 'Permanent (own, rent)'), (307.2, 'Hotel/Motel'), (385.3, 'Shelter'), (441.1, 'Doubled Up'),
              (517.6, 'Unsheltered')]:
    gbox(gx, 202.6, c, context='Housing Status', section=S)
FC = 'Do the following apply to the student? In or awaiting Foster Care'
UY = 'Do the following apply to the student? Unaccompanied Youth (not in permanent housing)'
gbox(192.8, 218.2, 'Y', context=FC, section=S)
gbox(213.0, 218.2, 'N', context=FC, section=S)
gbox(350.8, 218.2, 'Y', context=UY, section=S)
gbox(370.9, 218.2, 'N', context=UY, section=S)
gbox(192.8, 234.8, 'Hispanic/Latino', context='Ethnic Designation', section=S)
gbox(283.2, 234.8, 'Non-Hispanic/Non-Latino', context='Ethnic Designation', section=S)
for gx, c in [(130.2, 'American Indian/Alaska Native'), (260.6, 'Asian'), (307.9, 'Native Hawaiian/Pacific Islander'),
              (443.3, 'Black'), (510.0, 'White')]:
    gbox(gx, 252.6, c, context='Race', section=S)
DS = 'Does student have the following?'
for gy, gn, b, item in [(210.8, 228.6, 268.2, 'Allergies'), (305.8, 323.5, 268.2, 'Required medication'),
                        (471.6, 489.5, 268.2, 'Dietary restrictions'), (210.8, 228.6, 281.5, '504 Plan'),
                        (305.8, 323.5, 281.5, 'IEP for special education services')]:
    gbox(gy, b, 'Y', context=f'{DS} {item}', section=S)
    gbox(gn, b, 'N', context=f'{DS} {item}', section=S)

S = 'Parent/Guardian/Custodian'
for who, rows in [('Contact One', (285.5, 301.8, 318.8, 335.2, 351.5)), ('Contact Two', (351.5, 367.9, 385.0, 401.2, 417.7))]:
    r0, r1, r2, r3, r4 = rows
    b0, b1, b2, b3 = (r0 + 12.1, r1 + 12.4, r2 + 11.6, r3 + 9.6)
    incell(55.6, r0, 228.0, r1, 'name', 'First Name', near=(84, b0), context=who, section=S)
    incell(228.0, r0, 396.7, r1, 'name', 'Last Name', near=(256, b0), context=who, section=S)
    incell(396.7, r0, 592.1, r1, 'text', 'Relationship to Student', near=(452, b0), context=who, section=S)
    incell(55.6, r1, 335.9, r2, 'email', 'Email', near=(74, b1), context=who, section=S)
    cells = [g for g in G if r1 < g['b'] < r2 and g['x0'] > 480]
    cx = sorted(g['x0'] for g in cells)
    incell(335.9, r1, 592.1, r2, 'phone', 'Phone', near=(357, b1), right=cx[0] - 1.0, context=who, section=S)
    gbox(cx[0], cells[0]['b'], 'Cell', context=f'{who} Phone', section=S)
    gbox(cx[1], cells[0]['b'], 'Landline', context=f'{who} Phone', section=S)
    same = [g for g in G if r2 < g['b'] < r3 and g['x0'] < 70][0]
    gbox(same['x0'], same['b'], 'Same as student', context=f'{who} Address', section=S)
    incell(55.6, r2, 335.9, r3, 'address', 'Address', near=(160, b2 + 0.5), context=who, section=S)
    cells = [g for g in G if r2 < g['b'] < r3 and g['x0'] > 480]
    cx = sorted(g['x0'] for g in cells)
    incell(335.9, r2, 592.1, r3, 'phone', 'Phone', near=(357, b2), right=cx[0] - 1.0, context=who, section=S)
    gbox(cx[0], cells[0]['b'], 'Cell', context=f'{who} Phone', section=S)
    gbox(cx[1], cells[0]['b'], 'Landline', context=f'{who} Phone', section=S)
    incell(55.6, r3, 106.1, r4, 'text', 'Apt', near=(70, b3), context=who, section=S)
    incell(106.1, r3, 277.6, r4, 'city', 'City/State', near=(134, b3), context=who, section=S)
    incell(277.6, r3, 335.9, r4, 'zip', 'ZIP', near=(292, b3), context=who, section=S)
    opt = [g for g in G if r3 < g['b'] < r4 and 340 < g['x0'] < 350][0]
    gbox(opt['x0'], opt['b'], 'I do NOT want to receive text /email communications about my student.',
         near=(470, opt['b']), context=who, section=S)

S = 'Home Language Survey'
for y, q in [(466.7, 'What is the primary language used in the home?'),
             (481.7, 'What is the language most often used by the student?'),
             (495.2, 'What language or languages did the student use first?')]:
    d.line(p, 380.6, 513.1, y, 'text', q, d.find(p, q), section=S)
IL = 'In what language would you like to receive information from the school?'
for gx, b, c in [(323.8, 512.5, 'English'), (376.3, 512.5, 'Spanish'), (457.7, 512.5, 'Amharic'), (534.0, 512.5, 'French'),
                 (323.8, 529.9, 'Chinese'), (376.3, 529.9, 'Vietnamese'), (457.7, 529.9, 'Other')]:
    gbox(gx, b, c, context=IL, section=S)
d.line(p, 500.8, 578.4, 531.3, 'text', 'Other', d.find(p, 'Other', near=(480, 529.9)), context=IL, section=S)

S = 'Emergency Contacts'
# two rows with the same printed captions: context names the row (not printed)
for r0, r1, b, ec in [(570.6, 585.4, 581.2, 'Emergency contact 1'), (585.4, 599.3, 595.7, 'Emergency contact 2')]:
    incell(30.4, r0, 273.2, r1, 'name', 'Full Name', near=(58, b), context=ec, section=S)
    incell(273.2, r0, 434.9, r1, 'text', 'Relationship to Student', near=(328, b), context=ec, section=S)
    incell(434.9, r0, 592.1, r1, 'phone', 'Phone', near=(456, b), context=ec, section=S)

S = "Student's Siblings in DCPS"
cols = [(101.0, 223.6, 'Sibling 1'), (223.6, 335.9, 'Sibling 2'), (335.9, 470.8, 'Sibling 3'), (470.8, 592.1, 'Sibling 4')]
for r0, r1, kind, cap, b in [(630.6, 645.6, 'name', 'Full Name', 641.4), (645.6, 660.6, 'date', 'Date of Birth', 656.4)]:
    ca = d.find(p, cap, near=(60, b))
    for x1, x2, sib in cols:
        d.box(p, x1, r0, x2, r1, kind, cap, ca, context=sib, section=S)

S = 'Certification of Person Enrolling Student'
d.line(p, 86.2, 262.7, 743.7, 'name', 'Print Name', d.find(p, 'Print Name'), section=S)
d.line(p, 309.6, 483.5, 743.7, 'signature', 'Signature', d.find(p, 'Signature'), section=S)
d.line(p, 512.4, 582.6, 743.7, 'date', 'Date', d.find(p, 'Date', near=(494, 742.3)), section=S)

S = 'SCHOOL OFFICIAL USE'
C = 'company'
gbox(219.0, 756.6, 'IB', near=(236, 756.6), context='Attendance Boundary', section=S, who=C)
gbox(240.2, 756.6, 'OOB', context='Attendance Boundary', section=S, who=C)
gbox(340.4, 756.6, 'Continuing', context='Enroll Method', section=S, who=C)
gbox(434.8, 756.6, 'IB', near=(451, 756.6), context='Enroll Method New', section=S, who=C)
gbox(456.1, 756.6, 'F', context='Enroll Method New', section=S, who=C)
gbox(476.3, 756.6, 'P', context='Enroll Method New', section=S, who=C)
gbox(494.8, 756.6, 'Lottery ID', context='Enroll Method New', section=S, who=C)
# the rule sits 11.6pt under the red bar's top edge (746.4): keep the writing area inside the bar
d.box(p, 545.9, 746.4, 582.5, 758.0, 'number', 'Lottery ID', d.find(p, 'Lottery ID'), section=S, who=C)

d.write()
