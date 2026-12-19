# Suit Up native app

One SwiftUI app for iPhone, iPad and Mac. It is a native macOS app, not Catalyst. The web app in the repo root (`dist/`) runs inside a `WKWebView` and draws the page canvas. Everything around the canvas is native SwiftUI with Liquid Glass. All work happens on the device.

```
native/
  project.yml            XcodeGen spec (one multiplatform target, iOS 26 / macOS 26, Swift 6)
  Config/                Info.plist keys, entitlements (iOS with iCloud; macOS with and without)
  SuitUp/App             entry point, app state (AppModel), Face ID / Touch ID lock
  SuitUp/Canvas          local web server, web view, bridge message types
  SuitUp/Views           Documents, Signature, Details, Settings, document controls, sheets
  SuitUp/Theme           JARVIS palette, Rajdhani, glass modifier, backdrop, arc-reactor mark
  SuitUp/Platform        share sheet / save panel / print, update check, document scan, iCloud sync (CloudSync, CloudFiles)
  SuitUp/Fonts           Rajdhani SemiBold + Bold (OFL)
  Icon/                  icon sources (SVG) and the scripts that render AppIcon.appiconset
  scripts/               build-web.sh, build.sh
  Web/                   copy of dist/ (generated, gitignored)
  out/                   build output (generated, gitignored)
```

## Build

On the Mac, from the repo root:

```sh
brew install xcodegen                         # once
native/scripts/build.sh https://HOST/suitup   # BASE_URL: where native/out/install/ will be served
```

`build.sh` runs these steps and stops at the first error:

1. `build-web.sh` runs `npm ci && npm run build`, then copies `dist/` to `native/Web/`.
2. `xcodegen generate` creates `native/SuitUp.xcodeproj`.
3. It archives for iOS and for macOS with `-allowProvisioningUpdates`. Team `D8D94SXAG6`, automatic signing, build number `YYMMDD.HHMM` (UTC).
4. It exports the iOS build as Ad Hoc (`release-testing`), which writes `manifest.plist` for BASE_URL.
5. It exports the Mac build as Developer ID.
6. It notarizes and staples the Mac app if `~/Library/Application Support/Woodruff Family/AppStoreConnect/` holds `AuthKey_<KEYID>.p8` and `issuer.txt`. Without them, the app is signed but not notarized, and the install page says how to open it.
7. It writes `native/out/install/` with `Suit Up.ipa`, `manifest.plist`, `Suit-Up-mac.zip`, `version.json`, the icons and `index.html`.

The scripts never touch keychains, certificates or other projects.

For day-to-day work in Xcode, run `native/scripts/build-web.sh` and then `cd native && xcodegen generate && open SuitUp.xcodeproj`. Run on a device or on "My Mac". The build fails with "Web bundle missing" until `native/Web/` exists.

## Install

1. Upload the contents of `native/out/install/` to BASE_URL. It must be HTTPS with a valid certificate. iOS refuses OTA installs over plain HTTP.
2. iPhone or iPad: open BASE_URL in Safari and tap **Install on iPhone**. The device must be registered in the team's Ad Hoc profile. Xcode adds devices it has seen when it signs with `-allowProvisioningUpdates`.
3. Mac: tap **Download for Mac**, unzip, and move `Suit Up.app` to Applications.

## Updates

Run `build.sh` again with the same BASE_URL, upload `out/install/` again, and install again from the page. Because the bundle id `com.blakew316.suitup` stays the same, the new build replaces the old one in place.

Installed builds tell you. `build.sh` archives with `SUITUP_UPDATE_URL=BASE_URL/version.json` (Info.plist key `SuitUpUpdateURL`). At launch and on each return to the foreground, at most once an hour, the app reads `version.json`. When its `build` is newer than the app's `CFBundleVersion`, Documents shows **Update · <build>**. Tapping it opens the iOS install prompt (`itms-services`) or downloads the Mac zip. Nothing installs by itself. Builds run from Xcode have no address and never check.

Documents, details and signatures survive updates. They live in the web view's storage (IndexedDB and localStorage) for the origin `http://127.0.0.1:41739`, inside the app's container. That port is the storage key: never change `LocalServer.port`. Deleting the app deletes the data.

## iCloud sync

Settings › Sync › iCloud keeps the document library and signer profiles the same on every device signed in to the same iCloud account. It is on by default. Nothing goes anywhere except that account's iCloud Drive container `iCloud.com.blakew316.suitup`, under `Sync/` (hidden from the Files app):

- `docs/<id>.json`: a document without its PDF, with `updatedAt`
- `pdf/<sha256>.pdf`: PDF bytes, stored once per content, so edits to fields never upload the PDF again
- `tombstones/<id>.json`: a deletion, so the document never comes back from a device that still had it
- `profiles.json`: signer profiles and removed profile ids

Each device's IndexedDB stays the source of truth. The merge rules live in `src/state/sync.ts` (tests: `tests/sync.test.ts`): the newer `updatedAt` wins, a tombstone at least as new deletes, profiles merge per id. Changes to the document open in the editor wait until it closes. "Clear details" clears this device only.

iPhone and iPad builds carry the iCloud entitlement (`Config/SuitUp-iOS.entitlements`) once the App ID `com.blakew316.suitup` has the iCloud capability with the container `iCloud.com.blakew316.suitup` assigned. The App Store Connect key can't add either from the command line, so do it once: open `SuitUp.xcodeproj` in Xcode, target SuitUp › Signing & Capabilities (signed in to the team's account), and let it register the container; or on developer.apple.com create the iCloud container, then enable iCloud on the App ID and assign it. Until then `build.sh` retries the iOS archive without iCloud and Settings shows "This build has no iCloud access." A Mac app outside the App Store may use iCloud only when signed with Developer ID, so `build.sh` archives the Mac build with `Config/SuitUp-macOS-iCloud.entitlements` only when the keychain has a "Developer ID Application" identity for the team; otherwise it uses `Config/SuitUp-macOS.entitlements` and Settings shows iCloud as Unavailable. Mac builds run from Xcode have no iCloud.

## How it fits together

- `LocalServer` serves `Web/` from the app bundle on `127.0.0.1:41739`, with the right MIME types and loopback only. On iOS it stops in the background and binds again when the app returns.
- `WebController` owns the one `WKWebView`. It receives messages from the page on the `suitup` handler and calls `window.suitupNative.*` with `callAsyncJavaScript`. Calls made before the page posts `ready` are queued.
- The web side is `src/native/` (`bridge.ts`, `useNative.ts`, `native.css`). In a normal browser it does nothing. In the app, it adds the `is-native` class, which hides the web's own home, sidebar, dock and toasts. Native draws those instead.
- The page reports `app`, `doc`, `library`, `saved`, `share`, `print`, `haptic`, `toast` and `progress` messages. A protected PDF's password request arrives as `app.ask`, and native asks for the password itself. `progress` carries the web's own text while a scan is read ("Reading scan… 2/3", null when done); the app shows it as is under its busy indicator.
- Native calls `openPdf`, `openSaved`, `deleteDoc`, `shareDoc`, `printDoc`, `back`, `autofill`, `tool`, `exportPdf`, `print`, `undo`, `redo`, `next`, `zoom`, `setProfile`, `setInk`, `clearDetails`, `setTheme`, `insets` and `password`.
- Scan: iPhone and iPad use the VisionKit document camera (`DocumentScanner.swift`, shown when the device supports it). The Mac takes Continuity Camera scans and photos through File › Import from iPhone or iPad (`DeviceImport.swift`); a scanned document arrives as a PDF and opens as is. Pages become one PDF in `ScanComposer.swift` (long edge ≤ 2600 px, JPEG 0.8, pages sized to fit Letter), written as `Scan yyyy-MM-dd HH.mm.pdf` and opened like a picked file, so the scan reader and Auto-fill run on it.
- The web keeps the page rail (page tools), the per-item bar and its own signature pad for taps on a signature blank. The web's backup / restore, rename, fill-again and profile switching are not shown natively yet.

## Icon

The sources are `Icon/*.svg`. To regenerate `AppIcon.appiconset` (Playwright + Pillow):

```sh
node native/Icon/render.cjs && python3 native/Icon/sizes.py
```

## Troubleshooting

- If web changes don't show, run `build-web.sh` again, then Product → Clean Build Folder. Xcode copies `Web/` as a folder reference and sometimes skips changed files.
- If the iPhone install says "Unable to install", the device is not in the Ad Hoc profile, or BASE_URL in `manifest.plist` does not match where the files are hosted.
- If the Mac says the app "can't be opened", it is not notarized. Use System Settings → Privacy & Security → Open Anyway, or add the App Store Connect key and build again.
