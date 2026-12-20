/**
 * A page's closed cells as a tree, each holding the words printed in it: the shape tableCells.ts reads to
 * tell a table's headings, labels and empty cells apart. A cell drawn inside another (a white box on a
 * band) is that cell's kid; a cell holding nothing but one other cell is one cell drawn twice, and one whose
 * cells inside hold only words (a heading with each line boxed) holds those words itself.
 */
import { wordX, wordY, type Word } from './cellWords';
import { within } from './cells';
import type { Rect } from './types';

/** One cell of the grid, with cells drawn round it on their own (a band behind a white box) folded into it. */
export interface Unit {
  /** The outermost outline: where it meets its neighbours. */
  frame: Rect;
  /** The innermost outline: where the answer goes. */
  box: Rect;
  words: Word[];
  kids: Unit[];
  parent?: Unit;
}

/**
 * How wide a gap between two cells may be and still have them meet: the space between double rules, or
 * between a form field's box and the table cell it is drawn in. A narrower strip is never a cell.
 */
export const GAP = 6;
/** A sign-here mark printed where the signature starts. */
export const SIGN = /^[xX\u2717\u00d7]$/;

const inRect = (x: number, y: number, r: Rect, pad = 0.5) => x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

/**
 * The page's cells (cells.ts findCells) as a tree: each with the cells drawn inside it and the words
 * printed in it but in none of those. Words in no cell are `free`.
 */
export function buildUnits(found: Rect[], words: Word[]): { units: Unit[]; free: Word[] } {
  const cells = found.filter((c) => c.w >= GAP && c.h >= GAP).sort((a, b) => a.w * a.h - b.w * b.h);
  const units: Unit[] = cells.map((c) => ({ frame: c, box: c, words: [], kids: [] }));
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      if (within(units[i].frame, units[j].frame)) {
        units[i].parent = units[j];
        units[j].kids.push(units[i]);
        break;
      }
    }
  }
  const free: Word[] = [];
  for (const w of words) {
    const x = wordX(w);
    const y = wordY(w);
    // The smallest cell holding the word's middle (cells are sorted smallest first).
    const home = units.find((u) => inRect(x, y, u.frame));
    if (home) home.words.push(w);
    else free.push(w);
  }
  // A sign-here "X" alone at the start of a wide cell marks where to sign: the cell is still empty.
  for (const u of units) {
    const printed = u.words.filter((w) => !w.answer);
    const w = printed[0];
    if (printed.length !== 1 || !SIGN.test(w.text) || w.x0 - u.frame.x > u.frame.w * 0.3 || u.frame.w < (w.x1 - w.x0) * 6) continue;
    u.words = u.words.map((x) => (x === w ? { ...w, mark: true } : x));
  }
  // A cell holding nothing but one other cell is that cell drawn twice (a white box on a band, an outline
  // round a fill): one unit, met by its neighbours at the outer outline and written in at the inner.
  const gone = new Set<Unit>();
  for (const u of units) {
    if (u.kids.length !== 1 || u.words.length) continue;
    const kid = u.kids[0];
    kid.frame = u.frame;
    kid.parent = u.parent;
    if (u.parent) u.parent.kids = u.parent.kids.map((k) => (k === u ? kid : k));
    gone.add(u);
  }
  // A cell whose cells inside all hold words and nothing else is a heading with each of its lines boxed
  // ("HOURS WORKED" over "EACH DAY"): one cell holding those words, which head the column under it.
  for (const u of units) {
    if (gone.has(u) || u.kids.length < 2 || !u.kids.every((k) => !k.kids.length && k.words.some((w) => !w.answer))) continue;
    for (const k of u.kids) {
      u.words.push(...k.words);
      gone.add(k);
    }
    u.kids = [];
  }
  return { units: units.filter((u) => !gone.has(u)), free };
}
