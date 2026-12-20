import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtaf7')
from gtlib import GT

g = GT('pr-med-inova')
P = 1
c = lambda phrase, y, x=None: g.cap(P, phrase, y=y, x=x)


def two(top, bottom):
    """Caption printed on two lines: union x, baseline of the lower line (the one on the blank's row)."""
    return {'x1': min(top['x1'], bottom['x1']), 'x2': max(top['x2'], bottom['x2']), 'baseline': bottom['baseline']}


def chk(x, y, cap, capAt, **kw):
    g.box(P, 'check', cap, x, y, x + 5.7, y + 5.9, capAt, **kw)


sec = 'Patient Information'
g.line(P, 'name', 'Name', 183.6, 323.2, 95.4, c('Name', 95.4), section=sec)
g.line(P, 'email', 'Email Address', 384.7, 565.7, 95.4, c('Email Address', 95.4), section=sec)
g.line(P, 'address', 'Address', 99.2, 276.6, 112.4, c('Address', 112.4, 63.7), section=sec)
g.line(P, 'text', 'Apt #', 300.9, 332.6, 112.4, c('Apt #', 112.4), section=sec)
g.line(P, 'city', 'City', 353.5, 422.9, 112.4, c('City', 112.4), section=sec)
g.line(P, 'state', 'State', 449.2, 480.8, 112.4, c('State', 112.4), section=sec)
g.line(P, 'zip', 'Zip Code', 522.1, 565.7, 112.4, c('Zip Code', 112.4), section=sec)
g.line(P, 'date', 'Date of Birth', 116.3, 185.7, 133.3, c('Date of Birth', 133.3), section=sec)
g.line(P, 'number', 'Age', 209.8, 231.7, 133.3, c('Age', 133.3), section=sec)
chk(259.5, 127.4, 'Male', c('Male', 133.3), context='Legal Sex', section=sec)
chk(291.3, 127.4, 'Female', c('Female', 133.3), context='Legal Sex', section=sec)
chk(332.8, 127.4, 'X', c('X', 133.3), context='Legal Sex', section=sec)
g.line(P, 'ssn', 'Social Security #', 393.8, 468.2, 133.3, two(c('Social', 124.3), c('Security #', 133.3)), section=sec)
g.line(P, 'text', 'Preferred Language', 514.5, 565.7, 133.3, two(c('Preferred', 124.3), c('Language', 133.3)), section=sec)
g.line(P, 'phone', 'Phone Number (mobile)', 157.5, 302.1, 150.2, c('Phone Number (mobile)', 150.2), section=sec)
g.line(P, 'phone', 'Phone Number (alternate)', 406.5, 536.5, 150.2, c('Phone Number (alternate)', 150.2), section=sec)
chk(538.8, 136.4, 'home', c('home', 142.3), context='Phone Number (alternate)', section=sec)
chk(538.8, 144.3, 'work', c('work', 150.2), context='Phone Number (alternate)', section=sec)
chk(145.3, 182.1, 'Full Time', c('Full Time', 188.0), context='Employment Status', section=sec)
chk(201.7, 182.1, 'Part Time', c('Part Time', 188.0), context='Employment Status', section=sec)
chk(257.0, 182.1, 'Unemployed', c('Unemployed', 188.0), context='Employment Status', section=sec)
chk(326.4, 182.1, 'Retired', c('Retired', 188.0), context='Employment Status', section=sec)
g.line(P, 'text', 'Employer', 432.7, 565.7, 188.0, c('Employer', 188.0), section=sec)
chk(145.3, 195.9, 'Student', c('Student', 201.8), context='Employment Status', section=sec)
chk(201.7, 195.9, 'Other', c('Other', 201.8), context='Employment Status', section=sec)
g.line(P, 'text', 'Other', 233.2, 388.0, 201.8, c('Other', 201.8), context='Employment Status', section=sec)
g.line(P, 'name', 'Emergency Contact', 141.3, 345.9, 217.9, c('Emergency Contact', 217.9), section=sec)
g.line(P, 'text', 'Relationship to Patient', 440.7, 565.4, 217.9, c('Relationship to Patient', 217.9), context='Emergency Contact', section=sec)
g.line(P, 'address', 'Address', 98.4, 565.4, 234.9, c('Address', 234.9), context='Emergency Contact', section=sec)
g.line(P, 'phone', 'Phone Number (home)', 155.4, 302.1, 251.8, c('Phone Number (home)', 251.8), context='Emergency Contact', section=sec)
g.line(P, 'phone', 'Phone Number (alternate)', 406.5, 536.5, 251.8, c('Phone Number (alternate)', 251.8), context='Emergency Contact', section=sec)
chk(538.8, 238.0, 'cell', c('cell', 243.9), context='Phone Number (alternate)', section=sec)
chk(538.8, 245.9, 'work', c('work', 251.8), context='Phone Number (alternate)', section=sec)

sec = 'Demographics'
for x, lab in [(213.4, 'Married'), (280.7, 'Single'), (348.1, 'Divorced'), (415.4, 'Widowed')]:
    chk(x, 264.4, lab, c(lab, 270.3), context='Marital Status', section=sec)
for x, y, lab, b in [(123.3, 277.6, 'White/Caucasian', 283.5), (213.4, 277.6, 'Black/African American', 283.5),
                     (314.9, 277.6, 'Asian', 283.5), (369.8, 277.6, 'American Indian/Alaskan Native', 283.5),
                     (123.3, 288.6, 'More than one race', 294.5), (213.4, 288.6, 'Hispanic', 294.5),
                     (314.9, 288.6, 'Native Hawaiian or other Pacific Islander', 294.5),
                     (123.3, 299.5, 'Decline to say', 305.4), (213.4, 299.5, 'Other', 305.4)]:
    chk(x, y, lab, c(lab, b, x), context='Race', section=sec)
g.line(P, 'text', 'Other', 244.3, 407.8, 305.4, c('Other', 305.4), above=10.8, context='Race', section=sec)
for x, lab in [(123.3, 'Hispanic or Latino'), (213.4, 'Not Hispanic or Latino'), (314.9, 'Decline to say')]:
    chk(x, 320.0, lab, c(lab, 325.9, x), context='Ethnicity', section=sec)

sec = 'Insurance Information'
g.line(P, 'text', 'Primary Insurance', 137.4, 365.8, 356.5, c('Primary Insurance', 356.5), section=sec)
chk(510.1, 350.6, 'Yes', c('Yes', 356.5), context='Primary Insurance: Patient is Subscriber/Policy Holder', section=sec)
chk(543.9, 350.6, 'No', c('No', 356.5), context='Primary Insurance: Patient is Subscriber/Policy Holder', section=sec)
g.line(P, 'text', 'Member ID #', 115.7, 251.6, 370.0, c('Member ID #', 370.0), context='Primary Insurance', section=sec)
g.line(P, 'phone', 'Provider/Insurance Services Phone Number', 424.7, 564.8, 370.0, c('Provider/Insurance Services Phone Number', 370.0), context='Primary Insurance', section=sec)
g.line(P, 'text', 'Secondary Insurance', 148.9, 365.8, 384.5, c('Secondary Insurance', 384.5), section=sec)
chk(510.1, 378.6, 'Yes', c('Yes', 384.5), context='Secondary Insurance: Patient is Subscriber/Policy Holder', section=sec)
chk(543.9, 378.6, 'No', c('No', 384.5), context='Secondary Insurance: Patient is Subscriber/Policy Holder', section=sec)
g.line(P, 'text', 'Member ID #', 115.7, 251.6, 397.4, c('Member ID #', 397.4), context='Secondary Insurance', section=sec)
g.line(P, 'phone', 'Provider/Insurance Services Phone Number', 424.7, 564.8, 397.4, c('Provider/Insurance Services Phone Number', 397.4), context='Secondary Insurance', section=sec)

sec = 'Insured Information (if other than patient)'
g.line(P, 'name', 'Subscriber/Policy Holder', 161.4, 350.0, 424.7, c('Subscriber/Policy Holder', 424.7), section=sec)
g.line(P, 'text', 'Relationship to Patient', 445.4, 565.0, 424.7, c('Relationship to Patient', 424.7), section=sec)
g.line(P, 'address', 'Address', 99.2, 565.0, 438.1, c('Address', 438.1), section=sec)
g.line(P, 'ssn', 'Social Security Number', 157.7, 251.2, 450.9, c('Social Security Number', 450.9), section=sec)
g.line(P, 'date', 'Date of Birth', 308.8, 374.3, 450.9, c('Date of Birth', 450.9), section=sec)
g.line(P, 'text', 'Subscriber Employer', 462.8, 565.0, 450.9, c('Subscriber Employer', 450.9), section=sec)

sec = None  # referring providers: intro sentence, no heading
g.line(P, 'name', 'Primary Care Provider Name', 177.2, 369.2, 485.7, c('Primary Care Provider Name', 485.7), section=sec)
for b, ctx in [(504.1, 'Primary Care Provider'), (541.0, 'Specialty Care Provider'), (577.8, 'Specialty Care Provider')]:
    if b != 504.1:
        nb = round(b - 18.4, 1)
        g.line(P, 'name', 'Specialty Care Provider Name', 183.3, 351.9, nb, c('Specialty Care Provider Name', nb), section=sec)
        g.line(P, 'text', 'Specialty', 395.5, 565.0, nb, c('Specialty', nb), context='Specialty Care Provider', section=sec)
    g.line(P, 'address', 'Address', 99.2, 312.5, b, c('Address', b), context=ctx, section=sec)
    g.line(P, 'phone', 'Phone Number', 376.8, 441.4, b, c('Phone Number', b), context=ctx, section=sec)
    g.line(P, 'phone', 'Fax Number', 497.3, 564.7, b, c('Fax Number', b), context=ctx, section=sec)

g.line(P, 'signature', 'Patient/Parent/Guardian (signature)', 208.1, 401.7, 603.8, c('Patient/Parent/Guardian (signature)', 603.8))
g.line(P, 'date', 'Date', 426.0, 487.1, 603.8, c('Date', 603.8))
g.line(P, 'text', 'Time', 513.1, 565.0, 603.8, c('Time', 603.8))
g.line(P, 'name', 'Patient/Parent/Guardian (print name)', 213.8, 401.7, 624.1, c('Patient/Parent/Guardian (print name)', 624.1))
g.line(P, 'text', 'Relationship', 455.7, 565.0, 624.1, c('Relationship', 624.1))

sec = 'Interpreter Information'
W = 'other'
for x, lab in [(64.0, 'In person'), (119.2, 'Telephonic'), (182.9, 'Video')]:
    g.box(P, 'check', lab, x, 646.1, x + 5.8, 652.0, c(lab, 652.0, x), section=sec, who=W)
g.line(P, 'text', 'Interpreter name/ID number', 388.2, 565.0, 652.0, c('Interpreter name/ID number', 652.0), section=sec, who=W)
g.box(P, 'check', 'Patient/Designated Decision Maker was offered and refused interpreter', 64.0, 659.1, 69.8, 665.0,
      c('Patient/Designated Decision Maker was offered and refused interpreter', 665.0), section=sec, who=W)
g.box(P, 'check', 'Waiver signed', 357.0, 659.1, 362.8, 665.0, c('Waiver signed', 665.0), section=sec, who=W)

sec = 'Patient Identification'
g.line(P, 'name', 'Patient Name', 123.2, 307.1, 722.8, c('Patient Name', 722.8), section=sec, who=W)
g.line(P, 'date', 'Date of Birth', 91.6, 167.9, 745.8, two(c('Date of', 735.8), c('Birth', 745.8)), section=sec, who=W)
g.line(P, 'text', 'Medical Record #', 205.5, 307.1, 745.8, two(c('Medical', 735.8), c('Record #', 745.8)), section=sec, who=W)
g.line(P, 'text', 'Outpatient Location', 434.9, 576.0, 734.2, c('Outpatient Location', 734.2), section=None, who=W)
g.write()
