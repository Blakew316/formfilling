# Suit Up native app

One SwiftUI app for iPhone, iPad and Mac. It is a native macOS app, not Catalyst. The web app in the repo root (`dist/`) runs inside a `WKWebView` and draws the page canvas. Everything around the canvas is native SwiftUI with Liquid Glass. All work happens on the device.

```
native/
  project.yml            XcodeGen spec (one multiplatform target, iOS 26 / macOS 26, Swift 6)
  Config/                Info.plist keys, entitlements (iOS with iCloud; macOS with and without)
  SuitUp/App             entry point, app state (AppModel), Face ID / Touch ID lock, Handoff, Siri and Shortcuts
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
7. It runs the self-test (`src/native/selfTest.ts`, launched by `App/SelfTest.swift` with `-SuitUpSelfTest YES`) in the iPhone Simulator and in the exported Mac app. The test makes a sample contract, detects its 14 blanks, fills and exports it, reopens the export, saves and deletes a library copy, and reads a scan of the blank with OCR. The app prints one `SUITUP-SELFTEST PASS|FAIL` line and exits; the logs are `out/build/selftest-ios.log` and `selftest-mac.log`. Each run serves on a free port build.sh picks (`-SuitUpSelfTestPort`), with a non-persistent data store and no iCloud, update check or lock, so saved documents are never touched. The simulator is one of its own, "Suit Up Self-Test", made on the newest iOS runtime the first time. Nothing ships unless both pass. `SUITUP_SKIP_SELFTEST=1` skips it.
   Then it takes screenshots of Documents in dark and light: it reinstalls the app in that simulator, launches it with `-SuitUpShowcase YES` (a two-page sample goes into the empty library) and `-appearance system`, and switches the theme with `simctl ui`. They land in `out/build/shots/` (`iphone-*.png`, and `iphone-se-*.png` from a 375-point "Suit Up Self-Test SE" when the runtime has an iPhone SE), never in `out/install/`. A failure here prints a warning and the build goes on. `SUITUP_SKIP_SHOTS=1` skips it.
8. It writes `native/out/install/` with `Suit Up.ipa`, `manifest.plist`, `Suit-Up-mac.zip`, `version.json`, the icons and `index.html`.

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

Each device's IndexedDB stays the source of truth. The merge rules live in `src/state/sync.ts` (tests: `tests/sync.test.ts`). A document changed on two devices is merged item by item against its base, the last version both devices agreed on (fingerprints in this device's localStorage, `suitup.sync.base.<id>`, never synced). An item added or edited on one side is kept; deleted on one side and unchanged on the other, it goes; deleted on one side and edited on the other, the edit stays; changed on both, the later edit wins. Form values and the name merge the same way. If both sides changed the PDF itself, the later copy wins whole. With no base yet (first sync), both sides' items are kept. Device clocks only decide true same-item conflicts. A tombstone at least as new deletes the whole document; profiles merge per id. Changes to the document open in the editor wait until it closes. "Clear details" clears this device only.

iPhone and iPad builds carry the iCloud entitlement (`Config/SuitUp-iOS.entitlements`). The App ID `com.blakew316.suitup` needs the iCloud capability with the container `iCloud.com.blakew316.suitup`. The App Store Connect key gets a 401 adding them, so `build.sh` retries the archive without the key, which uses the account Xcode is signed in to; if that fails too it builds without iCloud and Settings shows "This build has no iCloud access." A Mac app outside the App Store may use iCloud only when signed with Developer ID. The key isn't allowed cloud-managed Developer ID signing, so `build.sh` archives the Mac build with `Config/SuitUp-macOS-iCloud.entitlements` and exports it without the key first. If that fails it rebuilds with `Config/SuitUp-macOS.entitlements` (no iCloud), and with no Developer ID at all it ships the Apple Development build, unnotarized. Mac builds run from Xcode have no iCloud.

## How it fits together

- `LocalServer` serves `Web/` from the app bundle on `127.0.0.1:41739`, with the right MIME types and loopback only. On iOS it stops in the background and binds again when the app returns. Any local process on the Mac can reach that port, so every request must carry `Host: 127.0.0.1:41739`, and an `Origin` header, when present, must be `http://127.0.0.1:41739`.
- PDF bytes never cross the message bridge (`BlobStore.swift`). App to page: `WebController.call(name, args, blob:)` keeps the bytes under a random 128-bit token and passes only the token; the page reads `GET /blob/<token>` (`fetchBlob`). Page to app: the page posts `share`, `print` or `syncPdf` with an `upload` id, the app answers `blobToken(id, token)`, the page sends `POST /blob/<token>` with the bytes (`postBytes`), and the app handles the message with them. Tokens are single use, expire after 60 s and are compared in constant time; uploads need `Content-Length` and stop at 200 MB. Nothing lists, and neither tokens nor bytes are logged.
- `WebController` owns the one `WKWebView`. It receives messages from the page on the `suitup` handler and calls `window.suitupNative.*` with `callAsyncJavaScript`. Calls made before the page posts `ready` are queued.
- The web side is `src/native/` (`bridge.ts`, `useNative.ts`, `native.css`). In a normal browser it does nothing. In the app, it adds the `is-native` class, which hides the web's own home, sidebar, dock and toasts. Native draws those instead.
- The page reports `app`, `doc`, `library`, `saved`, `share`, `print`, `haptic`, `toast`, `progress` and `shortcuts` messages. A protected PDF's password request arrives as `app.ask`, and native asks for the password itself. `progress` carries the web's own text while a scan is read ("Reading scan… 2/3", null when done); the app shows it as is under its busy indicator.
- Native calls `openPdf`, `openSaved`, `deleteDoc`, `shareDoc`, `printDoc`, `fillTemplate`, `back`, `autofill`, `tool`, `exportPdf`, `print`, `undo`, `redo`, `next`, `zoom`, `setProfile`, `setInk`, `clearDetails`, `setTheme`, `insets`, `password` and `blobToken`. `openPdf(name, token)` and `syncPdf(sha, token)` carry a blob token in place of the bytes.
- Scan: iPhone and iPad use the VisionKit document camera (`DocumentScanner.swift`, shown when the device supports it). The Mac takes Continuity Camera scans and photos through File › Import from iPhone or iPad (`DeviceImport.swift`); a scanned document arrives as a PDF and opens as is. Pages become one PDF in `ScanComposer.swift` (long edge ≤ 2600 px, JPEG 0.8, pages sized to fit Letter), written as `Scan yyyy-MM-dd HH.mm.pdf` and opened like a picked file, so the scan reader and Auto-fill run on it.
- Lock (`AppLock.swift`, Settings › Security): launch always locks. After that it locks once the app has been away for at least Lock after (Immediately, 1, 5 or 15 min), timed with `ContinuousClock`, which is monotonic and counts through sleep, so changing the clock can't skip it. Away means the background, and on the Mac also hidden, the screen locked, asleep or another user. While the lock is on, a cover with the mark hides the window whenever it is away and, on iPhone and iPad, while inactive, so the app switcher never shows a document.
- Handoff (`Handoff.swift`): while a document is open, the window advertises `com.blakew316.suitup.document` (Info.plist `NSUserActivityTypes`) with its library id and name. The other device opens it from its own library once the page has posted `shortcuts`; if iCloud hasn't brought it yet, it says "Not on this device yet" and opens it when it arrives, for up to a minute.
- Siri and Shortcuts (`Intents.swift`, `Shortcuts.swift`): Fill Template, Open Document and, on iPhone and iPad, Scan Form. The page posts `shortcuts` (every document, and one template per document and its "Fill again" copies, `src/native/shortcuts.ts`) once its library has loaded and on every change; the app keeps it in UserDefaults for the entity queries. Each intent opens the app and runs through `AppModel.route`: Fill Template calls `fillTemplate(id, "blank" | "mine")`, which runs Fill again on the newest copy; Open Document takes the Handoff path; Scan Form opens the document camera once unlocked. Calls made before the page is ready wait in `WebController`.
- The web keeps the page rail (page tools), the per-item bar and its own signature pad for taps on a signature blank. It also keeps Step by step (`src/ui/Guide.tsx`), one blank at a time on a sheet at the bottom of the screen with the page in view above it, each blank brought there and marked (`src/ui/useGuideStage.ts`); the app's own bars step aside while it is up, and the page starts under the status bar (`insets`). It opens by itself when a document with blanks left opens, `next` opens it and moves it on, and a Step by step button across from the page navigator brings it back. The web's backup / restore, rename, fill-again and profile switching are not shown natively yet.

## Icon

The sources are `Icon/*.svg`. To regenerate `AppIcon.appiconset` (Playwright + Pillow):

```sh
node native/Icon/render.cjs && python3 native/Icon/sizes.py
```

## Troubleshooting

- If web changes don't show, run `build-web.sh` again, then Product → Clean Build Folder. Xcode copies `Web/` as a folder reference and sometimes skips changed files.
- If the iPhone install says "Unable to install", the device is not in the Ad Hoc profile, or BASE_URL in `manifest.plist` does not match where the files are hosted.
- If the Mac says the app "can't be opened", it is not notarized. Use System Settings → Privacy & Security → Open Anyway, or add the App Store Connect key and build again.
