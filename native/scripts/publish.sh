#!/usr/bin/env bash
# Publishes native/out/install (the iPhone and Mac builds and their install page) to the install site,
# https://suitup-app.netlify.app, with the Netlify CLI. Run after build.sh.
#
# A NETLIFY_AUTH_TOKEN left in the shell is ignored, so the CLI uses its saved sign-in. If Netlify rejects that
# sign-in, the browser signs in afresh once and the upload is tried again. If it still fails, Finder shows the
# folder and the browser opens the site's Deploys page: dropping the folder there publishes it.
set -uo pipefail

dir="$(cd "$(dirname "$0")/.." && pwd)/out/install"
site="2c508025-ed74-4994-9e05-fd6eefcc1377"
deploys="https://app.netlify.com/projects/suitup-app/deploys"

if [ ! -f "$dir/manifest.plist" ]; then
  echo "Nothing to publish: build first (native/scripts/build.sh https://suitup-app.netlify.app)." >&2
  exit 1
fi

netlify() { env -u NETLIFY_AUTH_TOKEN npx -y netlify-cli@latest "$@"; }
upload() { netlify deploy --prod --dir "$dir" --site "$site" --message "Build $(sed -n 's/.*"build" *: *"\([^"]*\)".*/\1/p' "$dir/version.json" 2>/dev/null)"; }

if upload; then
  echo "Published: https://suitup-app.netlify.app"
  exit 0
fi

echo "Netlify did not take the upload. Signing in again in the browser..."
if netlify login --new && upload; then
  echo "Published: https://suitup-app.netlify.app"
  exit 0
fi

echo "Upload failed. Drop the install folder (shown in Finder) on the Deploys page that opens."
open -R "$dir"
open "$deploys"
exit 1
