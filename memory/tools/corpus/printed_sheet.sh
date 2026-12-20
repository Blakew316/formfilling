#!/usr/bin/env bash
# printed_sheet.sh <slug> [tile] : low-res contact sheet of raw/<slug>/form.pdf into cand/sheet-<slug>.png (printed-family agent)
SP=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad
s="$1"; tile="${2:-x1}"; d=$SP/corpus/cand/prev/$s; rm -rf "$d"; mkdir -p "$d"
pdftoppm -r ${RES:-50} -png "$SP/corpus/raw/$s/form.pdf" "$d/p"
montage "$d"/p-*.png -tile "$tile" -geometry +4+4 -background '#888' "$SP/corpus/cand/sheet-$s.png"
