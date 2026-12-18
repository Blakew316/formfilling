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
echo "Web bundle: $native/Web ($(du -sh "$native/Web" | cut -f1))"
