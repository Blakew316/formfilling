/**
 * Parts of a page the person filling it leaves alone, so no blank is placed there: areas set aside for
 * the office ("OFFICE USE ONLY") and areas painted dark (a heading band, a blacked-out cell). grid.ts and
 * tableCells.ts skip what falls in them.
 */
import type { Fill, Rect } from './types';

/**
 * Words that set a cell, column or area aside for the office ("OFFICE USE ONLY", "RESERVED FOR NUCC USE",
 * "Do not write in this space"), which the person filling the form leaves alone. A box "reserved for local
 * use" is the filer's to fill when the payer asks.
 */
export const OFFICE = /\b(?:office|official|staff|agency|internal|department)(?:al)?\s+use\b|\bdo\s+not\s+(?:write|use|fill)\b|\bfor\s+office\b|\breserved\s+for\s+(?!local\b)/i;
/** The same as a heading over an area, never an instruction such as "Do not use correction fluid". */
const OFFICE_HEADING = /\b(?:office|official|staff|agency|internal|department)(?:al)?\s+use\b|\bfor\s+office\b|\bdo\s+not\s+write\s+(?:in|below|on)\s+this\b/i;
/** How far apart a cell's top and the bottom of the cell over it may be and still be one table. */
const GAP = 6;

/** True when the last fill painted over most of the box, over its middle, is dark. */
export function shaded(r: Rect, fills: Fill[] = []): boolean {
  const x = r.x + r.w / 2;
  const y = r.y + r.h / 2;
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i].rect;
    if (x < f.x || x > f.x + f.w || y < f.y || y > f.y + f.h) continue;
    const w = Math.min(r.x + r.w, f.x + f.w) - Math.max(r.x, f.x);
    const h = Math.min(r.y + r.h, f.y + f.h) - Math.max(r.y, f.y);
    if (w * h >= r.w * r.h * 0.6) return fills[i].dark;
  }
  return false;
}

/** A printed line of text, as officeAreas reads it (a textModel Segment fits). */
export interface PrintedLine {
  text: string;
  left: number;
  right: number;
  baseline: number;
  fontSize: number;
}

const inside = (x: number, y: number, r: Rect) => x >= r.x - 0.5 && x <= r.x + r.w + 0.5 && y >= r.y - 0.5 && y <= r.y + r.h + 0.5;
const middle = (l: PrintedLine): [number, number] => [(l.left + l.right) / 2, l.baseline - l.fontSize * 0.3];

/**
 * The areas under an office heading printed in a cell: the whole box when the heading is one of the
 * things printed in it, or, when the heading sits alone in a band over a table, the table's cells under the
 * band down to the next band titled otherwise. `cells` are the page's closed cells (cells.ts findCells).
 */
export function officeAreas(cells: Rect[], lines: PrintedLine[]): Rect[] {
  const out: Rect[] = [];
  for (const l of lines) {
    if (l.text.trim().length > 40 || !OFFICE_HEADING.test(l.text)) continue;
    const home = cells.filter((c) => inside(...middle(l), c)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (!home) continue;
    const others = lines.filter((o) => o !== l && !OFFICE_HEADING.test(o.text) && inside(...middle(o), home));
    if (others.length || home.h > l.fontSize * 2.5 + 6) {
      out.push(home);
      continue;
    }
    // A band over a table: down through the cells that meet it, row by row, within its width.
    const titled = (c: Rect) =>
      c.w >= home.w * 0.8 && lines.some((o) => !OFFICE_HEADING.test(o.text) && inside(...middle(o), c) && c.h <= o.fontSize * 2.5 + 6);
    const taken = [home];
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of cells) {
        if (taken.includes(c) || c.y < home.y || c.x < home.x - 2 || c.x + c.w > home.x + home.w + 2) continue;
        if (!taken.some((t) => Math.abs(c.y - (t.y + t.h)) <= GAP && c.x < t.x + t.w && t.x < c.x + c.w) || titled(c)) continue;
        taken.push(c);
        grew = true;
      }
    }
    const x = Math.min(...taken.map((t) => t.x));
    const y = Math.min(...taken.map((t) => t.y));
    out.push({ x, y, w: Math.max(...taken.map((t) => t.x + t.w)) - x, h: Math.max(...taken.map((t) => t.y + t.h)) - y });
  }
  return out;
}

/** True when the middle of `r` lies in one of the areas. */
export function inArea(r: Rect, areas: Rect[]): boolean {
  return areas.some((a) => inside(r.x + r.w / 2, r.y + r.h / 2, a));
}
