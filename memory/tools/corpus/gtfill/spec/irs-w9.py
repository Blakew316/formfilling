# irs-w9: every widget sits on a printed box, rule, comb or tick box. Nothing dropped. The Sign Here signature and
# date line has no widget (not in the ground truth).
Q3A = 'Check the appropriate box for federal tax classification of the entity/individual whose name is entered on line 1'
EX = 'Exemptions (codes apply only to certain entities, not individuals; see instructions on page 3)'
SECTIONS = {1: [(0, None), (360, 'Part I Taxpayer Identification Number (TIN)')]}
CAP = {
    0: ('Name of entity/individual', None),
    1: ('Business name/disregarded entity name, if different from above', None),
    2: ('Individual/sole proprietor', Q3A),
    3: ('C corporation', Q3A),
    4: ('S corporation', Q3A),
    5: ('Partnership', Q3A),
    6: ('Trust/estate', Q3A),
    7: ('Enter the tax classification (C = C corporation, S = S corporation, P = Partnership)', 'LLC'),
    8: ('Exempt payee code (if any)', EX),
    9: ('LLC', Q3A),
    10: ('Other (see instructions)', Q3A),
    11: ('Exemption from Foreign Account Tax Compliance Act (FATCA) reporting code (if any)', EX),
    12: ('Other (see instructions)', Q3A),
    13: ('If on line 3a you checked "Partnership" or "Trust/estate," or checked "LLC" and entered "P" as its tax '
         'classification, and you are providing this form to a partnership, trust, or estate in which you have an '
         'ownership interest, check this box if you have any foreign partners, owners, or beneficiaries', None),
    14: ('Address (number, street, and apt. or suite no.)', None),
    15: ("Requester's name and address (optional)", None),
    16: ('City, state, and ZIP code', None),
    17: ('List account number(s) here (optional)', None),
    18: ('Social security number', None),
    19: ('Social security number', None),
    20: ('Social security number', None),
    21: ('Employer identification number', None),
    22: ('Employer identification number', None),
}
VISUAL = {7: "line"}  # an underline only, no box
NOTE = {
    18: 'SSN comb split into three widgets (3-2-4 digits), one per printed group',
    21: 'EIN comb split into two widgets (2-7 digits), one per printed group',
}
