import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtaf7')
from gtlib import GT

g = GT('pr-med-racgp')

# ---------------- page 1 ----------------
P = 1
c = lambda phrase, y, x=None: g.cap(P, phrase, y=y, x=x)
B = lambda kind, cap, x1, y1, x2, y2, capAt, **kw: g.box(P, kind, cap, x1, y1, x2, y2, capAt, **kw)

B('text', 'Practice name', 50.2, 257.8, 588.1, 274.8, c('Practice name', 255.3), who='other')
sec = 'Section A: Personal details'
B('text', 'Title', 50.2, 330.8, 85.2, 347.8, c('Title', 329.0), section=sec)
B('name', 'Surname', 94.2, 330.8, 290.8, 347.8, c('Surname', 329.0), section=sec)
B('name', 'Given names', 300.2, 330.8, 588.8, 347.8, c('Given names', 329.0), section=sec)
B('date', 'Date of birth', 50.2, 367.0, 138.1, 384.0, c('Date of birth', 365.2), section=sec)
B('text', 'Gender', 157.2, 367.0, 247.6, 384.0, c('Gender', 365.2), section=sec)
for lab, x in [('Single', 282.2), ('Married', 334.7), ('Defacto', 388.1), ('Separated', 451.5), ('Divorced', 508.9), ('Widowed', 568.8)]:
    B('check', lab, x, 367.0, x + 15.4, 384.0, c(lab, 381.8), context='Marital status', section=sec)
B('number', 'Medicare card number', 50.2, 406.0, 260.9, 423.0, c('Medicare card number', 401.3), section=sec)
B('number', 'Medicare reference number', 282.6, 406.0, 351.0, 423.0, c('Medicare reference number', 401.3), section=sec)
B('date', 'Medicare card expiry date', 432.9, 406.0, 520.7, 423.0, c('Medicare card expiry date', 401.3), section=sec)
B('text', 'Pension, Health Care Card, or Veterans Affairs number', 50.2, 445.0, 337.5, 462.0,
  c('Pension, Health Care Card, or Veterans Affairs number', 440.3), section=sec)
B('text', 'Type of Veterans Affairs card', 354.2, 445.0, 484.1, 462.0, c('Type of Veterans Affairs card', 440.3), section=sec)
B('date', 'Expiry date', 500.2, 445.0, 588.1, 462.0, c('Expiry date', 440.3), context='Type of Veterans Affairs card', section=sec)
B('text', 'Occupation', 50.2, 478.3, 588.5, 495.3, c('Occupation', 473.7), section=sec)
B('address', 'Home address', 50.2, 511.7, 502.8, 528.7, c('Home address', 507.0), section=sec)
B('zip', 'Postcode', 514.2, 511.7, 588.0, 528.7, c('Postcode', 507.0), context='Home address', section=sec)
B('address', 'Postal address', 50.2, 545.0, 502.8, 562.0, c('Postal address', 540.4), section=sec)
B('zip', 'Postcode', 514.2, 545.0, 588.0, 562.0, c('Postcode', 540.4), context='Postal address', section=sec)


def phones(y1, y2, capY, sec, ctx=None):
    cap = c('Telephone number', capY)
    B('phone', 'Telephone number', 50.2, y1, 68.8, y2, cap, context='area code', section=sec)
    B('phone', 'Telephone number', 71.6, y1, 216.3, y2, cap, context=ctx, section=sec)
    cap = c('Work number', capY)
    B('phone', 'Work number', 230.2, y1, 248.8, y2, cap, context='area code', section=sec)
    B('phone', 'Work number', 251.6, y1, 396.3, y2, cap, context=ctx, section=sec)
    B('phone', 'Mobile number', 410.2, y1, 588.8, y2, c('Mobile number', capY), context=ctx, section=sec)


phones(578.4, 595.4, 573.7, sec)
B('email', 'Email', 50.2, 611.7, 588.5, 628.7, c('Email', 607.0), section=sec)
sec2 = 'Who can we contact in an emergency?'
B('name', 'Name', 50.2, 673.0, 412.8, 690.0, c('Name', 668.4), section=sec2)
B('text', 'Relationship to you', 426.2, 672.9, 588.5, 689.9, c('Relationship to you', 668.4), section=sec2)
phones(706.4, 723.4, 701.7, sec2)
q = 'Do you have an advance health directive for end of life care?'
B('check', 'Yes', 66.4, 759.6, 81.8, 776.6, c('Yes', 774.4), context=q, section=sec)
B('check', 'No', 98.4, 759.6, 113.8, 776.6, c('No', 774.4), context=q, section=sec)

# ---------------- page 2 ----------------
P = 2
c = lambda phrase, y, x=None: g.cap(P, phrase, y=y, x=x)
B = lambda kind, cap, x1, y1, x2, y2, capAt, **kw: g.box(P, kind, cap, x1, y1, x2, y2, capAt, **kw)

sec = 'Section B: Cultural background'
q = 'Are you of Aboriginal or Torres Strait Islander origin?'
for lab, x in [('No', 63.7), ('Yes, Aboriginal', 147.8), ('Yes, Torres Strait Islander', 272.5),
               ('Yes, both Aboriginal and Torres Strait Islander', 475.2)]:
    B('check', lab, x, 151.6, x + 15.5, 168.6, c(lab, 166.5), context=q, section=sec)
B('text', 'Other cultural background', 49.9, 190.6, 302.2, 207.6, c('Other cultural background', 186.0), section=sec)
B('text', 'Country of birth', 337.9, 190.1, 587.3, 207.1, c('Country of birth', 186.0), section=sec)
q = 'Is English your first language?'  # drawn as outlines, not text: caption located on the image
B('check', 'Yes', 66.0, 226.8, 81.5, 243.8, c('Yes', 241.6, 49.7), context=q, section=sec)
B('check', 'No', 98.1, 226.8, 113.5, 243.8, c('No', 241.6, 84.1), context=q, section=sec)
q = 'If not, do you require an interpreter?'
B('check', 'Yes', 210.0, 226.8, 225.5, 243.8, c('Yes', 241.6, 193.7), context=q, section=sec)
B('check', 'No', 242.1, 226.8, 257.5, 243.8, c('No', 241.6, 228.1), context=q, section=sec)
B('text', 'Please specify language', 373.9, 226.8, 588.7, 243.8, c('Please specify language', 222.1), section=sec)

sec = 'Section C: Allergies and medicines'
ca = c('List allergies and intolerances to medications', 304.0)
cr = c('Describe your reaction', 304.0)
for (y1, y2), (r1, r2) in zip([(308.6, 325.7), (328.1, 345.2), (348.0, 365.0)], [(308.6, 325.7), (328.1, 345.2), (348.7, 365.7)]):
    B('text', 'List allergies and intolerances to medications', 49.9, y1, 299.3, y2, ca, section=sec)
    B('text', 'Describe your reaction', 337.9, r1, 587.3, r2, cr, section=sec)
cm = c('List regular medications and doses, and complementary medicines and doses', 383.0)
for y1, y2 in [(386.2, 403.2), (405.7, 422.8), (425.2, 442.3)]:
    B('text', 'List regular medications and doses, and complementary medicines and doses', 49.9, y1, 588.5, y2, cm, section=sec)

sec = 'Section D: Consent'
q = 'I consent to being contacted with reminders to help me maintain my health'
B('check', 'Yes', 66.0, 533.4, 81.5, 550.4, c('Yes', 548.2), context=q, section=sec)
B('check', 'No', 98.1, 533.4, 113.5, 550.4, c('No', 548.2), context=q, section=sec)
B('check', 'Yes', 66.0, 613.2, 81.5, 630.2, c('Yes', 628.1), context=q, section=sec)
B('check', 'No', 98.1, 613.2, 113.5, 630.2, c('No', 628.1), context=q, section=sec)
B('signature', 'Signature of patient or guardian', 49.9, 654.9, 300.1, 688.4, c('Signature of patient or guardian', 650.2), section=sec)
B('date', 'Date', 373.9, 655.1, 461.7, 672.1, c('Date', 650.2), section=sec)
g.write()
