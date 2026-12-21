/**
 * The words printed on a page, each with where it sits, and how to read them as phrases around a spot: the
 * words just left of it on its row, the words right of it, the line or lines just over it. Built for
 * widgetCaptions.ts, which names a fillable PDF's own fields from the words printed around them, where a
 * field can sit in the middle of a printed line ("• Yes • No" under two radio buttons) and so whole text
 * segments are too coarse.
 */
import { BOX_GLYPH } from './rowText';
import type { Segment } from './textModel';
import type { Rect } from './types';

/** One printed word: no space inside, set on one baseline. */
export interface Word {
  text: string;
  x0: number;
  x1: number;
  baseline: number;
  fontSize: number;
}

/** Characters that print a choice's mark or a fill-in line rather than a word: bullets, checkbox glyphs, underscores. */
const MARK = /[•●○◦▪■□]|_/;

/**
 * Splits segments into words. Bullets, checkbox glyphs and underscores end a word and are no part of one, and
 * leader dots are dropped, so a label set before a run of dots still reads as sitting next to its blank.
 */
export function wordsOf(segments: Segment[]): Word[] {
  const out: Word[] = [];
  for (const seg of segments) {
    let start = -1;
    const flush = (end: number) => {
      // Leader dots ("Name . . . . ." or "Name.......") lead the eye to the blank; they are no part of the word.
      let e = end;
      if (start >= 0 && /[.…·]{2,}$/.test(seg.text.slice(start, end))) while (e > start && /[.…·]/.test(seg.text[e - 1])) e--;
      if (start >= 0 && e > start && !/^[.…·]+$/.test(seg.text.slice(start, e))) out.push({ text: seg.text.slice(start, e), x0: seg.x0[start], x1: seg.x1[e - 1], baseline: seg.baseline, fontSize: seg.fontSize });
      start = -1;
    };
    for (let i = 0; i < seg.text.length; i++) {
      const ch = seg.text[i];
      if (/\s/.test(ch) || MARK.test(ch) || BOX_GLYPH.test(ch)) flush(i);
      else if (start < 0) start = i;
    }
    flush(seg.text.length);
  }
  return out.sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0);
}

/** Words read left to right as one phrase, with where they sit together. */
export interface Phrase {
  text: string;
  words: Word[];
  rect: Rect;
  /** The gap between the phrase and the spot it was read from. */
  gap: number;
}

/** A phrase from words in reading order. */
export function phraseOf(words: Word[], gap = 0): Phrase {
  const sorted = [...words].sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0);
  const x0 = Math.min(...sorted.map((w) => w.x0));
  const x1 = Math.max(...sorted.map((w) => w.x1));
  const top = Math.min(...sorted.map((w) => w.baseline - w.fontSize * 0.8));
  const bottom = Math.max(...sorted.map((w) => w.baseline + w.fontSize * 0.2));
  return { text: sorted.map((w) => w.text).join(' '), words: sorted, rect: { x: x0, y: top, w: x1 - x0, h: bottom - top }, gap };
}

/** The row a field's own words sit on: from a little into its box down to just under it. */
export function rowBand(r: Rect): [number, number] {
  const h = Math.min(r.h, 22);
  return [r.y + h * 0.3, r.y + h + 3];
}

/** True when the word's baseline lies within the band from lo to hi. */
const inBand = (w: Word, lo: number, hi: number) => w.baseline >= lo && w.baseline <= hi;

/** Two words of one phrase sit no further apart than this many ems. */
const WORD_GAP = 1.1;

/**
 * True when a stop (another field) lies across the row between a and b through the middle of `word`'s letters.
 * A field on the next row that starts just under a label, or ends just over it, does not cut it off.
 */
function blocked(stops: Rect[], word: Word, a: number, b: number): boolean {
  const mid = word.baseline - word.fontSize * 0.3;
  return stops.some((s) => s.x + s.w > a + 1 && s.x < b - 1 && s.y < mid && s.y + s.h > mid);
}

/**
 * The phrase ending just left of x on the row whose baselines lie from lo to hi: the nearest word ending at
 * or before x (within `reach`), and the words before it while they follow on closely. Stops at anything in
 * `stops` (another field on the row): words beyond one are its, not this spot's.
 */
export function leftPhrase(words: Word[], lo: number, hi: number, x: number, reach: number, stops: Rect[]): Phrase | undefined {
  const row = words.filter((w) => inBand(w, lo, hi) && w.x1 <= x + 2 && w.x1 >= x - reach).sort((a, b) => b.x1 - a.x1);
  if (!row.length) return undefined;
  const first = row[0];
  if (blocked(stops, first, first.x1, x)) return undefined;
  const picked = [first];
  for (const w of words.filter((v) => Math.abs(v.baseline - first.baseline) < 1.5 && v.x1 <= first.x0 + 1).sort((a, b) => b.x1 - a.x1)) {
    const last = picked[picked.length - 1];
    if (last.x0 - w.x1 > WORD_GAP * Math.max(w.fontSize, last.fontSize) || blocked(stops, w, w.x1, last.x0)) break;
    picked.push(w);
  }
  return phraseOf(picked, Math.max(0, x - first.x1));
}

/** The phrase starting just right of x on the row (within `reach`), read while its words follow on closely. */
export function rightPhrase(words: Word[], lo: number, hi: number, x: number, reach: number, stops: Rect[]): Phrase | undefined {
  const row = words.filter((w) => inBand(w, lo, hi) && w.x0 >= x - 4 && w.x0 <= x + reach).sort((a, b) => a.x0 - b.x0);
  if (!row.length) return undefined;
  const first = row[0];
  if (blocked(stops, first, x, first.x0)) return undefined;
  const picked = [first];
  for (const w of words.filter((v) => Math.abs(v.baseline - first.baseline) < 1.5 && v.x0 >= first.x1 - 1).sort((a, b) => a.x0 - b.x0)) {
    const last = picked[picked.length - 1];
    if (w.x0 - last.x1 > WORD_GAP * Math.max(w.fontSize, last.fontSize) || blocked(stops, w, last.x1, w.x0)) break;
    picked.push(w);
  }
  return phraseOf(picked, Math.max(0, first.x0 - x));
}

/**
 * The whole line of words on one baseline that holds `seed`, read outward while the words follow on closely
 * and stay between x0 and x1 (a column's edges), never across a stop.
 */
export function lineThrough(words: Word[], seed: Word, x0: number, x1: number, stops: Rect[]): Word[] {
  const row = words.filter((w) => Math.abs(w.baseline - seed.baseline) < 1.5).sort((a, b) => a.x0 - b.x0);
  const i = row.indexOf(seed);
  const near = (a: Word, b: Word) => b.x0 - a.x1 <= WORD_GAP * Math.max(a.fontSize, b.fontSize) && !blocked(stops, seed, a.x1, b.x0);
  let a = i;
  let b = i;
  while (a > 0 && row[a - 1].x0 >= x0 && near(row[a - 1], row[a])) a--;
  while (b < row.length - 1 && row[b + 1].x1 <= x1 && near(row[b], row[b + 1])) b++;
  return row.slice(a, b + 1);
}
