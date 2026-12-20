# ny-mv82: dense two-page DMV form. Every widget sits on a real place: glyph tick boxes, label-in-cell boxes, combs
# (licence number, VIN, date parts with tick marks), "Other ____" underscores. Visual fixes: date-part and State cells
# split by a tick mark are combs; the "Other" specify fields and the modifications area are underscored lines.
# Missing (no widget): the owner's signature line on page 1, "Sign Here" and "Additional Signature" on page 2.
VISUAL = {
    22: 'comb', 36: 'comb', 92: 'comb', 93: 'comb',  # Month / Day cells split by a tick (2 digits)
    40: 'comb', 49: 'comb', 100: 'comb',  # State cells split by a tick (2 letters)
    62: 'line', 74: 'line',  # "Other ______" underscore inside the fuel / body-type panel
    109: 'line',  # "describe the modifications": one written rule; the panel frame is not a box around it
}
SECTIONS = {
    1: [(0, 'INSTRUCTIONS'), (145, 'SECTION 1'), (355, 'SECTION 2'), (527, 'SECTION 3')],
    2: [(0, None), (25, 'DAMAGE DISCLOSURE'), (100, 'VEHICLE MODIFICATIONS'), (200, 'NON-PERSONAL VEHICLE USE'),
        (405, 'INSURANCE REQUIREMENTS'), (480, 'TAXIS ONLY'), (560, 'CERTIFICATION')],
}
MAIL = 'THE ADDRESS WHERE PRIMARY REGISTRANT GETS MAIL'
RES = 'THE ADDRESS WHERE PRIMARY REGISTRANT RESIDES IF DIFFERENT FROM THE MAILING ADDRESS'
OWN = 'THE ADDRESS WHERE PRIMARY OWNER GETS MAIL'
DOB = 'DATE OF BIRTH'
BODY = 'Body Type (mark one)'
FUEL = 'Type of Power (Fuel)'
WANT = 'I WANT TO'
PERSONAL = 'Is this vehicle being registered only for personal use?'
LIMO = 'Is this vehicle a limousine, stretch limousine or otherwise altered to increase seating capacity?'
BELTS = ('If YES, is this limousine, stretch limousine or otherwise altered vehicle equipped with safety belts at all '
         'occupant seating positions?')
DAMAGE = ('Has the vehicle been wrecked, destroyed, or damaged to such an extent that the total estimate, or actual '
          'cost, of parts and labor to rebuild or reconstruct the vehicle to the condition it was in before an '
          'accident, and to make the vehicle legal to operate on the road or highways, is more than 75% of the retail '
          'value of the vehicle at the time of loss?')
MODS = ('Has this vehicle been modified from the original manufacturer specifications without extending the chassis '
        'or lengthening the wheel base?')
CAP = {
    0: ('Yes', PERSONAL), 1: ('No', PERSONAL),
    2: ('Passenger Plates', 'Select one'), 3: ('Commercial Plates', 'Select one'),
    4: ('REGISTER A VEHICLE', WANT), 5: ('RENEW A REGISTRATION', WANT), 6: ('GET A TITLE ONLY', WANT),
    8: ('CHANGE A REGISTRATION', WANT), 9: ('REPLACE LOST OR DAMAGED ITEMS', WANT), 10: ('TRANSFER PLATES', WANT),
    7: ('Current Plate Number', None),
    11: ('NAME OF PRIMARY REGISTRANT (Last, First, Middle or Business Name)', None),
    12: ('FORMER NAME (If name was changed you must present proof)', None),
    13: ('Yes', 'Name Change'), 14: ('No', 'Name Change'),
    15: ('No ID #', 'NYS driver license ID number of PRIMARY REGISTRANT'),
    16: ('NYS driver license ID number of PRIMARY REGISTRANT', None),
    17: ('M', 'SEX'), 18: ('F', 'SEX'), 19: ('X', 'SEX'),
    20: ('TELEPHONE or MOBILE PHONE NUMBER', None),
    21: ('Area Code', 'TELEPHONE or MOBILE PHONE NUMBER'),
    22: ('Month', DOB), 23: ('Day', DOB), 24: ('Year', DOB),
    25: ('NAME OF CO-REGISTRANT (Last, First, Middle)', None),
    26: ('EMAIL', None),
    27: ('Yes', 'Name Change'), 28: ('No', 'Name Change'),
    29: ('No ID #', 'NYS driver license ID number of CO-REGISTRANT'),
    30: ('YES', 'ADDRESS CHANGE?'), 31: ('NO', 'ADDRESS CHANGE?'),
    32: ('NYS driver license ID number of CO-REGISTRANT', None),
    33: ('M', 'SEX'), 34: ('F', 'SEX'), 35: ('X', 'SEX'),
    36: ('Month', DOB), 37: ('Day', DOB), 38: ('Year', DOB),
    39: (MAIL + ' (Include Street Number and Name, Rural Delivery or Box Number)', None),
    41: ('Apt. No.', MAIL), 42: ('City or Town', MAIL), 40: ('State', MAIL), 43: ('Zip Code', MAIL),
    44: ('County of Residence', None),
    45: (RES, None),
    47: ('Apt. No.', RES), 48: ('City or Town', RES), 49: ('State', RES), 46: ('Zip Code', RES),
    53: ('VEHICLE IDENTIFICATION NUMBER', None),
    54: ('Year', 'VEHICLE DESCRIPTION'), 55: ('Make', 'VEHICLE DESCRIPTION'),
    50: ('2-Door', BODY), 51: ('Convertible', BODY), 52: ('Trailer', BODY),
    56: ('4-Door', BODY), 58: ('Suburban/SUV', BODY), 57: ('Motorcycle', BODY),
    59: ('Pick-up', BODY), 60: ('Limo', BODY), 61: ('Tow', BODY),
    63: ('Van', BODY), 75: ('Other', BODY), 74: ('Other', BODY),
    64: ('Gas', FUEL), 65: ('Diesel', FUEL), 66: ('Electric', FUEL), 67: ('Flex', FUEL), 68: ('CNG', FUEL),
    69: ('Propane', FUEL), 70: ('None', FUEL), 71: ('Other', FUEL), 62: ('Other', FUEL),
    72: ('Color', None), 73: ('Unladen Weight', None),
    79: ('Cylinders', None),
    76: ('Maximum Gross Weight', 'For trailers & commercial vehicles'),
    77: ('Adult Seating Capacity (Including Driver)', None),
    78: ('Odometer Reading in Miles', None),
    80: ('Axles', 'For commercial vehicles'), 81: ('Distance', 'For commercial vehicles'),
    82: ('Yes', LIMO), 83: ('No', LIMO), 84: ('Yes', BELTS), 85: ('No', BELTS),
    86: ('No ID #', 'PRIMARY OWNER NYS License Number'),
    87: ('PRIMARY OWNER NYS License Number', None),
    88: ('NAME OF PRIMARY OWNER (Last, First, Middle or Business Name)', None),
    92: ('Month', 'PRIMARY OWNER DATE OF BIRTH'), 93: ('Day', 'PRIMARY OWNER DATE OF BIRTH'),
    94: ('Year', 'PRIMARY OWNER DATE OF BIRTH'),
    89: ('M', 'PRIMARY OWNER SEX'), 90: ('F', 'PRIMARY OWNER SEX'), 91: ('X', 'PRIMARY OWNER SEX'),
    95: (OWN + ' (Include the Street Number and Name, Rural Delivery or Box Number)', None),
    97: ('Apt. No.', OWN), 98: ('City or Town', OWN), 100: ('State', OWN), 99: ('Zip Code', OWN), 96: ('County', OWN),
    101: ("My signature authorizes the person(s) named in Section 1 to register this vehicle in that person's name. "
          'I have provided the current ownership document', 'REGISTRATION AUTHORIZATION'),
    102: ('NAME OF CO-OWNER', None),
    103: ('Date', 'Signature of ALL owner(s)'),
    104: ('NAME OF PRIMARY REGISTRANT', None),
    105: ('Yes', DAMAGE), 106: ('No', DAMAGE),
    107: ('Yes', MODS), 108: ('No', MODS),
    109: ('If "Yes," describe the modifications', MODS),
    110: ('A commercial tow truck with a gross vehicle weight rating of at least 8,600 pounds', 'Check one'),
    112: ('Ambulette', 'Check one'),
    111: ('Operates as a taxi (you must complete the "Taxis Only" section below)', 'Check one'),
    113: ('Hearse', 'Check one'),
    114: ('Used only as a farm vehicle (form MV-260F, Part 1 must be submitted)', 'Check one'),
    115: ('Rented without a driver (private rental)', 'Check one'),
    116: ('Combination Hearse/Invalid Coach', 'Check one'),
    117: ('Used to pick up passengers for compensation only in jurisdictions that do not regulate taxis', 'Check one'),
    118: ('Used only as an agricultural truck or agricultural trailer', 'Check one'),
    119: ('Used to transport passengers (Bus, Livery, School Bus, School Car)', 'Check one'),
    120: ('Other', 'Check one'),
    121: ('Ambulance', 'Check one'),
    122: ('Other - describe the use', None),
    123: ('For Hire (direct or indirect compensation) - Submit an FH Certificate', None),
    126: ('Not For Hire - Submit a current and valid NYS Insurance ID Card', None),
    124: ('DOT Operation - Submit and record the NYS DOT Permit and/or the Federal DOT Permit number', None),
    125: ('NYS DOT Permit and/or the Federal DOT Permit number', 'DOT Operation'),
    127: ('Vehicle is used in New York City, Westchester, or Nassau counties', 'check one'),
    128: ('Vehicle is used for pick up in a jurisdiction that regulates taxis other than NYC, Westchester county, or '
          'Nassau county', 'check one'),
    129: ('Vehicle is used as a contract carrier in NYC (commuter van with seating capacity between 9 and 14). You are '
          'eligible for LIVERY plates', 'check one'),
    130: ('Print Name Here', None),
    131: ('Print Additional Name Here', None),
}
NOTE = {
    104: 'rect top at y=2 (page edge); the rule is ~14pt lower',
    109: 'one printed rule across the middle of the widget; widget bottom sits on the panel frame',
}
