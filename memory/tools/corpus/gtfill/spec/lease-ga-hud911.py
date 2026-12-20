# lease-ga-hud911: inline underscore blanks in running monospace text, plus a signature page. Every widget sits on
# underscores. Inline blanks take the words just before them as caption and the naming word(s) after them as context
# (the convention of the printed ground truth, e.g. pr-credit-hpd "Executed this" / "day"). The LANDLORD and TENANT
# signature lines and two more lines on page 9 have no widget (not in the ground truth).
AG = 'This agreement made and entered into this'
COM = 'for a term of one year commencing on the'
END = 'and ending on the'
UT = 'The total rent stipulated herein does not include the cost of the following utility service(s)'
SECTIONS = {}
CAP = {
    0: (AG, 'day'),
    1: ('day of', AG),
    2: ('20', AG),
    3: ('between', 'as LANDLORD'),
    4: ('as LANDLORD, and', 'as Tenant'),
    5: ('located at', None),
    6: ('the LANDLORD dwelling unit number', None),
    7: ('located at', None),
    8: (COM, 'day'),
    9: ('20', COM),
    10: (END, 'day'),
    11: ('day of', COM),
    12: ('20', END),
    13: ('day of', END),
    14: ('The total rent (Contract Rent) shall be', 'per month'),
    15: ('The total rent specified in Paragraph 2, above, shall include the following utilities', None),
    16: ('The total rent specified in Paragraph 2, above, shall include the following utilities', None),
    17: ('for which the Utility Allowance is', UT),
    18: (UT, None),
    19: (UT, None),
    20: (UT, None),
    21: (UT, None),
    22: ('Of the total rent', 'shall be payable by or at the direction of HUD as rental assistance payments on behalf of the TENANT'),
    23: ('shall be payable by the TENANT', 'Of the total rent'),
    24: ("The TENANT's share of the rent shall be due and payable on or before the first day of each month at", None),
    25: ('Accordingly, TENANT hereby makes a deposit of', 'against any damage'),
    26: ('Date', 'LANDLORD'),
    27: ('By', 'LANDLORD'),
    28: ('Date', 'TENANT'),
    29: (None, None),
    30: (None, None),
}
NOTE = {
    7: 'second line of the "located at" address: the address blank is split over two lines (5 and 7)',
    29: 'a bare line with no printed caption (widget named Date 2)',
    30: 'a bare line with no printed caption (widget named Date 3)',
}
