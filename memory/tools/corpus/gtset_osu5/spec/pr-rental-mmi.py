import sys; sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT
g = GT('pr-rental-mmi')
L, U, B, SP = g.line, g.under, g.box, g.split

# ---------------- page 1 ----------------
P = 1
U(P, 436.5, 580.4, 118.9, 'date', 'Date')
SP(P, 81.0, 391.5, 147.1, [
    ('First Name', 'name', 186.0), ('Middle Initial', 'name', 288.6), ('Last Name', 'name', None)],
    context='Applicant')
for b in g.blanks[-3:]:
    b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 20, 155.6))
L(P, 472.5, 581.3, 147.1, 'ssn', 'Social Security #')
B(P, 510.5, 151.4, 9.3, 9.3, 'check', 'Yes', context='Over 18?', near=(525, 159.6))
B(P, 552.5, 151.4, 9.3, 9.3, 'check', 'No', context='Over 18?', near=(570, 159.6))
CA = 'Current Address'
L(P, 112.5, 301.5, 178.4, 'address', 'Number, Street, Apt. #', context=CA, near=(170, 186.8))
L(P, 315.0, 405.0, 178.4, 'city', 'City', context=CA, near=(355, 186.8))
L(P, 423.0, 486.0, 178.4, 'state', 'State', context=CA, near=(447, 186.8))
L(P, 499.5, 581.3, 178.4, 'zip', 'Zipcode', context=CA, near=(527, 186.8))
L(P, 202.5, 265.5, 207.9, 'number', 'Household Members – Total Number')
# household members table: 4 empty rows x 5 columns, caption = column head
cols = [(30.6, 184.5, 'Household Member Name(s)', 'name'), (184.5, 310.5, 'Relationship', 'text'), (310.5, 351.0, 'Sex', 'text'),
        (351.0, 468.0, 'Social Security #', 'ssn'), (468.0, 581.3, 'Drivers License #', 'number')]
rows = [236.9, 260.4, 283.9, 307.4, 330.9]
for i in range(4):
    for (x1, x2, cap, kind) in cols:
        B(P, x1, rows[i], x2 - x1, rows[i + 1] - rows[i], kind, cap, near=((x1 + x2) / 2, 232.5))
Q1 = 'Is there anyone other than those listed on this application whose credit may impact on yours?'
B(P, 416.9, 338.2, 9.3, 9.3, 'check', 'Yes', context=Q1, near=(432, 346.4))
B(P, 459.0, 338.2, 9.3, 9.3, 'check', 'No', context=Q1, near=(474, 346.4))
L(P, 99.0, 581.3, 360.4, 'text', 'If yes, explain', context=Q1)
RH = 'RESIDENCE HISTORY'
Q2 = 'Did the people above live together at the residences below?'
B(P, 280.1, 379.2, 9.3, 9.3, 'check', 'Yes', context=Q2, section=RH, near=(297, 387.4))
B(P, 324.7, 379.2, 9.3, 9.3, 'check', 'No', context=Q2, section=RH, near=(342, 387.4))
L(P, 99.0, 581.3, 401.4, 'text', 'If no, explain', context=Q2, section=RH)
# A / B / C residences
blocks = [('A. Present Address', 'Present Address', 424.9, 436.9, 'Present Landlord', 126.0, 448.9, [270.4, 378.4, 509.0], 457.3),
          ('B. Previous Address', 'Previous Address', 483.9, 495.9, 'Landlord', 94.5, 507.9, [238.9, 346.9, 477.5], 516.3),
          ('C. Previous Address', 'Previous Address', 542.9, 554.9, 'Landlord', 94.5, 566.9, [238.9, 346.9, 477.5], 575.3)]
for lab, cap, ya, yft, llab, lx1, yl, bnd, capbl in blocks:
    ctx = None if lab.startswith('A.') else lab
    L(P, 126.0, 436.5, ya, 'address', cap, context=ctx, section=RH, near=(60, ya - 2.6))
    L(P, 471.2, 581.3, ya, 'phone', 'Phone', context=lab, section=RH, near=(445, ya - 2.6))
    L(P, 81.0, 238.5, yft, 'date', 'From', context=lab, section=RH, near=(60, yft - 2.6))
    L(P, 261.0, 436.5, yft, 'date', 'To', context=lab, section=RH, near=(245, yft - 2.6))
    lctx = llab if lab.startswith('A.') else f'{llab} ({lab})'
    SP(P, lx1, 581.3, yl, [('Name', 'name', bnd[0]), ('Address', 'address', bnd[1]), ('City, State, Zipcode', 'address', bnd[2]),
                            ('Phone', 'phone', None)], context=lctx, section=RH)
    for b in g.blanks[-4:]:
        b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 15, capbl))
EI = 'EMPLOYMENT & INCOME REFERENCES'
for lab, cap, x1, y1, y2, y3, capx in [('A. Employed by', 'Employed by', 112.5, 610.9, 622.9, 634.9, 60),
                                       ("B. Spouse's/Roommate's Employment", "Spouse's/Roommate's Employment", 207.0, 658.4, 670.4, 682.4, 60)]:
    L(P, x1, 436.5, y1, 'name', cap, section=EI, near=(capx, y1 - 2.6))
    L(P, 471.2, 581.3, y1, 'phone', 'Phone', context=lab, section=EI, near=(445, y1 - 2.6))
    L(P, 81.0, 189.0, y2, 'date', 'From', context=lab, section=EI, near=(60, y2 - 2.6))
    L(P, 211.5, 306.0, y2, 'date', 'To', context=lab, section=EI, near=(196, y2 - 2.6))
    L(P, 351.0, 581.3, y2, 'address', 'Address', context=lab, section=EI, near=(315, y2 - 2.6))
    L(P, 126.0, 351.0, y3, 'text', 'Dept. or Position', context=lab, section=EI, near=(60, y3 - 2.6))
    L(P, 472.5, 581.3, y3, 'money', 'Approx. Monthly Income', context=lab, section=EI, near=(360, y3 - 2.6))
L(P, 135.0, 581.3, 705.9, 'text', 'Other Income (list)', section=EI)
BR = 'Bank References'
SP(P, 49.5, 297.0, 749.9, [('Bank', 'name', 193.9), ('Acct. No.', 'number', None)], context='1.', section=BR)
for b in g.blanks[-2:]:
    b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 10, 759.3))
L(P, 396.0, 581.3, 749.9, 'text', 'Bank References', context='Checking Savings (Circle One)', section=BR,
  capAt=g.find(P, 'Bank References'))
CR = 'Credit References'
for n, y, cb in [('1.', 799.4, 808.8), ('2.', 828.9, 838.3), ('3.', 858.4, 867.8)]:
    SP(P, 49.5, 581.3, y, [('Company', 'name', 193.9), ('Acct. No.', 'number', 286.0), ('Highest Balance', 'money', 410.0),
                           ('Current Balance', 'money', 518.0), ('Phone', 'phone', None)], context=n, section=CR)
    for b in g.blanks[-5:]:
        b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 10, cb))
CH = 'Character References'
for n, y, cb in [('1.', 907.9, 917.3), ('2.', 937.4, 946.8), ('3.', 966.9, 976.3)]:
    SP(P, 49.5, 581.3, y, [('Name', 'name', 265.9), ('Address', 'address', 517.9), ('Phone', 'phone', None)], context=n, section=CH)
    for b in g.blanks[-3:]:
        b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 10, cb))

# ---------------- page 2 ----------------
P = 2
CV = 'Convictions'
Q3 = 'Have you or any household member(s) been convicted of a felony within the last 5 years?'
B(P, 406.1, 48.5, 9.3, 9.3, 'check', 'Yes', context=Q3, section=CV, near=(423, 56.7))
B(P, 448.2, 48.5, 9.3, 9.3, 'check', 'No', context=Q3, section=CV, near=(465, 56.7))
L(P, 243.0, 581.3, 70.7, 'text', 'If yes, please indicate what the conviction was for', section=CV)
MS = 'MISCELLANEOUS'
L(P, 126.0, 360.0, 111.7, 'text', 'Description of Pets', section=MS)
L(P, 396.0, 459.0, 111.7, 'text', 'Size', context='Description of Pets', section=MS)
L(P, 508.5, 581.3, 111.7, 'number', 'Weight', context='Description of Pets', section=MS)
L(P, 216.0, 274.5, 135.2, 'number', 'Number of Cars (Include Company Cars)', find='Number of Cars: (Include Company Cars)', section=MS)
for n, y in [('1)', 147.2), ('2)', 159.2)]:
    L(P, 112.5, 310.5, y, 'text', 'Make', context=f'Car {n}', section=MS, near=(90, y - 2.5))
    L(P, 346.5, 409.5, y, 'number', 'Year', context=f'Car {n}', section=MS, near=(320, y - 2.5))
    L(P, 463.5, 581.3, y, 'number', 'License #', context=f'Car {n}', section=MS, near=(420, y - 2.5))
L(P, 198.0, 243.0, 182.7, 'text', 'Any Needed?', context='Physical Modifications', section=MS)
L(P, 301.5, 581.3, 182.7, 'multiline', 'If so, what?', context='Physical Modifications', section=MS)
L(P, 30.6, 250.9, 194.7, 'multiline', 'If so, what?', context='Physical Modifications', section=MS, near=(270, 180.2))
L(P, 319.5, 581.3, 194.7, 'text', 'Who will do?', context='Physical Modifications', section=MS)
L(P, 103.5, 581.3, 206.7, 'text', 'Who will pay?', context='Physical Modifications', section=MS)
EM = 'In case of emergency, notify'
SP(P, 30.6, 581.3, 241.7, [('Name', 'name', 251.3), ('Address', 'address', 471.6), ('Phone', 'phone', None)], context=EM, section=MS)
for b in g.blanks[-3:]:
    b['captionAt'] = g.find(P, b['caption'], near=(b['rect']['x'] + 10, 251.2))
L(P, 157.5, 581.3, 288.2, 'name', 'Landlord', find='(Landlord)', context='I/we agree to allow', near=(360, 297.7))
L(P, 72.0, 581.3, 334.7, 'address', 'rent property at', find='rent property at:', near=(380, 320.6))
for y in (364.7, 388.7):
    L(P, 112.5, 387.0, y, 'signature', 'Signature', near=(80, y - 2.5))
    L(P, 436.5, 581.3, y, 'date', 'Date', near=(410, y - 2.5))
L(P, 180.0, 250.9, 412.2, 'money', 'Total Deposit with Application', find='Total Deposit with Application')
# ---- FOR OFFICE USE ONLY ----
AI = 'APARTMENT INFORMATION'
for x1, x2, cap, kind in [(30.6, 229.5, 'Address of Unit Rented', 'address'), (229.5, 288.0, 'Apt. No.', 'number'),
                          (288.0, 378.0, 'City & State', 'address'), (378.0, 441.0, 'Zipcode', 'zip'),
                          (441.0, 513.0, '# of Occupants', 'number'), (513.0, 581.3, '# of Pets', 'number')]:
    B(P, x1, 513.0, x2 - x1, 538.1 - 513.0, kind, cap, section=AI, who='landlord', near=((x1 + x2) / 2, 511.0))
B(P, 30.6, 549.5, 140.8 - 30.6, 578.7 - 549.5, 'text', 'Length of Lease', section=AI, who='landlord')
B(P, 140.8, 561.5, 247.5 - 140.8, 578.7 - 561.5, 'text', 'House', context='Unit Size', section=AI, who='landlord')
B(P, 247.5, 561.5, 355.5 - 247.5, 578.7 - 561.5, 'text', 'Apt.', context='Unit Size', section=AI, who='landlord', near=(260, 559.5))
B(P, 355.5, 549.5, 468.0 - 355.5, 578.7 - 549.5, 'date', 'Move-In Date', section=AI, who='landlord')
B(P, 468.0, 549.5, 581.3 - 468.0, 578.7 - 549.5, 'money', 'Monthly Rent', section=AI, who='landlord')
IV = 'INVESTIGATION'
L(P, 67.5, 250.9, 616.7, 'name', 'Name', section=IV, who='landlord', near=(40, 614.2))
L(P, 279.0, 315.0, 616.7, 'number', 'Age', section=IV, who='landlord', near=(260, 614.2))
L(P, 355.5, 513.0, 616.7, 'name', 'Spouse', section=IV, who='landlord')
L(P, 540.0, 581.3, 616.7, 'number', 'Age', context='Spouse', section=IV, who='landlord', near=(525, 614.2))
heads = [('LL REF.', 'text', 72.4, (36.0, 56.9)), ('LENGTH OF RESIDENCY', 'text', 144.4, (77.4, 133.5)),
         ('PAYMENT EXPERIENCE', 'text', 225.4, (149.4, 210.6)), ('CONDITION OF PREMISES', 'text', 310.3, (230.4, 293.5)),
         ('DAMAGE AMOUNT', 'money', 373.9, (315.3, 359.3)), ('NOISE COMPLAINTS', 'text', 454.8, (378.9, 442.8)),
         ('NOTICE GIVEN', 'text', 513.3, (459.8, 496.6)), ('RENT AMOUNT', 'money', None, (518.3, 562.3))]
for n, y in [('1.', 674.7), ('2.', 686.7), ('3.', 698.7)]:
    SP(P, 49.5, 581.3, y, [(h[0], h[1], h[2], dict(capAt=(h[3][0], h[3][1], 649.1))) for h in heads], context=n, section=IV, who='landlord')
for lab, ys, ys2, capx in [('(Applicant Employment)', 722.2, 734.2, 40), ("(Spouse's Employment)", 746.2, 758.2, 40)]:
    L(P, 171.0, 373.5, ys, 'date', 'Started', context=lab, section=IV, who='landlord', near=(150, ys - 2.6))
    L(P, 471.2, 581.3, ys, 'money', 'Salary Quote', context=lab, section=IV, who='landlord', near=(420, ys - 2.6))
    L(P, 140.8, 319.5, ys2, 'text', 'Satisfactory Employee', context=lab, section=IV, who='landlord', near=(60, ys2 - 2.6))
    L(P, 471.2, 581.3, ys2, 'text', 'Anticipated Lay-off within 90 days', context=lab, section=IV, who='landlord', near=(330, ys2 - 2.6))
L(P, 198.0, 342.0, 781.7, 'text', 'Checking Account', context='Bank Reference', section=IV, who='landlord')
L(P, 423.0, 581.3, 781.7, 'text', 'Savings Account', context='Bank Reference', section=IV, who='landlord')
CR2 = 'Credit References'
for n, y in [('1.', 816.7), ('2.', 828.7), ('3.', 840.7)]:
    SP(P, 49.5, 581.3, y, [('Credit References', 'name', 250.5, dict(capAt=g.find(P, 'Credit References:'))),
                           ('Satisfactory', 'text', 434.1, dict(capAt=g.find(P, 'Satisfactory', near=(260, 802.6)))),
                           ('Unsatisfactory', 'text', None, dict(capAt=g.find(P, 'Unsatisfactory')))],
       context=n, section=CR2, who='landlord')
CH2 = 'Character References'
for n, y in [('1.', 875.7), ('2.', 887.7), ('3', 899.7)]:
    x1 = 48.8 if n == '3' else 49.5
    SP(P, x1, 581.3, y, [('Character References', 'name', 250.5, dict(capAt=g.find(P, 'Character References:', near=(40, 861.7)))),
                         ('Length of Relationship', 'text', 434.2, dict(capAt=g.find(P, 'Length of Relationship'))),
                         ('Remarks', 'text', None, dict(capAt=g.find(P, 'Remarks')))],
       context=n, section=CH2, who='landlord')
g.write()
g.uncovered()
