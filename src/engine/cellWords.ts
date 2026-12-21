/**
 * The words of a page as tableCells.ts reads them to name boxes and table cells: each word with its box,
 * upright or set on its side, joined back into captions in reading order. Kept apart from the table logic
 * so both stay small.
 */
import type { Segment } from './textModel';
import type { Rect, SidewaysText } from './types';

/** A word printed on the page with its box: upright (from a text segment) or on its side. */
export interface Word {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Upright words: the baseline; words on their side: the bottom of their box. */
  baseline: number;
  fontSize: number;
  /** The segment an upright word comes from; words of one segment sit side by side. */
  seg?: Segment;
  /** Words on their side: whether they read up the page. */
  up?: boolean;
  /** Written in as an answer: it fills a cell but never names one. */
  answer: boolean;
  /** A sign-here "X" printed at the start of an otherwise empty cell: it marks the blank, it does not name it. */
  mark?: boolean;
}

/** Printed marks that leave a cell empty: a "$" before an amount, the slashes of a date. */
export const DECORATION = /^[\s$()\-/.:#%,*]*$/;

/** Every word of the page's text, split at spaces, plus each run set on its side as one word. */
export function pageWords(segments: Segment[], sideways: SidewaysText[] = [], answers: Set<Segment> = new Set()): Word[] {
  const out: Word[] = [];
  for (const seg of segments) {
    for (const m of seg.text.matchAll(/\S+/g)) {
      const a = m.index;
      const b = a + m[0].length - 1;
      const x0 = seg.x0[a];
      const x1 = seg.x1[b];
      if (x0 === undefined || x1 === undefined) continue;
      out.push({ text: m[0], x0, x1, y0: seg.baseline - seg.fontSize * 0.8, y1: seg.baseline + seg.fontSize * 0.2, baseline: seg.baseline, fontSize: seg.fontSize, seg, answer: answers.has(seg) });
    }
  }
  for (const s of sideways) {
    out.push({ text: s.text, x0: s.rect.x, x1: s.rect.x + s.rect.w, y0: s.rect.y, y1: s.rect.y + s.rect.h, baseline: s.rect.y + s.rect.h, fontSize: s.fontSize, up: s.up, answer: false });
  }
  return out;
}

/** The middle of a word across the page. */
export const wordX = (w: Word) => (w.x0 + w.x1) / 2;
/** The middle of a word down the page: an upright word's letters sit just over its baseline. */
export const wordY = (w: Word) => (w.up === undefined ? w.baseline - w.fontSize * 0.3 : (w.y0 + w.y1) / 2);
/** True when some printed word (not an answer or a sign-here mark) has a letter or digit: the words name something. */
export const named = (words: Word[]) => words.some((w) => !w.answer && !w.mark && /[\p{L}\p{N}]/u.test(w.text));
/** True when some word is more than decoration: the cell has something in it. */
export const content = (words: Word[]) => words.some((w) => !w.mark && !DECORATION.test(w.text));

/** The words in reading order: lines top to bottom, each left to right; words on their side line by line. */
export function reading(words: Word[]): Word[] {
  const upright = words.filter((w) => w.up === undefined).sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0);
  const lines: Word[][] = [];
  for (const w of upright) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].baseline - w.baseline) <= Math.max(2, w.fontSize * 0.3)) line.push(w);
    else lines.push([w]);
  }
  const side = words.filter((w) => w.up !== undefined).sort((a, b) => (a.up ? a.x0 - b.x0 : b.x0 - a.x0) || a.y0 - b.y0);
  return [...lines.flatMap((l) => l.sort((a, b) => a.x0 - b.x0)), ...side];
}

/** The words as one caption, with leader dots and a closing colon left off. */
export function phrase(words: Word[]): string {
  return reading(words)
    .map((w) => w.text)
    .join(' ')
    .replace(/(?:\s*[.…_]{2,}\s*)+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s:*]+$/, '')
    .trim();
}

/**
 * The halves of a heading that names the two rows of cells under it, "(TOP) DAYS OF WORK WEEK (BOTTOM)
 * DATES": the top row's words and the bottom row's. Null for any other heading.
 */
export function topBottom(words: Word[]): [Word[], Word[]] | null {
  const ws = reading(words);
  const mark = (w: Word, side: string) => new RegExp(`^\\(?${side}\\)?:?$`, 'i').test(w.text);
  if (!ws.length || !mark(ws[0], 'top')) return null;
  const at = ws.findIndex((w) => mark(w, 'bottom'));
  const halves: [Word[], Word[]] = [ws.slice(1, at), ws.slice(at + 1)];
  return at > 1 && named(halves[0]) && named(halves[1]) ? halves : null;
}

/**
 * A header's heading without the note printed under it in other type: "Condition Upon Arrival" over
 * "Note condition, including existing damage and wear and tear." The lines from the top set in the first
 * line's type, when the lines under them in other type run to a note (five words or more, or a sentence);
 * otherwise all the words, so "Date of birth" keeps the "(mm/dd/yyyy)" printed under it.
 */
export function headingLines(words: Word[]): Word[] {
  const ws = reading(words);
  if (ws.some((w) => !w.seg)) return words;
  const lines: Word[][] = [];
  for (const w of ws) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].baseline - w.baseline) <= 2) line.push(w);
    else lines.push([w]);
  }
  const type = new Set(lines[0].flatMap((w) => w.seg!.fonts));
  let n = 1;
  while (n < lines.length && lines[n].every((w) => w.seg!.fonts.every((f) => type.has(f)))) n++;
  const note = lines.slice(n).flat();
  if (!note.length || (note.length < 5 && !note.some((w) => /\p{L}{4,}\.$/u.test(w.text)))) return words;
  return lines.slice(0, n).flat();
}

/** The box round some words. */
export function boxOf(words: Word[]): Rect {
  const x = Math.min(...words.map((w) => w.x0));
  const y = Math.min(...words.map((w) => w.y0));
  return { x, y, w: Math.max(...words.map((w) => w.x1)) - x, h: Math.max(...words.map((w) => w.y1)) - y };
}

/** Upright words grouped into runs that sit close on one line (a gap of about a letter's width or more parts them). */
export function runs(words: Word[]): Word[][] {
  const lines: Word[][] = [];
  for (const w of words.filter((x) => x.up === undefined).sort((a, b) => a.baseline - b.baseline)) {
    const line = lines.find((l) => Math.abs(l[0].baseline - w.baseline) <= 2);
    if (line) line.push(w);
    else lines.push([w]);
  }
  const out: Word[][] = [];
  for (const line of lines) {
    let run: Word[] = [];
    for (const w of line.sort((a, b) => a.x0 - b.x0)) {
      const last = run[run.length - 1];
      if (last && w.x0 - last.x1 > Math.max(6, w.fontSize * 0.9)) {
        out.push(run);
        run = [];
      }
      run.push(w);
    }
    if (run.length) out.push(run);
  }
  return out;
}

/** The slice of a segment whose characters sit between x0 and x1, or null when none do. */
export function clip(seg: Segment, x0: number, x1: number): Segment | null {
  let a = -1;
  let b = -1;
  for (let i = 0; i < seg.text.length; i++) {
    const mid = (seg.x0[i] + seg.x1[i]) / 2;
    if (mid < x0 || mid > x1) continue;
    if (a < 0) a = i;
    b = i;
  }
  if (a < 0) return null;
  return { ...seg, text: seg.text.slice(a, b + 1), x0: seg.x0.slice(a, b + 1), x1: seg.x1.slice(a, b + 1), left: seg.x0[a], right: seg.x1[b] };
}
