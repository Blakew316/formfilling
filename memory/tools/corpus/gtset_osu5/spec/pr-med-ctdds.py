import sys; sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtset_osu5')
from gtlib import GT
g = GT('pr-med-ctdds')
P = 1
g.line(P, 73.1, 265.6, 99.5, 'name', 'Name')
g.line(P, 318.8, 427.6, 99.5, 'date', 'DOB')
g.line(P, 489.2, 581.4, 99.5, 'number', 'DDS #')
qs = [
    ("Are you under a physician's care now?", 126.1, 137.9),
    ('Have you ever been hospitalized or had a major operation?', 151.9, 163.7),
    ('Have you ever had a serious head or neck injury?', 177.7, 189.5),
    ('Are you taking any medications, pills or drugs?', 203.5, 215.3),
    ('Are you on a special diet?', 229.3, 241.1),
    ('Do you have any allergies?', 255.1, 266.9),
]
for q, by, ly in qs:
    g.box(P, 343.9, by, 10.3, 10.3, 'check', 'Yes', context=q, near=(358, by + 9))
    g.box(P, 393.5, by, 10.3, 10.3, 'check', 'No', context=q, near=(408, by + 9))
    g.line(P, 436.6, 581.4, ly, 'text', q, near=(36, ly - 2))
g.line(P, 179.3, 581.4, 292.7, 'text', 'Other, if yes, please explain')
SEC = 'Do you have or have you had any of the following?'
cols = [
    ['AIDS/HIV Positive', "Alzheimer's", 'Autism', 'Angina', 'Arthritis', 'Artificial Joint', 'Asthma', 'Blood Disease',
     'Breathing Problem', 'Bruise Easily', 'Cancer', 'Chemotherapy', 'Chest Pain', 'Cold Sores'],
    ['Cerebral Palsy', 'Diabetes', 'Down Syndrome', 'Emphysema', 'Seizures/Epilepsy', 'Fainting Spells', 'Frequent Cough',
     'Intellectual Disability', 'Herpes', 'Glaucoma', 'Hay Fever', 'Heart Disease', 'Heart Murmur', 'Radiation Treatment'],
    ['Hemophilia', 'Hepatitis A', 'Hepatitis B', 'High B.P.', 'Rash/Hives', 'Hypoglycemia', 'Kidney Disease', 'Leukemia',
     'Liver Disease', 'Lung Disease', 'Mitral Valve Prolapse', 'Pain in Jaw', 'Psychiatric Care', 'Weight Loss'],
    ['Renal Dialysis', 'Rheumatic Fever', 'Rheumatism', 'Shingles', 'Sickle Cell', 'Sinus Trouble', 'Spina Bifida',
     'Stomach Disease', 'Stroke', 'Swelling of Limbs', 'Thyroid Disease', 'Tumors', 'Ulcers', 'Yellow Jaundice'],
]
rowy = [333.2, 354.5, 375.7, 396.8, 418.1, 439.3, 460.4, 481.7, 502.9, 524.0, 545.3, 566.5, 587.6, 608.9]
colx = [(109.1, 138.7), (246.7, 276.4), (384.5, 414.1), (522.1, 551.8)]
for ri, y in enumerate(rowy):
    for ci, (xy, xn) in enumerate(colx):
        cond = cols[ci][ri]
        g.find(P, cond, near=(xy - 60, y + 6))  # the row label must exist
        g.box(P, xy, y, 7.0, 7.0, 'check', 'Yes', context=cond, section=SEC, near=(xy + 8, y + 6.4))
        g.box(P, xn, y, 7.0, 7.0, 'check', 'No', context=cond, section=SEC, near=(xn + 8, y + 6.4))
Q2 = 'Have you every had any serious illness not listed above?'
g.box(P, 266.2, 635.5, 7.0, 7.0, 'check', 'Yes', context=Q2, near=(275, 641.9))
g.box(P, 295.9, 635.5, 7.0, 7.0, 'check', 'No', context=Q2, near=(305, 641.9))
g.line(P, 405.0, 581.4, 644.0, 'multiline', 'if Yes, please explain', context=Q2)
g.line(P, 29.9, 581.4, 665.3, 'multiline', 'if Yes, please explain', context=Q2, near=(400, 641.9))
g.line(P, 90.0, 581.4, 696.8, 'multiline', 'Comments')
g.line(P, 29.9, 581.4, 718.0, 'multiline', 'Comments', near=(40, 694.6))
g.line(P, 188.3, 450.0, 760.0, 'signature', 'Signature of Parent or Guardian')
g.line(P, 489.8, 581.4, 760.0, 'date', 'Date')
g.write()
g.uncovered()
