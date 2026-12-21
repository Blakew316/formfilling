#!/bin/bash
# Downloads one public blank form into its own new, empty directory: raw/<slug>/form.pdf.
# usage: fetch.sh <slug> <url> [browser]
# The directory must not exist yet. Anything that is not a PDF (no leading %PDF) or is 15 MB or more is deleted.
set -u
ROOT=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad/corpus/raw
slug="$1"; url="$2"; ua="${3:-}"
if ! [[ "$slug" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then echo "FAIL $slug bad-slug"; exit 2; fi
if ! [[ "$url" =~ ^https?:// ]]; then echo "FAIL $slug bad-url"; exit 2; fi
dir="$ROOT/$slug"
if ! mkdir "$dir" 2>/dev/null; then echo "FAIL $slug dir-exists"; exit 3; fi
out="$dir/form.pdf"
args=(-sS -L --http1.1 --proto '=https,http' --max-redirs 5 --max-filesize 15728640 --max-time 120 -o "$out" -w '%{http_code} %{size_download} %{url_effective}')
if [ -n "$ua" ]; then
  args+=(-A 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15' -H 'Accept: application/pdf,*/*')
fi
res=$(curl "${args[@]}" -- "$url" 2>&1); rc=$?
fail() { rm -f -- "$out"; rmdir -- "$dir" 2>/dev/null; echo "FAIL $slug $1 :: $res"; exit 1; }
[ $rc -eq 0 ] || fail "curl-rc=$rc"
[ -f "$out" ] || fail "no-file"
size=$(stat -c %s -- "$out")
[ "$size" -lt 15728640 ] || fail "too-big=$size"
head=$(head -c 4 -- "$out")
[ "$head" = "%PDF" ] || fail "not-pdf($(head -c 16 -- "$out" | tr -c '[:print:]' '.'))"
echo "OK $slug $size :: $res"
