#!/bin/bash
# usage: pipeline.sh slug1 slug2 ...  — extract widgets, flatten, dump the flat copy, render it and classify.
set -u
C=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus
T=$C/tools
WT=/home/user/wt/corpus
mkdir -p $C/work/orig $C/work/flat $C/work/render $C/work/cls
slugs=("$@")
origs=""; flats=""; csv=""
for s in "${slugs[@]}"; do origs+="$C/raw/$s/form.pdf:"; csv+="$s,"; done
cd $WT
PDFS="$origs" OUT=$C/work/orig timeout 900 npx vitest run tests/local/corpus_gt.test.ts --silent=false 2>&1 | grep -E "pages=|ERROR"
ROOT=$C SLUGS="$csv" timeout 900 npx vitest run tests/local/corpus_flatten.test.ts --silent=false 2>&1 | grep -E '^[a-z0-9-]+ \{'
for s in "${slugs[@]}"; do [ -f $C/flat/$s.pdf ] && flats+="$C/flat/$s.pdf:"; done
PDFS="$flats" OUT=$C/work/flat timeout 900 npx vitest run tests/local/corpus_gt.test.ts --silent=false 2>&1 | grep -E "pages=|ERROR"
for s in "${slugs[@]}"; do
  [ -f $C/flat/$s.pdf ] || { echo "NOFLAT $s"; continue; }
  rm -rf $C/work/render/$s; mkdir -p $C/work/render/$s
  pdftoppm -r 144 -gray -png $C/flat/$s.pdf $C/work/render/$s/p
  python3 -I $T/classify.py $C $s
done
