# Suit Up — standing facts

## The owner's setup (do not ask about any of this)
- His Mac Studio (`BlakesMacStudio`) builds and ships Apple apps every day: Xcode 27.3, XcodeGen, paid Apple Developer team `D8D94SXAG6`, Xcode signs with his signed-in account (`-allowProvisioningUpdates`). His iPhones are registered and paired.
- He is a developer. Never ask whether he has an Apple Developer account, Xcode, certificates or devices. Just build.
- Apps are for him personally. Deliver iPhone builds as a link he opens in Safari (Ad Hoc OTA install) and Mac builds as a signed download.
- Reference pipeline on the Mac: `~/Developer/Woodrufffamily/scripts/deploy.sh` (XcodeGen → archive → sign → install / TestFlight).

## How he wants to work
- Act, don't ask. Ask only when the answer changes what gets built, and then with options.
- No filler or marketing words in the UI or in replies. Terse labels.
- Design: the JARVIS holographic HUD theme is approved. Never add a header bar at the top. Light/dark switch must stay.
- Show options when the question is taste (logos, look), not when it's engineering.

## Project
- Web app: React 19 + Vite + TypeScript, pdfjs-dist (render/text), @cantoo/pdf-lib (export). Live at https://formfill-hxd0.netlify.app (Netlify site e8ff6eef-0863-4364-ab63-da2fd4f38e47), public, no password.
- Test PDFs (reseller agreements, rental application) are in the session uploads; detection counts must not regress.
