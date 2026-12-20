/**
 * The small squares a page draws, however the PDF drew them: a square path (extract.ts `boxes`), a rectangle
 * path of up to 30pt (`cells`), or four separate strokes that meet at the corners (the `h` and `v` rules). Short
 * wide boxes ("[______] YES") come along as bars. Copies drawn over each other (a fill and its outline, a box
 * and its shadow, an inner frame) count once, as the largest. Used by drawnChecks.ts, which decides which of
 * them are checkboxes.
 */
import type { Rect, Rules } from './types';

/** A drawn square, or a short wide box (`bar`) that only a Yes or No beside it makes a checkbox. */
export interface Drawn extends Rect {
  bar: boolean;
}

/** Sides of a square that can be a checkbox, in points. */
const SIDE_MIN = 6;
const SIDE_MAX = 26;
/** The longest bar taken as a Yes / No box. */
const BAR_MAX = 82;

/** Close to square: sides within 6–26pt and about equal. */
export const isSquare = (r: Rect) => Math.min(r.w, r.h) >= SIDE_MIN && Math.max(r.w, r.h) <= SIDE_MAX && Math.abs(r.w - r.h) <= Math.max(2.6, 0.2 * Math.max(r.w, r.h));

/** A short wide box: about a line of text high and up to BAR_MAX long. */
const isBar = (r: Rect) => r.h >= 8 && r.h <= 20 && r.w > r.h * 1.3 && r.w <= BAR_MAX;

/**
 * Rectangles drawn as four separate strokes: a top and a bottom rule of one length, joined at both ends by
 * upright rules. Only squares and bars are returned.
 */
export function strokeRects(rules: Rules): Rect[] {
  const near = (a: number, b: number) => Math.abs(a - b) <= 1.2;
  const hs = rules.h.filter((l) => l.x2 - l.x1 >= SIDE_MIN - 1 && l.x2 - l.x1 <= BAR_MAX + 1).sort((a, b) => a.y - b.y);
  const byX = new Map<number, Rules['v']>();
  for (const v of rules.v) {
    if (v.y2 - v.y1 < SIDE_MIN - 1 || v.y2 - v.y1 > SIDE_MAX + 2) continue;
    const k = Math.round(v.x);
    byX.set(k, [...(byX.get(k) ?? []), v]);
  }
  const upright = (x: number, y1: number, y2: number) =>
    [-1, 0, 1].some((d) => (byX.get(Math.round(x) + d) ?? []).some((v) => near(v.x, x) && v.y1 <= y1 + 1.5 && v.y2 >= y2 - 1.5));
  const out: Rect[] = [];
  for (let i = 0; i < hs.length; i++) {
    const top = hs[i];
    for (let j = i + 1; j < hs.length; j++) {
      const bottom = hs[j];
      const dy = bottom.y - top.y;
      if (dy > SIDE_MAX + 1) break;
      if (dy < SIDE_MIN - 1 || !near(top.x1, bottom.x1) || !near(top.x2, bottom.x2)) continue;
      if (!upright(top.x1, top.y, bottom.y) || !upright(top.x2, top.y, bottom.y)) continue;
      const x = Math.min(top.x1, bottom.x1);
      const r = { x, y: top.y, w: Math.max(top.x2, bottom.x2) - x, h: dy };
      if (isSquare(r) || isBar(r)) out.push(r);
    }
  }
  return out;
}

/**
 * Every square and bar the page draws, one per place. A square that touches another of its size in a row or
 * a column belongs to a comb or a table grid, and is left out.
 */
export function drawnSquares(rules: Rules | undefined): Drawn[] {
  if (!rules) return [];
  const all: Rect[] = [...rules.boxes, ...(rules.cells ?? []).filter((r) => isSquare(r) || isBar(r)), ...strokeRects(rules)];
  const kept: Rect[] = [];
  for (const r of [...all].sort((a, b) => b.w * b.h - a.w * a.h)) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    if (kept.some((k) => Math.abs(k.x + k.w / 2 - cx) <= 2 && Math.abs(k.y + k.h / 2 - cy) <= 2 && k.w - r.w < 4 && k.h - r.h < 4)) continue;
    kept.push(r);
  }
  const touching = (a: Rect, b: Rect) => {
    const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
    const gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    const row = Math.abs(a.y - b.y) <= 1.5 && Math.abs(a.h - b.h) <= 1.5 && gx >= -1 && gx <= Math.max(1.5, a.w * 0.35);
    const col = Math.abs(a.x - b.x) <= 1.5 && Math.abs(a.w - b.w) <= 1.5 && gy >= -1 && gy <= Math.max(1.5, a.h * 0.2);
    return row || col;
  };
  return kept
    .filter((r) => isBar(r) || !kept.some((o) => o !== r && !isBar(o) && touching(r, o)))
    .map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, bar: isBar(r) }));
}
