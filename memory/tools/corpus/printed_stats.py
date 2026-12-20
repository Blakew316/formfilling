# Summarize page_dump JSON + corpus_check JSON for printed-family slugs (data only; run with python3 -I).
import json, re, sys, os, collections
sp = sys.argv[1]
slugs = sys.argv[2:]
BOX = set('\u2610\u25a1\u2751\u2752\u25a2\u25fb\u25fd\u2b1c\u25cb\u25ef\u274d\u2b55')
for s in slugs:
    pd = json.load(open(os.path.join(sp, 'corpus/pagedump', s + '.json')))
    ck_path = os.path.join(sp, 'corpus/cand/check', s + '.check.json')
    ck = json.load(open(ck_path)) if os.path.exists(ck_path) else {}
    words = und = hl = vl = 0
    glyph = collections.Counter()
    per = []
    for p in pd['pages']:
        pw = 0; pu = 0
        for seg in p['segments']:
            t = seg['text']
            w = len(re.findall(r'[A-Za-z]{2,}', t)); pw += w
            pu += len(re.findall(r'_{3,}', t))
            for ch in t:
                if ch in BOX or 0xF000 <= ord(ch) <= 0xF0FF:
                    glyph['U+%04X' % ord(ch)] += 1
        words += pw; und += pu; hl += len(p['hLines']); vl += len(p['vLines'])
        per.append('%d:%dx%d w%d u%d h%d' % (p['page'], p['width'], p['height'], pw, pu, len(p['hLines'])))
    g = ' '.join('%s=%d' % kv for kv in glyph.most_common(4))
    print('%-22s p%-2d F%-4s words%-5d und%-4d hl%-4d vl%-4d %s' % (s, len(pd['pages']), ck.get('fields', '?'), words, und, hl, vl, g))
