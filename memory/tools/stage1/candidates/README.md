# Candidate fixes left by the Stage 1 reviewers

Not applied and not reviewed. Written against 409e9cc, so the patch will not apply cleanly on the current head:
read it as a worked example. Its `detect.ts` hunk (running headers only at the head or foot of a page) is already
in the app in another form (3172015).

`repeats-and-relearn.patch` covers three defects that are older than Stage 1:
- **Stale copies.** A typed answer is copied into the blanks that repeat its blank (a running header). Editing,
  clearing or retyping the first one leaves the copies as they were. Hunks: `copiesOf` and `commitText` in
  `src/ui/Workspace.tsx`, `src/ui/useAnswer.ts`. Proved by `f2-stale.cjs` (browser).
- **Double answer.** Pressing a repeat while the first answer is still being typed can leave two answers on that
  repeat. Hunk: `addItems` in `src/ui/Workspace.tsx` decides inside the reducer update. Proved by `f3-race.cjs`.
- **Saved detail not corrected.** The first value typed for a kind is saved; correcting the answer does not
  correct the saved detail. Hunk: `learnsFrom(field, blocks, profile, taught)` in `src/engine/autofill.ts`
  plus a `taught` map in Workspace. Proved by `f6-relearn.test.ts` and `f46.cjs`.

The browser scripts need `drive.cjs` beside them, a build served locally, and the paths at their heads changed
to the current scratch folder.
