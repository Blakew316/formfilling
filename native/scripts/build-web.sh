#!/bin/bash
# Builds the web app (repo root) and copies dist/ into native/Web, which the app bundles and serves to its web view.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
native="$(cd "$here/.." && pwd)"
repo="$(cd "$native/.." && pwd)"

cd "$repo"
npm ci
npm run build

if [ ! -f dist/index.html ]; then
  echo "error: dist/index.html missing after npm run build" >&2
  exit 1
fi

rm -rf "$native/Web"
mkdir -p "$native/Web"
cp -R dist/. "$native/Web/"

# The app's web view (WebKit on iOS/macOS 26) always has WebAssembly SIMD, so src/pdf/ocr.ts always loads the
# SIMD core: the fallback core is dead weight in the app (~2.8 MB). The website keeps both.
[ -f "$native/Web/ocr/tesseract-core-simd-lstm.wasm" ] || { echo "error: SIMD OCR core missing from the bundle" >&2; exit 1; }
rm -f "$native/Web/ocr/tesseract-core-lstm.js" "$native/Web/ocr/tesseract-core-lstm.wasm"
echo "Web bundle: $native/Web ($(du -sh "$native/Web" | cut -f1))"
