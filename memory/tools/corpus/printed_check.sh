#!/usr/bin/env bash
# printed_check.sh <slug>... : runs tests/local/corpus_check.test.ts on raw/<slug>/form.pdf and prints a summary. (printed-family agent)
SP=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad
pdfs=""; for s in "$@"; do pdfs="$pdfs$SP/corpus/raw/$s/form.pdf:"; done
cd /home/user/wt/corpus && PDFS="$pdfs" OUT=$SP/corpus/cand/check timeout 900 npx vitest run tests/local/corpus_check.test.ts > $SP/corpus/cand/check.log 2>&1 || tail -20 $SP/corpus/cand/check.log
cd $SP/corpus/cand/check && python3 -I - "$@" <<'PY'
import json,sys
for s in sys.argv[1:]:
    try: d=json.load(open(s+'.check.json'))
    except Exception as e: print(s,'NOCHECK',e); continue
    pp=d['perPage']
    print(s,'p',d['pages'],'W',d['widgets'],'raw',d['rawWidgets'],'ann',d['annots'],'scan',d['scanPages'],'F',d['fields'],'chars',[p['chars'] for p in pp],'hl',[p['hLines'] for p in pp],'vl',[p['vLines'] for p in pp],'img',[p['images'] for p in pp],'sz',sorted(set(f"{p['w']}x{p['h']}" for p in pp)))
PY
