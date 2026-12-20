import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtaf7')
from gtlib import GT

g = GT('pr-med-smhfpg')

# ---------------- page 1 ----------------
P = 1
c = lambda phrase, y, x=None: g.cap(P, phrase, y=y, x=x)
L = lambda kind, cap, x1, x2, y, capAt, **kw: g.line(P, kind, cap, x1, x2, y, capAt, **kw)

L('date', 'Date', 51.5, 219.1, 85.2, c('Date', 85.2, 21))
L('name', 'Provider', 360.3, 527.8, 85.2, c('Provider', 85.2))
L('ssn', 'Social Security #', 121.6, 228.3, 112.8, c('Social Security #', 112.8))
L('date', 'Date of Birth', 381.8, 525.1, 112.8, c('Date of Birth', 112.8))
# one rule at y=145 with captions printed under it; split at the caption starts (break in the rule at 463)
L('name', 'First Name', 22.1, 201.0, 145.0, c('(First Name)', 156.4))
L('name', 'M.I.', 201.0, 345.0, 145.0, c('(M.I.)', 156.4))
L('name', 'Last Name', 345.0, 462.9, 145.0, c('(Last Name)', 156.4))
L('text', 'Suffix', 463.2, 549.8, 145.0, c('(Suffix)', 156.4))
L('text', 'Sex', 53.5, 80.4, 184.9, c('Sex', 184.9))
for lab, x1, x2 in [('Single', 263.7, 288.3), ('Married', 352.7, 375.9), ('Widowed', 446.7, 471.3), ('Divorced', 534.4, 558.9)]:
    L('check', lab, x1, x2, 184.0, c(lab, 184.0), context='Legal Marital Status')

# race / ethnicity: Wingdings box glyphs, 7.9pt squares ending on the baseline
def gbox(x, b, lab, ctx, w=7.9):
    g.box(P, 'check', lab, x, b - 7.9, x + w, b, c(lab, b, x + 12), context=ctx)

# reading order: the Race list (two columns, top to bottom), then the Ethnicity list
gbox(26.8, 288.7, 'White', 'Race')
gbox(26.8, 303.1, 'Black or African American', 'Race')
gbox(26.8, 317.5, 'Asian', 'Race')
gbox(175.4, 288.7, 'Native Hawaiian or Other Pacific Islander', 'Race')
gbox(175.4, 303.1, 'American Indian or Alaska Native', 'Race')
gbox(175.4, 317.5, 'Refuse', 'Race')
gbox(175.4, 331.9, 'Don’t Know', 'Race')
gbox(423.5, 288.7, 'Latino/Hispanic', 'Ethnicity', 8.5)
gbox(423.5, 303.1, 'Not Hispanic or Latino', 'Ethnicity', 8.5)
gbox(423.5, 317.5, 'Other', 'Ethnicity', 8.5)
L('text', 'Other', 466.1, 582.3, 317.5, c('Other', 317.5, 435.5), context='Ethnicity')
gbox(423.5, 331.9, 'Refuse', 'Ethnicity', 8.5)

L('text', 'Preferred Language', 123.1, 569.5, 356.9, c('Preferred Language', 355.4))
L('check', 'Employed', 73.0, 127.4, 378.8, c('Employed', 377.2))
L('check', 'Part-time Student', 235.2, 278.1, 377.2, c('Part-time Student', 377.2))
L('check', 'Full-time Student', 410.0, 462.0, 378.8, c('Full-time Student', 377.2))
L('check', 'Retired', 506.6, 570.7, 378.8, c('Retired', 377.2))
L('text', 'Employer/School', 104.2, 568.8, 404.1, c('Employer/School', 402.5))
L('address', 'Home Address', 99.9, 569.8, 426.0, c('Home Address', 424.4))
L('city', 'City', 40.0, 216.9, 451.5, c('City', 449.9))
L('state', 'State', 242.6, 297.7, 451.5, c('State', 449.9))
L('zip', 'Zip', 313.0, 374.3, 451.5, c('Zip', 449.9))
L('email', 'Email', 404.8, 569.9, 451.5, c('Email', 449.9))
cap = c('Cell #', 481.1)
L('phone', 'Cell #', 55.8, 95.3, 482.7, cap, context='area code')
L('phone', 'Cell #', 99.0, 196.6, 482.7, cap)
cap = c('Home #', 481.1)
L('phone', 'Home #', 241.6, 266.6, 482.7, cap, context='area code')
L('phone', 'Home #', 270.2, 367.9, 482.7, cap)
cap = c('Work #', 481.1)
L('phone', 'Work #', 409.5, 434.2, 482.7, cap, context='area code')
L('phone', 'Work #', 437.9, 529.4, 482.7, cap)
L('number', 'Ext', 545.3, 566.8, 482.7, c('Ext', 481.1), context='Work #')
L('name', 'Referred By', 93.0, 337.6, 501.7, c('Referred By', 501.7))
L('name', 'Previous Name', 99.1, 569.9, 525.2, c('Previous Name', 523.7))
L('name', 'Spouse/Significant Other/Parent or Guardian', 241.8, 566.3, 547.1, c('Spouse/Significant Other/Parent or Guardian', 545.5))
L('text', 'Occupation of Spouse/Significant Other/Parent or Guardian', 312.4, 569.9, 568.9,
  c('Occupation of Spouse/Significant Other/Parent or Guardian', 567.4))
L('name', 'In Case of Emergency Notify', 169.7, 414.4, 590.5, c('In Case of Emergency Notify', 589.0))
L('phone', 'Phone', 467.0, 567.6, 590.5, c('Phone', 589.0), context='In Case of Emergency Notify')
L('text', 'Relationship to Patient', 131.0, 405.9, 617.4, c('Relationship to Patient', 615.9), context='In Case of Emergency Notify')
L('phone', 'Phone 2', 479.2, 567.6, 617.4, c('Phone 2', 615.9), context='In Case of Emergency Notify')
L('address', 'Second Address/Alternate Billing Address', 247.8, 562.9, 641.2, c('Second Address/Alternate Billing Address', 641.2))
ctx = 'Second Address/Alternate Billing Address'
L('city', 'City', 40.0, 278.1, 667.2, c('City', 665.7), context=ctx)
L('state', 'State', 349.7, 429.1, 667.2, c('State', 665.7), context=ctx)
L('zip', 'Zip Code', 473.5, 565.2, 667.2, c('Zip Code', 665.7), context=ctx)
L('date', 'From', 90.7, 157.6, 689.0, c('From', 687.5), context='Dates')
L('date', 'To', 185.8, 256.1, 689.0, c('To', 687.5), context='Dates')
cap = c('Telephone', 687.5)
L('phone', 'Telephone', 382.7, 407.3, 689.0, cap, context='area code')
L('phone', 'Telephone', 414.0, 563.6, 689.0, cap, context=ctx)
L('text', 'Name', 164.6, 292.7, 723.5, c('Name', 722.0), context='Preferred Pharmacy')
L('text', 'Location', 337.4, 432.5, 723.5, c('Location', 722.0), context='Preferred Pharmacy')
L('phone', 'Telephone', 490.6, 554.6, 723.5, c('Telephone', 722.0), context='Preferred Pharmacy')

# ---------------- page 2 ----------------
P = 2
c = lambda phrase, y, x=None: g.cap(P, phrase, y=y, x=x)
L = lambda kind, cap, x1, x2, y, capAt, **kw: g.line(P, kind, cap, x1, x2, y, capAt, **kw)


sec = 'Primary Insurance'
L('text', 'Primary Insurance', 290.8, 574.7, 97.2, c('Primary Insurance', 95.8), section=sec)
L('address', 'Address', 79.5, 510.7, 122.7, c('Address', 121.1), section=sec)
L('city', 'City', 55.0, 320.9, 154.0, c('City', 152.5), section=sec)
L('state', 'State', 388.9, 446.8, 154.0, c('State', 152.5), section=sec)
L('zip', 'Zip Code', 512.6, 576.7, 154.0, c('Zip Code', 152.5), section=sec)
L('text', 'Group name/#', 109.3, 222.2, 184.0, c('Group name/#', 182.5), section=sec)
L('date', 'From', 314.9, 355.1, 184.0, c('From', 182.5), context='Policy Dates', section=sec)
L('date', 'To', 368.0, 410.6, 184.0, c('To', 182.5), context='Policy Dates', section=sec)
L('text', 'Insurance ID #', 482.0, 577.0, 184.0, c('Insurance ID #', 182.5), section=sec)


def subscriber(sec, nameY, capY, addrY, cityY, relY, dobY, phY, empY, ssnX1, ssnX2, ssnY, empPlan):
    L('name', 'Last Name', 36.0, 252.0, nameY, c('Last Name', capY), section=sec)
    L('name', 'First Name', 252.0, 431.0, nameY, c('First Name', capY), section=sec)
    L('name', 'M.I.', 431.0, 574.6, nameY, c('(M.I.)', capY), section=sec)
    L('address', 'Address', 79.4, 578.0, addrY, c('Address', addrY - 1.6), section=sec)
    L('city', 'City', 55.0, 320.9, cityY, c('City', cityY - 1.5), section=sec)
    L('state', 'State', 388.9, 446.8, cityY, c('State', cityY - 1.5), section=sec)
    L('zip', 'Zip Code', 512.6, 576.7, cityY, c('Zip Code', cityY - 1.5), section=sec)
    L('text', 'Relationship of Policy Holder to Patient', 225.8, 388.2, relY, c('Relationship of Policy Holder to Patient', relY - 1.5), section=sec)
    L('check', 'M', 410.2, 480.9, relY, c('M', relY - 1.5), context='Sex', section=sec)
    L('check', 'F', 508.4, 563.3, relY, c('F', relY - 1.5), context='Sex', section=sec)
    L('date', 'Date of Birth', 97.1, 240.7, dobY, c('Date of Birth', dobY - 1.5), section=sec)
    L('ssn', 'Social Sec. #', ssnX1, ssnX2, ssnY, c('Social Sec. #', dobY - 1.5), section=sec)
    cap = c('Home Phone No.', phY - 1.6)
    L('phone', 'Home Phone No.', 127.0, 157.6, phY, cap, context='area code', section=sec)
    L('phone', 'Home Phone No.', 161.3, 311.0, phY, cap, section=sec)
    cap = c('Cell Phone No.', phY - 1.6)
    L('phone', 'Cell Phone No.', 391.3, 425.6, phY, cap, context='area code', section=sec)
    L('phone', 'Cell Phone No.', 429.2, 576.0, phY, cap, section=sec)
    L('text', 'Insured’s Employer', 129.8, 267.4, empY, c('Insured’s Employer', empY - 1.5), section=sec)
    (yx1, yx2), (nx1, nx2) = empPlan
    L('check', 'Yes', yx1, yx2, empY, c('Yes', empY - 1.5), context='Employer Insurance Plan', section=sec)
    L('check', 'No', nx1, nx2, empY, c('No', empY - 1.5), context='Employer Insurance Plan', section=sec)


subscriber('Primary Insurance Subscriber/Policyholder Information', 239.4, 248.6, 272.0, 298.6, 328.6, 350.4, 373.5, 396.5,
           355.4, 572.3, 350.4, ((399.2, 427.5), (446.5, 480.1)))

sec = 'Secondary Insurance'
L('text', 'Secondary Insurance', 296.6, 574.5, 420.0, c('Secondary Insurance', 420.0), section=sec)
L('address', 'Address', 76.4, 381.0, 446.9, c('Address', 445.4), section=sec)
L('city', 'City', 403.0, 429.2, 446.9, c('City', 445.4), section=sec)
L('state', 'State', 454.9, 504.3, 446.9, c('State', 445.4), section=sec)
L('zip', 'Zip Code', 548.8, 573.2, 445.4, c('Zip Code', 445.4), section=sec)
L('text', 'Group name/#', 109.3, 228.4, 472.1, c('Group name/#', 470.6), section=sec)
L('date', 'From', 321.2, 355.1, 472.1, c('From', 470.6), context='Policy Dates', section=sec)
L('date', 'To', 368.0, 407.8, 472.1, c('To', 470.6), context='Policy Dates', section=sec)
L('text', 'Insurance ID #', 479.2, 573.9, 472.1, c('Insurance ID #', 470.6), section=sec)

subscriber('Secondary Insurance Subscriber/Policyholder Information', 514.6, 523.9, 547.2, 573.8, 603.7, 625.6, 643.1, 665.8,
           355.3, 575.5, 624.1, ((393.1, 427.4), (446.3, 480.1)))
g.write()
