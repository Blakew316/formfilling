# ca-dwc1: bilingual (English/Spanish) underscore-line form; widgets only on page 4. Every widget sits on an
# underscore run or a box glyph. The 'box' visuals came from the section frame's right edge: they are plain
# underscore lines. Captions take the English label; the Spanish-only blanks (15, 17) keep their Spanish words.
EMP = 'Employee—complete this section and see note above'
ER = 'Employer—complete this section and see note below'
SECTIONS = {4: [(0, None), (320, EMP), (505, ER), (700, None)]}
CAP = {
    0: ('Name', None),
    1: ("Today's Date", None),
    2: ('Home Address', None),
    3: ('City', None),
    4: ('State', None),
    5: ('Zip', None),
    6: ('Time of Injury', 'a.m.'),
    7: ('Time of Injury', 'p.m.'),
    8: ('Date of Injury', None),
    9: ('Address and description of where injury happened', None),
    10: ('Address and description of where injury happened', None),
    11: ('Describe injury and part of body affected', None),
    12: ('Describe injury and part of body affected', None),
    13: ('Social Security Number', None),
    14: ('Check if you agree to receive notices about your claim by email only', None),
    15: ('Marque si usted acepta recibir notificaciones sobre su reclamo solo por correo electrónico', None),
    16: ("Employee's e-mail", None),
    17: ('Correo electrónico del empleado', None),
    18: ('Signature of employee', None),
    19: ('Name of employer', None),
    20: ('Address', None),
    21: ('Date employer first knew of injury', None),
    22: ('Date claim form was provided to employee', None),
    23: ('Date employer received claim form', None),
    24: ('Name and address of insurance carrier or adjusting agency', None),
    25: ('Insurance Policy Number', None),
    26: ('Signature of employer representative', None),
    27: ('Title', None),
    28: ('Telephone', None),
    29: ('Temporary Receipt', None),
    30: ('Claims Administrator', None),
    31: ('Employee copy', None),
    32: ('Employer copy', None),
}
VISUAL = {i: 'line' for i in (1, 2, 5, 9, 10, 12, 19, 21, 22, 24, 25, 26, 28)}
NOTE = {
    10: 'second line of item 5 (the answer is split over two widgets, 9 and 10)',
    12: 'second line of item 6 (split over 11 and 12)',
    15: 'the Spanish copy of the e-mail-notices tick box: a second printed box, not a duplicate',
    17: 'the Spanish e-mail line: a second printed line for the same answer as 16',
}
