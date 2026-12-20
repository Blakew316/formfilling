import sys
sys.path.insert(0, '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/tools/gtaf7')
from gtlib import GT

g = GT('pr-inv-rutgers')
P = 1
cols = {'item': (72.5, 228.5), 'in': (228.5, 384.5), 'out': (384.5, 540.5)}
rows = [142.5, 169.5, 196.5, 224.5, 251.5, 278.5, 306.5, 333.5, 360.5, 388.5, 415.5, 442.5, 470.5, 497.5]
labels = ['Ceiling/walls', 'Ext. Windows/Doors', 'Floors/Tiles', 'Interior Windows/Doors', 'Electric/Heat',
          'Water Pressure', 'Hot Water', 'Leaks/Drains/Sink', 'Toilet/Shower', 'Bugs', 'Light Fixtures',
          'Bathroom Conditions', 'Exterior Door Secure']
hin = g.cap(P, 'MOVE-IN CONDITION', y=134.2)
hout = g.cap(P, 'MOVE-OUT CONDITION', y=134.2)
for i, lab in enumerate(labels):
    y1, y2 = rows[i], rows[i + 1]
    g.box(P, 'text', 'MOVE-IN CONDITION', cols['in'][0], y1, cols['in'][1], y2, hin, context=lab)
    g.box(P, 'text', 'MOVE-OUT CONDITION', cols['out'][0], y1, cols['out'][1], y2, hout, context=lab)

orows = [522.5, 549.5, 577.5, 604.5, 631.5, 659.5]
hitem = g.cap(P, 'OTHER ITEMS', y=514.7)
hin2 = g.cap(P, 'MOVE-IN CONDITION', y=514.7)
hout2 = g.cap(P, 'MOVE-OUT CONDITION', y=514.7)
for i in range(5):
    y1, y2 = orows[i], orows[i + 1]
    g.box(P, 'text', 'OTHER ITEMS', cols['item'][0], y1, cols['item'][1], y2, hitem)
    g.box(P, 'text', 'MOVE-IN CONDITION', cols['in'][0], y1, cols['in'][1], y2, hin2, context='OTHER ITEMS')
    g.box(P, 'text', 'MOVE-OUT CONDITION', cols['out'][0], y1, cols['out'][1], y2, hout2, context='OTHER ITEMS')
g.write()
