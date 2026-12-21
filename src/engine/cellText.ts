/**
 * Printed text read inside a page's ruled cells, for grid.ts's captioned cells: a caption run on into the
 * next cell is cut at the rule between them, and a row of a table of printed text (an "if… then…" chart)
 * is told apart from a form's row, so the space a short cell leaves beside a long one is not a blank.
 */
import { clip } from './cellWords';
import type { Segment } from './textModel';
import type { Rules } from './types';

/**
 * A caption run on past a cell's side into the next cell ("STATE  8. RESERVED FOR NUCC USE"), cut at each
 * rule it crosses: one caption per cell.
 */
export function cutAtRules(s: Segment, vs: Rules['v']): Segment[] {
  const cuts = vs.filter((v) => v.x > s.left + 1 && v.x < s.right - 1 && v.y1 <= s.baseline - s.fontSize * 0.7 && v.y2 >= s.baseline - 1).map((v) => v.x);
  if (!cuts.length) return [s];
  const edges = [s.left - 1, ...cuts.sort((a, b) => a - b), s.right + 1];
  const out: Segment[] = [];
  for (let i = 1; i < edges.length; i++) {
    const p = clip(s, edges[i - 1], edges[i]);
    const a = p ? p.text.search(/\S/) : -1;
    if (!p || a < 0) continue;
    const b = p.text.trimEnd().length - 1;
    out.push({ ...p, text: p.text.slice(a, b + 1), x0: p.x0.slice(a, b + 1), x1: p.x1.slice(a, b + 1), left: p.x0[a], right: p.x1[b] });
  }
  return out;
}

/**
 * Words that read on as running text rather than name a blank: the end of a sentence (a full stop after a
 * word, not "No."), a list's bullet, leader dots leading on to the next column, or a lower-case start.
 */
const RUNNING = /(?:\p{L}{4,}|\d)\.[\d¹²³⁴⁵⁶⁷⁸⁹⁰]*["”’)]*$|^[•▪●◦‣]\s*|(?:\.\s?){3}$|…$|^\p{Ll}/u;

/** A captioned cell's row: the cell's sides, and the rules over and under the row with their extent. */
export interface CellRow {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Where the row's rules start and end across the page: the table's width. */
  x1: number;
  x2: number;
}

/**
 * True when a caption heads a cell of a table of printed text: it reads on as text, and beside it in the
 * same row another cell holds more lines of text, from the row's top rule down to its bottom one, so the
 * row is as tall as that text and the space under the caption is only what is left over.
 * A form's row of captioned cells has captions at the top of each cell and room under all of them.
 */
export function textRow(seg: Segment, row: CellRow, segments: Segment[]): boolean {
  if (!RUNNING.test(seg.text.trim())) return false;
  const inRow = (s: Segment) => s !== seg && s.baseline > row.top + 1 && s.baseline <= row.bottom + 1;
  // The caption's own lines: it and any printed over it in its cell.
  const own = new Set([seg, ...segments.filter((s) => inRow(s) && s.baseline < seg.baseline - 2 && s.left < row.right && s.right > row.left)].map((s) => Math.round(s.baseline))).size;
  // The other cells' lines in the row, within the table, grouped by where their lines start (a bullet's
  // first line starts a little right of the lines under it).
  const beside = segments.filter((s) => inRow(s) && s.left >= row.x1 - 2 && s.right <= row.x2 + 2 && (s.left >= row.right - 2 || s.right <= row.left + 2));
  const columns: Segment[][] = [];
  for (const s of beside) {
    const col = columns.find((c) => Math.abs(c[0].left - s.left) <= 12);
    if (col) col.push(s);
    else columns.push([s]);
  }
  return columns.some((col) => {
    const lines = new Set(col.map((s) => Math.round(s.baseline))).size;
    const first = Math.min(...col.map((s) => s.baseline));
    const last = Math.max(...col.map((s) => s.baseline));
    const size = Math.max(...col.map((s) => s.fontSize));
    return lines >= 2 && lines > own && first - row.top <= size * 2.2 && row.bottom - last <= size * 2;
  });
}
