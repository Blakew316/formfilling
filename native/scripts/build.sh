#!/bin/bash
# Builds Suit Up for iPhone/iPad (Ad Hoc, installed over the air) and Mac (Developer ID), and writes
# native/out/install/: "Suit Up.ipa", manifest.plist, icons, Suit-Up-mac.zip and index.html.
#
#   native/scripts/build.sh https://example.com/suitup
#
# BASE_URL is the https address where the contents of native/out/install/ will be hosted.
# Nothing is uploaded; nothing outside this repo is changed (no keychain or certificate edits).
set -euo pipefail

fail() { echo "error: $*" >&2; exit 1; }

[ $# -eq 1 ] || { echo "usage: $0 BASE_URL" >&2; exit 64; }
base="${1%/}"
case "$base" in
  https://*) ;;
  *) fail "BASE_URL must start with https:// (iOS installs only over HTTPS)" ;;
esac
case "$base" in
  *[\&\<\>\"\'\ \|\$\`\\]*) fail "BASE_URL must not contain spaces or & < > \" ' | \$ \` \\" ;;
esac

here="$(cd "$(dirname "$0")" && pwd)"
native="$(cd "$here/.." && pwd)"
team="D8D94SXAG6"
# The website: the app updates its page from web.json there (SuitUp/Platform/WebUpdate.swift).
web_site="https://formfill-hxd0.netlify.app"
app="Suit Up"
out="$native/out"
build="$out/build"
install="$out/install"
build_number="$(date -u +%y%m%d.%H%M)"
stamp="$(date -u '+%Y-%m-%d %H:%M UTC')"

command -v xcodegen >/dev/null || fail "xcodegen not found (brew install xcodegen)"

# An App Store Connect API key lets automatic signing create and renew profiles without reading the
# Xcode account from the keychain, which command-line builds often can't ("No Accounts"). The same key
# notarizes the Mac app. Without it, Xcode's signed-in account is used.
keydir="$HOME/Library/Application Support/Woodruff Family/AppStoreConnect"
key=""
for candidate in "$keydir"/AuthKey_*.p8; do
  if [ -f "$candidate" ]; then key="$candidate"; break; fi
done
auth=()
key_id=""
issuer=""
if [ -n "$key" ] && [ -f "$keydir/issuer.txt" ]; then
  key_id="$(basename "$key" .p8)"
  key_id="${key_id#AuthKey_}"
  issuer="$(tr -d '[:space:]' < "$keydir/issuer.txt")"
  auth=(-authenticationKeyPath "$key" -authenticationKeyID "$key_id" -authenticationKeyIssuerID "$issuer")
fi
command -v xcodebuild >/dev/null || fail "xcodebuild not found"

rm -rf "$build" "$install"
mkdir -p "$build" "$install"

echo "== Web bundle"
"$here/build-web.sh"

echo "== Xcode project"
# SUITUP_SPEC=project-widget.yml builds the app with its Home Screen widget.
(cd "$native" && xcodegen generate --spec "${SUITUP_SPEC:-project.yml}")

# archive DESTINATION ARCHIVE_PATH ICLOUD(YES|NO) [ENTITLEMENTS]
# Returns non-zero instead of exiting, so a caller can retry. ICLOUD lands in Info.plist (SuitUpICloud) so
# Settings can say "This build has no iCloud access." rather than asking the user to sign in.
archive_key="yes"  # "no": sign the archive with profiles Xcode already saved on this Mac, without the API key
archive() {
  echo "== Archive $1 (iCloud $3, key $archive_key)"
  local extra=() keyargs=()
  if [ $# -ge 4 ]; then extra=(CODE_SIGN_ENTITLEMENTS="$4"); fi
  if [ "$archive_key" = "yes" ]; then keyargs=(${auth[@]+"${auth[@]}"}); fi
  rm -rf "$2"
  xcodebuild -project "$native/SuitUp.xcodeproj" -scheme SuitUp -configuration Release \
    -destination "$1" -archivePath "$2" -allowProvisioningUpdates ${keyargs[@]+"${keyargs[@]}"} -quiet \
    CURRENT_PROJECT_VERSION="$build_number" SUITUP_UPDATE_URL="$base/version.json" SUITUP_ICLOUD="$3" \
    SUITUP_WEB_URL="$web_site/web.json" \
    ${extra[@]+"${extra[@]}"} archive || return 1
  [ -d "$2" ] || return 1
}
# iCloud sync, iPhone/iPad: the App ID needs the iCloud capability and the iCloud.com.blakew316.suitup
# container. The App Store Connect key gets a 401 adding them; Xcode's signed-in account can, so the archive
# retries without the key, then without iCloud.
if ! archive "generic/platform=iOS" "$build/SuitUp-iOS.xcarchive" YES; then
  archive_key="no"
  if ! archive "generic/platform=iOS" "$build/SuitUp-iOS.xcarchive" YES; then
    archive_key="yes"
    echo "warning: the iOS archive with iCloud failed; building without iCloud sync (see native/README.md)." >&2
    archive "generic/platform=iOS" "$build/SuitUp-iOS.xcarchive" NO "" || fail "iOS archive failed"
  fi
  archive_key="yes"
fi
echo "== Export iPhone (Ad Hoc)"
cat > "$build/ExportOptions-iOS.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>release-testing</string>
	<key>teamID</key>
	<string>$team</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>thinning</key>
	<string>&lt;none&gt;</string>
	<key>manifest</key>
	<dict>
		<key>appURL</key>
		<string>$base/Suit%20Up.ipa</string>
		<key>displayImageURL</key>
		<string>$base/icon-57.png</string>
		<key>fullSizeImageURL</key>
		<string>$base/icon-512.png</string>
	</dict>
</dict>
</plist>
PLIST
xcodebuild -exportArchive -archivePath "$build/SuitUp-iOS.xcarchive" \
  -exportOptionsPlist "$build/ExportOptions-iOS.plist" -exportPath "$build/ios" -allowProvisioningUpdates ${auth[@]+"${auth[@]}"}
ipa="$(find "$build/ios" -maxdepth 1 -name '*.ipa' | head -n 1)"
[ -n "$ipa" ] || fail "iOS export did not produce an .ipa"
[ -f "$build/ios/manifest.plist" ] || fail "iOS export did not produce manifest.plist"

cat > "$build/ExportOptions-macOS.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>developer-id</string>
	<key>teamID</key>
	<string>$team</string>
	<key>signingStyle</key>
	<string>automatic</string>
</dict>
</plist>
PLIST
# export_mac KEY(yes|no): Developer ID export of the macOS archive into $build/mac.
export_mac() {
  echo "== Export Mac (Developer ID, key $1)"
  local keyargs=()
  if [ "$1" = "yes" ]; then keyargs=(${auth[@]+"${auth[@]}"}); fi
  rm -rf "$build/mac"
  xcodebuild -exportArchive -archivePath "$build/SuitUp-macOS.xcarchive" \
    -exportOptionsPlist "$build/ExportOptions-macOS.plist" -exportPath "$build/mac" \
    -allowProvisioningUpdates ${keyargs[@]+"${keyargs[@]}"}
}
# iCloud sync, Mac: outside the App Store the iCloud entitlement needs Developer ID signing. The App Store
# Connect key isn't allowed cloud-managed Developer ID signing; Xcode's signed-in account is, so the Mac is
# archived and exported without the key first. If that fails, the Mac build leaves iCloud out.
developer_id="no"
mac_icloud="NO"
archive_key="no"
if archive "generic/platform=macOS" "$build/SuitUp-macOS.xcarchive" YES "$native/Config/SuitUp-macOS-iCloud.entitlements"; then
  if export_mac no || export_mac yes; then developer_id="yes"; mac_icloud="YES"; fi
fi
archive_key="yes"
if [ "$mac_icloud" = "NO" ]; then
  echo "warning: no Developer ID signing with iCloud; the Mac build has no iCloud sync." >&2
  archive "generic/platform=macOS" "$build/SuitUp-macOS.xcarchive" NO "$native/Config/SuitUp-macOS.entitlements" \
    || fail "macOS archive failed"
  if export_mac no || export_mac yes; then
    developer_id="yes"
  else
    # No Developer ID certificate: ship the archive's app, signed Apple Development with sandbox-only
    # entitlements and no profile, so it runs on any Mac after Open Anyway.
    echo "warning: Developer ID export failed; using the Apple Development build from the archive." >&2
    rm -rf "$build/mac"
    mkdir -p "$build/mac"
    ditto "$build/SuitUp-macOS.xcarchive/Products/Applications/$app.app" "$build/mac/$app.app"
  fi
fi
mac_app="$(find "$build/mac" -maxdepth 1 -name '*.app' | head -n 1)"
[ -n "$mac_app" ] || fail "Mac export did not produce an .app"
codesign --verify --deep --strict "$mac_app" || fail "Mac app signature does not verify"

notarized="no"
if [ -n "$key_id" ] && [ "$developer_id" = "yes" ]; then
  echo "== Notarize"
  ditto -c -k --sequesterRsrc --keepParent "$mac_app" "$build/notarize.zip"
  if ! xcrun notarytool submit "$build/notarize.zip" --key "$key" --key-id "$key_id" --issuer "$issuer" \
      --wait --output-format json > "$build/notary.json"; then
    cat "$build/notary.json" >&2 || true
    fail "notarytool submit failed"
  fi
  status="$(plutil -extract status raw -o - "$build/notary.json")"
  if [ "$status" != "Accepted" ]; then
    submission="$(plutil -extract id raw -o - "$build/notary.json" || true)"
    [ -n "$submission" ] && xcrun notarytool log "$submission" --key "$key" --key-id "$key_id" --issuer "$issuer" >&2 || true
    fail "notarization status: $status"
  fi
  xcrun stapler staple "$mac_app"
  xcrun stapler validate "$mac_app"
  notarized="yes"
else
  if [ -z "$key_id" ]; then
    echo "warning: no App Store Connect key in \"$keydir\" (AuthKey_<KEYID>.p8 + issuer.txt)." >&2
  fi
  echo "warning: the Mac app is signed but not notarized; macOS will ask to allow it in Privacy & Security." >&2
fi

# Self-test: the app runs src/native/selfTest.ts in its own web view, prints one "SUITUP-SELFTEST PASS|FAIL"
# line and exits (native/SuitUp/App/SelfTest.swift). It uses a non-persistent data store, its own port and no
# iCloud, so it never touches saved documents. Nothing ships unless it passes in the iPhone Simulator and in
# the Mac app being shipped. SUITUP_SKIP_SELFTEST=1 skips it.
# run_capped SECONDS LOG COMMAND...: runs COMMAND with its output in LOG; stops it after SECONDS.
run_capped() {
  local limit="$1" log="$2" waited=0 pid
  shift 2
  "$@" > "$log" 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$waited" -ge "$limit" ]; then
      kill "$pid" 2>/dev/null || true
      echo "SUITUP-SELFTEST FAIL timed out after ${limit}s" >> "$log"
      break
    fi
    sleep 1
    waited=$((waited + 1))
  done
  wait "$pid" 2>/dev/null || true
}
# free_port: prints a loopback port nothing holds right now. Each run gets its own, because Simulator apps share
# the Mac's loopback: the Simulator run's port can still be in use when the Mac run starts.
free_port() {
  python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()'
}
# selftest_check NAME LOG: fails the build unless LOG's last self-test line is a pass.
selftest_check() {
  local result
  result="$(grep -E '^SUITUP-SELFTEST ' "$2" | tail -n 1 || true)"
  case "$result" in
    "SUITUP-SELFTEST PASS"*) echo "$1: ${result#SUITUP-SELFTEST }" ;;
    *)
      tail -n 40 "$2" >&2 || true
      fail "$1 self-test failed: ${result:-no result}"
      ;;
  esac
}
if [ "${SUITUP_SKIP_SELFTEST:-}" != "1" ]; then
  echo "== Self-test, iPhone Simulator"
  xcodebuild -project "$native/SuitUp.xcodeproj" -scheme SuitUp -configuration Release \
    -destination "generic/platform=iOS Simulator" -derivedDataPath "$build/sim" -quiet \
    CODE_SIGNING_ALLOWED=NO SUITUP_ICLOUD=NO CURRENT_PROJECT_VERSION="$build_number" \
    SUITUP_UPDATE_URL="$base/version.json" build || fail "Simulator build failed"
  sim_app="$(find "$build/sim/Build/Products" -maxdepth 2 -path "*iphonesimulator*" -name "$app.app" | head -n 1)"
  [ -n "$sim_app" ] || fail "Simulator build did not produce an .app"
  # A simulator of its own ("Suit Up Self-Test", made once on the newest iOS runtime), so a run never installs over
  # or deletes a copy of the app in a simulator in use. Prints "RUNTIME DEVICE_TYPE UDID" (UDID "-": not made yet).
  sim="$(xcrun simctl list devices -j | python3 -c '
import json, re, sys
runtimes = json.load(sys.stdin)["devices"]
plain = re.compile(r"\.iOS-\d+(-\d+)*$")  # skips device-specific runtimes such as iOS-27-2-iPhone19-4
def version(key):
    return [int(n) for n in key.rsplit(".", 1)[-1].split("-")[1:]]
for key in sorted((k for k in runtimes if plain.search(k)), key=version, reverse=True):
    devices = runtimes[key]
    mine = [d for d in devices if d["name"] == "Suit Up Self-Test" and d.get("isAvailable")]
    phones = [d for d in devices if d.get("isAvailable") and d["name"].startswith("iPhone") and d.get("deviceTypeIdentifier")]
    if mine:
        print(key, mine[0].get("deviceTypeIdentifier", "-"), mine[0]["udid"])
        break
    if phones:
        print(key, phones[0]["deviceTypeIdentifier"], "-")
        break
')"
  [ -n "$sim" ] || fail "no iOS simulator runtime with an iPhone (Xcode > Settings > Components)"
  read -r sim_runtime sim_type udid <<< "$sim"
  if [ "$udid" = "-" ]; then udid="$(xcrun simctl create "Suit Up Self-Test" "$sim_type" "$sim_runtime")"; fi
  xcrun simctl boot "$udid" 2>/dev/null || true
  xcrun simctl bootstatus "$udid" -b > /dev/null
  xcrun simctl install "$udid" "$sim_app"
  run_capped 300 "$build/selftest-ios.log" \
    xcrun simctl launch --console-pty --terminate-running-process "$udid" com.blakew316.suitup -SuitUpSelfTest YES \
    -SuitUpSelfTestPort "$(free_port)"
  xcrun simctl shutdown "$udid" || true
  selftest_check "iPhone Simulator" "$build/selftest-ios.log"

  # A locked screen stops the Mac app's web view, so its self-test can never report (it also keeps Xcode from
  # reading the signed-in account, hence no Developer ID). The same web bundle has just passed in the iPhone
  # Simulator, so a locked screen skips the Mac self-test with a warning instead of failing the build.
  session="$(ioreg -n Root -d1 2>/dev/null || true)"
  case "$session" in
    *'"CGSSessionScreenIsLocked"=Yes'*)
      echo "warning: the screen is locked; Mac self-test skipped. Unlock the Mac and run again to include it." >&2
      ;;
    *)
      echo "== Self-test, Mac"
      run_capped 300 "$build/selftest-mac.log" "$mac_app/Contents/MacOS/$app" -SuitUpSelfTest YES \
        -SuitUpSelfTestPort "$(free_port)"
      selftest_check "Mac" "$build/selftest-mac.log"
      ;;
  esac

  # Screenshots for review: Documents with a sample in the library, dark and light, in out/build/shots/ (never in
  # out/install/, which is published). The app runs with -SuitUpShowcase YES (App/SelfTest.swift), which adds the
  # sample to an empty library and prints SUITUP-SHOWCASE READY; -appearance system lets simctl switch the theme.
  # Non-fatal: a failure prints a warning. SUITUP_SKIP_SHOTS=1 skips it.
  # shoot UDID NAME: writes shots/NAME-dark.png and shots/NAME-light.png, or returns non-zero.
  shoot() {
    local udid="$1" name="$2" log="$build/showcase-$2.log" pid waited=0
    xcrun simctl boot "$udid" 2>/dev/null || true
    xcrun simctl bootstatus "$udid" -b > /dev/null || return 1
    # A fresh install, so the library holds only the sample.
    xcrun simctl uninstall "$udid" com.blakew316.suitup 2>/dev/null || true
    xcrun simctl install "$udid" "$sim_app" || return 1
    xcrun simctl ui "$udid" appearance dark || return 1
    xcrun simctl launch --console-pty --terminate-running-process "$udid" com.blakew316.suitup \
      -SuitUpShowcase YES -appearance system > "$log" 2>&1 &
    pid=$!
    until grep -q '^SUITUP-SHOWCASE READY' "$log" 2>/dev/null; do
      if grep -q '^SUITUP-SHOWCASE FAIL' "$log" 2>/dev/null || [ "$waited" -ge 120 ] || ! kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
        xcrun simctl shutdown "$udid" 2>/dev/null || true
        return 1
      fi
      sleep 1
      waited=$((waited + 1))
    done
    local ok=0
    xcrun simctl io "$udid" screenshot "$shots/$name-dark.png" > /dev/null 2>&1 || ok=1
    xcrun simctl ui "$udid" appearance light || ok=1
    sleep 3
    xcrun simctl io "$udid" screenshot "$shots/$name-light.png" > /dev/null 2>&1 || ok=1
    xcrun simctl terminate "$udid" com.blakew316.suitup 2>/dev/null || true
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    xcrun simctl shutdown "$udid" 2>/dev/null || true
    return "$ok"
  }
  if [ "${SUITUP_SKIP_SHOTS:-}" != "1" ]; then
    echo "== Screenshots"
    shots="$build/shots"
    mkdir -p "$shots"
    shoot "$udid" iphone || echo "warning: iPhone screenshots failed (see $build/showcase-iphone.log)." >&2
    # A 375-point iPhone SE of its own ("Suit Up Self-Test SE"), if the runtime has one. Prints its UDID, or
    # "new DEVICE_TYPE" when it is not made yet, or nothing.
    se="$(python3 -c '
import json, subprocess, sys
def simctl(kind):
    return json.loads(subprocess.check_output(["xcrun", "simctl", "list", kind, "-j"]))
runtime = sys.argv[1]
mine = [d for d in simctl("devices")["devices"].get(runtime, []) if d["name"] == "Suit Up Self-Test SE" and d.get("isAvailable")]
if mine:
    print(mine[0]["udid"])
else:
    for r in simctl("runtimes")["runtimes"]:
        if r.get("identifier") == runtime:
            types = sorted(t["identifier"] for t in r.get("supportedDeviceTypes", []) if "iPhone-SE" in t["identifier"])
            if types:
                print("new", types[-1])
' "$sim_runtime" 2>/dev/null || true)"
    case "$se" in
      new\ *) se="$(xcrun simctl create "Suit Up Self-Test SE" "${se#new }" "$sim_runtime" 2>/dev/null || true)" ;;
    esac
    if [ -n "$se" ]; then
      shoot "$se" iphone-se || echo "warning: iPhone SE screenshots failed (see $build/showcase-iphone-se.log)." >&2
    else
      echo "warning: no iPhone SE simulator for $sim_runtime; screenshots are from the default iPhone only." >&2
    fi
    ls "$shots"/*.png 2>/dev/null || true
  fi
fi

echo "== Install page"
# manifest.plist points at "Suit Up.ipa" (appURL above), whatever name the export used.
cp "$ipa" "$install/$app.ipa"
cp "$build/ios/manifest.plist" "$install/manifest.plist"
ditto -c -k --sequesterRsrc --keepParent "$mac_app" "$install/Suit-Up-mac.zip"
icon="$native/SuitUp/Assets.xcassets/AppIcon.appiconset/ios-1024.png"
sips -z 57 57 "$icon" --out "$install/icon-57.png" >/dev/null
sips -z 512 512 "$icon" --out "$install/icon-512.png" >/dev/null
sips -z 180 180 "$icon" --out "$install/apple-touch-icon.png" >/dev/null
cp "$native/SuitUp/Fonts/Rajdhani-Bold.ttf" "$install/Rajdhani-Bold.ttf"
# The installed app reads this to offer an update (UpdateCheck.swift); SUITUP_UPDATE_URL above points at it.
printf '{"build":"%s","ios":"itms-services://?action=download-manifest&url=%s/manifest.plist","mac":"%s/Suit-Up-mac.zip"}\n' \
  "$build_number" "$base" "$base" > "$install/version.json"
# Netlify: serve the folder as is, never cache the manifest, the page or version.json (all name the current build).
printf '[build]\n  publish = "."\n  command = ""\n' > "$install/netlify.toml"
printf '/manifest.plist\n  Content-Type: application/xml\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n/\n  Cache-Control: no-cache\n/version.json\n  Content-Type: application/json\n  Cache-Control: no-cache\n/*.ipa\n  Content-Type: application/octet-stream\n' > "$install/_headers"

mac_note=""
if [ "$notarized" = "no" ]; then
  mac_note='<p class="note">Mac: the first open is blocked. System Settings &rsaquo; Privacy &amp; Security &rsaquo; Open Anyway.</p>'
fi

cat > "$install/index.html" <<HTML
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Suit Up</title>
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<style>
@font-face { font-family: Rajdhani; src: url(Rajdhani-Bold.ttf); font-weight: 700; }
:root { color-scheme: dark; --bg: #020A10; --text: #DFF8FF; --dim: #7FD6E8; --cyan: #00E6FF; --rim: rgba(80, 220, 255, .35); }
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px 16px;
  background: radial-gradient(circle at 50% 0%, rgba(0, 230, 255, .14), transparent 60%),
    radial-gradient(rgba(0, 230, 255, .12) 1px, transparent 1px) 0 0 / 18px 18px, var(--bg);
  color: var(--text); font: 15px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
}
main { width: 100%; max-width: 380px; text-align: center; }
img { width: 112px; height: 112px; border-radius: 25px; box-shadow: 0 0 40px rgba(0, 230, 255, .35); }
h1 {
  font: 700 30px/1 Rajdhani, system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase;
  margin: 20px 0 28px; text-shadow: 0 0 18px rgba(0, 230, 255, .6);
}
a {
  display: block; margin: 12px 0; padding: 15px 18px; border-radius: 999px; text-decoration: none;
  font: 700 17px/1 Rajdhani, system-ui, sans-serif; letter-spacing: .12em; text-transform: uppercase;
  border: 1px solid var(--rim); color: var(--text); background: rgba(8, 30, 44, .6);
}
a.primary { background: var(--cyan); color: #01222B; border-color: var(--cyan); box-shadow: 0 0 24px rgba(0, 230, 255, .45); }
p { color: var(--dim); font-size: 13px; margin: 20px 0 0; }
p.note { margin-top: 10px; }
</style>
</head>
<body>
<main>
<img src="icon-512.png" alt="">
<h1>Suit Up</h1>
<a class="primary" href="itms-services://?action=download-manifest&amp;url=$base/manifest.plist">Install on iPhone</a>
<a href="Suit-Up-mac.zip" download>Download for Mac</a>
<p>Build $build_number &middot; $stamp</p>
$mac_note
</main>
</body>
</html>
HTML

echo
echo "Done. Build $build_number"
echo "Host the contents of $install at $base"
echo "Install page: $base/"
