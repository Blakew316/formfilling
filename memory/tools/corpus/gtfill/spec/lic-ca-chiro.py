# lic-ca-chiro: CA chiropractic licence application. Page 1 is a check sheet whose six checkbox widgets draw nothing
# (empty margin beside each heading). Pages 2-5: label-in-cell boxes, ruled tables, and Yes/No radio pairs that draw
# no circle (only the option words are printed; kept as 'none'). Two table headers on page 3 are painted over by the
# header tint in the original too: captions use the covered words, which are still in the text layer.
# Month/Year after "day of" are signature widgets (kind kept as the widget's).
DROP = {i: 'checkbox draws nothing: empty margin beside a check-sheet heading, no box or line on the page'
        for i in range(6)}
VISUAL = {104: 'none', 105: 'none'}  # same bare "Yes / No" words as every other pair; the row rule below is not a box
SECTIONS = {
    2: [(0, 'PERSONAL INFORMATION')],
    3: [(0, 'PERSONAL INFORMATION'), (290, 'EDUCATIONAL BACKGROUND'),
        (345, 'List all undergraduate schools attended'), (440, 'Chiropractic college(s) attended'),
        (530, 'PROFESSIONAL LICENSE INFORMATION')],
    4: [(0, 'PROFESSIONAL LICENSE INFORMATION'), (260, 'DISCIPLINARY HISTORY')],
    5: [(0, 'PRACTICE IMPAIRMENT OR LIMITATIONS'), (210, 'Application Declaration / Signature')],
}
MAIL = 'OFFICIAL MAILING/PUBLIC ADDRESS OF RECORD'
PRAC = 'PRACTICE ADDRESS'
TEL = 'Telephone Number (include area code)'
DL = "Driver's License Number / State"
CAP = {
    6: ('Last', 'NAME'),
    7: ('First', 'NAME'),
    8: ('Middle', 'NAME'),
    9: ('Other names you have used (include maiden name)', None),
    10: (MAIL + ' (Street Address, PO Box #, etc.)', None),
    11: ('City', MAIL),
    12: ('State', MAIL),
    13: ('Zip Code', MAIL),
    14: ('PRACTICE ADDRESS: Number and Street (if different from above)', None),
    15: ('City', PRAC),
    16: ('State', PRAC),
    17: ('Zip Code', PRAC),
    18: ('Home', TEL),
    19: ("Driver's License Number", None),
    20: ('State', DL),
    21: ('Work', TEL),
    22: ('Expiration Date', DL),
    23: ('Date of Birth', None),
    24: ('Social Security Number or Taxpayer Identification Number', None),
    25: ('E-mail (optional)', None),
    26: ('Female', 'Gender'),
    27: ('Male', 'Gender'),
}
B = 'If you answered “No” to the above question, is any such action pending?'
QUESTIONS = {
    (28, 29): 'Have you ever served in the United States military?',
    (30, 31): 'Are you a spouse, domestic partner or in a legal union with an active duty member of the U.S. Armed '
              'Forces stationed in California?',
    (32, 33): 'Were you admitted to the United States as a refugee pursuant to section 1157 of title 8 of the United '
              'States Code?',
    (34, 35): 'Were you granted asylum by the Secretary of Homeland Security or the United States Attorney General '
              'pursuant to section 1158 of title 8 of the United States Code?',
    (36, 37): 'Do you have a special immigrant visa that has been granted a status under section 1244 of Public Law '
              '110-181, Public Law 109-163, or section 602(b) of title VI of division F of Public Law 111-8, relating '
              'to Iraqi and Afghan translators/interpreters or those who worked for or on behalf of the United States '
              'government?',
    (38, 39): 'Do you request expediting of your application under this authority?',
    (64, 63): 'Have you ever filed an application for chiropractic examination or licensure in California?',
    (65, 66): 'Have you ever been licensed to practice chiropractic in any U.S. state or federal territory, or another '
              'country?',
    (75, 76): 'Do you hold or have you ever held any other professional license in any U.S. state or federal territory '
              'or another country?',
    (86, 87): 'If you answered “Yes” to Question Nos. 2 or 3, has this license ever been revoked, suspended or '
              'otherwise subjected to discipline?',
    (88, 89): 'Have you ever been charged with, or been found to have committed unprofessional conduct, professional '
              'misconduct, professional incompetence, gross negligence, or repeated negligent acts or malpractice by '
              'this or any other licensing agency or hospital?',
    (90, 91): B,
    (92, 93): 'Have you ever withdrawn an application for licensure to practice chiropractic in lieu of denial or '
              'disciplinary action by this or another licensing agency?',
    (94, 95): 'Have you ever been denied permission to take an examination for a license to practice chiropractic or '
              'other professional license by this or another licensing agency?',
    (96, 97): B,
    (98, 99): 'Have you ever voluntarily surrendered a license to practice chiropractic or any other professional '
              'license?',
    (100, 101): B,
    (102, 103): 'Have you ever been denied a license to practice chiropractic or any other profession by this or any '
                'other licensing agency?',
    (104, 105): B,
    (106, 107): 'Has a claim or action for damages ever been filed against you in the course of the practice of '
                'chiropractic or any other healing art which resulted in malpractice settlement, judgment, or '
                'arbitration award of over $3,000.00?',
    (108, 109): 'Have you been adjudicated by a court to be mentally incompetent or are you currently under a '
                'conservatorship?',
}
for (yes, no), q in QUESTIONS.items():
    CAP[yes] = ('Yes', q)
    CAP[no] = ('No', q)
CAP.update({
    40: ('Name of High School', None),
    41: ('Location (City, State)', None),
    42: ('Date of Graduation or GED earned', None),
})
UNDER = [('From', 'Dates Attended'), ('To', 'Dates Attended'),
         ('Name of college or university (no abbreviations or acronyms)', None), ('Location', None),
         ('Date and Degree Earned', None)]
CHIRO = [('From', 'Dates Attended'), ('To', 'Dates Attended'), ('Name of Chiropractic College', None),
         ('Location', None), ('Date and Degree Earned', None)]
for row in range(2):
    for col in range(5):
        CAP[43 + 5 * row + col] = UNDER[col]
        CAP[53 + 5 * row + col] = CHIRO[col]
LIC = ['Jurisdiction', 'License Number', 'Date of Issuance', 'Dates of Practice']
for row in range(2):
    for col in range(4):
        CAP[67 + 4 * row + col] = (LIC[col], None)
OTHER = ['Profession', 'Issuing Agency', 'License No.']
for row in range(3):
    for col in range(3):
        CAP[77 + 3 * row + col] = (OTHER[col], None)
CAP.update({
    110: ('Signature of Applicant', None),
    111: ('Signed on this', 'day'),
    112: ('MONTH', 'Signed on this day of'),
    113: ('YEAR', 'Signed on this day of'),
})
NOTE = {i: 'column header painted over by the header tint (original too); caption from the covered text'
        for i in (45, 46, 50, 51, 53, 54, 57, 58, 59, 62)}
NOTE.update({
    112: 'signature widget used for a MONTH text blank',
    113: 'signature widget used for a YEAR text blank',
})
