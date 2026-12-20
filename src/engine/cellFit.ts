/**
 * How a page's table cells (tableCells.ts) fit with the blanks other passes found: which earlier finds
 * give way to the cells that place them better, and which rows of small boxes are a table's cells rather
 * than a comb's. Kept apart from grid.ts so both stay small.
 */
import type { Candidate } from './detect';
import type { CellBlank } from './tableCells';
import type { Rect } from './types';

/** How much of `c` a blank covers: at least half its width and 40% of the smaller height. */
function covers(f: Rect, c: Rect): boolean {
  const h = Math.min(f.x + f.w, c.x + c.w) - Math.max(f.x, c.x);
  const v = Math.min(f.y + f.h, c.y + c.h) - Math.max(f.y, c.y);
  return h >= c.w * 0.5 && v >= Math.min(f.h, c.h) * 0.4;
}

/** True when the blank lies across the edge of a cell: well into it, but running past it on a side. */
function across(f: Rect, c: Rect): boolean {
  const h = Math.min(f.x + f.w, c.x + c.w) - Math.max(f.x, c.x);
  const v = Math.min(f.y + f.h, c.y + c.h) - Math.max(f.y, c.y);
  return h >= 8 && v >= Math.min(f.h, c.h) * 0.4;
}

/**
 * Blanks found earlier that the page's empty cells place better give way to them, taken out of `existing`
 * (the page's blanks so far, changed in place) and `out`:
 *  - a line or cell blank running into two or more empty cells is those cells read as one (a row of a table
 *    taken as one writing line), or a line laid across a cell's edge;
 *  - a writing line found in an empty box, or a "Label:" blank run into one, is the box itself;
 *  - a strip found under a caption that names the empty cell beside it (the caption sits in a cell of its
 *    own, left of the box), or labels the row of cells beside it with only a thin strip left under it, is
 *    not a blank: the caption names those.
 */
export function splitMerged(existing: Candidate[], out: Candidate[], cells: CellBlank[]): void {
  const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const gives = (f: Candidate) => {
    if (f.slots || f.filled) return false;
    if ((f.source === 'line' || f.source === 'cell' || f.source === 'label') && cells.filter((c) => across(f.rect, c.box)).length >= 2) return true;
    if ((f.source === 'line' || f.source === 'label') && cells.some((c) => covers(f.rect, c.box))) return true;
    // The caption names the cell beside it, or labels the row of cells beside it and leaves only a thin
    // strip under it (a row's label with room under it for an answer, a school's name, stays a blank).
    const names = (c: CellBlank) => (c.from === 'label' && meet(c.captionRect, f.captionRect!)) || (!!c.rowLabelRect && f.rect.h <= 10 && meet(c.rowLabelRect, f.captionRect!));
    return f.source === 'cell' && !!f.captionRect && cells.some((c) => names(c) && !meet(c.box, f.rect));
  };
  for (const list of [existing, out]) {
    const keep = list.filter((f) => !gives(f));
    if (keep.length !== list.length) list.splice(0, list.length, ...keep);
  }
}

/**
 * Rows of small boxes stacked edge to edge into a grid (hours by the day under each worker, a week's
 * dates over them): each box is a cell of a table, not one character of a comb. A real comb (an account
 * number, a date written one digit a box) is a single row, or rows of many boxes. `drawn` are the page's
 * drawn boxes: a row of them on a comb, box for box, makes a grid too (a row the comb finder passed over
 * because other rectangles are drawn among its boxes).
 */
export function gridRows<T extends { rect: Rect; slots: { x: number; w: number; boxes?: { x: number; w: number }[] }[] }>(
  combs: T[],
  drawn: Rect[] = [],
): Set<T> {
  const count = (c: T) => c.slots.reduce((n, s) => n + (s.boxes?.length ?? 1), 0);
  /** A drawn box of the comb's height right over, or right under, every one of its boxes. */
  const boxedRow = (c: T) => {
    const cells = c.slots.flatMap((s) => s.boxes ?? [s]);
    const row = (at: (r: Rect) => boolean) =>
      cells.every((b) => drawn.some((r) => at(r) && Math.abs(r.x - b.x) <= 1.5 && Math.abs(r.w - b.w) <= 1.5 && Math.abs(r.h - c.rect.h) <= c.rect.h * 0.4));
    return row((r) => Math.abs(r.y + r.h - c.rect.y) <= 3) || row((r) => Math.abs(r.y - (c.rect.y + c.rect.h)) <= 3);
  };
  const out = new Set<T>();
  for (const c of combs) {
    if (count(c) > 8) continue;
    const stacked = combs.some(
      (d) =>
        d !== c &&
        count(d) === count(c) &&
        Math.abs(d.rect.x - c.rect.x) <= 1.5 &&
        Math.abs(d.rect.w - c.rect.w) <= 1.5 &&
        (Math.abs(d.rect.y - (c.rect.y + c.rect.h)) <= 3 || Math.abs(c.rect.y - (d.rect.y + d.rect.h)) <= 3),
    );
    if (stacked || boxedRow(c)) out.add(c);
  }
  return out;
}
