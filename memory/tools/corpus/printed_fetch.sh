#!/usr/bin/env bash
# printed_fetch.sh <slug> <url> : downloads url into raw/<slug>/form.pdf (dir must not exist yet).
# Checks %PDF magic and < 15 MB; prints pdfinfo summary; deletes the dir on failure. (printed-family agent)
set -u
ROOT=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/raw
slug="$1"; url="$2"
if ! [[ "$slug" =~ ^pr-[a-z0-9][a-z0-9-]*$ ]]; then echo "FAIL $slug bad-slug"; exit 2; fi
if ! [[ "$url" =~ ^https?:// ]]; then echo "FAIL $slug bad-url"; exit 2; fi
dir="$ROOT/$slug"
if ! mkdir "$dir" 2>/dev/null; then echo "FAIL $slug dir-exists"; exit 3; fi
out="$dir/form.pdf"
code=$(curl -sS -L --proto '=http,https' --max-redirs 5 --max-time 90 --max-filesize 15728640 \
  -A 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' \
  -H 'Accept: application/pdf,*/*' -o "$out" -w '%{http_code} %{content_type}' -- "$url" 2>&1)
rc=$?
fail() { rm -f -- "$out"; rmdir -- "$dir" 2>/dev/null; echo "FAIL $slug $1 :: $code :: $url"; exit 1; }
[ $rc -eq 0 ] || fail "curl-rc=$rc"
[ -s "$out" ] || fail "empty"
[ "$(head -c 5 -- "$out")" = "%PDF-" ] || fail "not-pdf($(head -c 16 -- "$out" | tr -c '[:print:]' '.'))"
size=$(stat -c %s -- "$out")
[ "$size" -lt 15728640 ] || fail "too-big=$size"
info=$(pdfinfo -- "$out" 2>/dev/null | grep -E '^(Pages|Form|Page size|Producer|Creator):' | sed 's/  */ /g' | tr '\n' '|')
echo "OK $slug size=$size $info"
