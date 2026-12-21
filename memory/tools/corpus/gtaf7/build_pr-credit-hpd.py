import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtaf7')
from gtlib import GT

g = GT('pr-credit-hpd')
# Page 1 is a cover letter: no blanks.


def cells(P, sec, y1, y2, cols, capY, ctx=None):
    """One table row of caption-top-left cells. cols: list of (kind, caption, x1, x2)."""
    for kind, cap, x1, x2 in cols:
        g.box(P, kind, cap, x1, y1, x2, y2, g.cap(P, cap, y=capY, x=x1 + 5), context=ctx, section=sec)


# ---------------- page 2 ----------------
P = 2
L, R = 31.3, 580.9
sec = 'COMPANY INFORMATION'
cells(P, sec, 114.0, 143.7, [('name', 'COMPANY NAME', L, R)], 123.3)
cells(P, sec, 143.7, 174.6, [('address', 'ADDRESS', L, R)], 153.5)
cells(P, sec, 174.6, 205.0, [('city', 'CITY', L, 303.5), ('state', 'STATE', 303.5, 450.7), ('zip', 'ZIP', 450.7, R)], 183.7)
cells(P, sec, 205.0, 235.1, [('phone', 'PHONE', L, 196.5), ('phone', 'FAX', 196.5, 405.7), ('email', 'EMAIL', 405.7, R)], 214.0)
cells(P, sec, 235.1, 265.5, [('number', 'FEDERAL ID #', L, 303.5), ('number', 'RESALE TAX #', 303.5, R)], 244.3)
cells(P, sec, 265.5, 295.7, [('text', 'BUSINESS TYPE', L, 196.5), ('number', 'YEAR ESTABLISHED', 196.5, 405.7), ('number', 'D & B #', 405.7, R)], 274.6)
cells(P, sec, 295.7, 326.1, [('name', 'OWNER / MGMT NAME', L, 303.5), ('text', 'ACCOUNTS PAYABLE', 303.5, R)], 305.0)
cells(P, sec, 326.1, 356.3, [('money', 'CREDIT AMOUNT REQUESTED', L, 303.5), ('text', 'TERMS REQUESTED', 303.5, R)], 335.1)

sec = 'BUSINESS / TRADE REFERENCES'
R = 580.8
for top, ys, caps in [(380.3, (410.0, 441.0, 471.3, 500.7), (390.2, 420.4, 450.8, 481.0)),
                      (505.2, (534.1, 565.0, 595.4, 624.9), (514.4, 544.6, 574.9, 605.1)),
                      (629.4, (658.3, 689.1, 719.5, 750.0), (638.5, 668.7, 699.0, 729.3))]:
    cells(P, sec, top, ys[0], [('name', 'COMPANY NAME', L, R)], caps[0])
    cells(P, sec, ys[0], ys[1], [('address', 'ADDRESS', L, R)], caps[1])
    cells(P, sec, ys[1], ys[2], [('city', 'CITY', L, 307.3), ('state', 'STATE', 307.3, 453.0), ('zip', 'ZIP', 453.0, R)], caps[2])
    cells(P, sec, ys[2], ys[3], [('phone', 'PHONE', L, 200.3), ('phone', 'FAX', 200.3, 417.1), ('email', 'EMAIL', 417.1, R)], caps[3])

# ---------------- page 3 ----------------
P = 3
R = 580.9
sec = 'FINANCIAL REFERENCES'
for top, ys, caps in [(36.7, (66.4, 97.3, 127.7, 157.9, 187.6), (46.6, 76.9, 107.2, 137.5, 167.8)),
                      (192.0, (220.7, 251.8, 282.0, 312.4, 342.9), (201.0, 231.3, 261.7, 291.9, 322.3))]:
    cells(P, sec, top, ys[0], [('text', 'BANKING INSTITUTION', L, R)], caps[0])
    cells(P, sec, ys[0], ys[1], [('address', 'ADDRESS', L, R)], caps[1])
    # the cell between CITY and STATE (200.3-306.2) has no caption and is left out
    cells(P, sec, ys[1], ys[2], [('city', 'CITY', L, 200.3), ('state', 'STATE', 306.2, 454.5), ('zip', 'ZIP', 454.5, R)], caps[2])
    cells(P, sec, ys[2], ys[3], [('phone', 'PHONE', L, 200.3), ('phone', 'FAX', 200.3, 417.1), ('name', 'CONTACT', 417.1, R)], caps[3])
    cells(P, sec, ys[3], ys[4], [('number', 'CHECKING ACCT #', L, 306.2), ('number', 'SAVINGS ACCT #', 306.2, R)], caps[4])
sec = 'TERMS & CONDITIONS'
cells(P, sec, 675.8, 705.5, [('signature', 'APPLICANTS SIGNATURE', L, 341.4), ('text', 'TITLE', 341.4, 487.7), ('date', 'DATE', 487.7, R)], 685.7)
cells(P, sec, 706.9, 735.6, [('signature', 'CO-APPLICANTS SIGNATURE', L, 341.4), ('text', 'TITLE', 341.4, 487.7), ('date', 'DATE', 487.7, R)], 715.9)

# ---------------- page 4 ----------------
P = 4
R = 581.0
sec = 'KEY MANAGEMENT MEMBERS & OWNERS'
for top, ys, caps in [(124.7, (154.3, 185.3, 215.7, 245.1), (134.5, 164.8, 195.1, 225.4)),
                      (249.6, (278.5, 309.4, 339.8, 369.2), (258.7, 289.0, 319.3, 349.5)),
                      (373.7, (402.5, 433.5, 463.9, 494.4), (382.7, 413.1, 443.4, 473.7))]:
    cells(P, sec, top, ys[0], [('name', 'NAME', L, 306.0), ('text', 'TITLE', 306.0, R)], caps[0])
    cells(P, sec, ys[0], ys[1], [('address', 'ADDRESS', L, R)], caps[1])
    cells(P, sec, ys[1], ys[2], [('city', 'CITY', L, 306.0), ('state', 'STATE', 306.0, 454.1), ('zip', 'ZIP', 454.1, R)], caps[2])
    cells(P, sec, ys[2], ys[3], [('phone', 'PHONE', L, 306.0), ('ssn', 'SSN', 306.0, R)], caps[3])
sec = 'CREDIT REPORT CONSENT / AUTHORIZATION'
for y1, y2, cy in [(658.9, 688.5, 668.7), (690.0, 718.7, 699.0), (720.2, 748.9, 729.2)]:
    cells(P, sec, y1, y2, [('signature', 'AUTHORIZED SIGNATURE', L, 341.4), ('text', 'TITLE', 341.4, 487.7), ('date', 'DATE', 487.7, R)], cy)

# ---------------- page 5 ----------------
P = 5
R = 580.9
sec = 'INDIVIDUAL GUARANTEE OF ACCOUNT'
g.line(P, 'name', 'In consideration of the extension of credit by HI-PERFORMANCE DESIGNS, INC. to', 74.5, 479.6, 213.8,
       g.cap(P, 'In consideration of the extension of credit by HI-PERFORMANCE DESIGNS, INC. to', y=179.8), section=sec)
g.line(P, 'address', 'located at', 71.3, 537.5, 229.9, g.cap(P, 'located at', y=211.8), section=sec)
g.line(P, 'date', 'Executed this', 162.0, 308.7, 390.6, g.cap(P, 'Executed this', y=388.6), context='day', section=sec)
g.line(P, 'date', 'day of', 345.7, 460.6, 390.6, g.cap(P, 'day of', y=388.6), context='month', section=sec)
g.line(P, 'date', '20', 479.4, 524.5, 390.6, g.cap(P, '20', y=388.6), context='year', section=sec)
for top, ys, caps in [(456.9, (486.3, 516.7, 546.9), (466.6, 496.9, 527.2)),
                      (551.4, (580.3, 610.5, 640.9), (560.5, 590.7, 621.1))]:
    cells(P, sec, top, ys[0], [('signature', 'INDIVIDUAL GUARANTOR SIGNATURE', L, 312.8), ('name', 'PRINT NAME', 312.8, R)], caps[0])
    cells(P, sec, ys[0], ys[1], [('address', 'HOME ADDRESS', L, R)], caps[1])
    cells(P, sec, ys[1], ys[2], [('phone', 'HOME PHONE', L, 312.8), ('date', 'DATE', 312.8, R)], caps[2])
g.write()
