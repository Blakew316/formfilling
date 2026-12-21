import sys; sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT
g = GT('pr-reseller-riffi')
P = 1
U = g.under
# office use, top right
U(P, 421.8, 597.9, 82.1, 'number', 'Account #', who='company')
U(P, 419.2, 598.8, 124.8, 'name', 'Submitted By Salesman', who='company', capAt=(385.3, 425.4, 124.8))
# head of the application
U(P, 48.2, 165.3, 279.8, 'date', 'DATE')
U(P, 271.3, 532.5, 279.8, 'name', 'BUSINESS NAME')
U(P, 214.9, 531.1, 304.2, 'name', 'DBA')
U(P, 45.8, 239.4, 327.0, 'email', 'E-Mail')
U(P, 335.5, 542.7, 327.0, 'text', 'Website')
S1, S2 = 'SHIPPING ADDRESS', 'MAILING ADDRESS'
U(P, 18.0, 238.7, 361.7, 'address', 'SHIPPING ADDRESS', section=S1, near=(18, 350.2))
U(P, 33.5, 137.1, 384.2, 'city', 'City', section=S1)
U(P, 157.3, 179.9, 384.2, 'state', 'State', section=S1)
U(P, 194.6, 239.6, 384.2, 'zip', 'Zip', section=S1)
U(P, 306.0, 544.7, 361.7, 'address', 'MAILING ADDRESS', section=S2, near=(336, 350.2))
U(P, 321.5, 443.1, 384.2, 'city', 'City', section=S2)
U(P, 463.3, 485.9, 384.2, 'state', 'State', section=S2)
U(P, 500.6, 545.6, 384.2, 'zip', 'Zip', section=S2)
U(P, 74.0, 204.6, 407.4, 'phone', 'Phone (Shop) #')
U(P, 224.9, 360.0, 407.4, 'phone', 'Fax #')
U(P, 389.8, 515.8, 407.4, 'phone', 'Office #')
BI = 'BUSINESS INFORMATION'
U(P, 75.8, 251.4, 453.4, 'name', 'Owner(s) Name', section=BI)
U(P, 59.4, 219.5, 476.2, 'phone', 'Cell Phone #', section=BI)
U(P, 366.0, 550.6, 453.4, 'name', 'Owner(s) Name', section=BI)
U(P, 354.7, 548.3, 476.2, 'phone', 'Cell Phone #', section=BI)
U(P, 50.0, 230.2, 499.3, 'name', 'Manager', section=BI)
U(P, 87.0, 262.6, 522.1, 'number', 'Business License #', section=BI)
U(P, 303.7, 483.8, 522.1, 'number', 'State Tax #', section=BI)
U(P, 82.5, 141.1, 545.3, 'number', 'Years in Business', section=BI)
U(P, 186.6, 335.3, 545.3, 'text', 'Store Hours', section=BI)
PM = 'Payment Method'
U(P, 135.8, 158.3, 568.1, 'check', 'Credit Card', context=PM, section=BI, near=(130, 568.1))
U(P, 188.6, 211.1, 568.1, 'check', 'C.O.D.', context=PM, section=BI, near=(185, 568.1))
PO = 'Purchase Order # Required'
U(P, 329.8, 352.3, 568.1, 'check', 'Yes', context=PO, section=BI, near=(325, 568.1))
U(P, 365.6, 392.6, 568.1, 'check', 'No', context=PO, section=BI, near=(362, 568.1))
BT = 'Business Type'
U(P, 158.1, 178.1, 602.5, 'check', 'Sole Proprietorship', context=BT, section=BI, near=(150, 602.5))
U(P, 228.7, 253.7, 602.5, 'check', 'Partnership', context=BT, section=BI, near=(220, 602.5))
U(P, 307.0, 332.0, 602.5, 'check', 'Corporation', context=BT, section=BI, near=(300, 602.5))
AS = 'Annual Sales'
U(P, 79.1, 104.1, 625.3, 'check', 'New, $0.00 - $25,000', context=AS, section=BI, near=(105, 625.3))
U(P, 193.9, 213.9, 625.3, 'check', '$25,000 - $75,000', context=AS, section=BI, near=(215, 625.3))
U(P, 289.7, 309.7, 625.3, 'check', '$75,000 - $200,000', context=AS, section=BI, near=(312, 625.3))
U(P, 393.1, 413.1, 625.3, 'check', '$200,000 plus', context=AS, section=BI, near=(415, 625.3))
U(P, 57.8, 221.9, 682.0, 'signature', 'Signature')
U(P, 258.6, 474.6, 682.0, 'name', 'Print Name')
U(P, 37.3, 244.4, 705.1, 'text', 'Title')
U(P, 261.4, 356.0, 705.1, 'date', 'Date')
g.write()
g.uncovered()
