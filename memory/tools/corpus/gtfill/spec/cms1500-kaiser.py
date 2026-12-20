# cms1500-kaiser: CMS-1500 (02/12) in red drop-out ink, one page, 263 widgets. Every widget is a real place, but this
# copy prints no tick boxes at all: the 29 radio options are bare labels (kept as 'none'). Field names are XFA
# leftovers (PatientCity[5] is a signature) and some tooltips are wrong (31's SIGNED/DATE say 'Federal Tax ID Number'),
# so captions come from the printed labels. Service lines: 6 x (4 shaded + 19 white) widgets from index 103.
# Visual fixes harmonise repeated structures: every date part is a ruled, tick-split cell ('line'), both TELEPHONE
# cells are boxes, the diagnosis lines D/H/L are underlines like the rest, 32b/33b shaded cells are boxes.
VISUAL = {16: 'line', 59: 'line'}
VISUAL.update({i: 'line' for i in range(76, 82)})  # 18. hospitalization dates: same ruled cells as 16.
VISUAL.update({33: 'box', 30: 'box', 31: 'box'})  # TELEPHONE (Include Area Code) cells, like 34
VISUAL.update({56: 'line'})  # DATE sits on the same thick rule as the SIGNED fields beside it
VISUAL.update({91: 'line', 97: 'line', 102: 'line'})  # diagnosis D / H / L underlines
VISUAL.update({262: 'box'})  # 33b shaded cell, like 32b
SECTIONS = {1: [(0, 'CARRIER'), (100, 'PATIENT AND INSURED INFORMATION'), (390, 'PHYSICIAN OR SUPPLIER INFORMATION')]}

PADDR, IADDR = "PATIENT'S ADDRESS", "INSURED'S ADDRESS"
TEL = 'TELEPHONE (Include Area Code)'
REL = 'PATIENT RELATIONSHIP TO INSURED'
DX = 'DIAGNOSIS OR NATURE OF ILLNESS OR INJURY'
REF = 'NAME OF REFERRING PROVIDER OR OTHER SOURCE'
SIG12 = "PATIENT'S OR AUTHORIZED PERSON'S SIGNATURE"
SIG13 = "INSURED'S OR AUTHORIZED PERSON'S SIGNATURE"
SIG31 = 'SIGNATURE OF PHYSICIAN OR SUPPLIER INCLUDING DEGREES OR CREDENTIALS'
LMP = 'DATE OF CURRENT ILLNESS, INJURY, or PREGNANCY (LMP)'
WORK = 'DATES PATIENT UNABLE TO WORK IN CURRENT OCCUPATION'
HOSP = 'HOSPITALIZATION DATES RELATED TO CURRENT SERVICES'
BILL = 'BILLING PROVIDER INFO & PH #'
FAC = 'SERVICE FACILITY LOCATION INFORMATION'


def mdy(first, ctx):
    return {first: ('MM', ctx), first + 1: ('DD', ctx), first + 2: ('YY', ctx)}


CAP = {i: ('CARRIER', None) for i in range(4)}
CAP.update({
    5: ('MEDICARE (Medicare #)', None), 6: ('MEDICAID (Medicaid #)', None), 7: ('TRICARE (ID#/DoD#)', None),
    8: ('CHAMPVA (Member ID#)', None), 4: ('GROUP HEALTH PLAN (ID#)', None), 9: ('FECA BLK LUNG (ID#)', None),
    10: ('OTHER (ID#)', None),
    11: ("INSURED'S I.D. NUMBER", None),
    15: ("PATIENT'S NAME (Last Name, First Name, Middle Initial)", None),
    14: ('M', 'SEX'), 12: ('F', 'SEX'),
    13: ("INSURED'S NAME (Last Name, First Name, Middle Initial)", None),
    24: ("PATIENT'S ADDRESS (No., Street)", None),
    19: ('Self', REL), 22: ('Spouse', REL), 20: ('Child', REL), 21: ('Other', REL),
    23: ("INSURED'S ADDRESS (No., Street)", None),
    27: ('CITY', PADDR), 28: ('STATE', PADDR), 32: ('ZIP CODE', PADDR), 33: (TEL, PADDR), 34: (TEL, PADDR),
    25: ('CITY', IADDR), 26: ('STATE', IADDR), 29: ('ZIP CODE', IADDR), 30: (TEL, IADDR), 31: (TEL, IADDR),
    36: ("OTHER INSURED'S NAME (Last Name, First Name, Middle Initial)", None),
    37: ("OTHER INSURED'S POLICY OR GROUP NUMBER", None),
    54: ('INSURANCE PLAN NAME OR PROGRAM NAME', "OTHER INSURED'S NAME"),
    41: ('YES', 'EMPLOYMENT? (Current or Previous)'), 40: ('NO', 'EMPLOYMENT? (Current or Previous)'),
    47: ('YES', 'AUTO ACCIDENT?'), 48: ('NO', 'AUTO ACCIDENT?'), 45: ('PLACE (State)', 'AUTO ACCIDENT?'),
    51: ('YES', 'OTHER ACCIDENT?'), 50: ('NO', 'OTHER ACCIDENT?'),
    55: ('RESERVED FOR LOCAL USE', None),
    35: ("INSURED'S POLICY GROUP OR FECA NUMBER", None),
    38: ('M', 'SEX'), 39: ('F', 'SEX'),
    46: ('OTHER CLAIM ID (Designated by NUCC)', None),
    49: ('INSURANCE PLAN NAME OR PROGRAM NAME', "INSURED'S POLICY GROUP OR FECA NUMBER"),
    52: ('YES', 'IS THERE ANOTHER HEALTH BENEFIT PLAN?'), 53: ('NO', 'IS THERE ANOTHER HEALTH BENEFIT PLAN?'),
    57: ('SIGNED', SIG12), 56: ('DATE', SIG12), 58: ('SIGNED', SIG13),
    62: ('QUAL.', LMP), 63: ('QUAL.', 'OTHER DATE'),
    73: (None, REF), 74: (None, REF), 75: (REF, None), 82: ('NPI', REF),
    85: ('ADDITIONAL CLAIM INFORMATION (Designated by NUCC)', None),
    83: ('YES', 'OUTSIDE LAB?'), 84: ('NO', 'OUTSIDE LAB?'), 86: ('$ CHARGES', 'OUTSIDE LAB?'),
    87: ('ICD Ind.', DX),
    92: ('RESUBMISSION CODE', None), 93: ('ORIGINAL REF. NO.', 'RESUBMISSION'),
    98: ('PRIOR AUTHORIZATION NUMBER', None),
    243: ('FEDERAL TAX I.D. NUMBER', None), 251: ('SSN', 'FEDERAL TAX I.D. NUMBER'),
    252: ('EIN', 'FEDERAL TAX I.D. NUMBER'),
    244: ("PATIENT'S ACCOUNT NO.", None),
    241: ('YES', 'ACCEPT ASSIGNMENT?'), 242: ('NO', 'ACCEPT ASSIGNMENT?'),
    245: ('TOTAL CHARGE', None), 246: ('TOTAL CHARGE', None),
    247: ('AMOUNT PAID', None), 248: ('AMOUNT PAID', None),
    249: ('BALANCE DUE', None), 250: ('BALANCE DUE', None),
    257: ('SIGNED', SIG31), 258: ('DATE', SIG31),
    255: (FAC, None), 259: (None, FAC), 260: (None, FAC),
    256: (BILL, None), 253: ('PH #', BILL), 254: ('PH #', BILL), 261: (None, BILL), 262: (None, BILL),
})
CAP.update(mdy(16, "PATIENT'S BIRTH DATE"))
CAP.update(mdy(42, "INSURED'S DATE OF BIRTH"))
CAP.update(mdy(59, LMP))
CAP.update(mdy(64, 'OTHER DATE'))
CAP.update(mdy(67, WORK + ' FROM'))
CAP.update(mdy(70, WORK + ' TO'))
CAP.update(mdy(76, HOSP + ' FROM'))
CAP.update(mdy(79, HOSP + ' TO'))
for i, letter in zip((88, 89, 90, 91, 96, 94, 95, 97, 99, 100, 101, 102), 'ABCDEFGHIJKL'):
    CAP[i] = (letter, DX)

PROC = 'PROCEDURES, SERVICES, OR SUPPLIES (Explain Unusual Circumstances)'
SHADED = [(None, None), ('EPSDT Family Plan', None), ('ID. QUAL.', None), ('RENDERING PROVIDER ID. #', None)]
WHITE = ([(p, 'DATE(S) OF SERVICE From') for p in ('MM', 'DD', 'YY')]
         + [(p, 'DATE(S) OF SERVICE To') for p in ('MM', 'DD', 'YY')]
         + [('PLACE OF SERVICE', None), ('EMG', None), ('CPT/HCPCS', PROC)] + [('MODIFIER', PROC)] * 4
         + [('DIAGNOSIS POINTER', None), ('$ CHARGES', None), ('$ CHARGES', None), ('DAYS OR UNITS', None),
            ('EPSDT Family Plan', None), ('RENDERING PROVIDER ID. #', 'NPI')])
assert len(SHADED) + len(WHITE) == 23
NOTE = {}
for line in range(6):
    base = 103 + 23 * line
    for k, cap in enumerate(SHADED + WHITE):
        CAP[base + k] = cap
    NOTE[base] = 'shaded supplemental-information band of a service line; no printed words name it'
NOTE.update({i: 'carrier block: empty space beside the vertical CARRIER bracket, no rule' for i in range(4)})
NOTE.update({
    257: 'text widget used for the physician signature (kind kept); tooltip says Federal Tax ID Number',
    258: 'tooltip says Federal Tax ID Number',
    73: '17a qualifier: only the item number is printed', 74: '17a other ID: only the item number is printed',
})
