# claim-bcbsm: tinted cells with white entry boxes, a 6-row service table, radio options drawn as white squares on
# the tint. Every widget is a real place. Several tooltips are wrong (Units/Charged amount say 'Procedure code',
# date of birth says "Patient's last name"): captions come from the printed headers.
S1, S2, S3, S4 = ('Section 1 - Subscriber information', 'Section 2 - Patient information',
                  'Section 3 - Provider information', 'Section 4 - Other insurance')
SECTIONS = {1: [(0, None), (215, S1), (275, S2), (480, S3), (530, S4), (600, None)]}
COLS = ['Date of service', 'Procedure code', 'Modifier', 'Units', 'Charged amount', 'Diagnosis code']
CAP = {
    0: ("Subscriber's first name", None),
    1: ("Subscriber's last name", None),
    2: ('Subscriber ID', None),
    3: ("Patient's first name", None),
    4: ("Patient's last name", None),
    5: ("Patient's date of birth", None),
}
for row in range(6):
    for col in range(6):
        CAP[6 + row * 6 + col] = (COLS[col], str(row + 1))
CAP.update({
    42: ('Work related', 'Was this related to'),
    43: ('Metabolic diseases & foods', 'Was this related to'),
    44: ('Accidental dental', 'Was this related to'),
    45: ('Auto accident', 'Was this related to'),
    46: ("Provider's NPI (10-digit number)", None),
    47: ("Provider's tax ID (9-digit number)", None),
    48: ('Name of other insurance', None),
    49: ('Policy/Medicare ID number', None),
    50: ('Date', 'Signature'),
    51: ('Signature', None),
})
