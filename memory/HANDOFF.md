# Handoff: Suit Up

_Updated 2026-12-20. Branch `claude/zealous-fermi-742kwk` (it is also the repo's default branch). App code = 98f1368; the commit that adds this folder changes nothing else. Draft PR https://github.com/Blakew316/formfilling/pull/1 into `main`. Leave the session link out of that PR's description: he asked for that._

## Goal
Make the app work on **any PDF it gets**: fillable, printed or scanned. Every blank should be found and named by the words printed next to it, then filled from his saved details where that fits. Step by step should walk every blank, and each answer should land inside its own blank. His Dec 20 screenshots are the acceptance test: glowing rectangles titled "Blank", no way to tell where you are on the page, no way to tell what you are typing into or where it goes.

## Live now
- Web: https://formfill-hxd0.netlify.app (Netlify site `e8ff6eef-0863-4364-ab63-da2fd4f38e47`), built from 98f1368.
- iPhone: https://suitup-app.netlify.app (site `2c508025-ed74-4994-9e05-fd6eefcc1377`), build 261220.1810 from 98f1368. Mac: https://suitup-app.netlify.app/Suit-Up-mac.zip
- The native app shows the web build inside a web view, so web changes reach his phone only through a new build on the Mac.

## Done (shipped in 98f1368)
- Step by step keeps the page in view and rings each blank where it sits. It lights the blank's printed caption and titles each step with the printed words, so steps read "Move-in Date" or "Repairs or treatments · line 1" instead of "Blank".
- Detection:
  - finds blanks on drawn-line lease forms (TXR);
  - gives each blank its whole caption, its place on the page and its section;
  - handles phone rows ("Day / Nt / Mb") and write-in choices;
  - leaves room for the printed caption beside a fillable PDF's field;
  - reads a scanned form's lines and boxes the way it reads the original, and turns sideways scans upright;
  - stops calling blank IRS forms signed, and explains XFA forms.
- Checks on this tree:
  - tsc: clean.
  - vitest: 56 files, 858 tests pass.
  - Reference counts: A1 0, Addendum 25, G-1 0, Rental-signed 57, Rental 100, Reseller 34.
  - Scorer, recall / precision %: ALL 52.3 / 91.5, fillable 43.5 / 85.3, printed 68.7 / 96.2, texas 100 / 100, scan 26.2 / 93.6.
- History was rewritten once over 573fb2c..98f1368 to add missing commit trailers. The trees are unchanged. Old SHAs in old notes map like this: 513cc2b→88e4444, c2af8ff→7749015, 61f9fed→f3529de, 183d600→98f1368.

## Not done
1. **Detection still misses about half of all blanks.** Recall is 52% overall: 44% on fillable forms and 26% on scans. The work that improves this sits in six unmerged branches (see the next section), and none of it has been verified end to end.
2. **Problems QA found in the shipped build:**
   - On TXR-2007, the co-tenant's signature, initials and date lines are asked as his own steps, and Sign signs all four. Cause: the step filter in `src/ui/guideSteps.ts` ignores confidence `'suggest'`.
   - A phone answer is copied into a second phone blank (Home → Mobile/Pager), and that blank then drops out of Step by step. Cause: the `commitText` path in `src/ui/Workspace.tsx`, around lines 475–640.
   - TXR-2007's Yes/No steps are titled with lowercase fragments, and the question they answer is off screen.
   - Running headers are asked again on every page.
   - The v22 emergency-contact block has no context.
   - Lone checkboxes are titled "Sign" or "Has".
   - Back throws away text he typed.
   - On wide lines the ring runs past the right edge.
3. **Live risk.** Field ids are positional, so documents saved before 98f1368 can reopen with answers under the wrong blanks. wf/s1 fixes this. Until it ships, he should not reopen and export old saved documents.

## Unfinished branches, saved as `memory/unmerged/wf-*.patch`
All six branches were cut from 513cc2b, which has the same tree as 88e4444. Each patch was checked: applying it to 88e4444 rebuilds the branch's exact tree. Restore them with:
```bash
for b in d1 d2 d3 g2 g3 s1; do git worktree add -q ../wt-$b -b wf/$b 88e4444 && git -C ../wt-$b am -q "$PWD/memory/unmerged/wf-$b.patch"; done
```
To run tests in a worktree, give it `node_modules` (`ln -s "$PWD/node_modules" ../wt-$b/`). "Merge" below is a test merge into 98f1368.

| Branch | What it does | Merge | State |
|---|---|---|---|
| d1 | Boxes and table cells: names each cell by its column header and row label, reads captions on any side, splits merged boxes. 2 commits, +2055/−88. | conflict in `src/pdf/extract.ts` | Claims ALL 80.7 / 95.1; not verified. Must fix first: **Auto-fill writes his details into other people's cells.** Also: duplicates (label + cell, cms1500 shaded rows, ny-mv82); first-pass cutoffs (h<8, centred caption); phantom blanks and garbage titles on held-out forms; outer table columns with an open side (pr-rental-mmi); row numbers, captions and kinds. |
| d2 | Printed lines: captions left, above or under; a "Label:" with room after it; IRS arrow rows; fillable fields named from nearby printed words. The last commit is unfinished: `blankNames.ts` and captions in other languages. 6 commits. | conflicts in `src/engine/detect.ts`, `src/pdf/openDocument.ts` | Not verified. The last commit type-checks; nothing else was run. |
| d3 | Checkboxes: symbol-font glyphs, squares drawn as four strokes, drawn circles, sections for option groups. 4 commits, +1632/−52. | clean | Still unchecked: scorer, held-out forms, code review, browser. |
| g2 | Makes a fillable PDF's own fields steps in Step by step. 1 commit, +2641/−163. | conflicts in App, extract, PageView, Sidebar, Workspace, guideQuestion | To fix: option labels; placeholder dropdowns and radio groups counted as blanks; signature-kind text fields; DWC-1 asks for its signature twice; titles. **Export must keep the values in the PDF's own fields.** |
| g3 | One glide for the phone sheet and the docked card. 2 commits, +607/−155. | clean | Verified. |
| s1 | Rebinds saved answers to blanks by their place on the page when detection renumbers the blanks. 2 commits, +1047/−111. | conflicts in App, editor, sync, Batch, Workspace, batchRun, relayout, useOtherWindow, usePages | Its own checks passed. No independent review yet. |

## Next step
**Stage 1 (about 2.5 h), then ship:**
- Fix the co-tenant steps (the `'suggest'` confidence in guideSteps).
- Fix the phone copy (Workspace `commitText`).
- Merge wf/s1.
- Ship web and iPhone.

**Stage 2 (about 4 h):** merge d3; fix d1's defects (the Auto-fill one first), then merge it; merge d2. Ship.

**Stage 3 (about 3 h):** g2 with its export fixed, then g3. Ship.

**Gates for every merge:**
- tsc is clean and all vitest tests pass.
- The reference counts above hold; if one changes, explain why.
- Scorer recall goes up and precision does not go down.
- Held-out forms get looked at.
- Every exported answer sits inside its own blank.
- A WebKit iPhone walk through TXR-v18 and the rental application, with screenshots.

Show him screenshots of real results before saying something is fixed.

## Open threads / gotchas
- **His working style:** act, don't ask; no filler words. Keep the JARVIS HUD and Liquid Glass look. No header bar; keep the light/dark switch; don't make controls bigger. Ask only when the answer changes what gets built, and give options.
- **Usage limit:** subagents and workflows are blocked until Dec 23, 11:00 UTC. Do the work directly.
- **Reference PDFs:** they were uploads to the old session, so he must upload them again:
  - the Dejavoo reseller agreement
  - the IPOSPAYS addendum
  - Schedule G-1
  - the A1 price list
  - the rental application, blank and signed

  The signed rental application holds a real person's data. Never copy it out of the scratch folder, paste its contents, or screenshot it. His own TXR printing isn't available; TXR-v18 is the closest match.
- **Netlify:** deploy with the Netlify MCP `deploy-site` operation (siteId). It returns a one-time `npx -y @netlify/mcp@latest … --proxy-path …` command. Never commit or paste that token.
  - Web: run the command from a clean `git archive <sha>` export; Netlify builds it remotely.
  - Install site: run it on the Mac from `native/out/install`.
- **Mac (BlakesMacStudio):**
  - The repo is at `/Users/blake/Developer/formfilling`, but the attached folder is `~/Developer/Woodrufffamily`. Start every command with `cd /Users/blake/Developer/formfilling &&` and use literal values, not shell variables.
  - Each command asks him for approval. Background commands there never notify you.
  - The Mac gets code only through git. Fetch the branch, then show him the full sha, the raw diff and the protected-path diff. Get his yes naming the sha before any checkout. Never `git pull`.
  - Build with `SUITUP_SKIP_SELFTEST=1 native/scripts/build.sh https://suitup-app.netlify.app`. Output goes to `native/out/install`: ipa, manifest.plist, Suit-Up-mac.zip, version.json. Then deploy that folder to the install site.
  - Never print or copy the App Store Connect key.
  - Right now the Mac sits detached at 98f1368, with an untracked `native/out-build.log`.
- **GitHub:** use `gh api` REST only; GraphQL is refused. Push only to `claude/zealous-fermi-742kwk`. Use the commit trailers your own session gives you.

## Key files
- Detection:
  - `src/engine/`: detect.ts (entry point), grid.ts, ruleBlanks.ts, classify.ts, titles.ts, parties.ts, orient.ts, scanFrame.ts
  - `src/pdf/`: extract.ts, openDocument.ts, scan.ts, ocr.ts
- Step by step: `src/ui/` Guide.tsx, GuideSpot.tsx, useGuideStage.ts, guideStage.ts, guideSteps.ts, guideQuestion.ts, printedLines.ts, guideHooks.ts, plus Workspace.tsx.
- Native: `native/scripts/build.sh`, `native/project.yml`.
- `memory/unmerged/`: the six branch patches.
- `memory/tools/` holds the test tools. tsconfig, vitest and the build ignore `memory/`.
  - `local/*.test.ts`: the old `tests/local` scripts. Copy them into `tests/local/` (gitignored) to run them:
    - `score.test.ts`: recall and precision on the test set.
    - `refcheck.test.ts`: reference document counts against `baseline/<name>.json`.
    - `detect_json`, `guide_dump`, `page_dump`: dumps.
    - `corpus_*`: build the test set.
  - `walk.cjs`: walks every step in Chromium or WebKit.
  - `shot.cjs`: iPhone screenshots of steps.
  - `serve.mts`: a local stand-in for `netlify dev`.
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
2. **TXR forms:** put TXR-2007/v18/v22/v24/v26 in `$OLD/forms` and `$OLD/testdocs`. They have to be found on the web again; the only source in the logs was a broker copy of TXR 2003 version 1-5 at transitionspropertieselpaso.com.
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
   - If the baseline doesn't come out at ALL 52.3 / 91.5, some form's PDF changed upstream (IRS forms change every year). Drop or relabel that form before trusting any comparison.
