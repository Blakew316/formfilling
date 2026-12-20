/**
 * The room a printed blank may take past its drawn end: a short line with nothing after it is widened into
 * the empty space, so an answer written at the size of the text around it is not refused or shrunk.
 */
import type { Candidate } from './detect';
import type { Segment } from './textModel';
import type { Rect, Rules } from './types';

/**
 * Widens a short printed line into the empty space after it, so a name or title written at the size
 * of the text around it is not refused or shrunk. It stops before the next text, blank, border or
 * picture on the row, never runs past the end of a rule drawn under the blank, and the blank never
 * grows past 180pt.
 */
export function runOn(f: Candidate, textRight: number, segments: Segment[], fields: Candidate[], rules: Rules | undefined, rects: Rect[]): void {
  const right = f.rect.x + f.rect.w;
  const top = f.rect.y;
  const bottom = f.rect.y + f.rect.h;
  const across = (y1: number, y2: number) => y1 < bottom - 1.5 && y2 > top + 1.5;
  let end = textRight - 10;
  // The next text on the row, or any printed character past the blank's end inside a segment that starts
  // before it ("___ State:"); later underscores there are blanks of their own, which stop it below.
  for (const s of segments) {
    if (s.right <= right - 1 || !across(s.baseline - s.fontSize * 0.8, s.baseline + s.fontSize * 0.2)) continue;
    if (s.left > right - 1) {
      end = Math.min(end, s.left - 10);
      continue;
    }
    const i = s.x0.findIndex((x, k) => x > right - 1 && s.text[k] !== ' ' && s.text[k] !== '_');
    if (i >= 0) end = Math.min(end, s.x0[i] - 10);
  }
  for (const o of fields) {
    if (o === f || !across(o.rect.y, o.rect.y + o.rect.h) || o.rect.x + o.rect.w <= right + 1) continue;
    end = Math.min(end, o.rect.x > right - 1 ? o.rect.x - 6 : right);
  }
  // A ruled row the blank was typed on ends it: the blank already runs to the rule's end. A rule only as
  // long as the underscores is their own underline and says nothing about the room after it.
  for (const l of rules?.h ?? []) if (l.y >= f.baseline - 1 && l.y <= f.baseline + f.fontSize * 0.6 && l.x1 < f.rect.x - 1 && l.x2 > f.rect.x + 1 && l.x2 >= right - 2) end = Math.min(end, l.x2);
  // A box hugging the printed line itself, edge to edge and no taller than its text, is a highlight
  // on the blank (its edges come through as lines), not a border after it.
  const v = rules?.v ?? [];
  const ownBox = (l: Rules['v'][number]) =>
    Math.abs(l.x - right) < 2 &&
    l.y2 - l.y1 < f.fontSize * 2 &&
    v.some((o) => Math.abs(o.x - f.rect.x) < 2 && Math.abs(o.y1 - l.y1) < 1 && Math.abs(o.y2 - l.y2) < 1);
  for (const l of v) if (l.x > right && across(l.y1, l.y2) && !ownBox(l)) end = Math.min(end, l.x - 4);
  for (const r of rects) if (r.x > right - 1 && across(r.y, r.y + r.h)) end = Math.min(end, r.x - 4);
  const w = Math.min(Math.max(f.rect.w, 180), end - f.rect.x);
  if (w > f.rect.w) f.rect = { ...f.rect, w };
}
