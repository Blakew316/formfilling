import sys; sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT
g = GT('pr-rental-irpc0f9')
L, B = g.line, g.box
U = lambda *a, **k: g.under(*a, off=0.5, **k)

# page 1: instructions; the office fills in the fee and the landlord
P = 1
S1 = 'Please Provide the Following when Submitting an Application'
U(P, 275.2, 363.5, 292.6, 'money', 'Make your application fee(s) of', section=S1, who='agent', near=(200, 292.6))
U(P, 108.0, 538.6, 314.5, 'name', 'payable to your landlord', section=S1, who='agent', near=(420, 292.6))

# page 2
P = 2
L(P, 219.8, 540.0, 142.1, 'address', 'Address of Home Applying For')
L(P, 173.6, 540.0, 169.0, 'date', 'Desire Move-In Date')
L(P, 106.2, 540.0, 195.8, 'name', 'Name')
L(P, 250.1, 540.0, 222.6, 'text', 'Applicant Type (Tenant or Co-Signer)')
L(P, 191.2, 540.0, 249.5, 'name', 'Company (if Applicable)')
L(P, 160.7, 540.0, 276.4, 'phone', 'Phone Number(s)')
L(P, 116.0, 540.0, 303.2, 'email', 'Email(s)')
RI = 'Residential Information'
for lab, y0, last in [('Current Address', 364.2, True), ('Previous Address', 579.1, False)]:
    dy = y0 - 364.2
    L(P, 155.2 if lab == 'Current Address' else 159.6, 540.0, y0, 'address', lab, section=RI)
    L(P, 246.2, 396.0, 391.1 + dy, 'date', 'From', context=f'Resided (Month/Year), {lab}', section=RI)
    L(P, 412.7, 540.0, 391.1 + dy, 'date', 'To', context=f'Resided (Month/Year), {lab}', section=RI, near=(405, 390.5 + dy))
    L(P, 139.9, 540.0, 418.0 + dy, 'money', 'Monthly Rent', context=lab, section=RI)
    L(P, 150.7, 540.0, 444.8 + dy, 'name', 'Landlord Name', context=lab, section=RI)
    L(P, 193.4, 540.0, 471.7 + dy, 'phone', 'Landlord Phone Number', context=lab, section=RI)
    L(P, 190.0, 540.0, 498.5 + dy, 'email', 'Landlord Email Address', context=lab, section=RI)
    if last:
        L(P, 166.8, 540.0, 525.4, 'text', 'Reason for Leaving', context=lab, section=RI)

# page 3
P = 3
L(P, 166.8, 540.0, 109.1, 'text', 'Reason for Leaving', context='Previous Address', section=RI)
PI = 'Personal Information'
L(P, 136.6, 540.0, 161.6, 'date', 'Date of Birth', section=PI)
L(P, 189.0, 540.0, 188.5, 'ssn', 'Social Security Number', section=PI)
L(P, 194.3, 396.0, 215.3, 'number', "Driver's License Number", section=PI)
L(P, 428.6, 540.0, 215.3, 'state', 'State', context="Driver's License Number", section=PI)
II = 'Income Information'
L(P, 153.5, 540.0, 267.8, 'name', 'Employer Name', section=II)
L(P, 196.2, 540.0, 294.7, 'phone', 'Employer Phone Number', section=II)
L(P, 163.7, 540.0, 321.5, 'address', 'Employer Address', section=II)
L(P, 72.0, 540.0, 348.4, 'address', 'Employer Address', section=II, near=(80, 320.9))
L(P, 147.4, 540.0, 375.2, 'money', 'Monthly Salary', section=II)
L(P, 140.9, 540.0, 402.1, 'text', 'Position Held', section=II)
L(P, 143.0, 540.0, 429.0, 'number', 'Years Worked', section=II)
L(P, 159.1, 540.0, 455.8, 'name', 'Supervisor Name', section=II)
L(P, 150.5, 540.0, 482.6, 'text', 'Supervisor Title', section=II)
L(P, 157.2, 540.0, 509.5, 'email', 'Supervisor Email', section=II)
L(P, 164.0, 540.0, 536.4, 'multiline', 'Additional Income', section=II)
L(P, 72.0, 540.0, 563.3, 'multiline', 'Additional Income', section=II, near=(80, 535.8))
L(P, 72.0, 540.0, 590.0, 'multiline', 'Additional Income', section=II, near=(80, 535.8))
DP = 'Dependents and Pets'
def trio(P, y, ctx):
    L(P, 178.2, 288.0, y, 'name', 'Name', context=ctx, section=DP, near=(160, y - 0.6))
    L(P, 353.0, 432.0, y, 'text', 'Relationship', context=ctx, section=DP, near=(320, y - 0.6))
    L(P, 498.7, 540.0, y, 'date', 'Date of Birth', context=ctx, section=DP, near=(465, y - 0.6))
for y in (642.6, 669.5, 696.2):
    trio(P, y, 'Dependent(s)')

# page 4
P = 4
for y in (129.2, 156.1, 183.0):
    trio(P, y, 'Pet(s)')
EC = 'Emergency Contact'
L(P, 106.2, 540.0, 235.4, 'name', 'Name', section=EC)
L(P, 116.4, 540.0, 262.3, 'address', 'Address', section=EC)
L(P, 148.9, 540.0, 289.2, 'phone', 'Phone Number', section=EC)
L(P, 137.0, 540.0, 316.1, 'text', 'Relationship', section=EC)
QS = 'Questions'
def yn(P, q, ys, words=('Yes', 'No')):
    for y, w in zip(ys, words):
        B(P, 90.3, y, 5.9, 7.2, 'check', w, context=q, section=QS, near=(108, y + 7.4))
yn(4, 'Have you ever been a defendant in an unlawful detainer (eviction) lawsuit or defaulted (failed to perform) any obligation of a rental agreement or lease?', (392.1, 408.4))
yn(4, 'Have you ever been convicted of a crime?', (439.9, 456.2))
yn(4, 'Have you ever filed suit against a landlord?', (487.6, 504.0))
yn(4, 'Do you have a waterbed, an aquarium, or any other water-filled furniture?', (535.4, 551.8))
yn(4, 'Are you a smoker?', (583.2, 596.9))
yn(4, 'Do you own pets?', (642.1, 656.5))
Q7 = 'Is a portion or all of your rent paid or provided by a 3rd party (parents, government assistance, employer)?'
yn(4, Q7, (701.7,), ('Yes',))
# page 5
yn(5, Q7, (101.5,), ('No',))
yn(5, 'Will you need a washer and dryer provided (if applicable) for an additional fee?', (146.6, 161.0))
yn(5, 'Have you viewed the home in person?', (190.5, 204.9))
yn(5, 'Have you viewed the home virtually (via Zoom or Video)?', (234.3, 248.7))
yn(5, 'Has a Real Estate Agent shown you this property?', (293.2, 307.6))
yn(5, 'Will you be able to pay your holding fee in full within 48 hours if your application is approved?', (337.1, 351.5))
yn(5, 'Do you have local employment?', (380.9, 395.3))
yn(5, 'Do you have student loans?', (424.8, 438.5))
yn(5, 'Are you making payments on your student loans?', (468.7, 482.4))

# page 6
P = 6
VA = 'Rental Application – Verification of Data Provided Authorization'
U(P, 163.4, 355.8, 156.5, 'name', 'print your name', find='(print your name)', section=VA)
U(P, 72.0, 289.5, 519.0, 'signature', 'Signature', section=VA, near=(80, 539.1))
U(P, 396.0, 532.6, 519.0, 'date', 'Date', section=VA, near=(400, 539.1))
g.write()
g.uncovered()
