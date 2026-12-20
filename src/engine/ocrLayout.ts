/**
 * Turns what text recognition read on a scanned page, plus the lines found in its pixels
 * (raster.ts), into the same text runs and rules the PDF reader produces for a real page,
 * so detect.ts and grid.ts work on scans unchanged.
 *
 * Recognised underscores are unreliable, so blanks come from the pixels instead: a free-standing
 * line on a text row becomes a run of underscores in the text, exactly as a typed blank would be.
 * Everything else that is ruled stays a rule (table borders, signature lines on forms).
 * Input is in pixels of the deskewed render; output is in page units.
 */
import type { PixelRules, Raster } from './raster';
import type { RawTextItem, Rules } from './types';

/** One recognised word, in pixels. `baseline` is the y of the word's baseline at its centre. */
export interface OcrWord {
  text: string;
  /** Recogniser confidence, 0–100. */
  conf: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  baseline: number;
  /** Words read as one line share this number. */
  line: number;
}

/** Marks forms print next to an answer (phone brackets, a dollar sign, quotes around a defined term) that detection relies on. */
const KEEP_MARK = /^[($#)&@%/“”"‘’']+$/;
/** Lone quote marks are also what specks read as; they need a sure reading. */
const QUOTES_ONLY = /^[“”"‘’']+$/;
/** Letters whose top reaches cap height; other lowercase letters stop at x-height. */
const TALL = /[A-Z0-9bdfhkl]/;
const CAP_HEIGHT = 0.72;
const X_HEIGHT = 0.52;

/** Middle value; with an even count, the lower of the two middle ones. */
function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1];
}

/**
 * How far a word's letters rise above its baseline, measured in the ink rather than taken from the
 * recogniser's box, which on rough scans is padded and can swallow a mark from the row above.
 * `body` is the height of the dense band most letters fill (x-height, or cap height for capitals);
 * `full` climbs on from there through the sparser rows of ascenders and capitals for as long as the
 * ink is unbroken, so a mark separated by white above the word is not counted.
 */
function riseOf(w: OcrWord, ink: Raster | undefined): { body: number; full: number } {
  if (!ink) return { body: w.baseline - w.y0, full: w.baseline - w.y0 };
  const none = { body: NaN, full: NaN };
  const x0 = Math.max(0, Math.round(w.x0));
  const x1 = Math.min(ink.width - 1, Math.round(w.x1));
  const bottom = Math.min(ink.height - 1, Math.round(w.baseline) - 1);
  const top = Math.max(0, Math.round(w.y0) - 2);
  if (x1 <= x0 || bottom <= top) return none;
  const counts: number[] = [];
  let max = 0;
  for (let y = top; y <= bottom; y++) {
    let c = 0;
    const row = y * ink.width;
    for (let x = x0; x <= x1; x++) c += ink.data[row + x];
    counts.push(c);
    max = Math.max(max, c);
  }
  if (max < 2) return none;
  const dense = counts.findIndex((c) => c >= Math.max(2, max * 0.3));
  let high = dense;
  for (let i = dense - 1, gap = 0; i >= 0; i--) {
    if (counts[i] >= 2) {
      high = i;
      gap = 0;
    } else if (++gap > 1) break;
  }
  return { body: bottom + 1 - (top + dense), full: bottom + 1 - (top + high) };
}

/**
 * Lines of words set down the page rather than across it, such as a margin note turned on its side:
 * the line's words together are much taller than wide. The PDF reader skips text that is not upright
 * on the page (src/pdf/extract.ts), and nobody types along such a line, so these are left out.
 */
function sidewaysLines(words: OcrWord[]): Set<number> {
  const lines = new Map<number, { x0: number; y0: number; x1: number; y1: number; chars: number }>();
  for (const w of words) {
    const chars = w.text.replace(/\s/g, '').length;
    const b = lines.get(w.line);
    if (!b) lines.set(w.line, { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, chars });
    else (b.x0 = Math.min(b.x0, w.x0)), (b.y0 = Math.min(b.y0, w.y0)), (b.x1 = Math.max(b.x1, w.x1)), (b.y1 = Math.max(b.y1, w.y1)), (b.chars += chars);
  }
  return new Set([...lines].filter(([, b]) => b.chars >= 3 && b.y1 - b.y0 > 2 * (b.x1 - b.x0)).map(([line]) => line));
}

/**
 * Font size per recognised line, from how far its letters rise above the baseline.
 * The lower median, since the errors that remain (a merged mark, a smudge) only ever add height.
 *
 * A line read as short lowercase letters only ("city") is ambiguous: the recogniser sometimes
 * lowercases capitals. When its letters rise exactly as high as the capitals of a line on the same
 * baseline, it is the same type and gets that line's size.
 */
function lineSizes(words: OcrWord[], ink: Raster | undefined): Map<number, number> {
  const byLine = new Map<number, { ems: number[]; rises: number[]; baselines: number[]; short: boolean }>();
  for (const w of words) {
    const { body, full } = riseOf(w, ink);
    if (!(body > 0) || !/[A-Za-z0-9]/.test(w.text)) continue;
    const tall = TALL.test(w.text);
    const em = tall ? full / CAP_HEIGHT : /[a-z]/.test(w.text) ? body / X_HEIGHT : NaN;
    if (!Number.isFinite(em)) continue;
    const l = byLine.get(w.line) ?? { ems: [], rises: [], baselines: [], short: true };
    l.ems.push(em);
    l.rises.push(full);
    l.baselines.push(w.baseline);
    l.short &&= !tall;
    byLine.set(w.line, l);
  }
  const out = new Map<number, number>();
  for (const [line, l] of byLine) out.set(line, median(l.ems));
  for (const [line, l] of byLine) {
    if (!l.short) continue;
    const rise = median(l.rises);
    const base = median(l.baselines);
    for (const [other, o] of byLine) {
      if (o.short || other === line) continue;
      const em = out.get(other)!;
      if (Math.abs(median(o.baselines) - base) <= 0.2 * em && Math.abs(em * CAP_HEIGHT - rise) <= 0.15 * em * CAP_HEIGHT) {
        out.set(line, em);
        break;
      }
    }
  }
  return out;
}

/** In a word of capitals, a lowercase l is a capital I the recogniser misread ("Ml." for "MI."). */
function capitalI(text: string): string {
  return /[A-Z]/.test(text) && /l/.test(text) && !/[a-km-z]/.test(text) ? text.replace(/l/g, 'I') : text;
}

/** Share of inked pixels in a rectangle of the ink image (pixels, inclusive). */
function inkShare(ink: Raster, x0: number, x1: number, y0: number, y1: number): number {
  const xa = Math.max(0, Math.round(x0));
  const xb = Math.min(ink.width - 1, Math.round(x1));
  const ya = Math.max(0, Math.round(y0));
  const yb = Math.min(ink.height - 1, Math.round(y1));
  if (xb < xa || yb < ya) return 0;
  let n = 0;
  for (let y = ya; y <= yb; y++) {
    const row = y * ink.width;
    for (let x = xa; x <= xb; x++) n += ink.data[row + x];
  }
  return n / ((xb - xa + 1) * (yb - ya + 1));
}

interface Word extends OcrWord {
  /** Font size in pixels. */
  em: number;
}

/**
 * Builds a page's text runs and rules from recognised words and pixel lines.
 * `scale` is pixels per page unit; `pageWidth` is in page units. `ink` is the page's ink with the
 * lines erased (raster.ts findRules), used to measure letter heights; without it the recogniser's
 * boxes are used.
 */
export function composeScanPage(
  ocr: OcrWord[],
  lines: PixelRules,
  scale: number,
  pageWidth: number,
  ink?: Raster,
): { items: RawTextItem[]; rules: Rules } {
  const sideways = sidewaysLines(ocr);
  if (sideways.size) ocr = ocr.filter((w) => !sideways.has(w.line));
  const sizes = lineSizes(ocr, ink);
  const fallbackEm = median([...sizes.values()]) || 10 * scale;
  const words: Word[] = ocr
    // Small printed brackets are often read as braces; forms do not print braces.
    .map((w) => ({ ...w, text: capitalI(w.text.trim().replace(/^\{$/, '(').replace(/^\}$/, ')')) }))
    .filter((w) => w.text && (/[A-Za-z0-9]/.test(w.text) ? w.conf >= 20 || w.text.length > 2 : KEEP_MARK.test(w.text) && (w.conf >= 50 || !QUOTES_ONLY.test(w.text))))
    .map((w) => ({ ...w, em: sizes.get(w.line) ?? Math.max((w.y1 - w.y0) / 0.95, 4 * scale) }))
    .sort((a, b) => a.line - b.line || a.x0 - b.x0);

  const items: RawTextItem[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    let text = w.text;
    let x1 = w.x1;
    // "(" and ")" read apart are one printed "(   )" in a phone box; detection expects them together.
    const next = words[i + 1];
    if (/\($/.test(text) && !text.includes(')') && next && next.line === w.line && next.text.startsWith(')') && next.x0 - x1 < w.em * 4) {
      const spaces = Math.max(1, Math.round((next.x0 - x1) / (0.278 * w.em)));
      text = `${text}${' '.repeat(spaces)}${next.text}`;
      x1 = next.x1;
      i++;
    }
    items.push({ str: text, x: w.x0 / scale, y: w.baseline / scale, width: (x1 - w.x0) / scale, fontSize: w.em / scale, fontName: 'ocr' });
  }

  const rules: Rules = { h: [], v: [], boxes: [] };
  const tol = 2 * scale;
  const structured = lines.v.length >= 4;
  for (const l of lines.h) {
    const touchesUpright = lines.v.some((v) => v.at >= l.from - tol && v.at <= l.to + tol && v.from <= l.at + tol && v.to >= l.at - tol);
    // Words whose baseline sits just above this line, i.e. on the text row it belongs to.
    const onRow = words.filter((w) => {
      const drop = l.at - w.baseline;
      return drop >= -0.15 * w.em && drop <= 0.5 * w.em;
    });
    const over = onRow.some((w) => Math.min(w.x1, l.to) - Math.max(w.x0, l.from) > 0.4 * (w.x1 - w.x0));
    const labelled = (w: Word) => /[A-Za-z0-9$]/.test(w.text);
    const before = onRow.filter((w) => labelled(w) && w.x1 <= l.from + 0.3 * w.em && w.x1 >= l.from - 3 * w.em).sort((a, b) => b.x1 - a.x1)[0];
    const after = onRow.filter((w) => labelled(w) && w.x0 >= l.to - 0.3 * w.em && w.x0 <= l.to + 3 * w.em).sort((a, b) => a.x0 - b.x0)[0];
    const neighbour = before ?? after;
    let em: number;
    let baseline: number;
    if (neighbour) {
      em = neighbour.em;
      baseline = neighbour.baseline;
    } else {
      const near = words.filter((w) => Math.abs(w.baseline - l.at) < 40 * scale).map((w) => w.em);
      em = median(near) || fallbackEm;
      baseline = l.at - 0.12 * em;
    }
    const length = (l.to - l.from) / scale;
    // A blank leaves room to write: the band just above it is empty. Ink there means an underline,
    // a filled-in answer or part of a drawing.
    const roomAbove = !ink || inkShare(ink, l.from, l.to, l.at - 0.7 * em, l.at - 0.2 * em) < 0.06;
    const blank = !touchesUpright && !over && roomAbove && (neighbour || (!structured && length < 0.6 * pageWidth));
    if (!blank) {
      rules.h.push({ y: l.at / scale, x1: l.from / scale, x2: l.to / scale });
      continue;
    }
    const fontSize = em / scale;
    items.push({
      str: '_'.repeat(Math.max(3, Math.round(length / (0.5 * fontSize)))),
      x: l.from / scale,
      y: baseline / scale,
      width: length,
      fontSize,
      fontName: 'ocr',
    });
  }
  for (const v of lines.v) rules.v.push({ x: v.at / scale, y1: v.from / scale, y2: v.to / scale });
  for (const b of lines.boxes) rules.boxes.push({ x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale });
  // Comb cells, as the PDF reader reports small rectangles of a drawing.
  if (lines.cells?.length) rules.cells = lines.cells.map((b) => ({ x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale }));
  return { items, rules };
}
