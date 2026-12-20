# ca-mc030: court caption header with label-gap fields (no rules), one big open declaration area, tick boxes.
# Every widget marks a real place. The signature line (SIGNATURE OF DECLARANT) has no widget.
ATT = 'ATTORNEY OR PARTY WITHOUT ATTORNEY (Name, State Bar number, and address)'
SECTIONS = {1: [(0, 'ATTORNEY OR PARTY WITHOUT ATTORNEY'), (150, 'SUPERIOR COURT OF CALIFORNIA, COUNTY OF'),
                (206, None)]}
SECTION = {8: None}
CAP = {
    0: (ATT, None), 1: (ATT, None), 2: (ATT, None), 3: (ATT, None),
    4: ('TELEPHONE NO.', None),
    5: ('FAX NO. (Optional)', None),
    6: ('E-MAIL ADDRESS (Optional)', None),
    7: ('ATTORNEY FOR (Name)', None),
    8: ('SUPERIOR COURT OF CALIFORNIA, COUNTY OF', None),
    9: ('STREET ADDRESS', None),
    10: ('MAILING ADDRESS', None),
    11: ('CITY AND ZIP CODE', None),
    12: ('BRANCH NAME', None),
    13: ('PLAINTIFF/PETITIONER', None),
    14: ('DEFENDANT/RESPONDENT', None),
    15: ('CASE NUMBER', None),
    16: ('DECLARATION', None),
    17: ('Date', None),
    18: ('TYPE OR PRINT NAME', None),
    19: ('Attorney for', None),
    20: ('Plaintiff', None),
    21: ('Petitioner', None),
    22: ('Defendant', None),
    23: ('Respondent', None),
    24: ('Other (Specify)', None),
    25: ('Other (Specify)', None),
}
VISUAL = {
    14: 'line',  # the cell's bottom rule under the label gap, like 7 and 12; no box around it
    16: 'none',  # the open declaration area: no rule at its bottom (the classifier caught a line 70pt lower)
}
NOTE = {
    0: 'address cell split into four stacked line widgets (0-3); the first overlaps the caption row',
    25: "rect sits one row below 'Other (Specify):', on the page's footer rule",
}
