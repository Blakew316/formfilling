import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gt5')
from gtlib import Doc

d = Doc('pr-emp-canaan')
A = 'applicant'

# ---------------- page 1 ----------------
p = 1
d.line(p, 164.5, 459.0, 165.2, 'text', 'POSITION APPLIED FOR', d.cap(p, 'POSITION APPLIED FOR'))
d.line(p, 498.3, 575.8, 165.2, 'date', 'DATE', d.cap(p, 'DATE', near=(480, 162)))
S = 'PERSONAL INFORMATION'
d.line(p, 120.3, 575.8, 217.4, 'name', 'NAME', d.cap(p, 'NAME', near=(50, 214)), section=S)
d.line(p, 120.3, 575.8, 246.4, 'address', 'ADDRESS', d.cap(p, 'ADDRESS', near=(60, 243)), section=S)
d.line(p, 120.3, 340.4, 275.5, 'city', 'CITY', d.cap(p, 'CITY'), section=S)
d.line(p, 404.0, 459.0, 275.5, 'state', 'STATE', d.cap(p, 'STATE'), section=S)
d.line(p, 498.3, 575.8, 275.5, 'zip', 'ZIP', d.cap(p, 'ZIP'), section=S)
d.line(p, 120.3, 459.0, 304.5, 'email', 'EMAIL ADDRESS', d.cap(p, 'EMAIL ADDRESS'), section=S)
d.line(p, 164.5, 459.0, 333.6, 'phone', 'HOME PHONE NUMBER', d.cap(p, 'HOME PHONE NUMBER'), section=S)
yn = [
    (348.1, 362.6, 'Are you eligible to work in the US?', 359.5),
    (391.7, 406.2, 'If you are under 18 years old, can you provide proof of your work eligibility?', 403.0),
    (414.8, 429.4, 'Do any of your friends or relatives work here?', 426.2),
    (438.0, 452.5, 'Have you ever worked for us in the past?', 449.4),
    (461.2, 475.7, 'Are you currently employed?', 472.5),
    (484.3, 498.9, 'If so, may we contact your present employer?', 495.7),
    (556.2, 570.8, 'Can you perform the essential functions of the position for which you are applying, with or without a reasonable accommodation?', 567.6),
]
for y1, y2, q, b in yn:
    d.box(p, 404.0, y1, 458.9, y2, 'check', 'YES', d.cap(p, 'YES', near=(468, b)), context=q, section=S)
    d.box(p, 498.3, y1, 553.9, y2, 'check', 'NO', d.cap(p, 'NO', near=(563, b)), context=q, section=S)
d.line(p, 164.5, 395.2, 593.9, 'date', 'Date available for work', d.cap(p, 'Date available for work:'), section=S)
TW = 'Type of work'
d.line(p, 120.3, 164.7, 616.4, 'check', 'Full-time', d.cap(p, 'Full-time'), context=TW, section=S)
d.line(p, 120.3, 164.7, 630.9, 'check', 'Part-time', d.cap(p, 'Part-time'), context=TW, section=S)
d.line(p, 120.3, 164.7, 645.4, 'check', 'Temporary', d.cap(p, 'Temporary'), context=TW, section=S)
d.under(p, 295.7, 411.5, 642.2, 'date', 'Dates Available', d.cap(p, 'Dates Available'), context='Temporary', section=S)
AV = 'Availability - check the days you are available'
for x1, x2, day in [(129.0, 156.6, 'Sun.'), (177.0, 204.6, 'Mon.'), (240.3, 267.9, 'Tues.'), (297.9, 325.5, 'Wed.'),
                    (354.3, 381.9, 'Thurs.'), (418.0, 445.6, 'Fri.'), (465.2, 492.8, 'Sat.')]:
    d.under(p, x1, x2, 714.7, 'check', day, d.cap(p, day), context=AV, section=S)
d.line(p, 120.3, 498.5, 737.5, 'text', 'Hours Available', d.cap(p, 'Hours Available'), section=S)

# ---------------- page 2 ----------------
p = 2
S = 'EDUCATION'
cols = [
    (120.3, 282.3, 'text', 'NAME, CITY, STATE', d.cap(p, d.find(p, 'NAME', near=(200, 83)), 'CITY, STATE')),
    (282.3, 340.3, 'number', 'NUMBER OF YEARS ATTENDED', d.cap(p, 'NUMBER', 'OF YEARS', 'ATTENDED')),
    (340.3, 458.9, 'text', 'DEGREE', d.cap(p, 'DEGREE')),
    (458.9, 575.6, 'text', 'SUBJECTS STUDIED', d.cap(p, 'SUBJECTS STUDIED')),
]
for y1, y2, row in [(108.7, 137.7, 'HIGH SCHOOL'), (137.7, 166.8, 'COLLEGE'), (166.8, 195.8, 'GRADUATE'), (195.8, 224.8, 'OTHER')]:
    for x1, x2, kind, capt, ca in cols:
        d.box(p, x1, y1, x2, y2, kind, capt, ca, context=row, section=S)
S = 'EMPLOYMENT HISTORY'
d.box(p, 36.5, 297.5, 164.5, 321.4, 'date', 'FROM', d.cap(p, 'FROM'), section=S)
d.box(p, 164.5, 297.5, 282.3, 321.4, 'date', 'TO', d.cap(p, 'TO', near=(224, 294)), section=S)
d.box(p, 282.3, 297.5, 458.9, 321.4, 'text', 'EMPLOYER NAME', d.cap(p, 'EMPLOYER NAME'), section=S)
d.box(p, 458.9, 297.5, 575.6, 321.4, 'phone', 'TELEPHONE', d.cap(p, 'TELEPHONE'), section=S)
d.box(p, 36.5, 335.9, 225.0, 358.3, 'text', 'JOB TITLE', d.cap(p, 'JOB TITLE'), section=S)
d.box(p, 225.0, 335.9, 404.0, 358.3, 'name', 'SUPERVISOR NAME AND TITLE', d.cap(p, 'SUPERVISOR NAME AND TITLE'), section=S)
d.box(p, 404.0, 335.9, 575.6, 358.3, 'text', 'REASON FOR LEAVING', d.cap(p, 'REASON FOR LEAVING'), section=S)
d.box(p, 36.5, 372.8, 575.6, 406.2, 'address', 'ADDRESS', d.cap(p, 'ADDRESS'), section=S)
d.box(p, 36.5, 420.7, 575.6, 464.3, 'multiline', 'Nature of work performed and job duties',
      d.cap(p, 'Nature of work performed and job duties'), section=S)
d.box(p, 36.5, 494.8, 575.6, 552.9, 'multiline',
      'Do you have any special skills, experience, or training that you would like us to consider for this position?',
      d.cap(p, 'Do you have any special skills, experience, or training that you would like us to consider for this position?'),
      section=S)
d.box(p, 36.5, 567.4, 575.6, 611.0, 'multiline', 'Please describe your computer and software skills',
      d.cap(p, 'Please describe your computer and software skills.'), section=S)
S = 'REFERENCES'
for y, n, b in [(689.2, '1', 686.0), (715.3, '2', 712.1), (741.3, '3', 738.1)]:
    d.line(p, 49.0, 216.3, y, 'name', 'Name', d.cap(p, 'Name', near=(50, 660)), context=n, section=S)
    d.line(p, 225.1, 395.2, y, 'text', 'Relationship', d.cap(p, 'Relationship'), context=n, section=S)
    d.line(p, 404.0, 575.8, y, 'phone', 'Phone Number', d.cap(p, 'Phone Number'), context=n, section=S)

# ---------------- page 3 ----------------
p = 3
S = 'PLEASE READ BEFORE SIGNING'
d.line(p, 36.5, 395.2, 399.0, 'signature', 'SIGNATURE OF APPLICANT', d.cap(p, 'SIGNATURE OF APPLICANT'), section=S)
d.line(p, 404.0, 575.8, 399.0, 'date', 'DATE', d.cap(p, 'DATE', near=(490, 410)), section=S)
S = 'FOR OFFICE USE ONLY'
C = 'company'
d.circle(p, d.find(p, 'YES', near=(174, 469)), 'YES', context='Interview', section=S, who=C)
d.circle(p, d.find(p, 'NO', near=(234, 469)), 'NO', context='Interview', section=S, who=C)
d.line(p, 458.9, 554.0, 472.3, 'date', 'Date', d.cap(p, 'Date', near=(416, 469)), context='Interview', section=S, who=C)
d.line(p, 120.3, 554.0, 497.6, 'multiline', 'Notes', d.cap(p, 'Notes:'), section=S, who=C)
d.line(p, 120.3, 554.0, 523.0, 'multiline', 'Notes', d.cap(p, 'Notes:'), section=S, who=C)
d.circle(p, d.find(p, 'YES', near=(174, 540)), 'YES', context='Job Offered', section=S, who=C)
d.circle(p, d.find(p, 'NO', near=(234, 540)), 'NO', context='Job Offered', section=S, who=C)
d.line(p, 458.9, 554.0, 544.0, 'date', 'Date', d.cap(p, 'Date:', near=(418, 540)), context='Job Offered', section=S, who=C)
d.line(p, 164.5, 554.0, 562.8, 'name', 'By (Name and Title)', d.cap(p, 'By (Name and Title):'), section=S, who=C)
d.line(p, 120.3, 216.3, 585.3, 'date', 'Start Date', d.cap(p, 'Start Date:'), section=S, who=C)
d.line(p, 282.3, 395.2, 585.3, 'text', 'Job Title', d.cap(p, 'Job Title:'), section=S, who=C)
d.line(p, 458.9, 554.0, 585.3, 'money', 'Wage', d.cap(p, 'Wage:'), section=S, who=C)

d.write()
