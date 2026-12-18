/**
 * Templates printed inside blanks, found so each part of an answer can land where the form
 * expects it:
 * - separators such as "(   )   -", "/   /" or "-   -" that split the blank into slots;
 * - comb boxes: a row of small boxes (drawn rectangles, or ticks standing on a line) that take
 *   one character each, with any printed "-" or "/" between groups.
 *
 * Detection only, in page units. Splitting a value into parts is src/ui/template.ts; placing
 * the parts is src/ui/fill.ts. Called by grid.ts (cells and combs) and detect.ts (underscores).
 */
import type { Segment } from './textModel';
import type { Rect, Rules, Slot } from './types';

/** Characters printed between the parts of an answer. */
export const SEPARATORS = '()-/.:';

export interface Mark {
  ch: string;
  x0: number;
  x1: number;
}

/** Printed separator characters in these segments, left to right. */
export function marksIn(segments: Segment[]): Mark[] {
  const out: Mark[] = [];
  for (const s of segments) {
    for (let i = 0; i < s.text.length; i++) if (SEPARATORS.includes(s.text[i])) out.push({ ch: s.text[i], x0: s.x0[i], x1: s.x1[i] });
  }
  return out.sort((a, b) => a.x0 - b.x0);
}

/**
 * Slots for separators printed in a cell whose answer runs from `start` to `end`. Gaps between
 * marks are closed slots (parts are centred in them); the space after the last mark runs on to
 * the end of the cell (the last part starts there). Null when the marks enclose no space.
 */
export function cellTemplate(marks: Mark[], start: number, end: number): { slots: Slot[]; marks: string } | null {
  if (!marks.length) return null;
  const inner: Slot[] = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const x = marks[i].x1 + 1;
    const w = marks[i + 1].x0 - 1 - x;
    if (w >= 3) inner.push({ x, w });
  }
  const slots: Slot[] = [];
  const first = marks[0];
  // Space before a leading "/" or "-" takes a part too; it is kept to the template's own spacing.
  if (first.ch !== '(') {
    const room = first.x0 - 1 - start;
    const w = Math.min(room, Math.max(0, ...inner.map((s) => s.w)) || room);
    if (w >= 3) slots.push({ x: first.x0 - 1 - w, w });
  }
  slots.push(...inner);
  if (!slots.length) return null;
  // The last part starts just past the last mark (where the area code layout always put it).
  const last = marks[marks.length - 1];
  const x = Math.max(last.x0 + 5.5, last.x1 + 1.5);
  slots.push({ x, w: Math.max(0, end - x), open: true });
  return { slots, marks: marks.map((m) => m.ch).join('') };
}

/** A row of comb boxes, split into groups wherever a separator is printed or the row breaks. */
export interface Comb {
  rect: Rect;
  baseline: number;
  fontSize: number;
  slots: Slot[];
  marks: string;
}

type Box = { x: number; w: number };
type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Non-space characters printed with their centre inside the rectangle. */
function printedIn(segments: Segment[], r: Rect): string {
  let out = '';
  for (const s of segments) {
    if (s.baseline < r.y || s.baseline - s.fontSize * 0.7 > r.y + r.h) continue;
    for (let i = 0; i < s.text.length; i++) {
      const mid = (s.x0[i] + s.x1[i]) / 2;
      if (s.text[i] !== ' ' && mid > r.x && mid < r.x + r.w) out += s.text[i];
    }
  }
  return out;
}

const isMark = (text: string) => text.length === 1 && '-/.'.includes(text);

/**
 * Builds a comb from runs of boxes on one row. Runs join across a short gap that is empty or
 * holds one printed separator; a box holding a printed separator splits its run. Any other
 * printed text inside a box means the row is not a blank comb.
 */
function combFrom(runs: Box[][], top: number, h: number, ticks: boolean, segments: Segment[]): Comb[] {
  const out: Comb[] = [];
  let groups: Box[][] = [];
  let marks = '';
  const flush = () => {
    const filled = groups.filter((g) => g.length);
    const count = filled.reduce((n, g) => n + g.length, 0);
    if (count >= 3) {
      const x = filled[0][0].x;
      const last = filled[filled.length - 1];
      const right = last[last.length - 1].x + last[last.length - 1].w;
      const pitch = filled[0][0].w;
      const fontSize = Math.min(12, Math.max(7, Math.min(h * 0.72, pitch * 1.05)));
      const cap = fontSize * 0.72;
      // Characters sit centred in a box, or on the line when the comb is only ticks.
      const base = ticks ? top + h - 2.5 : Math.min(top + h - 1.5, top + (h + cap) / 2);
      out.push({
        rect: { x, y: top, w: right - x, h },
        // One point is added back because placement lifts text a point off its baseline.
        baseline: base + 1,
        fontSize,
        slots: filled.map((g) => ({ x: g[0].x, w: g[g.length - 1].x + g[g.length - 1].w - g[0].x, boxes: g })),
        marks,
      });
    }
    groups = [];
    marks = '';
  };
  let prevEnd = -Infinity;
  let prevW = 0;
  for (const run of runs) {
    const gap = run[0].x - prevEnd;
    const between = printedIn(segments, { x: prevEnd, y: top, w: Math.max(0, gap), h });
    const joins = groups.length > 0 && gap <= prevW * 2.6 && (between === '' || (isMark(between) && gap >= 2));
    if (!joins) flush();
    else if (between) marks += between;
    let group: Box[] = [];
    groups.push(group);
    for (const box of run) {
      const inside = printedIn(segments, { x: box.x, y: top, w: box.w, h });
      if (isMark(inside)) {
        marks += inside;
        group = [];
        groups.push(group);
      } else if (inside) {
        // Pre-printed content is not a blank to fill: keep what came before, restart after it.
        flush();
        group = [];
        groups.push(group);
      } else group.push(box);
    }
    prevEnd = run[run.length - 1].x + run[run.length - 1].w;
    prevW = run[0].w;
  }
  flush();
  return out;
}

/** Combs drawn as rectangles: rows of touching boxes of one size. */
function boxCombs(rules: Rules, segments: Segment[]): Comb[] {
  const rects: Rect[] = [];
  for (const r of [...rules.boxes, ...(rules.cells ?? [])]) {
    if (r.w < 5 || r.w > 24 || r.h < 5 || r.h > 30 || r.h > r.w * 2.6) continue;
    // Fill and outline of one box often arrive as two rectangles.
    if (!rects.some((o) => Math.abs(o.x - r.x) < 0.8 && Math.abs(o.y - r.y) < 0.8 && Math.abs(o.w - r.w) < 0.8 && Math.abs(o.h - r.h) < 0.8)) rects.push(r);
  }
  const rows: Rect[][] = [];
  for (const r of rects.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find((g) => Math.abs(g[0].y - r.y) < 1 && Math.abs(g[0].h - r.h) < 1);
    if (row) row.push(r);
    else rows.push([r]);
  }
  const out: Comb[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const runs: Box[][] = [];
    for (const r of row) {
      const run = runs[runs.length - 1];
      const prev = run?.[run.length - 1];
      const gap = prev ? r.x - (prev.x + prev.w) : Infinity;
      if (prev && gap > -1 && gap <= Math.max(1.5, prev.w * 0.35) && Math.abs(r.w - prev.w) <= Math.max(1, prev.w * 0.15)) run.push({ x: r.x, w: r.w });
      else runs.push([{ x: r.x, w: r.w }]);
    }
    const top = Math.min(...row.map((r) => r.y));
    const h = Math.max(...row.map((r) => r.h));
    // A lone box is a checkbox, not part of a comb.
    out.push(...combFrom(runs.filter((r) => r.length >= 2), top, h, false, segments));
  }
  return out;
}

/** Combs drawn as evenly spaced ticks standing on a line (or a long box split by dividers). */
function tickCombs(hs: HLine[], vs: VLine[], segments: Segment[]): Comb[] {
  const ticks = vs.filter((v) => v.y2 - v.y1 >= 3 && v.y2 - v.y1 <= 30).sort((a, b) => a.y2 - b.y2 || a.x - b.x);
  const rows: VLine[][] = [];
  for (const t of ticks) {
    const row = rows.find((r) => Math.abs(r[0].y2 - t.y2) < 1.5);
    if (row) row.push(t);
    else rows.push([t]);
  }
  const out: Comb[] = [];
  for (const row of rows) {
    const y = row[0].y2;
    const line = hs.filter((l) => Math.abs(l.y - y) < 1.5);
    const sorted: VLine[] = [];
    for (const t of row.sort((a, b) => a.x - b.x)) {
      const last = sorted[sorted.length - 1];
      if (last && t.x - last.x < 1) {
        if (t.y2 - t.y1 > last.y2 - last.y1) sorted[sorted.length - 1] = t;
      } else sorted.push(t);
    }
    // Runs of three or more ticks at one pitch, standing on a ruled line.
    const runs: VLine[][] = [];
    let run: VLine[] = [];
    const close = () => {
      if (run.length >= 3) runs.push(run);
      run = [];
    };
    for (const t of sorted) {
      if (!run.length) {
        run.push(t);
        continue;
      }
      const gap = t.x - run[run.length - 1].x;
      const pitch = run.length >= 2 ? run[1].x - run[0].x : gap;
      if (gap >= 5 && gap <= 24 && Math.abs(gap - pitch) <= Math.max(1, pitch * 0.12)) run.push(t);
      else {
        close();
        run.push(t);
      }
    }
    close();
    const onLine = (r: VLine[]) => {
      const a = r[0].x;
      const b = r[r.length - 1].x;
      let covered = 0;
      for (const l of line) covered += Math.max(0, Math.min(b, l.x2) - Math.max(a, l.x1));
      return covered >= (b - a) * 0.9;
    };
    const kept = runs.filter(onLine);
    if (!kept.length) continue;
    const pitch = kept[0][1].x - kept[0][0].x;
    const tall = Math.max(...kept.flat().map((t) => t.y2 - t.y1));
    const ticksOnly = tall < pitch * 0.6;
    const h = ticksOnly ? Math.max(tall, pitch * 1.1) : tall;
    if (h > pitch * 2.6) continue;
    const boxes = kept.map((r) => r.slice(1).map((t, i) => ({ x: r[i].x, w: t.x - r[i].x })));
    out.push(...combFrom(boxes, y - h, h, ticksOnly, segments));
  }
  return out;
}

/** Every comb on the page. `hs` and `vs` are the page's ruled lines with collinear pieces joined. */
export function findCombs(rules: Rules | undefined, segments: Segment[], hs: HLine[], vs: VLine[]): Comb[] {
  if (!rules) return [];
  const combs = boxCombs(rules, segments);
  for (const c of tickCombs(hs, vs, segments)) if (!combs.some((o) => overlaps(o.rect, c.rect))) combs.push(c);
  return combs;
}

/** Runs of single underscores with spaces between ("_ _ _ - _ _"), each underscore a box for one character. */
export function underscoreCombs(seg: Segment): { start: number; end: number; slots: Slot[]; marks: string }[] {
  const out: { start: number; end: number; slots: Slot[]; marks: string }[] = [];
  for (const m of seg.text.matchAll(/(?<!_)_(?:(?: ?[-/.] ?| )_(?!_))+/g)) {
    const slots: Slot[] = [];
    let group: Box[] = [];
    let marks = '';
    for (let i = m.index; i < m.index + m[0].length; i++) {
      const ch = seg.text[i];
      if (ch === '_') group.push({ x: seg.x0[i], w: seg.x1[i] - seg.x0[i] });
      else if (ch !== ' ') {
        marks += ch;
        slots.push({ x: group[0].x, w: group[group.length - 1].x + group[group.length - 1].w - group[0].x, boxes: group });
        group = [];
      }
    }
    slots.push({ x: group[0].x, w: group[group.length - 1].x + group[group.length - 1].w - group[0].x, boxes: group });
    if (slots.reduce((n, s) => n + s.boxes!.length, 0) >= 3) out.push({ start: m.index, end: m.index + m[0].length, slots, marks });
  }
  return out;
}

/**
 * A value shaped for a comb form field with `cells` character cells: dates become MMDDYYYY or
 * MMDDYY and separators are dropped when the value would not otherwise fit.
 */
export function fitCells(value: string, cells: number): string {
  const v = value.trim();
  if (v.length <= cells) return v;
  const date = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(v);
  if (date) {
    const year = cells >= 8 ? date[3].padStart(4, '20') : date[3].slice(-2);
    const out = date[1].padStart(2, '0') + date[2].padStart(2, '0') + year;
    if (out.length <= cells) return out;
  }
  let chars = v.replace(/[^\p{L}\p{N}]/gu, '');
  // A phone number written with its country code.
  if (chars.length === cells + 1 && /^1\d+$/.test(chars) && /^\+?1?[\s().-]/.test(v)) chars = chars.slice(1);
  return chars.length <= cells ? chars : v.slice(0, cells);
}
