import sys; sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT
# OSU Vendor Setup Form, page 1 (IRS substitute W-9). Text is in subset fonts without ToUnicode: decode_cid.
# Rows of the General Information table have no vertical dividers: each caption sits at the top-left of its
# stretch of the row. Writing area = the larger free rectangle of that stretch, right of the caption (full row
# height) or below it (full stretch width); see cell() below.
g = GT('pr-vendor-osuipc', decode_cid=True)
P = 1
GI, FTC, TIN, CERT = 'General Information', 'Federal Tax Classification', 'Taxpayer Identification Number', 'Certification'
L, R = 22.4, 589.7   # table borders


def cell(x1, x2, y1, y2, cap, kind, caption=None, pad=0.5, **kw):
    # stretch x1..x2 / y1..y2 holding caption cap=(cx1, cx2, baseline) at its top-left
    cx1, cx2, bl = cap
    right = (cx2 + 3, y1 + pad, x2 - pad, y2 - pad)
    below = (x1 + pad, bl + 1.5, x2 - pad, y2 - pad)
    area = lambda r: (r[2] - r[0]) * (r[3] - r[1])
    r = right if area(right) >= area(below) else below
    return g.add(P, (r[0], r[1], r[2] - r[0], r[3] - r[1]), kind, caption, capAt=cap, **kw)


def area(x1, y1, x2, y2, kind, caption, cap, **kw):
    return g.add(P, (x1, y1, x2 - x1, y2 - y1), kind, caption, capAt=cap, **kw)


def F(phrase, near=None):
    c = g.find(P, phrase, near=near)
    return (c['x1'], c['x2'], c['baseline'])


# --- General Information
g.box(P, 98.2, 181.5, 12.4, 12.4, 'check', 'Yes', context='OSU Employee', section=GI)
g.box(P, 135.9, 181.5, 12.4, 12.4, 'check', 'No', context='OSU Employee', section=GI)
# name row 196.6-236.2: top half = individual (First / Middle / Last), bottom half = business
g.box(P, 27.0, 200.1, 11.3, 10.5, 'check', 'Individual Name', section=GI, capAt=(41.8, 106.3, 207.9))
area(140.4, 197.1, 269.0, 215.0, 'name', 'First', (119.9, 137.4, 207.9), context='Individual Name', section=GI)
area(300.5, 197.1, 432.2, 215.0, 'name', 'Middle', (271.0, 297.5, 207.9), context='Individual Name', section=GI)
area(454.2, 197.1, R - 0.5, 215.0, 'name', 'Last', (434.2, 451.2, 207.9), context='Individual Name', section=GI)
g.box(P, 27.0, 222.1, 11.3, 10.5, 'check', 'Legal Business Name', section=GI, capAt=(41.4, 128.9, 227.9))
area(141.0, 215.0, 307.9, 235.7, 'name', 'Legal Business Name', (41.4, 128.9, 227.9), section=GI)
area(413.4, 215.0, R - 0.5, 235.7, 'name', 'DBA Business Name or Disregarded Entity Name', (309.9, 404.6, 222.5), section=GI)
cell(L, R, 236.2, 259.0, F('Address Line 1'), 'address', 'Address Line 1', section=GI)
cell(L, R, 259.0, 281.8, F('Address Line 2'), 'address', 'Address Line 2', section=GI)
# City / State / County / ZIP code (+4 under it)
y1, y2 = 281.8, 304.6
cell(L, 171.7, y1, y2, F('City', near=(30, 290.6)), 'city', 'City', section=GI)
cell(171.7, 309.5, y1, y2, F('State', near=(180, 290.6)), 'state', 'State', section=GI)
cell(309.5, 446.9, y1, y2, F('County'), 'text', 'County', section=GI)
area(488.0, y1 + 0.5, R - 0.5, 294.0, 'zip', 'ZIP code', F('ZIP code', near=(450, 290.6)), section=GI)
area(467.1, 294.0, R - 0.5, y2 - 0.5, 'zip', '+4', F('+4', near=(455, 301.4)), context='ZIP code', section=GI)
# Phone / FAX / Purchase Order Email / Remittance Email
y1, y2 = 304.6, 327.4
cell(L, 171.7, y1, y2, F('Phone'), 'phone', 'Phone', section=GI)
cell(171.7, 309.6, y1, y2, F('FAX'), 'phone', 'FAX', section=GI)
cell(309.6, 466.9, y1, y2, F('Purchase Order Email'), 'email', 'Purchase Order Email', section=GI)
cell(466.9, R, y1, y2, F('Remittance Email'), 'email', 'Remittance Email', section=GI)
# Remit To Address block 327.4-372.5 (no drawn line between its two rows; designed split at 350.0)
RT = 'Remit To Address'
area(178.7, 327.9, R - 0.5, 350.0, 'address', 'Remit To Address', F('Remit To Address'), section=GI)
y1, y2 = 350.0, 372.5
cell(L, 217.7, y1, y2, F('City', near=(30, 358.4)), 'city', 'City', context=RT, section=GI)
cell(217.7, 401.4, y1, y2, F('State', near=(220, 358.4)), 'state', 'State', context=RT, section=GI)
area(442.4, y1, R - 0.5, 361.5, 'zip', 'ZIP code', F('ZIP code', near=(405, 358.4)), context=RT, section=GI)
area(416.6, 361.5, R - 0.5, y2 - 0.5, 'zip', '+4', F('+4', near=(405, 369.0)), context=RT, section=GI)
# Foreign Address block 372.5-417.8
FA = 'Foreign Address'
area(205.5, 373.0, R - 0.5, 395.1, 'address', 'Foreign Address', F('Foreign Address'), section=GI)
y1, y2 = 395.1, 417.8
cell(L, 217.7, y1, y2, F('City', near=(30, 403.5)), 'city', 'City', context=FA, section=GI)
area(283.8, y1, 401.3, y2 - 0.5, 'state', 'State/Province/Region', (219.7, 280.8, 403.5), context=FA, section=GI)
area(457.8, y1, R - 0.5, y2 - 0.5, 'zip', 'Postal Code/Country', (403.3, 454.8, 403.5), context=FA, section=GI)

# --- Federal Tax Classification
g.box(P, 26.7, 442.2, 18.0, 18.0, 'check', 'Individual', section=FTC, capAt=(48.0, 89.6, 450.7))
g.under(P, 283.2, 411.7, 461.0, 'date', 'Date of Birth', context='Individual', section=FTC, capAt=(173.7, 223.7, 450.7))
ST = 'Select type'
g.box(P, 101.1, 471.5, 18.0, 18.0, 'check', 'US Citizen', context=ST, section=FTC)
g.box(P, 186.0, 471.5, 18.0, 18.0, 'check', 'Resident Alien', context=ST, section=FTC, capAt=(206.3, 268.0, 483.2))
g.box(P, 318.6, 471.5, 18.0, 18.0, 'check', 'Non-resident Alien', context=ST, section=FTC, capAt=(342.9, 423.6, 483.2))
g.under(P, 519.1, 584.0, 483.2, 'text', 'Country of Citizenship', off=1.2, top=470.4, context='Non-resident Alien',
        section=FTC, capAt=(426.1, 516.6, 483.2))
g.box(P, 25.9, 501.9, 18.0, 18.0, 'check', 'Sole Proprietor/Single Member LLC (Disregarded)', section=FTC,
      capAt=(48.3, 247.8, 513.2))
g.under(P, 429.4, 557.7, 518.1, 'date', 'Date of Birth', off=1.2, context='Sole Proprietor/Single Member LLC (Disregarded)',
        section=FTC, capAt=(306.7, 356.7, 510.1))
for x, cap, at in [(25.9, 'C Corporation', (48.1, 104.1)), (172.8, 'S Corporation', (193.8, 249.1)),
                   (311.1, 'Partnership', (331.6, 377.5)), (448.2, 'Trust/Estate', (469.3, 517.8))]:
    g.box(P, x, 525.0, 18.0, 18.0, 'check', cap, section=FTC, capAt=(at[0], at[1], 536.4))
for x, cap, at in [(25.9, 'LLC= C Corporation', (47.9, 128.1, 558.8)), (172.4, 'LLC= S Corporation', (193.7, 273.5, 558.8)),
                   (310.7, 'LLC= Partnership', (331.5, 401.8, 558.8)), (447.8, 'Other', (469.3, 491.7, 554.3))]:
    g.box(P, x, 547.4, 18.0, 18.0, 'check', cap, section=FTC, capAt=at)
g.under(P, 493.9, 544.2, 563.6, 'text', 'List type', context='Other', section=FTC, capAt=(468.0, 493.9, 563.6))
g.box(P, 25.9, 569.8, 18.0, 18.0, 'check', 'Government/Tax exempt agency', section=FTC, capAt=(47.1, 177.5, 581.6))
# exemption codes: cells 211.6-400.6 and 400.6-589.4 x 566.0-588.8 (a white-filled rect hides each code's underscores)
area(252.8, 576.3, 400.1, 588.3, 'text', 'Reporting code', (304.8, 365.9, 574.8), context='Exemption from FATCA', section=FTC)
cell(400.6, 589.4, 566.0, 588.8, (405.9, 485.6, 574.8), 'text', 'Exempt payee code', section=FTC)

# --- Taxpayer Identification Number
g.box(P, 29.8, 615.3, 10.9, 10.9, 'check', 'Federal Employer Identification Number (FEIN)', section=TIN)
g.box(P, 29.8, 636.2, 10.9, 10.9, 'check', 'US Social Security Number', section=TIN)
# one comb row of 9 boxes (FEIN or SSN digits)
area(311.7, 621.8, 463.3, 641.0, 'number', 'Taxpayer Identification Number', (27.8, 192.3, 599.2), section=TIN)

# --- Certification
g.box(P, 28.5, 685.6, 11.7, 11.7, 'check',
      "I certify that I have read and understand The Ohio State University Wexner Medical Center's Vendor Interaction Policy, and will abide by it",
      section=CERT, capAt=(45.7, 534.9, 695.3))
cell(L, 306.1, 698.9, 723.3, F('Print Name'), 'name', 'Print Name', section=CERT)
cell(306.1, R, 698.9, 723.3, F('Date', near=(312, 707.6)), 'date', 'Date', section=CERT)
cell(L, 306.1, 723.3, 747.8, (28.0, 125.3, 732.1), 'signature', 'Signature', section=CERT)
cell(306.1, R, 723.3, 747.8, F('Title'), 'text', 'Title', section=CERT)
g.write()
g.uncovered()
