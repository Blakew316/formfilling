import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gt5')
from gtlib import Doc

d = Doc('pr-coa-irs1995')
p = 1
S1 = 'Part I Complete This Part To Change Your Home Mailing Address'
S2 = 'Part II Complete This Part To Change Your Business Mailing Address or Business Location'
S3 = 'Part III Signature'
CK = 'Check ALL boxes this change affects'


def cbox(y1, y2, caption, x1=56.3, x2=64.3, near=None, **kw):
    return d.box(p, x1, y1, x2, y2, 'check', caption, d.find(p, caption, near=near), **kw)


def cell(x1, y1, x2, y2, kind, caption, near=None, caption_base=None, **kw):
    cap = d.find(p, caption, near=near)
    top = (caption_base or cap['baseline']) + 2.0  # writing area: below the caption printed in the box's top-left
    return d.box(p, x1, top, x2, y2, kind, caption, cap, **kw)


cbox(108.8, 116.8, 'Individual income tax returns (Forms 1040, 1040A, 1040EZ, 1040NR, etc.)', context=CK, section=S1)
jr = d.cap(p, 'If your last return was a joint return and you are now establishing a residence separate',
           'from the spouse with whom you filed that return, check here')
d.box(p, 445.1, 132.8, 453.1, 140.8, 'check',
      'If your last return was a joint return and you are now establishing a residence separate from the spouse with whom you filed that return, check here',
      jr, section=S1)
cbox(144.8, 152.8, 'Employment tax returns for household employers (Forms 942, 940, 940-EZ, etc.)', context=CK, section=S1)
d.line(p, 445.1, 567.5, 164.8, 'number', 'Enter your employer identification number here',
       d.find(p, 'Enter your employer identification number here'),
       context='Employment tax returns for household employers', section=S1)
cbox(168.8, 176.8, 'Gift, estate, or generation-skipping transfer tax returns (Forms 706, 709, etc.)', context=CK, section=S1)
DEC = "For Forms 706 and 706-NA, enter the decedent's name and social security number below"
d.line(p, 156.0, 335.0, 212.8, 'name', "Decedent's name", d.find(p, "Decedent's name"), context=DEC, section=S1)
d.line(p, 445.1, 567.5, 212.8, 'ssn', 'Social security number', d.find(p, 'Social security number'), context=DEC, section=S1)
cell(41.7, 212.8, 430.7, 248.7, 'name', 'Your name', section=S1)
cell(430.7, 212.8, 567.5, 248.7, 'ssn', 'Your social security number', section=S1)
cell(41.7, 248.7, 430.7, 284.7, 'name', "Spouse's name", section=S1)
cell(430.7, 248.7, 567.5, 284.7, 'ssn', "Spouse's social security number", section=S1)
cell(41.7, 284.7, 567.5, 320.7, 'name', 'Prior name(s)', section=S1)
cell(41.7, 320.7, 517.1, 356.7, 'address', 'Old address', near=(100, 328.8), section=S1)
cell(517.1, 320.7, 567.5, 356.7, 'text', 'Apt. no.', near=(536, 328.8), context='Old address', section=S1)
cell(41.7, 356.7, 517.1, 392.7, 'address', "Spouse's old address", section=S1)
cell(517.1, 356.7, 567.5, 392.7, 'text', 'Apt. no.', near=(536, 364.8), context="Spouse's old address", section=S1)
cell(41.7, 392.7, 517.1, 428.7, 'address', 'New address', near=(100, 400.8), section=S1)
cell(517.1, 392.7, 567.5, 428.7, 'text', 'Apt. no.', near=(536, 400.8), context='New address', section=S1)

cbox(456.8, 464.7, 'Employment, excise, and other business returns (Forms 720, 941, 990, 1041, 1065, 1120, etc.)', context=CK, section=S2)
cbox(467.8, 475.7, 'Employee plan returns (Forms 5500, 5500-C/R, and 5500-EZ)', context=CK, section=S2)
cbox(478.8, 486.8, 'Business location', near=(100, 486.8), context=CK, section=S2)
cell(41.7, 488.7, 430.7, 524.7, 'text', 'Business name', section=S2)
cell(430.7, 488.7, 567.5, 524.7, 'number', 'Employer identification number', near=(500, 496.8), section=S2)
cell(41.7, 524.7, 502.7, 560.7, 'address', 'Old address', near=(100, 532.8), section=S2)
cell(502.7, 524.7, 567.5, 560.7, 'text', 'Room or suite no.', near=(538, 532.8), context='Old address', section=S2)
cell(41.7, 560.7, 502.7, 596.7, 'address', 'New address', near=(100, 568.8), section=S2)
cell(502.7, 560.7, 567.5, 596.7, 'text', 'Room or suite no.', near=(538, 568.8), context='New address', section=S2)
cell(41.7, 596.7, 502.7, 632.7, 'address', 'New business location', section=S2)
cell(502.7, 596.7, 567.5, 632.7, 'text', 'Room or suite no.', near=(538, 604.8), context='New business location', section=S2)

d.line(p, 286.7, 408.4, 668.7, 'phone', 'Daytime telephone number of person to contact',
       d.find(p, 'Daytime telephone number of person to contact'), section=S3)
d.line(p, 94.2, 286.7, 698.8, 'signature', 'Your signature', d.find(p, 'Your signature'), section=S3)
d.line(p, 286.7, 333.2, 698.8, 'date', 'Date', d.find(p, 'Date', near=(301, 706.8)), context='Your signature', section=S3)
d.line(p, 356.4, 522.0, 698.8, 'signature', 'If Part II completed, signature of owner, officer, or representative',
       d.find(p, 'If Part II completed, signature of owner, officer, or representative'), section=S3)
d.line(p, 522.0, 567.5, 698.8, 'date', 'Date', d.find(p, 'Date', near=(536, 706.8)),
       context='If Part II completed, signature of owner, officer, or representative', section=S3)
d.line(p, 94.2, 286.7, 728.7, 'signature', "If joint return, spouse's signature",
       d.find(p, "If joint return, spouse's signature"), section=S3)
d.line(p, 286.7, 333.2, 728.7, 'date', 'Date', d.find(p, 'Date', near=(301, 736.8)),
       context="If joint return, spouse's signature", section=S3)
d.line(p, 356.4, 567.5, 728.7, 'text', 'Title', d.find(p, 'Title', near=(362, 736.8)), section=S3)

d.write()
