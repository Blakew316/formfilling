#!/bin/bash
# usage: sync_census.sh <outdir-name>  — copies the main clone's changed src/tests files into the gate worktree, then writes the census there.
set -e
OLD=${OLD:-/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad}
# DST: a second checkout with node_modules and memory/tools/local copied into tests/local (the gate worktree).
SRC=/home/user/formfilling; DST=${DST:-/home/user/wt/new}
BASE=$(git -C $DST rev-parse HEAD)
(git -C $SRC diff --name-only $BASE -- src tests; git -C $SRC ls-files --others --exclude-standard -- src tests) | sort -u | while read f; do
  if [ -f "$SRC/$f" ]; then mkdir -p "$DST/$(dirname $f)"; cp "$SRC/$f" "$DST/$f"; echo "copied $f"; fi
done
cd $DST
PDFS=$(ls $OLD/census-in/*.pdf | tr '\n' ':') OUT=$OLD/$1 npx vitest run tests/local/detect_json.test.ts
