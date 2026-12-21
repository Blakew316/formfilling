import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gt5')
from gtlib import Doc

d = Doc('pr-emp-barharbor')
C = 'company'


def chk(p, x1, y1, x2, y2, word, base, **kw):
    """A drawn checkbox; its caption is the word printed just right of it on baseline `base`."""
    cap = d.find(p, word, near=(x2 + 3 + 2.5 * len(word), base))
    assert -1 < cap['x1'] - x2 < 12 and abs(cap['baseline'] - base) < 1.5, (word, cap, x2)
    return d.box(p, x1, y1, x2, y2, 'check', word.rstrip(':'), cap, **kw)


def below(p, x1, x2, cap, y2, kind, caption, **kw):
    """A cell whose caption is printed at its top-left: the writing area runs from under the caption to the cell bottom."""
    return d.box(p, x1, cap['baseline'] + 2, x2, y2, kind, caption, cap, **kw)


def after(p, cap, x2, y1, y2, kind, caption, **kw):
    """A caption printed at the left of free space ("Times:"): the writing area is the rest of the row."""
    return d.box(p, cap.get('end', cap['x2']) + 1.5, y1, x2, y2, kind, caption, cap, **kw)


# ================= page 1 =================
p = 1
c = d.find(p, 'Last Name / First Name / Middle Name (please include)')
below(p, 16.8, 265.3, c, 214.5, 'name', 'Last Name / First Name / Middle Name (please include)')
below(p, 265.3, 409.3, d.find(p, 'Telephone'), 214.5, 'phone', 'Telephone')
below(p, 409.3, 571.3, d.find(p, 'Cell Phone'), 214.5, 'phone', 'Cell Phone')
q = 'Please list all other names you are known by including aliases and nicknames'
below(p, 16.8, 571.3, d.find(p, q), 243.3, 'name', q)
for x1, x2, kind, capt in [(16.8, 192.8, 'address', 'Street Address'), (192.8, 296.6, 'city', 'City'),
                           (296.6, 352.7, 'state', 'State'), (352.7, 409.3, 'zip', 'Zip Code'),
                           (409.3, 571.3, 'email', 'E-Mail')]:
    below(p, x1, x2, d.find(p, capt, near=(x1 + 20, 253.4)), 268.6, kind, capt)

S = 'EMPLOYMENT INTEREST'
below(p, 16.8, 175.2, d.find(p, 'Position applied for?'), 314.9, 'text', 'Position applied for?', section=S)
TE = 'Type of employment desired (check all that applies)'
for x1, w in [(181.7, 'Full-time'), (238.9, 'Part-time'), (295.8, 'Temporary'), (359.4, 'Seasonal'),
              (415.2, 'Internship'), (478.1, 'On Call')]:
    chk(p, x1, 302.0, x1 + 9.5, 311.4, w, 310.4, context=TE, section=S)
after(p, d.find(p, 'Desired Salary/Pay: $'), 175.2, 315.4, 341.2, 'money', 'Desired Salary/Pay', section=S)
Q = 'Are you currently employed?'
chk(p, 181.7, 330.3, 191.2, 339.8, 'Yes', 338.2, context=Q, section=S)
chk(p, 215.3, 330.3, 224.1, 339.8, 'No', 338.2, context=Q, section=S)
Q = 'May we contact your current employer?'
chk(p, 316.8, 330.3, 326.2, 339.8, 'Yes', 338.7, context=Q, section=S)
chk(p, 351.1, 330.3, 360.6, 339.8, 'No', 338.7, context=Q, section=S)
below(p, 16.8, 175.2, d.find(p, 'Available Start Date?'), 384.4, 'date', 'Available Start Date?', section=S)
AV = 'Availability: Please Circle'
for x, day in [(186, 'SUN'), (210, 'M'), (228, 'T'), (245, 'W'), (262, 'TH'), (278, 'F'), (290, 'SAT')]:
    d.circle(p, d.find(p, day, near=(x, 366.0)), day, context=AV, section=S)
after(p, d.find(p, 'Times:'), 310.3, 368.0, 384.4, 'text', 'Times', section=S)
Q = 'Are you willing to relocate?'
chk(p, 316.8, 367.8, 326.2, 377.3, 'Yes', 376.3, context=Q, section=S)
chk(p, 351.8, 367.8, 361.2, 377.3, 'No', 376.3, context=Q, section=S)
Q = 'How were you referred?'
chk(p, 397.8, 356.2, 403.6, 362.1, 'Website', 362.3, context=Q, section=S)
chk(p, 461.9, 356.2, 467.7, 362.1, 'Friend', 362.3, context=Q, section=S)
chk(p, 397.8, 367.1, 403.6, 373.0, 'Employee/Name:', 372.9, context=Q, section=S)
after(p, d.find(p, 'Employee/Name:'), 571.3, 363.5, 374.5, 'name', 'Employee/Name', context=Q, section=S)
chk(p, 397.8, 378.0, 403.6, 383.9, 'Newspaper', 383.5, context=Q, section=S)
chk(p, 454.9, 378.0, 460.8, 383.9, 'Other:', 383.5, context=Q, section=S)
after(p, d.find(p, 'Other:', near=(475, 383.5)), 571.3, 374.5, 384.4, 'text', 'Other', context=Q, section=S)
for y1, y2, ytop, ybot, base, q in [
        (389.8, 399.3, 384.4, 406.0, 398.1, 'Have you ever submitted an application with this hotel or its affiliates?'),
        (411.4, 420.9, 406.0, 427.7, 419.7, 'Have you ever been employed by this hotel or any of its affiliates?')]:
    chk(p, 226.8, y1, 236.2, y2, 'Yes', base, context=q, section=S)
    chk(p, 261.1, y1, 270.6, y2, 'No', base, context=q, section=S)
    wh = d.find(p, 'Where?', near=(425, base))
    after(p, d.find(p, 'If yes, when?', near=(320, base)), wh['x1'] - 2, ytop + 0.5, ybot, 'date', 'If yes, when?',
          context=q, section=S)
    after(p, wh, 571.3, ytop + 0.5, ybot, 'text', 'Where?', context=q, section=S)

S = 'EDUCATION'
NS = d.cap(p, 'NAME OF SCHOOL')
LOC = d.cap(p, 'LOCATION: (City, State)')
DG = d.cap(p, 'DID YOU', 'GRADUATE?')
CY = d.cap(p, 'CHECK YEAR', 'COMPLETED?')
MJ = d.cap(p, 'MAJOR')
rows = [('High School', 482.8, 468.9, 504.9), ('Community College/Trade', 518.3, 504.9, 540.9),
        ('College/University', 553.8, 540.9, 576.9), ('Other Training /Certificates', 588.3, 576.9, 602.7)]
for row, lb, y1, y2 in rows:
    d.box(p, 16.8, lb + 2, 175.0, y2, 'text', 'NAME OF SCHOOL', NS, context=row, section=S)
    d.box(p, 175.0, y1, 291.8, y2, 'text', 'LOCATION: (City, State)', LOC, context=row, section=S)
    if row == 'Other Training /Certificates':
        tc = d.find(p, 'TYPE CERTIFICATE?')
        below(p, 291.8, 390.5, tc, y2, 'text', 'TYPE CERTIFICATE?', context=row, section=S)
        d.box(p, 390.5, y1, 489.5, y2, 'number', 'CHECK YEAR COMPLETED?', CY, context=row, section=S)
    else:
        by = y1 + 4.3
        gq = f'DID YOU GRADUATE? ({row})'
        yb = {'High School': 484.4, 'Community College/Trade': 519.8, 'College/University': 555.3}[row]
        chk(p, 298.2, by, 307.8, by + 9.5, 'Yes', yb, context=gq, section=S)
        chk(p, 333.3, by, 342.8, by + 9.5, 'No', yb, context=gq, section=S)
        sub = 'OBTAINED GED?' if row == 'High School' else 'DEGREE RECEIVED?'
        sc = d.find(p, sub, near=(330, lb + 13))
        d.box(p, sc['x2'] + 1.5, sc['baseline'] - 10, 390.5, y2, 'text', sub, sc, context=row, section=S)
        yq = f'CHECK YEAR COMPLETED? ({row})'
        if row == 'High School':
            for x1, n in [(397.1, '9'), (416.1, '10'), (440.2, '11'), (462.3, '12')]:
                chk(p, x1, 482.2, x1 + 5.9, 488.1, n, 487.5, context=yq, section=S)
        else:
            r1y, r2y = (518.2, 530.7) if row.startswith('Community') else (554.2, 566.7)
            b1, b2 = (526.9, 538.8) if row.startswith('Community') else (562.9, 574.8)
            for (yy, bb, nums) in [(r1y, b1, '123'), (r2y, b2, '456')]:
                for x1, n in zip((397.1, 416.1, 435.2), nums):
                    chk(p, x1, yy, x1 + 5.9, yy + 5.9, n, bb, context=yq, section=S)
    d.box(p, 489.5, y1, 572.0, y2, 'text', 'MAJOR', MJ, context=row, section=S)
q = 'Please list any specific office skills (typing/data entry speed), computer skills, languages and any type of machinery'
d.line(p, 16.5, 563.5, 630.7, 'text', q, d.find(p, q), section=S)

S = 'PERSONAL DATA'
Q = 'Are you at least 18 years of age?'
chk(p, 23.3, 662.3, 32.8, 671.7, 'Yes', 672.4, context=Q, section=S)
chk(p, 59.6, 662.3, 69.2, 671.7, 'No', 672.4, context=Q, section=S)
Q = 'Are you a citizen of the United States?'
chk(p, 346.9, 649.2, 356.4, 658.7, 'Yes', 659.3, context=Q, section=S)
chk(p, 383.2, 649.2, 392.7, 658.7, 'No', 659.3, context=Q, section=S)
Q = 'If no, are you authorized to work in the United States?'
chk(p, 412.4, 660.8, 421.8, 670.3, 'Yes', 670.8, context=Q, section=S)
chk(p, 448.8, 660.8, 458.2, 670.3, 'No', 670.8, context=Q, section=S)
Q = 'Have you ever been convicted of a crime'
chk(p, 192.2, 678.5, 201.6, 687.9, 'Yes', 688.6, context=Q, section=S)
chk(p, 224.1, 678.5, 233.5, 687.9, 'No', 688.6, context=Q, section=S)
d.line(p, 350.8, 566.8, 691.2, 'text', 'If YES, please describe', d.find(p, 'If YES, please describe:'), context=Q, section=S)
Q = 'Do you agree to participate in a drug screen if provided with a job offer contingent upon the results?'
chk(p, 99.2, 761.5, 108.8, 771.0, 'Yes', 771.4, context=Q, section=S)
chk(p, 133.1, 761.5, 142.6, 771.0, 'No', 771.4, context=Q, section=S)
# the text line above sits on b759.8: start the writing area under its descenders
d.box(p, 256.3, 762.3, 544.3, 774.1, 'text', 'If NO, please explain', d.find(p, 'If NO, please explain:'), context=Q, section=S)

# Right-hand strip, text rotated 90 deg (reads downward, letter tops face +x). Its two rules are runs of
# rotated '_' glyphs on the baseline x=584.14; the stroke sits ~1.5pt below it (x~582.6), so the
# writing area is the 14pt to the right of x=582.6. No caption names either rule.
S = 'FOR COMPANY USE ONLY'
for y1, y2 in [(316.4, 511.5), (528.9, 738.6)]:
    d._add(d.blanks, p, 'text', '', {'x': 582.6, 'y': y1, 'w': 14.0, 'h': y2 - y1}, None, section=S, who=C)

# ================= page 2 =================
p = 2
# Top box: its question text and the captions "No", "If YES, please explain:" and "If NO please explain:"
# are drawn as vector outlines (no text); their captionAt comes from the ink measured at 576 dpi.
Q1 = ("Other than a non-compete agreement are you restricted by any previous employer's policies, practices, "
      "or agreements from working for our Company?")
d.box(p, 109.6, 34.0, 119.0, 43.5, 'check', 'Yes', d.find(p, 'Yes', near=(130, 42.4)), context=Q1)
d.box(p, 143.4, 34.0, 152.9, 43.5, 'check', 'No', {'x1': 156.5, 'x2': 166.8, 'baseline': 42.4}, context=Q1)
d.line(p, 266.3, 550.8, 46.9, 'text', 'If YES, please explain', {'x1': 176.6, 'x2': 264.4, 'baseline': 42.4},
       context=Q1)
Q2 = 'Do you understand and agree to this policy as a term and condition of employment if hired by this employer?'
chk(p, 456.4, 71.8, 465.9, 81.2, 'Yes', 79.6, context=Q2)
chk(p, 488.4, 71.8, 497.8, 81.2, 'No', 79.6, context=Q2)
d.line(p, 121.9, 554.0, 96.2, 'text', 'If NO please explain', {'x1': 32.1, 'x2': 115.6, 'baseline': 92.0}, context=Q2)

S = 'WORK EXPERIENCE'
# Three employer blocks: (top of each of the 5 rows + bottom), first-row caption, zip caption.
blocks = [((140.7, 165.2, 189.8, 214.3, 238.8, 263.4), 'Present or Most Recent Employer', 'Zip'),
          ((279.9, 305.1, 330.3, 355.6, 380.8, 406.0), 'Employer', 'ZIP Code'),
          ((422.8, 448.0, 473.2, 498.4, 523.6, 549.8), 'Employer', 'ZIP Code')]
for k, (ys, emp, zipc) in enumerate(blocks, 1):
    ctx = f'Employer {k}'
    A, B, Cc, D, E, F = ys

    def f(phrase, x, y):
        return d.find(p, phrase, near=(x, y))

    if k > 1:
        g = f('PLEASE EXPLAIN ANY GAPS IN EMPLOYMENT:', 130, A - 4)
        d.line(p, g['end'] + 1.5, 582.7, A, 'text', 'PLEASE EXPLAIN ANY GAPS IN EMPLOYMENT', g, section=S)
    # row 1
    below(p, 24.8, 237.2, f(emp, 60, A + 10), B, 'text', emp, context=ctx, section=S)
    below(p, 237.2, 318.2, f('From: Mo/Yr', 270, A + 10), B, 'date', 'From: Mo/Yr', context=ctx, section=S)
    below(p, 318.2, 390.3, f('To: Mo/Yr', 345, A + 10), B, 'date', 'To: Mo/Yr', context=ctx, section=S)
    below(p, 390.3, 583.0, f('Job Title - Start', 430, A + 10), B, 'text', 'Job Title - Start', context=ctx, section=S)
    # row 2
    below(p, 24.8, 237.2, f('Street Address', 60, B + 10), Cc, 'address', 'Street Address', context=ctx, section=S)
    sl = [h for h in d.dump['pages'][1]['hLines'] if 283 < h['x1'] < 284 and B < h['y'] < D]
    assert len(sl) == 1, sl
    d.line(p, sl[0]['x1'], sl[0]['x2'], sl[0]['y'], 'money', 'Starting Salary/Hourly Wage',
           f('Starting Salary/Hourly Wage', 310, B + 10), context=ctx, section=S)
    below(p, 390.3, 583.0, f('Job Title – Present/Termination', 460, B + 10), Cc, 'text',
          'Job Title – Present/Termination', context=ctx, section=S)
    # row 3: City / State / Zip share one cell with no rules between them
    ci, st, zp = f('City', 38, Cc + 10), f('State', 125, Cc + 10), f(zipc, 200, Cc + 10)
    below(p, 24.8, st['x1'] - 2, ci, D, 'city', 'City', context=ctx, section=S)
    below(p, st['x1'] - 2, zp['x1'] - 2, st, D, 'state', 'State', context=ctx, section=S)
    below(p, zp['x1'] - 2, 237.2, zp, D, 'zip', zipc, context=ctx, section=S)
    below(p, 390.3, 583.0, f('Reason for Leaving or Wanting to Leave', 480, Cc + 10), D, 'text',
          'Reason for Leaving or Wanting to Leave', context=ctx, section=S)
    # row 4
    ns, tel = f('Name of Supervisor', 65, D + 10), f('Telephone', 150, D + 10)
    below(p, 24.8, tel['x1'] - 2, ns, E, 'name', 'Name of Supervisor', context=ctx, section=S)
    below(p, tel['x1'] - 2, 237.2, tel, E, 'phone', 'Telephone', context=ctx, section=S)
    el = [h for h in d.dump['pages'][1]['hLines'] if 283 < h['x1'] < 284 and D < h['y'] < F]
    assert len(el) == 1, el
    d.line(p, el[0]['x1'], el[0]['x2'], el[0]['y'], 'money', 'Ending Salary/Hourly Wage',
           f('Ending Salary/Hourly Wage', 310, D + 10), context=ctx, section=S)
    mr = f('Major Responsibilities', 440, D + 10)
    below(p, 390.3, 583.0, mr, E, 'multiline', 'Major Responsibilities', context=ctx, section=S)
    # row 5
    ti, de = f('Title', 40, E + 10), f('Department', 170, E + 10)
    below(p, 24.8, de['x1'] - 2, ti, F, 'text', 'Title', context=ctx, section=S)
    below(p, de['x1'] - 2, 237.2, de, F, 'text', 'Department', context=ctx, section=S)
    d.box(p, 390.3, E, 583.0, F, 'multiline', 'Major Responsibilities', mr, context=ctx, section=S)

S = 'PLEASE READ THE FOLLOWING STATEMENTS CAREFULLY BEFORE SIGNING THIS FORM'
d.line(p, 70.2, 289.8, 761.4, 'signature', 'Applicant Signature', d.find(p, 'Applicant Signature'), section=S)
d.line(p, 340.2, 488.5, 761.4, 'date', 'Date', d.find(p, 'Date', near=(354, 769.9)), section=S)

d.write()
