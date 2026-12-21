# vendor-kennesaw: A4; caption-above boxes, label-left grids, drawn tick boxes. Every widget is a real place. Three
# dropdowns (7, 8, 54) drew only a 249/255 gray fill: practically invisible, but they sit in the empty answer space
# under or after their printed question, so they stay as 'none'.
OLD, NEW = 'Old/Prior Address Information', 'New Address Information'
BOLD, BNEW = 'Old/Prior Banking Information', 'New Banking Information'
SECTIONS = {
    1: [(0, None), (125, 'Section 1: Requesting Institution Information'), (255, 'Section 2: Supplier Information'),
        (428, 'Section 3: Supplier Business Type Information'), (590, 'Additional Reporting Elements')],
    2: [(0, 'Additional Reporting Elements'), (425, 'Purchase Order Address'), (585, 'Payment (Remittance) Address')],
    3: [(0, 'Section 5: Payment Information'), (560, 'Authorized Signature')],
}
NE, SD = 'Number of Employees', 'Small Disadvantage'
OP, EM, VO, OB = ('Other Preference Programs', 'Ethnic Minority (51% or More)', 'Veteran Owned Business',
                  'Other Business Classification')
CAP = {
    0: ('USG Institution to which you are providing goods or services', None),
    1: ('USG Contact Person', None),
    2: ('USG Phone Number', None),
    3: ('Legal Name (name used on tax filing & W9)', None),
    4: ('Additional Name or DBA', None),
    5: ('Contact Name', None),
    6: ('Phone Number', None),
    7: ('Are you primarily a supplier of services, goods, or both?', None),
    8: ('Do you expect to receive payment for any of the following from USG?', None),
    9: ('10 or less', NE), 10: ('8(a) Contract Award', SD), 11: ('11-100', NE),
    12: ('8(a) with HUBZone Priority SDB Set-Aside', SD), 13: ('101-300', NE),
    14: ('SDB Price Evaluation Analyst', SD), 15: ('SDB Participating Program Not Applicable', SD),
    16: ('301-1000', NE), 17: ('1001 or more', NE),
    18: ('Buy Indian', OP), 19: ('African American', EM), 20: ('Directed to JWOD Nonprofit', OP),
    21: ('Asian American', EM), 22: ('No Preference/Not Listed', OP), 23: ('Hispanic/Latino', EM),
    24: ('Small Business Set-Aside', OP), 25: ('Native American', EM), 26: ('Very Small Business Set-Aside', OP),
    27: ('Pacific Islander', EM), 28: ('Not Veteran Owned Small Business', VO), 29: ('Service Disabled VOSB', VO),
    30: ('Small Business', OB), 31: ('Georgia Resident Business', OB), 32: ('Veteran Owned Business', VO),
    33: ('Women Owned Business', OB), 34: ('Minority Owned Business', OB), 35: ('Not Applicable', OB),
    36: ('Same as listed on the W9', None),
    37: ('Address', OLD), 38: ('Address', NEW), 39: ('City', OLD), 40: ('City', NEW),
    41: ('State', OLD), 42: ('State', NEW), 43: ('Zip Code', OLD), 44: ('Zip Code', NEW),
    45: ('Same as listed on the W9', None),
    46: ('Address', OLD), 47: ('Address', NEW), 48: ('City', OLD), 49: ('City', NEW),
    50: ('State', OLD), 51: ('State', NEW), 52: ('Zip Code', OLD), 53: ('Zip Code', NEW),
    54: ('Transaction Type', None), 55: ('Account Type', None),
    56: ('Name on Account', BOLD), 57: ('Name on Account', BNEW), 58: ('Bank Name', BOLD), 59: ('Bank Name', BNEW),
    60: ('Routing Number', BOLD), 61: ('Routing Number', BNEW), 62: ('Account Number', BOLD),
    63: ('Account Number', BNEW), 64: ('Re-enter Account Number', BOLD), 65: ('Re-enter Account Number', BNEW),
    66: ('ACH Contact Name', None),
    67: ('Email for ACH Confirmation', None),
    68: ('Signature of Authorized Individual', None),
    69: ('Date', 'Signature of Authorized Individual'),
}
NOTE = {
    7: 'dropdown drew only a 249/255 gray fill: empty answer space under question 1',
    8: "dropdown drew only a 249/255 gray fill (default value 'Please Select' not drawn): answer space under question 2",
    54: 'dropdown drew only a 249/255 gray fill: empty space after "Transaction Type:"',
}
