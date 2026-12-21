/**
 * The boxes and table cells a person writes in, each named by its printed words: a table's empty cell
 * by its column's heading and its row's label ("Date of service" on row "2"), a box by the caption in the
 * cell beside it, or by the words printed just over, before or under it. Works from the page's closed
 * cells (cells.ts) and its words, upright or on their side (sideways.ts), so it reads the same however the
 * PDF drew the grid. grid.ts turns what it finds into blanks.
 *
 * A cell is only a blank when it is empty and something printed names it: an empty cell no words name
 * (a spacer column, a shaded corner) is left alone, so no blank is ever titled "Blank".
 */
import { boxOf, clip, content, headingLines, named, pageWords, phrase, runs, topBottom, wordY, type Word } from './cellWords';
import { outsideCaption, type Caption, type CaptionFrom } from './boxCaptions';
import { buildUnits, GAP, SIGN, type Unit } from './cellTree';
import { within } from './cells';
import { OFFICE, shaded } from './setAside';
import type { Segment } from './textModel';
import type { Fill, Rect } from './types';

export { pageWords, type Word };

/** A cell someone writes in, with the printed words that name it. */
export interface CellBlank {
  /** The cell's drawn box. */
  box: Rect;
  /** Where the answer starts: past a "$", "#" or sign-here "X" printed at the start of the cell. */
  start: number;
  caption: string;
  captionRect: Rect;
  /** Its row's label or number, and its place under a heading over several columns, when its caption repeats. */
  section: string;
  /** The label of its row, when the caption is its column's heading: what grid.ts weighs the heading against. */
  rowLabel?: string;
  /** Where its row's label is printed, in the cell that starts its row. */
  rowLabelRect?: Rect;
  /** One of several blanks under one heading: a table's rows, never filled with the signer's own details. */
  repeated: boolean;
  /** Where the caption is printed: in the cell over it, the cell before it, or just over, before, under or after its box. */
  from: CaptionFrom;
  /** A square drawn for a tick, named by the option printed right after it. */
  tick?: boolean;
  /** Decoration printed in the cell ("$", "/  /"), clipped to it, for the blank's template. */
  inside: Segment[];
}

/** How far apart two drawn edges may be and still be one shared edge. */
const EDGE = 2.5;
/** Words that mark a table's sample row, which shows how to fill it in and names nothing. */
const SAMPLE = /^(?:example|examples|e\.g\.?|sample|ex\.)[:.]?$/i;
/** A caption longer than this is instructions, not the name of a blank. */
const MAX_CAPTION = 140;
/**
 * Small words that never name a blank on their own ("or" printed between two boxes). Words that join a
 * blank to the one before it ("from ___ to ___", "at ___") do, as the guide reads them.
 */
const FILLER = /^(?:or|of|the|a|an|in|by|for|with|if|is|be|per)$/i;

const cx = (r: Rect) => r.x + r.w / 2;
const cy = (r: Rect) => r.y + r.h / 2;
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;

/** Positions in order, with those within GAP of each other counted once: a table's columns or rows. */
function clusters(xs: number[]): number[] {
  const out: number[] = [];
  for (const x of [...xs].sort((a, b) => a - b)) if (!out.length || x - out[out.length - 1] > GAP) out.push(x);
  return out;
}

export interface TableInput {
  /** The page's closed cells (cells.ts findCells). */
  cells: Rect[];
  /** Small squares and comb boxes drawn on the page (Rules.boxes and Rules.cells). */
  squares: Rect[];
  /** Comb boxes that take one character each: their cells are a comb's, not blanks of their own. */
  combs: Rect[];
  words: Word[];
  segments: Segment[];
  /** The page already reads as a form (captioned cells found on it): a few empty cells among many captions are its blanks. */
  form?: boolean;
  /** The page's filled areas (Rules.fills): a cell painted dark is a band or heading, not paper to write on. */
  fills?: Fill[];
}

/** Every empty cell of the page's grids that printed words name. */
export function tableCells({ cells, squares, combs, words, segments, form, fills }: TableInput): CellBlank[] {
  const { units, free } = buildUnits(cells, words);
  if (!units.length) return [];
  const byParent = new Map<Unit | undefined, Unit[]>();
  for (const u of units) byParent.set(u.parent, [...(byParent.get(u.parent) ?? []), u]);
  const siblings = (u: Unit) => byParent.get(u.parent) ?? [];
  const area = (u: Unit) => u.frame.w * u.frame.h;
  /** Nothing printed in it and nothing drawn in it: a blank, or a gap in a table. */
  const empty = (u: Unit) => !u.kids.length && !content(u.words);
  const tickBox = (r: Rect) => r.w <= 20 && r.h <= 20 && Math.abs(r.w - r.h) <= 3;
  /** One of a row of such cells meeting edge to edge: a cell of a grid (hours by the day), not a tick box. */
  const gridCell = (u: Unit) =>
    siblings(u).some((s) => s !== u && empty(s) && sameRow(s.frame, u.frame) && (Math.abs(right(s.frame) - u.frame.x) <= EDGE || Math.abs(right(u.frame) - s.frame.x) <= EDGE));
  /** The option printed right after a square too big for the page's squares, on its row, in its cell or the next. */
  const tick = (u: Unit): Word[] | null => {
    const r = u.box;
    if (!tickBox(r) || r.w <= 14 || r.h <= 14 || gridCell(u)) return null;
    const next = after(u, cy(u.frame));
    const pool = [...(u.parent ? u.parent.words : free), ...(next && sameRow(next.frame, u.frame, GAP) ? next.words : [])];
    const row = pool.filter((w) => !w.answer && w.up === undefined && wordY(w) >= r.y - 1 && wordY(w) <= bottom(r) + 1 && w.x0 >= right(r) - 1);
    const first = runs(row).sort((a, b) => a[0].x0 - b[0].x0)[0];
    if (!first || first[0].x0 - right(r) >= 12 || !named(first)) return null;
    // A box heading a paragraph, or a long instruction, is a checklist's reminder of what to enclose.
    const end = Math.max(...first.map((w) => w.y1));
    const under = pool.filter((w) => w.y0 >= end - 1 && w.y0 - end < first[0].fontSize * 2.2 && w.x1 > r.x && w.x0 < Math.max(...first.map((x) => x.x1)) + 20);
    return first.length > 10 || under.length >= 4 ? null : first;
  };
  const sameColumn = (a: Rect, b: Rect, tol = EDGE) => Math.abs(a.x - b.x) <= tol && Math.abs(right(a) - right(b)) <= tol;
  const sameRow = (a: Rect, b: Rect, tol = EDGE) => Math.abs(a.y - b.y) <= tol && Math.abs(bottom(a) - bottom(b)) <= tol;
  /** The neighbour among `cands` that meets the cell: one sharing its edge first, then the smallest. */
  const meeting = (cands: Unit[], gap: (s: Unit) => number) =>
    cands.filter((s) => gap(s) <= GAP).sort((a, b) => Number(gap(a) > EDGE) - Number(gap(b) > EDGE) || area(a) - area(b))[0];
  const spans = (s: Unit, x: number) => s.frame.x - 1 <= x && right(s.frame) + 1 >= x;
  const spansY = (s: Unit, y: number) => s.frame.y - 1 <= y && bottom(s.frame) + 1 >= y;
  /** How much of the smaller of two cells the other covers. */
  const overlapShare = (a: Rect, b: Rect) =>
    (Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y))) /
    Math.min(a.w * a.h, b.w * b.h);
  const above = (u: Unit, x: number) =>
    meeting(siblings(u).filter((s) => s !== u && bottom(s.frame) <= u.frame.y + EDGE && spans(s, x)), (s) => u.frame.y - bottom(s.frame));
  const below = (u: Unit, x: number) =>
    meeting(siblings(u).filter((s) => s !== u && s.frame.y >= bottom(u.frame) - EDGE && spans(s, x)), (s) => s.frame.y - bottom(u.frame));
  const before = (u: Unit, y: number) =>
    meeting(siblings(u).filter((s) => s !== u && right(s.frame) <= u.frame.x + EDGE && spansY(s, y)), (s) => u.frame.x - right(s.frame));
  const after = (u: Unit, y: number) =>
    meeting(siblings(u).filter((s) => s !== u && s.frame.x >= right(u.frame) - EDGE && spansY(s, y)), (s) => s.frame.x - right(u.frame));
  /** A row that only shows how to fill the table in ("Example: John Smith …"). */
  const sampleRow = (u: Unit) => siblings(u).some((s) => sameRow(s.frame, u.frame) && s.words.some((w) => !w.answer && SAMPLE.test(w.text)));
  const printedWords = (u: Unit) => u.words.filter((w) => !w.answer && !w.mark);

  /**
   * A thin row of cells laid over a taller row ruled the same way, such as a claim form's shaded line over
   * each service line: one strip for notes across the columns, not a cell of each.
   */
  const band = (u: Unit): boolean => {
    const r = u.frame;
    if (r.h > 11) return false;
    const row = siblings(u).filter((s) => sameRow(s.frame, r) && empty(s));
    if (row.length < 3) return false;
    const under = siblings(u).filter((s) => Math.abs(s.frame.y - bottom(r)) <= EDGE && s.frame.h >= r.h * 1.25);
    return row.filter((c) => under.some((s) => sameColumn(s.frame, c.frame))).length >= 3;
  };

  // Which cells take an answer: empty, big enough to write in, not a comb's box or a tick box on its own.
  const blank = (u: Unit) => {
    const r = u.box;
    if (!empty(u) || r.w < 10 || r.h < 9 || r.w * r.h > 250000) return false;
    // A strip far taller than it is wide is the gap between two columns, not a place to write.
    if (r.w < 20 && r.h > r.w * 3) return false;
    if (band(u) || shaded(r, fills)) return false;
    if (combs.some((c) => r.x < right(c) && c.x < right(r) && r.y < bottom(c) && c.y < bottom(r))) return false;
    // A box drawn in the cell (a tick box beside its label) makes it a label's; a fill laid in from the cell's
    // own top or bottom edge is the cell's paint.
    const onEdge = (s: Rect) => Math.abs(s.y - r.y) <= 2 || Math.abs(bottom(s) - bottom(r)) <= 2;
    if (squares.some((s) => within(s, r) && s.w * s.h < r.w * r.h * 0.5 && !onEdge(s))) return false;
    if (u.words.some((w) => w.answer)) return false;
    // An empty outline laid over a cell with words, a little apart from it, is that cell drawn twice.
    if (siblings(u).some((s) => s !== u && named(s.words) && overlapShare(s.frame, u.frame) >= 0.6)) return false;
    // A small square in a row of such cells is a cell of a grid; on its own, a tick box: one too big for the
    // page's squares (Rules.boxes) is named by its option here, a smaller one is the check boxes' to find.
    if (tickBox(r) && !gridCell(u)) return !!tick(u) || r.w > 16 || r.h > 16;
    return true;
  };
  const blanks = units.filter(blank);

  /** Up the column through its empty cells to the cell that heads it, and the topmost empty cell passed. */
  const head = (u: Unit): { header?: Unit; top: Unit } => {
    let cur = u;
    // The column's extent: the cell's own, or that of the cell holding its box once the walk leaves it.
    let col = u.frame;
    const x = cx(u.frame);
    for (;;) {
      const a = above(cur, x);
      if (!a) {
        // Out of the top of an unnamed cell holding a column of boxes (two rows' boxes in one tall cell): on up from it.
        const p = cur.parent;
        if (p && !named(p.words) && p.kids.every((k) => k.frame.x < right(cur.frame) && cur.frame.x < right(k.frame))) {
          cur = p;
          col = p.frame;
          continue;
        }
        return { top: cur };
      }
      if (named(a.words) && !sampleRow(a)) return { header: a, top: cur };
      // Pass up through the column's other cells (filled in, empty, a sample, or one split in two), never into
      // a cell that mostly lies over other columns.
      const shared = Math.min(right(a.frame), right(col)) - Math.max(a.frame.x, col.x);
      if (shared < Math.min(a.frame.w, col.w) * 0.6 || a.frame.w > col.w * 1.6 + 6) return { top: cur };
      if (a.kids.length) {
        // A cell holding boxes of its own: on up through its lowest box in this column, if it has one.
        const k = a.kids.filter((c) => spans(c, x)).sort((p, q) => bottom(q.frame) - bottom(p.frame))[0];
        if (!k || k.kids.length || named(k.words)) return { top: cur };
        cur = k;
        continue;
      }
      cur = a;
    }
  };
  /** Back along the row through its empty cells to the cell that labels it, and whether it is right beside. */
  const label = (u: Unit): { label?: Unit; next: boolean } => {
    let cur = u;
    const y = cy(u.frame);
    for (;;) {
      let b = before(cur, y);
      if (!b) return { next: false };
      // A label's own outline drawn over an empty cell of the row, a little apart from it: the words label the row.
      if (!named(b.words)) b = siblings(cur).find((s) => named(s.words) && spansY(s, y) && right(s.frame) <= cur.frame.x + GAP && overlapShare(s.frame, b!.frame) >= 0.6) ?? b;
      // Words set on their side in a cell taller than the row head the column under them, or a group of rows.
      if (named(b.words) && !sameRow(b.frame, u.frame, GAP) && printedWords(b).every((w) => w.up !== undefined)) return { next: false };
      // A cell with a box of its own drawn in it ("EIN: [   ]") names that box, not the cell after it.
      if (named(b.words)) return b.kids.length ? { next: false } : { label: b, next: cur === u };
      if (b.kids.length || !sameRow(b.frame, u.frame, GAP)) return { next: false };
      cur = b;
    }
  };
  /**
   * A cell with its caption at its top and room under it for the answer: a blank of its own (grid.ts reads
   * those), which names the row it is in but not the cell after it.
   */
  const captioned = (u: Unit): boolean => {
    const ws = printedWords(u).filter((w) => w.up === undefined);
    if (!ws.length) return false;
    const top = Math.min(...ws.map((w) => w.y0));
    return top - u.frame.y <= 4 && bottom(u.frame) - Math.max(...ws.map((w) => w.y1)) >= 8;
  };
  /** A narrow empty cell after a much wider empty one: the space left at the end of a row, not a blank. */
  const spacer = (u: Unit): boolean => {
    if (u.frame.w >= 30) return false;
    const b = before(u, cy(u.frame));
    return !!b && empty(b) && b.frame.w >= u.frame.w * 3;
  };
  /** The empty corner of a table: left of its column headings and over its row labels. */
  const corner = (u: Unit): boolean => {
    const r = after(u, cy(u.frame));
    const d = below(u, cx(u.frame));
    return !!r && !!d && named(r.words) && named(d.words) && sameRow(r.frame, u.frame, GAP) && sameColumn(d.frame, u.frame, GAP);
  };

  /**
   * A header's words for one column under it: all of them over a column of its own; over several, the run
   * printed over this one. Null when the words name a box drawn in the header cell itself, not the column.
   */
  const headerWords = (h: Unit, col: Rect): { words: Word[]; spanning: boolean } | null => {
    let ws = printedWords(h);
    if (h.kids.length) {
      // Words printed under the cells drawn inside the header (a heading under a row of date boxes) head the
      // column; words beside or over a box drawn in the cell are that box's own caption.
      const kidsBottom = Math.max(...h.kids.map((k) => bottom(k.frame)));
      const under = ws.filter((w) => w.y0 >= kidsBottom - 1);
      if (!named(under)) return null;
      ws = under;
    }
    if (h.frame.w <= col.w * 1.6 + 6) return { words: headingLines(ws), spanning: false };
    const own = runs(ws).filter((r) => {
      const x0 = Math.min(...r.map((w) => w.x0));
      const x1 = Math.max(...r.map((w) => w.x1));
      return x0 >= col.x - 6 && x1 <= right(col) + 6 && named(r);
    });
    if (own.length) {
      // The run nearest the column, with any run stacked right over it in the column.
      const lowest = Math.max(...own.map((r) => r[0].baseline));
      return { words: own.filter((r) => lowest - r[0].baseline < r[0].fontSize * 2.6).flat(), spanning: false };
    }
    return { words: ws, spanning: true };
  };

  /** Printed words just over, before or under a box, outside any other cell: in the cell holding it, or on the page. */
  const outside = outsideCaption({ units, free, siblings });

  // Name every blank, keeping what heads it, to number a table's rows and columns afterwards.
  interface Named extends Caption {
    u: Unit;
    /** What heads its column: the header cell, or the first word of the heading printed over the column. */
    group?: object;
    label?: string;
    labelRect?: Rect;
  }
  const done: Named[] = [];
  /** Words that can name a blank: some letters, not instructions, not the office's, not "or" or a sign-here "X". */
  const nameable = (ws: Word[]) => {
    const c = phrase(ws);
    if (!/\p{L}/u.test(c) || c.length > MAX_CAPTION || OFFICE.test(c) || SIGN.test(c)) return false;
    return !c.split(/\s+/).every((t) => !/\p{L}/u.test(t) || FILLER.test(t.replace(/[^\p{L}\p{N}]/gu, '')));
  };
  for (const u of blanks) {
    const option = tick(u);
    if (option) {
      done.push({ u, words: option, from: 'right', spanning: false });
      continue;
    }
    const { header, top } = head(u);
    // A column the office fills in, whether its heading is in a cell or printed over the table.
    const heading = header ? printedWords(header) : (outside(top, 'above')?.words ?? []);
    if (OFFICE.test(phrase(heading))) continue;
    const side = label(u);
    const rowLabel = side.label && nameable(printedWords(side.label)) ? phrase(printedWords(side.label)) : undefined;
    const labelRect = rowLabel ? boxOf(printedWords(side.label!)) : undefined;
    let use: Named | null = null;
    // The empty corner of a table, under a title over the whole table if anything.
    if (!side.next && (!header || header.frame.w > u.frame.w * 1.6 + 6) && corner(u)) continue;
    if (header) {
      // A heading that also runs over the row's label is a section's title over a form's rows, not the column's.
      const overLabel = side.label && header.frame.x <= cx(side.label.frame) && right(header.frame) >= cx(side.label.frame);
      const hw = overLabel ? null : headerWords(header, u.frame);
      if (hw && nameable(hw.words)) use = { u, words: hw.words, from: 'header', spanning: hw.spanning, group: header, label: rowLabel, labelRect };
    }
    // The label before it, or before the row's empty cells it follows ("17a. [qualifier] [number]"), unless it
    // is the narrow space left at the end of a row after a wide cell.
    if (!use && side.label && (side.next || !spacer(u)) && !captioned(side.label) && nameable(printedWords(side.label))) use = { u, words: printedWords(side.label), from: 'label', spanning: false };
    if (!use) {
      // Its own caption beside it, else the words over its column's top cell.
      const own = outside(u);
      if (own && nameable(own.words) && (top === u || own.from === 'left')) use = { u, ...own, group: own.from === 'above' ? own.words[0] : undefined, label: rowLabel, labelRect };
      else if (top !== u) {
        const t = outside(top, 'above');
        if (t && nameable(t.words)) use = { u, ...t, from: 'header', group: t.words[0], label: rowLabel, labelRect };
      }
    }
    if (use) done.push(use);
  }

  // A table of printed facts (a price list, a schedule of terms) has an empty cell here and there; a form's
  // cells are largely empty ones and the captions that name them.
  const worded = units.filter((u) => named(u.words)).length;
  if (!form && done.length < 6 && done.length < (worded + done.length) * 0.25) return [];

  // Blanks under one heading are a table's column: told apart by their row's label, else their row's number.
  const column = new Map<object, Named[]>();
  for (const d of done) if (d.group) column.set(d.group, [...(column.get(d.group) ?? []), d]);
  const out: CellBlank[] = [];
  for (const d of done) {
    const mates = d.group ? (column.get(d.group) ?? []) : [];
    const parts: string[] = [];
    let words = d.words;
    if (d.spanning) {
      // A heading over several columns: which of its columns, counted from the left.
      const xs = clusters(mates.map((m) => cx(m.u.frame)));
      if (xs.length > 1) parts.push(String(xs.findIndex((x) => Math.abs(x - cx(d.u.frame)) <= GAP) + 1));
    }
    let rowLabel = d.from === 'header' ? d.label : undefined;
    if (d.label && d.from === 'header') {
      // A label printed on every group of rows ("ST" and "OT" under each worker) is counted too; it tells
      // which entry of the group the row is, not what is written in it.
      const same = mates.filter((m) => m.label === d.label && Math.abs(cx(m.u.frame) - cx(d.u.frame)) <= GAP).sort((a, b) => a.u.frame.y - b.u.frame.y);
      parts.unshift(same.length > 1 ? `${same.indexOf(d) + 1} · ${d.label}` : d.label);
      if (same.length > 1) rowLabel = undefined;
    } else {
      // Otherwise the table's row, counted down the rows that have blanks under the heading, unless the
      // heading names its two rows ("(TOP) DAYS OF WORK WEEK (BOTTOM) DATES").
      const rows = clusters(mates.map((m) => m.u.frame.y));
      const row = rows.findIndex((y) => Math.abs(y - d.u.frame.y) <= GAP);
      const halves = rows.length === 2 ? topBottom(d.words) : null;
      if (halves) words = halves[row];
      else if (rows.length > 1) parts.unshift(String(row + 1));
    }
    const r = d.u.box;
    const inside = segments
      .filter((s) => s.baseline > r.y + 1 && s.baseline - s.fontSize * 0.7 < bottom(r) && s.left < right(r) && s.right > r.x)
      .map((s) => clip(s, r.x, right(r)))
      .filter((s): s is Segment => !!s);
    // A printed "$" or "#" at the start of the cell, or a sign-here "X", pushes the answer past it.
    const prefixEnds = inside.flatMap((s) => [...s.text].flatMap((ch, i) => ('$#'.includes(ch) && s.x0[i] < r.x + 40 ? [s.x1[i] + 3] : [])));
    const marks = d.u.words.filter((w) => w.mark).map((w) => w.x1 + 3);
    out.push({
      box: r,
      start: Math.max(r.x + 2, ...prefixEnds, ...marks),
      caption: phrase(words),
      captionRect: boxOf(words),
      section: parts.join(' · '),
      rowLabel,
      ...(d.labelRect ? { rowLabelRect: d.labelRect } : {}),
      repeated: mates.length > 1,
      from: d.from,
      ...(d.from === 'right' ? { tick: true } : {}),
      inside: inside.filter((s) => !SIGN.test(s.text.trim())),
    });
  }
  return out;
}
