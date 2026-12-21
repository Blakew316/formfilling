# Handoff: Suit Up

_Updated 2026-12-21 evening, after the "Do it all" batch (see "Done Dec 21 (evening)" below). Branch `claude/zealous-fermi-742kwk` (it is also the repo's default branch). App code = the merge commits after 00c97c8 (see "Done Dec 21 (night)"). Draft PR https://github.com/Blakew316/formfilling/pull/1 into `main`. Leave the session link out of that PR's description: he asked for that._

## Goal
Make the app work on **any PDF it gets**: fillable, printed or scanned. Every blank should be found and named by the words printed next to it, then filled from his saved details where that fits. Step by step should walk every blank, and each answer should land inside its own blank. His Dec 20 screenshots are the acceptance test: glowing rectangles titled "Blank", no way to tell where you are on the page, no way to tell what you are typing into or where it goes.

## Live now
- Web: https://formfill-hxd0.netlify.app (Netlify site `e8ff6eef-0863-4364-ab63-da2fd4f38e47`). Serves f349d35, the five branches merged (deploy `6b299b21475c3fabbf666355`, Dec 21 night; web.json version `1d321b97416d9790`, bridge 1). 61b2b60 (saved documents store their places) was deployed alone about 40 minutes before it. Build 261221.1818 on his phone takes the page by itself. The page is safe on that build: it reads text with Apple's recognizer only when the app says it can (`window.suitupCaps`), and the app ignores the new `unsigned` count.
- iPhone: https://suitup-app.netlify.app (site `2c508025-ed74-4994-9e05-fd6eefcc1377`). Build 261221.1818 from 861a04d (the library redesign, auto-update, sectioned Details), built on his Mac on Dec 21 and dropped on the project's Deploys page (deploy `6b296f64ac5a7d3c8b50c187`); the Swift compiled on the first try. Mac: https://suitup-app.netlify.app/Suit-Up-mac.zip
- The native app shows the web build inside a web view. Up to Build 261221.0513 web changes reached his phone only through a new build on the Mac. From Build 261221.1818 on, the app updates its page from the website by itself (`native/SuitUp/Platform/WebUpdate.swift`): at launch and on each return, at most every 10 minutes, it reads https://formfill-hxd0.netlify.app/web.json (written by `scripts/web-manifest.mjs` on every web build), downloads only changed files, checks their SHA-256, and serves the new page once no document is open. Settings shows when the page in use was built ("Page").
  - Deploy the web from the same commit as the Mac build or a newer one: a later deploy of older code replaces the page on the phone.
  - Raise `BRIDGE` (scripts/web-manifest.mjs) and `WebUpdate.bridge` together when a page change needs a new app build; apps with a lower number keep the page they have. Native screens (tab bar, library, settings, sheets) still need a Mac build.

## How to work (his rules, Dec 21)
- Do what he asked, get it onto his phone and show him. Nothing comes before that.
- Write and run no tests. His words, Dec 21 evening: "You will not, under any circumstances, run bullshit, worthless testing that will fill up my usage. You will do the required fixes and updates and push it." `npx tsc --noEmit` only (the web build runs it anyway), then push and deploy.
- No review agents, workflows or mutation tests unless he asks for them.
- Ask before any work he did not ask for.
- Why: the Dec 20–21 session ran 11 hours and wrote about 15.7M output tokens, 80% of them in 37 review and verify agents (Ultracode made every task a multi-agent workflow). He stopped it.

## Done Dec 21 (night): the five branches merged
He chose "Merge with counts": merge the two items left from the nine, with one run of the reference-form counts. Nothing else was run (no vitest, scorer, walks or export check); `npx tsc --noEmit` is clean.
- **First, alone** (61b2b60, deployed before the merges): `src/ui/storePlaces.ts`. Once per device (localStorage `suitup.placesStored`), after the library loads, every saved document that names blanks without valid places is opened with that page's detection, laid out as at opening, and stored with its places through `putDoc(…, { quiet: true })` (its date and the sync left alone). Open, protected, unreadable or meanwhile changed documents are skipped. If a device got the merged page before running this, it runs with the new detection: no worse than opening the document.
- **g3** merged as is. **d3** merged; d3 had moved the option helpers to `src/engine/optionWords.ts`, `sentenceRest` stays in checkboxes.ts. **d2** merged up to 168e16a: its last commit b217567 (blankNames.ts, captions in other languages) was marked unfinished and is left out. **d1** merged, with its Auto-fill defect fixed: a table's rows (several cells under one heading) carry `Field.tableRow`; `savedValueFor` returns nothing for them and `learnedFrom` skips them (before, the never-fill mark was bypassed by the saved-details lookup). **g2** merged and fitted to the full-screen list: `GuideList` takes `forms` (FormRows) so a form field's row types into the form's values (`typedPatch`), ticks with `tickPatch`, picks options (buttons, or a select past 4 options of one answer) with `pickPatch`, and signs as a printed blank does. The app's Sign button still places printed signatures only; a signature field counts in "left", so Fill takes him to it.
- Reference counts (the only check run): Rental 100 → 101, Rental-signed 57 → 58. On both, 7 wide table rows are the same rows with boxes about 1 pt different (d1 measures the drawn cell), the "Pets?" row is now titled "Describe", and one more row is found under "Please Include Any Other…". A1, Addendum, G-1 and Reseller were not available.
- Still open from the reviews, not looked at: d1's duplicates, first-pass cutoffs, phantom blanks and garbage titles on held-out forms, open-sided table columns; g2's option labels, placeholder dropdowns and radio groups counted as blanks, signature-kind text fields, DWC-1 asking for its signature twice, titles, and whether the download keeps every answer in the PDF's own fields. Recall after the merges is not measured.

## Done Dec 21 (evening): "Do it all"
He asked for ideas, got nine and said "Do it all". Then the no-testing rule above came in, so none of this was tested: `npx tsc --noEmit` is clean, nothing else ran. Swift is not compiled in the container; the Mac build is its first compile. Commits 6232b96..70ca568.
1. **Document screen** (`native/SuitUp/Views/DocumentScreen.swift`): one button over the tool capsule goes "Fill · N left" (opens Step by step), "Sign · N places", "Send" (share). Sign (`AppModel.sign` → web `sign` → `Workspace.autofill('ink')`) asks for the signature and initials once, then places every signature, initials and each date within 40 pt of one on the same page. The doc status posts `unsigned`. Files are named "Name – signed.pdf" or "Name – filled.pdf" (`src/ui/output.ts`; the expectation in `tests/sign.test.ts` was changed to match and not run).
2. **Scans read by Apple's text recognition** (`native/SuitUp/Platform/TextReader.swift`; upload `ocr`, reply `ocrDone`; `readWithApp` in `src/native/bridge.ts`; `src/pdf/ocr.ts`). Used when the app sets `window.suitupCaps = ['vision']` (`WebController.swift`); otherwise, and on any error, tesseract as before.
3. **Step titles** (`ownName`, `wholeSection` in `src/ui/guideSteps.ts`; `questionOn` in `src/ui/guideScreens.ts`; `Field.rest` from `src/engine/checkboxes.ts`): a lowercase "…?" line is joined to its lead-in ("Has Applicant ever:" + "been evicted?"); the Explanation blank on a Yes/No question's row is listed with that question; a choice set in a sentence reads as the sentence ("Has not viewed the Property…"); a lone checkbox with no caption is titled by its section. Not checked against the forms.
4. **Search in Documents** (`LibraryView.swift`): shown when there are more than 3 documents.
5. **Driver license scan in Details** (`native/SuitUp/Platform/LicenseScanner.swift`, `DetailsScreen.swift`, iPhone only): reads the PDF417 barcode on the back (AAMVA). Sets license number and state, birth date, height, weight, eyes and hair; name and address only where empty.
6. **Home Screen widget** (`native/SuitUpWidget/`, `native/project-widget.yml`, `native/SuitUp/Platform/WidgetShelf.swift`): "Continue: title · N left" opens the document (`suitup://open/<id>`); the medium size adds Scan (`suitup://scan`). It needs the App Group `group.com.blakew316.suitup`, so it builds only from its own spec (`SUITUP_SPEC=project-widget.yml`); the main build does not include it and cannot break on it.
7. **`native/scripts/publish.sh`**: uploads `native/out/install` to the install site; on a rejected sign-in it runs `netlify login --new` and tries again, then opens the folder and the Deploys page for a drag.

The two left from the nine (find more blanks; fillable PDFs' own fields) were merged that night: see above.

## Done Dec 21: fill a part of the form per screen
He said the UI never visibly changed and chose "Whole flow" (every screen from opening a PDF to sending, each on his phone as it is done). First screen redone: filling.
- Full-screen Step by step now shows a part of the form per screen, its blanks listed on cards under their headings (iOS grouped-list look in the HUD theme), instead of one blank per screen: TXR-v18 goes from 161 steps to 15 screens. Rows: a typed box (starts with the answer or Auto-fill's value), Yes / No segments, a tick, or Sign. Return goes to the next box; Next writes the screen (Auto-fill values included) and leaves unanswered rows empty, as Skip did. The page-icon button still switches to the page, a blank at a time, from the screen shown.
- `src/ui/guideScreens.ts` (grouping, `rowLabel`), `src/ui/GuideList.tsx` (the screen), `src/ui/Guide.tsx` (`plan` state, per-row `chooseFor`/`tickFor`/`signFor`/`passOver`, list nav), `.glist*` in `src/styles/guide.css`. Tests: `tests/guideScreens.test.ts`.
- `Workspace.commitText` now updates `live.current.saved` after learning a detail, so several answers settled at once (a screen's Next) all learn.
- Next in the flow: document screen, sign, send. Native screens need Mac builds; batch them.

## Done Dec 21: library (native; reaches his phone with the next Mac build)
He said "redo the library next". `native/SuitUp/Views/LibraryView.swift` only:
- A Continue card on top: the newest document with blanks left (`left`, not signed), with its first page, a progress bar (placed over placed plus left) and an arrow; tap opens it.
- All · To finish · Signed chips with counts (shown when there are two or more documents and something is to finish or signed; empty shelves hidden; a shelf that empties falls back to All).
- The 2-column thumbnail grid became one row per document (more columns on iPad and Mac): first page, title, "3 pages · 9:41 AM" (time today, date before), and a dial: a ring filling as blanks are answered with the number left inside, a check when none is left, the signature mark when signed, nothing before the page has counted.
- Long-press menu, Sent, Verify a copy, Scan, Update and the empty library are as before. Not compiled in the container: the Mac build is its first compile.

## Done Dec 21: sectioned details, full-screen Step by step, save answers at the finish
He asked (Dec 21, screenshot of the native Auto-fill sheet) for many more saved details sorted by section, Step by step full screen with the PDF hidden, and a checkbox at the finish that saves the answers for Auto-fill "like Apple passwords".
- `src/engine/details.ts`: `DETAIL_SECTIONS` (Personal, Contact, Home address, Work, Work address, Previous address, Emergency contact, Vehicle; 46 new keys in `src/engine/profile.ts`). `detailOf`/`detailFor` read a blank's caption and section (an emergency contact's phone, the employer's phone, a second vehicle gets nothing). `detailText` builds lines from several details. Answers remembered by question: `questionKey` (section|caption), `rememberedFor`, `cleanAnswers` (newest 600).
- `src/engine/autofill.ts`: `savedValueFor` = remembered answer, else the saved detail; `blankValueFor` tries it first; `planAutofill` fills blanks detection was unsure of only from it; `formValueFor` uses `detailOf` for fillable PDFs and never puts the signer's own phone or address into someone else's (`ELSEWHERE`).
- Store: `SignerProfile.answers`; `patchActive` now merges profile keys, so an older iPhone build that sends fewer keys clears nothing. Clear also clears answers.
- Native: `Profile` is dictionary-backed (`BridgeTypes.swift`); `DetailsScreen.swift` `DetailCatalog` mirrors `DETAIL_SECTIONS`: keep the two lists in step. Swift is not compiled in the container, so the Mac build is its first compile.
- `src/ui/Guide.tsx`: full screen by default (remembered in localStorage `suitup.guideView`), page-icon button beside Close shows the page again. `src/ui/GuideEnd.tsx` + `src/ui/learn.ts`: "Save N answers for Auto-fill", on by default, saved on Close, Download, X, Escape or a drag from the end screen. New details fill only empty keys; a different answer to a saved detail is remembered for that question instead.
- Tests: `tests/details.test.ts`. Detection code was not touched, so detection counts cannot have moved.

## Done in Stage 1 (98f1368 → bd9f056)
1. **Another signer's lines are no longer his steps.** Where a form prints several lines for one role ("Tenant / Tenant / Tenant / Tenant", "by Tenants: ____, ____"), the first open one is his. The others and the dates on them are left out of Step by step, Auto-fill, the batch sheet and the check before export, and Sign signs only his. They stay on the page, tappable, and are offered to a signing partner in Send.
   - The fix is in detection, not in the `guideSteps` filter the last handoff named: Sign, Auto-fill, batch and export all read the same mark (`otherParty` + `coSigner`, set in `src/engine/parties.ts` and `ruleBlanks.ts`).
   - A line is the next signer's only where the page shows it: right under the line before it in its column (2.5 to 72 pt), or beside it under a caption that names who signs, with nothing printed between the two but captions. Words that lead up to a line on its own row (a clause, a party's name, a heading) keep it his. A line already signed counts for no one.
   - Not covered: lines captioned for a co-applicant, spouse or guarantor still come up as steps.
2. **A typed answer goes in its own blank only.** It is also written in the blanks that repeat that blank on other pages (a running header or footer: same `repeatKey`, within 90 pt of the top or bottom edge), and nowhere else. Mobile/Pager after Home Phone is its own step and starts with the phone just saved (`spreadTo`, `learnsFrom` in `src/engine/autofill.ts`; `EDGE` in `detect.ts`).
3. **wf/s1 is merged** (b7281c4): saved answers stay with their blanks when detection gives the blanks other ids. Five independent reviewers and their verifiers went over the merge; what they confirmed is fixed in aa19217:
   - A stored document keeps the place of every blank it names (`places`) and a stamp of what those places were told for (`placesFor`). An older build that edits the document leaves the stamp stale, and the places are then ignored rather than trusted.
   - An answer or a blank left empty whose blank this session does not find is kept, out of the steps, under an id no blank carries (`p{page}-x{n}`), with its stored place (`Content.parked`). It binds again in a session that finds the blank.
   - Blanks left empty on purpose stay left empty across renumbering, a blank read as two, and two blanks read as one.
   - Text typed loose on an empty blank counts as that blank's answer when the document is opened, where it ends inside the blank. Text that runs on past the blank's end stays loose and is exported at the size it was typed (6ece143).
   - Signed copies, synced copies and page edits (delete, move, turn) keep the places. A merge of copies of two different files takes no places from the copy whose file is not kept (e946f9a).
   - An answer moved or sized by hand stays with its own blank while that blank is found where it was, though it now lies across another (e946f9a).
   - Signature ink counts only for the blank whose line it crosses: a session that misses the signature line no longer gives the signature to the printed-name line under it, as on the W-8BEN (b567ae9).
   - A tick nudged off its box stays with that box when a document saved without places is opened (ee7d028).
   - Loose text counts for the blank whose line it sits on, not the line under it (9279708).
   - When two copies are merged, blanks are told apart by place (3a5784e).
4. **Auto-fill keeps the blanks left empty on purpose** (02ffd37, `withFilled` in `src/state/editor.ts`). The defect was older than this stage.
5. **A co-signer's marks count as filled** (b62210f). Pen strokes (a drawn path with at least 4 turns, at least 10 × 4 pt), Ink annotations and FreeText annotations on a blank's line count as an answer already there. In a stack of lines for one role, the first line still open is his; a line already signed heads its own block, and its date is left to its signer. Initials handed back from a joined blank auto-fill like the first blank. `inkBox` in `src/pdf/extract.ts` walks the points one by one: a spread over about 150k points throws.
6. **The ghost tab on iPhone** (bd9f056). The page navigator and Step by step sat under the app's glass top bar. The background GeometryReader in `native/SuitUp/Views/DocumentScreen.swift` ignored the safe area, so it read zero insets and the app told the page 56 pt instead of 100. It now keeps to the safe area, and on touch screens `src/native/native.css` keeps `--app-top` at least safe area + 56 pt (`--app-bottom` at least safe area + 72 pt), so a wrong inset from the app cannot put them under the bar again. In Chromium with an iPhone X safe area both sit at 108 px. He has not confirmed it on his phone yet.

Checks:
- On b62210f: tsc clean; vitest 59 files, 1008 tests pass. bd9f056 changes only CSS and Swift.
- Reference counts: Rental 100, Rental-signed 57. A1, Addendum, G-1 and Reseller were not uploaded to this session, so they were not run. Detection finds the same blanks, with the same ids and boxes, on all 75 test forms as 98f1368; 14 steps are gone (the other signers' lines) and 26 titles changed (rows numbered where a body line used to be taken for a running header).
- Scorer in this container, recall / precision %: ALL 52.5 / 91.5, fillable 43.5 / 85.3, printed 71.5 / 97.2, texas 97.5 / 98.7, scan 26.2 / 93.6. Identical on 98f1368 and b567ae9: Stage 1 finds no new blanks. Steps 3566 → 3557.
- iPhone WebKit walks, every step: TXR-v18 159 steps, Rental 98, the lease stand-in 196 (with Sign: 196 filled). 0 problems, 0 errors.
- Every exported answer sits inside its own blank: TXR-v18 118/118, Rental 92/92, lease 152/152.
- The reference counts, census, scorer, walks and export checks were last run before b62210f. b62210f changes how signed lines are read, so run them again before Stage 2.

## Done earlier (shipped in 98f1368)
- Step by step keeps the page in view and rings each blank where it sits. It lights the blank's printed caption and titles each step with the printed words, so steps read "Move-in Date" or "Repairs or treatments · line 1" instead of "Blank".
- Detection:
  - finds blanks on drawn-line lease forms (TXR);
  - gives each blank its whole caption, its place on the page and its section;
  - handles phone rows ("Day / Nt / Mb") and write-in choices;
  - leaves room for the printed caption beside a fillable PDF's field;
  - reads a scanned form's lines and boxes the way it reads the original, and turns sideways scans upright;
  - stops calling blank IRS forms signed, and explains XFA forms.
- History was rewritten once over 573fb2c..98f1368 to add missing commit trailers. The trees are unchanged. Old SHAs in old notes map like this: 513cc2b→88e4444, c2af8ff→7749015, 61f9fed→f3529de, 183d600→98f1368.

## Not done
1. **Detection still misses about half of all blanks.** Recall is 52% overall: 44% on fillable forms and 26% on scans. The work that improves this sits in five unmerged branches (see the next section), and none of it has been verified end to end.
2. **Problems QA found that are still open:**
   - TXR-2007's Yes/No steps are titled with lowercase fragments, and the question they answer is off screen. Addressed Dec 21 evening (item 3), not checked on the form.
   - Running headers: on TXR-v18 the header is now asked once and its repeats are filled from it. Not rechecked on other forms. A name in a running header with nothing saved still costs one extra step.
   - The v22 emergency-contact block has no context.
   - Lone checkboxes are titled "Sign" or "Has". Addressed Dec 21 evening (item 3), not checked on the forms.
   - Back throws away text he typed.
   - On wide lines the ring runs past the right edge. On the lease's signature rows the date blank runs about 16 pt past the printed line.
   - Wide initials ink overhangs a short initials blank.
3. **Defects the reviews found that are older than Stage 1 and were left for separate work** (queued as task suggestions in the app on Dec 20):
   - Copies of a repeated answer go stale when the first one is edited or cleared.
   - A saved detail is not corrected after he retypes it, and is offered where the blank is about someone else.
   - Pressing a repeat while the first answer is still being typed can write the answer twice.
   - `commitText` in `src/ui/Workspace.tsx` has no test (no DOM in the test setup). A reviewer suggested pulling the decision out as a pure `typedAnswer`.
4. **Limits of reopening that are known and accepted for now:**
   - A document last saved before this update has no stored places, and neither has one stored with places and edited since on a build that keeps none (the iPhone app until it is rebuilt): its stamp no longer matches. It reopens by its ids, mended by where its answers sit (`src/ui/blankIds.ts`). That is exact while detection gives the same ids as the build that saved it, which holds today. After a detection change it cannot place a blank left empty, or an answer dragged far from its blank, beyond the last answer that still sits on its blank. **So before Stage 2 changes detection, store places for every stored document that has none** (open with today's detection, `relayout`, `withPlaces`, save), and let that reach his devices first.
   - Stored answers are laid out again at the first edit, not at open. A signed copy stored with places keeps the other party's sizes until an edit.
   - Loose text is tied to a blank on open only, not when another window's change arrives.
   - Two devices whose detections give one id to different blanks can merge an answer onto the wrong one. Places prevent it once both copies were saved by this build.
   - A blank left empty on purpose that one session does not find can lose its mark in that session where its stored place overlaps a neighbour also left empty.
   - A parked answer stays parked until its blank is found again. `carryOver` (a form reused for a new document) drops answers whose blank is not found.

## Branches, saved as `memory/unmerged/wf-*.patch` (merged Dec 21 night, d2 without b217567)
All five were cut from 513cc2b, which has the same tree as 88e4444. Each patch was checked: applying it to 88e4444 rebuilds the branch's exact tree. Restore them with:
```bash
for b in d1 d2 d3 g2 g3; do git worktree add -q ../wt-$b -b wf/$b 88e4444 && git -C ../wt-$b am -q "$PWD/memory/unmerged/wf-$b.patch"; done
```
To run tests in a worktree, give it `node_modules` (`ln -s "$PWD/node_modules" ../wt-$b/`). "Merge" below is a test merge (`git merge-tree --write-tree --name-only HEAD wf/$b`) worked out before b62210f, which also touches `extract.ts` and `detect.ts`: test again.

| Branch | What it does | Merge | State |
|---|---|---|---|
| d1 | Boxes and table cells: names each cell by its column header and row label, reads captions on any side, splits merged boxes. 2 commits, +2055/−88. | conflict in `src/pdf/extract.ts` | Claims ALL 80.7 / 95.1; not verified. Must fix first: **Auto-fill writes his details into other people's cells.** Also: duplicates (label + cell, cms1500 shaded rows, ny-mv82); first-pass cutoffs (h<8, centred caption); phantom blanks and garbage titles on held-out forms; outer table columns with an open side (pr-rental-mmi); row numbers, captions and kinds. |
| d2 | Printed lines: captions left, above or under; a "Label:" with room after it; IRS arrow rows; fillable fields named from nearby printed words. The last commit is unfinished: `blankNames.ts` and captions in other languages. 6 commits. | conflicts in `src/engine/detect.ts`, `src/ui/openDocument.ts` | Not verified. The last commit type-checks; nothing else was run. |
| d3 | Checkboxes: symbol-font glyphs, squares drawn as four strokes, drawn circles, sections for option groups. 4 commits, +1632/−52. | clean | Still unchecked: scorer, held-out forms, code review, browser. |
| g2 | Makes a fillable PDF's own fields steps in Step by step. 1 commit, +2641/−163. | conflicts in App, extract, PageView, Sidebar, Workspace, guideQuestion | To fix: option labels; placeholder dropdowns and radio groups counted as blanks; signature-kind text fields; DWC-1 asks for its signature twice; titles. **Export must keep the values in the PDF's own fields.** |
| g3 | One glide for the phone sheet and the docked card. 2 commits, +607/−155. | clean | Verified. |

## Next step
**First:** he builds 00c97c8 or later on the Mac (main build, then `native/scripts/publish.sh`; the widget build is optional) and checks the Sign button, search, the license scan and a scan read by Apple's recognizer. Fix what the first Swift compile turns up. The merged branches reach his phone through the web page by themselves. Then ask what he sees on a fillable PDF and on the rental application. The Mac steps are under Open threads.

**Stage 2 (about 4 h):** store places for stored documents that have none (see Not done, 4) and ship that alone. Then merge d3; fix d1's defects (the Auto-fill one first), then merge it; merge d2. Ship.

**Stage 3 (about 3 h):** g2 with its export fixed, then g3. Ship.

**Gates for every merge:**
- tsc is clean (`npx tsc --noEmit`) and all vitest tests pass.
- The reference counts hold (A1 0, Addendum 25, G-1 0, Rental-signed 57, Rental 100, Reseller 34); if one changes, explain why.
- Scorer recall goes up and precision does not go down.
- Held-out forms get looked at.
- Every exported answer sits inside its own blank.
- A WebKit iPhone walk through TXR-v18 and the rental application, with screenshots.

Show him screenshots of real results before saying something is fixed.

## Open threads / gotchas
- **His working style:** act, don't ask; no filler words. Keep the JARVIS HUD and Liquid Glass look. No header bar; keep the light/dark switch; don't make controls bigger. Ask only when the answer changes what gets built, and give options.
- **Workflows and review agents:** only when he asks (see How to work).
- **Reference PDFs:** uploads belong to one session, so he must attach them again each time:
  - the rental application, blank and signed (attached on Dec 20: one blank, three filled or signed copies);
  - the Dejavoo reseller agreement, the IPOSPAYS addendum, Schedule G-1 and the A1 price list (not attached since the first session).

  The filled and signed rental applications hold a real person's data. Never copy them out of the scratch folder, paste their contents, or screenshot them. Test names: `Rental.pdf` is the blank one (100 blanks); `Rental-signed.pdf` is the upload named `…-signed.pdf` (57); the other two are kept as `Rental-signed-b.pdf` and `Rental-b.pdf` for the census only.
- **Texas forms** are public copies found on the web; his own TXR printing isn't available. TXR-v18 is the closest match.

  | Test name | Source |
  |---|---|
  | TXR-v18 | `https://img1.wsimg.com/blobby/go/0b95d661-c122-4591-8b43-b11d598793b1/downloads/Texas%20Rental%20Application%20PDF%20free.pdf?ver=1663008216322` |
  | TXR-v22 | `https://tbpms.s3-us-west-2.amazonaws.com/c160/LeaseApplication.pdf` |
  | TXR-v24 | `https://photos.harstatic.com/294049801/supplement/pdf-1.pdf?ts=2024-07-02T11:29:06.830` |
  | TXR-v26 | `https://irp.cdn-website.com/9266a115/files/uploaded/2026+Residential+Lease+Application.pdf` |
  | TXR-2007 | A stand-in: pages 1 to 4 of `https://www.gurneyking.com/wp-content/uploads/WPL/8/att_Lease-Application.pdf`, then the pet agreement `https://rollingwoodmanagement.com/user/pages/docs/Pet%20Agreement%20Sample.pdf` (TAR-2004, the page with four Tenant lines). Joined with `memory/tools/stage1/merge.mjs`. It scores 93.4 / 96.5 against the TXR-2007 labels, not 100. |
  | TXR-2007-clean | The stand-in without the pet agreement's SAMPLE stamp, for browser walks: `python3 -I memory/tools/stage1/unstamp.py TXR-2007.pdf TXR-2007-clean.pdf /Im2 5,6`. |
- **Test set:** `pr-med-racgp` is gone from its address; the scorer prints one ERROR line for it and the numbers above are without it.
- **Netlify:** deploy with the Netlify MCP `deploy-site` operation (siteId). It returns a one-time `npx -y @netlify/mcp@latest … --proxy-path …` command. Never commit or paste that token.
  - Web: run the command from a clean `git archive <sha>` export; Netlify builds it remotely.
  - Install site: run it on the Mac from `native/out/install`.
- **Mac (BlakesMacStudio):**
  - The repo is at `/Users/blake/Developer/formfilling`, but the attached folder is `~/Developer/Woodrufffamily`. Start every command with `cd /Users/blake/Developer/formfilling &&` and use literal values, not shell variables.
  - A cloud session sees the Mac only while the Claude desktop app there offers the folder (Settings, Claude Code, Remote Control). On Dec 20 evening no folder was offered, so the build could not be started from the cloud.
  - Each command asks him for approval. Background commands there never notify you.
  - The Mac gets code only through git. Fetch the branch, then show him the full sha, the raw diff and the protected-path diff (`native`, `package.json`, `package-lock.json`, `vite.config.ts`, `netlify.toml`, `netlify`, `index.html`, `public`; 98f1368..bd9f056 touches only `native/SuitUp/Views/DocumentScreen.swift`, in bd9f056). Get his yes naming the sha before any checkout. Never `git pull`.
  - Build with `SUITUP_SKIP_SELFTEST=1 native/scripts/build.sh https://suitup-app.netlify.app`. Output goes to `native/out/install`: ipa, manifest.plist, Suit-Up-mac.zip, version.json. Then deploy that folder to the install site: drop it on https://app.netlify.com/sites/2c508025-ed74-4994-9e05-fd6eefcc1377/deploys, or run `npx -y netlify-cli deploy --prod --dir native/out/install --site 2c508025-ed74-4994-9e05-fd6eefcc1377`. On Dec 21 a drop landed on the web app's site and replaced the web app until it was redeployed.
  - Never print or copy the App Store Connect key.
  - Right now the Mac sits detached at 861a04d, with Build 261221.1818 in `native/out/install`.
  - The Netlify CLI on the Mac fails with "Unauthorized: could not retrieve project" (its saved sign-in is rejected). Uploading worked by dragging `native/out/install` onto https://app.netlify.com/projects/suitup-app/deploys. From 70ca568 on, `native/scripts/publish.sh` uploads it, signs in again once if the sign-in is rejected, and falls back to opening the folder and that page.
  - Build and publish: `cd /Users/blake/Developer/formfilling && SUITUP_SKIP_SELFTEST=1 native/scripts/build.sh https://suitup-app.netlify.app && native/scripts/publish.sh`. With the widget: put `SUITUP_SPEC=project-widget.yml` before `SUITUP_SKIP_SELFTEST=1`.
  - Dec 21, library session: the only computer the cloud session was offered ran another macOS account without this repo, behind a sandbox, so he runs the build himself from one command line.
- **GitHub:** use `gh api` REST only; GraphQL is refused. Push only to `claude/zealous-fermi-742kwk`. Use the commit trailers your own session gives you.

## Key files
- Detection:
  - `src/engine/`: detect.ts (entry point), grid.ts, ruleBlanks.ts, classify.ts, titles.ts, parties.ts (whose line is whose), autofill.ts (what a typed answer is also written in), orient.ts, scanFrame.ts
  - `src/pdf/`: extract.ts, scan.ts, ocr.ts; `src/ui/openDocument.ts`
- Step by step: `src/ui/` Guide.tsx, GuideSpot.tsx, useGuideStage.ts, guideStage.ts, guideSteps.ts, guideQuestion.ts, printedLines.ts, guideHooks.ts, plus Workspace.tsx.
- Reopening a stored document:
  - `src/state/places.ts`: what is stored with the content (`withPlaces`, `stampOf`, `hasPlaces`), blanks left empty (`skippedAt`), merges (`mergedPlaces`), page edits (`remapParked`).
  - `src/ui/rebind.ts`: binds each stored answer to the blank it sits on; parks what finds no blank.
  - `src/ui/blankIds.ts`: how ids moved, for documents stored without places.
  - `src/ui/relayout.ts`: `relayout` (open), `alignSaved` (turned pages), `looseAnswers`.
  - `src/state/editor.ts` (`Content.places`, `placesFor`, `parked`, `withFilled`), `src/state/print.ts` (the stamp's fingerprint), `src/state/sync.ts`, `src/sign/flow.ts` (`signedCopy`), `src/ui/usePages.ts`, `src/ui/useOtherWindow.ts`.
  - Tests: `tests/rebind.test.ts`, `tests/places.test.ts`, `tests/editing.test.ts`, `tests/otherWindow.test.ts`; `tests/leaseForms.test.ts` and `tests/spread.test.ts` for items 1 and 2.
- Native: `native/scripts/build.sh`, `native/project.yml`; `native/SuitUp/Views/DocumentScreen.swift` (the insets the page gets); `src/native/native.css` and `src/styles/guide.css` (`--app-top`, `--app-bottom`).
- `memory/unmerged/`: the five branch patches.
- `memory/tools/` holds the test tools. tsconfig, vitest and the build ignore `memory/`.
  - `local/*.test.ts`: the old `tests/local` scripts. Copy them into `tests/local/` (gitignored) to run them, and take them out before `npx tsc --noEmit`, which compiles that folder too:
    - `score.test.ts`: recall and precision on the test set.
    - `refcheck.test.ts`: reference document counts against `baseline/<name>.json` (`ONLY=Rental npx vitest run tests/local/refcheck.test.ts --silent=false`).
    - `detect_json`, `guide_dump`, `page_dump`: dumps. `detect_json` over a folder of forms is the census (`PDFS=a.pdf:b.pdf OUT=<dir>`).
    - `inside_export.test.ts`: after a walk with `--export`, checks that every typed answer sits inside its own blank in the downloaded PDF (`WALK=<walk json> PDF=<source pdf>`).
    - `corpus_*`: build the test set.
  - `walk.cjs`: walks every step in Chromium or WebKit: `node walk.cjs <chromium|webkit|webkit-native> <name> <pdf> [--export] [--profile] [--sign] [--shot=1,23] [--port=5344]`. `--sign` saves a signature and presses Sign or Initial; `--shot` saves iPhone screenshots of those steps.
  - `shot.cjs`: iPhone screenshots of steps.
  - `serve.mts`: a local stand-in for `netlify dev`.
  - `stage1/`: this stage's helpers. Their paths name that session's scratch folder; change `S=` and `OLD=` first.
    - `walks.sh <suffix>`: the four WebKit walks with exports, on the build served at port 5344.
    - `sync_census.sh <outdir>` and `census_diff.py <a> <b>`: detect every form in `$OLD/census-in` and compare two runs (steps lost and gained, titles changed).
    - `mutate.py <file> <old> <new> -- <vitest args>`: makes one change, runs the tests, restores the file, and says whether a test caught it.
    - `before_after.py`: stacks two exports of the lease's signature block for a before/after picture.
    - `merge.mjs`, `unstamp.py`: build the TXR-2007 stand-in.
    - `candidates/`: patches the verifiers wrote for defects left open (see Not done, 3). Not applied, not reviewed.
  - `corpus/`:
    - `sources.tsv`: 70 public forms, slug → URL. Five slugs list a second URL; use the first one that works.
    - Scripts: fetch.sh, pipeline.sh, classify.py, assemble.py, mkpdf.cjs and others.
    - `gt/`: 54 labelled forms (34 fillable, 15 printed, 5 scans).
    - `gt-texas/`: TXR-2007, v18, v26.

## Rebuild the test set in a new container
The tools and labels have the old scratch path written into them. Recreate that path instead of editing them:
```bash
OLD=/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad
mkdir -p $OLD/corpus/raw $OLD/gt $OLD/forms $OLD/testdocs $OLD/baseline
cp -r memory/tools/corpus $OLD/corpus/tools && cp -r memory/tools/corpus/gt $OLD/corpus/gt && cp memory/tools/corpus/gt-texas/*.json $OLD/gt/
while IFS=$'\t' read -r slug url; do [ -f $OLD/corpus/raw/$slug/form.pdf ] && continue; rmdir $OLD/corpus/raw/$slug 2>/dev/null; bash $OLD/corpus/tools/fetch.sh "$slug" "$url"; done < memory/tools/corpus/sources.tsv
```
1. **Flat copies and scans:**
   - `pipeline.sh <slugs>` makes `flat/<slug>.pdf` and runs from `WT=/home/user/wt/corpus`, a checkout with `tests/local/corpus_*.test.ts`. Create it with `git worktree add /home/user/wt/corpus 98f1368` and copy the local tests in.
   - `corpus_scan.test.ts` makes `scan/<slug>.pdf` for cms1500-kaiser, dol-wh347, irs-w9, lease-ga-hud911 and rental-app-boston:
     - First render the pages with `pdftoppm -r 200 -gray -png flat/<slug>.pdf work/scanpng/<slug>/p`.
     - Then run it with `ROOT=$OLD/corpus SLUGS=a,b`.
   - Read each script's header for its inputs.
2. **TXR forms:** fetch them from the table under Open threads into `$OLD/forms` and `$OLD/testdocs` as TXR-2007/v18/v22/v24/v26.pdf, and build the TXR-2007 stand-in.
3. **Reference PDFs:** save them as `$OLD/testdocs/{A1,Addendum,G-1,Rental-signed,Rental,Reseller}.pdf`.
4. **refcheck baselines:** make `$OLD/baseline/<name>.json` from 98f1368:
   ```bash
   PDFS=$OLD/testdocs/A1.pdf:$OLD/testdocs/Addendum.pdf:… OUT=$OLD/baseline npx vitest run tests/local/detect_json.test.ts
   ```
5. **Run the scorer:**
   ```bash
   OUT=$OLD/corpus/score-base npx vitest run tests/local/score.test.ts --silent=false
   ```
   Run it first on 98f1368. Add `BASE=$OLD/corpus/score-base` to later runs to compare against it.
   - With these Texas copies and without pr-med-racgp the baseline comes out at ALL 52.5 / 91.5. If it doesn't, some form's PDF changed upstream (IRS forms change every year). Drop or relabel that form before trusting any comparison.
6. **WebKit for the iPhone walks** is not in the container. Install it into a folder of its own, then pass that folder to the walks:
   ```bash
   PLAYWRIGHT_BROWSERS_PATH=$S/pw node /opt/node-tools/node_modules/playwright/cli.js install webkit
   PLAYWRIGHT_BROWSERS_PATH=$S/pw node /opt/node-tools/node_modules/playwright/cli.js install-deps webkit
   ```
   Serve a build for the walks with `npm run build` in a clean `git archive <sha>` export, then `npx vite preview --port 5344 --strictPort --host 127.0.0.1`.
