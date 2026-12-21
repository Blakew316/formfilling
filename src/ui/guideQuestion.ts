/**
 * What the printed words round a blank say about it, and where they sit, for Step by step. A checkbox's own
 * caption is the word beside it ("Yes"), which says nothing on its own; Step by step asks the question the form
 * prints ("Been evicted from a tenancy or left owing money?") and offers the answers as buttons. A blank
 * detection found no name for would be titled "Blank"; the words printed with it ("Received on ____ (date)")
 * name it. Where those words sit is what the page under the guide is framed on and lit (printedCaption), and
 * the mark on the blank keeps clear of the words printed just over it (spotBox).
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Field, Rect } from '../engine/types';
import { viewportOf } from '../pdf/orient';
import { rectAround } from './guideStage';

/** A run of printed words on one line, in page points from the top left, as fields are. */
export interface TextLine {
  x: number;
  right: number;
  baseline: number;
  text: string;
  /** The type size, in points (linesOf gives it; a line made without it is taken as DEFAULT_SIZE). */
  size?: number;
}

/** The type size taken for a line that gives none, in points. */
const DEFAULT_SIZE = 10;

/** How far above a checkbox its question may be printed, in points: the line or two over it. */
const ABOVE = 30;

/** The text up to and including its first question mark ("Pets? If yes, describe" asks "Pets?"). */
function cut(text: string): string {
  const i = text.indexOf('?');
  return text.slice(0, i + 1).replace(/\s+/g, ' ').trim();
}

/** The line that asks a checkbox's question: before it on its own line, else the nearest just over it in its column. */
function questionLine(box: Rect, lines: readonly TextLine[]): TextLine | null {
  const bottom = box.y + box.h;
  const before = lines
    .filter((l) => Math.abs(l.baseline - bottom) <= 3 && l.right <= box.x + 2 && l.text.includes('?'))
    .sort((a, b) => b.right - a.right)[0];
  if (before) return before;
  const over = lines
    .filter((l) => l.baseline < box.y + 1 && box.y - l.baseline <= ABOVE && l.x <= box.x + box.w + 40 && l.right >= box.x - 40 && l.text.includes('?'))
    .sort((a, b) => b.baseline - a.baseline)[0];
  return over ?? null;
}

/**
 * The question printed for a checkbox `box`: before it on its own line, else on the nearest line just over
 * it across the same column, as a line ending in a question mark. Empty when the form prints none.
 */
export function questionFor(box: Rect, lines: readonly TextLine[]): string {
  const line = questionLine(box, lines);
  return line ? cut(line.text) : '';
}

/** What a blank's printed words call it, and the words before it when the name came from a bracketed hint. */
export interface PrintedName {
  name: string;
  before: string;
}

/** Underscores typed as a blank: three or more in a row. */
const UNDERSCORES = /_{3,}/g;
/** How far before or after a ruled blank its words may be printed, in points. */
const BEFORE_GAP = 60;
const AFTER_GAP = 30;

/** Where character `i` of a line starts, taking every character as wide as the line's average. */
function charX(l: TextLine, i: number): number {
  return l.x + (i * (l.right - l.x)) / Math.max(1, l.text.length);
}

/** A blank typed as underscores inside a line of print: the line, its runs of underscores, and the run that is the blank. */
interface Typed {
  line: TextLine;
  groups: { start: number; end: number }[];
  at: number;
}

/** The line on a blank's row that holds it typed as underscores, and which run it is, by where the runs sit along the line. */
function typedIn(row: readonly TextLine[], r: Rect): Typed | null {
  const mid = r.x + r.w / 2;
  const line = row.find((l) => l.x <= mid && l.right >= mid && /_{3,}/.test(l.text));
  if (!line) return null;
  const groups = [...line.text.matchAll(UNDERSCORES)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const off = (g: { start: number; end: number }) => Math.abs(charX(line, (g.start + g.end) / 2) - mid);
  const at = groups.reduce((best, g, i) => (off(g) < off(groups[best]) ? i : best), 0);
  return { line, groups, at };
}

/**
 * The name the printed words give a blank: a bracketed hint printed right after it ("____ (date)" is
 * "Date"), else the words printed before it on its line, back to the blank before ("Phone: ____" is
 * "Phone"). A blank typed as underscores is found inside its line by where the underscores sit along it.
 * Null when nothing printed names it.
 */
export function printedName(blank: { rect: Rect; baseline: number }, lines: readonly TextLine[]): PrintedName | null {
  const r = blank.rect;
  const row = lines.filter((l) => Math.abs(l.baseline - blank.baseline) <= 3);
  const typed = typedIn(row, r);
  if (typed) {
    const { line, groups, at } = typed;
    const before = line.text.slice(at > 0 ? groups[at - 1].end : 0, groups[at].start);
    const after = line.text.slice(groups[at].end, groups[at + 1]?.start);
    return named(before, after);
  }
  const before = row.filter((l) => l.right <= r.x + 2 && r.x - l.right <= BEFORE_GAP).sort((a, b) => b.right - a.right)[0];
  const after = row.filter((l) => l.x >= r.x + r.w - 2 && l.x - (r.x + r.w) <= AFTER_GAP).sort((a, b) => a.x - b.x)[0];
  return named(before?.text ?? '', after?.text ?? '');
}

/** The name from the words before a blank and after it; the words before are kept when the name is the hint after. */
function named(before: string, after: string): PrintedName | null {
  const hint = /^\s*\(([^()]{1,40})\)/.exec(after)?.[1].trim() ?? '';
  const lead = lastWords(before);
  const name = /[a-z]{2}/i.test(hint) ? hint : lead;
  if (!name) return null;
  // Words before worth showing over the hint's name: "Received on", not "at".
  const context = name === hint && lead.length >= 4 ? lead : '';
  return { name: name[0].toUpperCase() + name.slice(1), before: context };
}

/** The last few printed words before a blank, without bracketed asides, underscores or the colon that ends them. */
function lastWords(text: string): string {
  const plain = text.replace(/\([^()]*\)/g, ' ').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s:;,.\-–]+$/, '');
  const words = plain.split(' ').filter(Boolean).slice(-6).join(' ');
  return /[a-z]{2}/i.test(words) ? words : '';
}

/** How far left of a ruled blank its caption may end, in points: right beside it… */
const NEAR_LEFT = 24;
/** …or across a gap when it ends in a colon, pointing at the blank ("If for Reseller:        ____"). */
const FAR_LEFT = 150;
/** How far over a blank a heading printed from its left edge may sit, in points: a box's caption over the line it is written on… */
const HEADING_ABOVE = 12;
/** …and how far left of the blank it may start: in the box's corner, a few points before where the writing starts. */
const HEADING_IN = 6;
/** How many of the words printed with a blank its caption takes: the last few before it, or a checkbox's first few after it. */
const CAPTION_WORDS = 6;

/** Part of a line, characters `from` to `to`, as a box in points: from its capitals' tops to its descenders. */
function lineBox(l: TextLine, from = 0, to = l.text.length): Rect {
  const size = l.size ?? DEFAULT_SIZE;
  const x = charX(l, from);
  return { x, y: l.baseline - size * 0.75, w: Math.max(0, charX(l, to) - x), h: size };
}

/** The last (or first) few words in characters `start` to `end` of `text`, without the spaces round them; null with no word. */
function wordSpan(text: string, start: number, end: number, last = true): { start: number; end: number } | null {
  const words = [...text.slice(start, end).matchAll(/\S+/g)];
  if (!words.some((w) => /[a-z]{2}/i.test(w[0]))) return null;
  const kept = last ? words.slice(-CAPTION_WORDS) : words.slice(0, CAPTION_WORDS);
  const first = kept[0];
  const final = kept[kept.length - 1];
  return { start: start + first.index, end: start + final.index + final[0].length };
}

/** A bracketed hint printed first in characters `start` to `end` of `text` ("____ (date)"); null when there is none. */
function hintSpan(text: string, start: number, end = text.length): { start: number; end: number } | null {
  const m = /^\s*\([^()]{1,40}\)/.exec(text.slice(start, end));
  if (!m || !/[a-z]{2}/i.test(m[0])) return null;
  return { start: start + m[0].length - m[0].trimStart().length, end: start + m[0].length };
}

/** Two boxes as one; either may be missing. */
const union = (a: Rect | null, b: Rect | null): Rect | null => (a && b ? rectAround(a, b) : (a ?? b));

/** How far left of a blank, on its line, the words detection named it by may be printed, in points. */
const NAMED_LEFT = 250;

/** A blank as printedCaption reads it: its box and line, its kind, and the words detection named it by, if any. */
type Named = Pick<Field, 'rect' | 'baseline' | 'kind'> & Partial<Pick<Field, 'caption' | 'label'>>;

/**
 * Where the words detection named a blank by (Field.caption, else its label) are printed: on the blank's line
 * before it, else on a line just over it across its width, the nearest; the words matched whatever their case
 * and spacing. Null when they are not printed on one line there.
 */
function namedBox(blank: Named, lines: readonly TextLine[]): Rect | null {
  const words = (blank.caption || blank.label || '').split(/\s+/).filter(Boolean);
  if (!words.some((w) => /[a-z]{2}/i.test(w))) return null;
  const find = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'i');
  const r = blank.rect;
  let best: { box: Rect; far: number } | null = null;
  for (const l of lines) {
    const m = find.exec(l.text);
    if (!m) continue;
    const box = lineBox(l, m.index, m.index + m[0].length);
    // On its line, ending before it; else over it, across its width. Words on its line come first.
    const onLine = Math.abs(l.baseline - blank.baseline) <= 3;
    const gap = r.x - (box.x + box.w);
    let far = Infinity;
    if (onLine && gap >= -2 && gap <= NAMED_LEFT) far = gap;
    else if (!onLine && l.baseline <= r.y + 2 && r.y - l.baseline <= ABOVE && box.x <= r.x + r.w && box.x + box.w >= r.x - 40) far = NAMED_LEFT + r.y - l.baseline;
    if (far < (best?.far ?? Infinity)) best = { box, far };
  }
  return best?.box ?? null;
}

/**
 * Where the printed words that say what a blank is for sit, in page points: the page under the guide is framed
 * on them with the blank, and they are lit faintly. On the blank's line, the words before it back to the blank
 * before, and a bracketed hint right after it ("Received on ____ (date)"). Else the words detection named it by,
 * where they are printed (namedBox). Else words just before it, or further left when they end in a colon and so
 * point at it; else a short heading printed just over it from its left edge, as a box's caption sits over the
 * line it is written on. For a checkbox, the question it answers, else the words printed right after it. Null
 * when nothing printed is found.
 */
export function printedCaption(blank: Named, lines: readonly TextLine[]): Rect | null {
  const r = blank.rect;
  if (blank.kind === 'check') {
    const question = questionLine(r, lines);
    if (question) return lineBox(question, 0, question.text.indexOf('?') + 1);
    const option = lines.filter((l) => Math.abs(l.baseline - (r.y + r.h)) <= 3 && l.x >= r.x + r.w - 1 && l.x - (r.x + r.w) <= 12).sort((a, b) => a.x - b.x)[0];
    const words = option ? wordSpan(option.text, 0, option.text.length, false) : null;
    return option && words ? lineBox(option, words.start, words.end) : null;
  }
  const row = lines.filter((l) => Math.abs(l.baseline - blank.baseline) <= 3);
  let found: Rect | null = null;
  const typed = typedIn(row, r);
  if (typed) {
    const { line, groups, at } = typed;
    // Back to the blank before, past its own hint: "____ (date) at ____ (time)" gives the second blank "at".
    const back = at > 0 ? (hintSpan(line.text, groups[at - 1].end, groups[at].start)?.end ?? groups[at - 1].end) : 0;
    const words = wordSpan(line.text, back, groups[at].start);
    const hint = hintSpan(line.text, groups[at].end, groups[at + 1]?.start);
    found = union(words && lineBox(line, words.start, words.end), hint && lineBox(line, hint.start, hint.end));
  }
  if (!found) found = namedBox(blank, lines);
  if (!found) {
    const left = row
      .filter((l) => l.right <= r.x + 2 && (r.x - l.right <= NEAR_LEFT || (r.x - l.right <= FAR_LEFT && /:\s*$/.test(l.text))))
      .sort((a, b) => b.right - a.right)[0];
    // A line holding blanks of its own gives only the words after the last of them.
    const runs = left ? [...left.text.matchAll(UNDERSCORES)] : [];
    const lastRun = runs[runs.length - 1];
    const words = left ? wordSpan(left.text, lastRun ? lastRun.index + lastRun[0].length : 0, left.text.length) : null;
    const after = row.filter((l) => l.x >= r.x + r.w - 2 && l.x - (r.x + r.w) <= AFTER_GAP).sort((a, b) => a.x - b.x)[0];
    const hint = after ? hintSpan(after.text, 0) : null;
    found = union(left && words ? lineBox(left, words.start, words.end) : null, after && hint ? lineBox(after, hint.start, hint.end) : null);
  }
  if (found) return found;
  const heading = lines
    .filter(
      (l) =>
        l.baseline <= r.y + 2 &&
        r.y - l.baseline <= HEADING_ABOVE &&
        l.x >= r.x - HEADING_IN &&
        l.x <= r.x + Math.min(30, r.w / 2) &&
        l.right - l.x <= r.w + 40 &&
        !/_{3,}/.test(l.text) &&
        /[a-z]{2}/i.test(l.text),
    )
    .sort((a, b) => b.baseline - a.baseline)[0];
  return heading ? lineBox(heading) : null;
}

/** How far below its baseline a line's descenders reach, as a share of its type size. */
const DESCENT = 0.25;
/** Room kept between those descenders and the mark on a blank, in points. */
const CLEAR = 0.5;

/**
 * The box for the mark on a blank: the blank's own, with its top brought down below the descenders of words
 * printed just over it, which on many forms sit a point or two above the line an answer is written on (a box's
 * caption over its writing line, the line of print over a ruled blank), so the mark never runs through them.
 * Never past the blank's middle; words printed lower in it (its underscores, a "(   )" template) are its own.
 */
export function spotBox(rect: Rect, lines: readonly TextLine[]): Rect {
  let top = rect.y;
  for (const l of lines) {
    if (l.baseline > rect.y + rect.h * 0.45 || l.right <= rect.x || l.x >= rect.x + rect.w || !/[a-z0-9]/i.test(l.text)) continue;
    top = Math.max(top, l.baseline + (l.size ?? DEFAULT_SIZE) * DESCENT + CLEAR);
  }
  top = Math.min(top, rect.y + rect.h / 2);
  return { x: rect.x, y: top, w: rect.w, h: rect.y + rect.h - top };
}

interface Run {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/**
 * The page's printed words, joined into lines: runs within 2pt of one baseline are one row, read left to
 * right (a run printed a hair higher still reads after the word before it), and runs on a row close enough
 * to read as one phrase are one line, with the type size of its first run.
 */
export function linesOf(runs: readonly { x: number; baseline: number; width: number; size: number; text: string }[]): TextLine[] {
  const rows: { x: number; baseline: number; width: number; size: number; text: string }[][] = [];
  for (const r of runs.filter((r) => r.text.trim()).sort((a, b) => a.baseline - b.baseline)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(r.baseline - row[0].baseline) <= 2) row.push(r);
    else rows.push([r]);
  }
  const out: TextLine[] = [];
  for (const row of rows) {
    let line: TextLine | null = null;
    for (const r of row.sort((a, b) => a.x - b.x)) {
      const gap = line ? r.x - line.right : Infinity;
      if (line && gap < Math.max(6, r.size * 1.2)) {
        line.text += (gap > r.size * 0.15 && !line.text.endsWith(' ') ? ' ' : '') + r.text;
        line.right = Math.max(line.right, r.x + r.width);
      } else {
        if (line) out.push(line);
        line = { x: r.x, right: r.x + r.width, baseline: r.baseline, text: r.text, size: r.size };
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * Whether a run of text reads across the page as shown: its baseline, turned by the page's view, runs left to right
 * or right to left, not up or down. Words printed sideways in a margin ("See Specific Instructions on page 3") are not
 * a row of the form, and joined into one they would end up in a field's title.
 */
export function readsAcross(view: readonly number[], transform: readonly number[]): boolean {
  const dx = view[0] * transform[0] + view[2] * transform[1];
  const dy = view[1] * transform[0] + view[3] * transform[1];
  return Math.abs(dy) <= Math.abs(dx) * 0.2;
}

/**
 * Reads a page's lines from the PDF (pdf.js text content, turned to the page's top-left points). `turn` is the
 * page's turn in the view (PageInfo), so lines and fields share one set of points.
 */
export async function pageLines(proxy: PDFDocumentProxy, pageIndex: number, turn?: number): Promise<TextLine[]> {
  const page = await proxy.getPage(pageIndex + 1);
  const view = viewportOf(page, 1, turn);
  const content = await page.getTextContent();
  const runs = (content.items as Run[])
    .filter((it) => typeof it.str === 'string' && readsAcross(view.transform, it.transform))
    .map((it) => {
      const [x, baseline] = view.convertToViewportPoint(it.transform[4], it.transform[5]);
      const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
      return { x, baseline, width: it.width, size, text: it.str };
    });
  return linesOf(runs);
}
