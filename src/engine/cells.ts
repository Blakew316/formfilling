/**
 * The closed cells of a page's drawn grid: rectangles with a rule on each side, found from the page's
 * horizontal and vertical rules (src/pdf/extract.ts), however the PDF drew them: one rectangle per cell,
 * strokes shared between neighbours, or a table's long rules crossing each other. Used by tableCells.ts
 * to find the boxes and table cells a person writes in.
 *
 * A cell is the smallest rectangle closed by rules that run its whole side: a rule that stops part way
 * across (an underline under a caption, a tick) does not split it. Cells can sit inside one another (a
 * white box drawn on a shaded band); tableCells.ts sorts those out.
 */
import type { Rect, Rules } from './types';

type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

/** How far apart a rule's end and the rule it meets may be drawn and still close a corner. */
const MEET = 2.5;
/** The narrowest side a cell can have: a narrower strip is the gap between double rules. */
const MIN_SIDE = 4;

/** Joins collinear pieces of a drawn horizontal line into one (cells usually draw their borders separately). */
export function mergeH(lines: HLine[]): HLine[] {
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const out: HLine[] = [];
  for (const l of sorted) {
    const last = out.find((o) => Math.abs(o.y - l.y) < 1 && l.x1 <= o.x2 + 2 && l.x2 >= o.x1 - 2);
    if (last) {
      last.x1 = Math.min(last.x1, l.x1);
      last.x2 = Math.max(last.x2, l.x2);
    } else out.push({ ...l });
  }
  return out;
}

/** Joins collinear pieces of a drawn vertical line into one. */
export function mergeV(lines: VLine[]): VLine[] {
  const sorted = [...lines].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const out: VLine[] = [];
  for (const l of sorted) {
    const last = out.find((o) => Math.abs(o.x - l.x) < 1 && l.y1 <= o.y2 + 2 && l.y2 >= o.y1 - 2);
    if (last) {
      last.y1 = Math.min(last.y1, l.y1);
      last.y2 = Math.max(last.y2, l.y2);
    } else out.push({ ...l });
  }
  return out;
}

/** Every closed cell, top to bottom and left to right. `hs` and `vs` are the page's rules with collinear pieces joined (mergeH, mergeV). */
export function findCells(hs: HLine[], vs: VLine[]): Rect[] {
  const H = hs.filter((l) => l.x2 - l.x1 >= MIN_SIDE).sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const V = vs.filter((l) => l.y2 - l.y1 >= MIN_SIDE).sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const ys = H.map((l) => l.y);
  const out: Rect[] = [];
  for (const top of H) {
    // Rules going down from the top rule, left to right; two drawn on top of each other count once.
    const down: VLine[] = [];
    for (const v of V) {
      if (v.x < top.x1 - MEET || v.x > top.x2 + MEET || v.y1 > top.y + MEET || v.y2 < top.y + MIN_SIDE) continue;
      const last = down[down.length - 1];
      if (last && v.x - last.x < 1) {
        if (v.y2 > last.y2) down[down.length - 1] = v;
      } else down.push(v);
    }
    const from = lowerBound(ys, top.y + MIN_SIDE);
    for (let i = 0; i < down.length; i++) {
      const left = down[i];
      for (let j = i + 1; j < down.length; j++) {
        const right = down[j];
        if (right.x - left.x < MIN_SIDE) continue;
        const reach = Math.min(left.y2, right.y2) + MEET;
        let bottom: HLine | undefined;
        for (let k = from; k < H.length && H[k].y <= reach; k++) {
          const b = H[k];
          if (b.x1 <= left.x + MEET && b.x2 >= right.x - MEET) {
            bottom = b;
            break;
          }
        }
        if (bottom) {
          out.push({ x: left.x, y: top.y, w: right.x - left.x, h: bottom.y - top.y });
          break;
        }
        // The left rule stops before anything closes the cell: no cell starts at it under this top.
        if (right.y2 >= left.y2) break;
      }
    }
  }
  return distinct(out);
}

/** The first index whose value is at least `v` in an ascending list. */
function lowerBound(sorted: number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** One of each cell: the same rectangle drawn twice (an outline and a fill) is kept once, the larger. */
function distinct(cells: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const c of cells.sort((a, b) => b.w * b.h - a.w * a.h)) {
    const same = out.some((o) => Math.abs(o.x - c.x) <= 2 && Math.abs(o.y - c.y) <= 2 && Math.abs(o.x + o.w - c.x - c.w) <= 2 && Math.abs(o.y + o.h - c.y - c.h) <= 2);
    if (!same) out.push(c);
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * True when `inner` lies inside `outer` (to within a point) and is smaller: a box drawn within a cell or
 * band, however little room it leaves (a form field's white box drawn just inside its table cell).
 */
export function within(inner: Rect, outer: Rect): boolean {
  return (
    inner !== outer &&
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1 &&
    inner.w * inner.h < outer.w * outer.h
  );
}
