/**
 * Left labels that run over more than one line, for widgetCaptions.ts: a label set on two lines beside its
 * field ("NAME OF / CO-OWNER"), and the lines over a label that it carries on from. Kept apart so the caption
 * reader stays small; both read the page through the few things a NamingPage gives them.
 */
import { lineThrough, rowBand as band, type Phrase, type Word } from './pageWords';
import type { FormWidget, Rect } from './types';

/** What the label readers need from the page being named: its words, its fields and which words are still free. */
export interface NamingPage {
  words: Word[];
  widgets: FormWidget[];
  /** The words no field has claimed yet. */
  free(): Word[];
  /** The other fields' rects, which a phrase does not run through. */
  stopsFor(w: FormWidget): Rect[];
}

const lineText = (line: Word[]) => line.map((w) => w.text).join(' ');

/** The field nearest right of a printed line on the line's row: the one the line labels, if any. */
export function fieldAfter(widgets: FormWidget[], line: Word[]): FormWidget | undefined {
  const end = line[line.length - 1];
  const mid = end.baseline - end.fontSize * 0.3;
  return widgets.filter((o) => o.rect.x >= end.x1 - 2 && o.rect.y < mid + 3 && o.rect.y + o.rect.h > mid - 3).sort((a, b) => a.rect.x - b.rect.x)[0];
}

/**
 * A left label set on two lines beside the field, flush left or flush right ("NAME OF / CO-OWNER", "Print /
 * Name Here"): the label's words with the other line's, in reading order.
 */
export function linesBeside(pg: NamingPage, p: Phrase, w: FormWidget, over: Word[]): Word[] {
  const [lo, hi] = band(w.rect);
  const first = p.words[0];
  const end = p.words[p.words.length - 1];
  const fs = first.fontSize;
  const near = pg.free().filter((x) => !p.words.includes(x) && !over.includes(x) && Math.abs(x.baseline - first.baseline) > fs * 0.6 && Math.abs(x.baseline - first.baseline) < fs * 1.3 && x.baseline >= lo - fs * 0.4 && x.baseline <= hi);
  const flush = near.filter((x) => Math.abs(x.x0 - first.x0) <= 1.5 || Math.abs(x.x1 - end.x1) <= 1.5);
  for (const x of flush.sort((a, b) => Math.abs(a.baseline - first.baseline) - Math.abs(b.baseline - first.baseline))) {
    const line = lineThrough(pg.free(), x, -Infinity, Infinity, pg.stopsFor(w));
    const aligned = Math.abs(line[0].x0 - first.x0) <= 1.5 || Math.abs(line[line.length - 1].x1 - end.x1) <= 1.5;
    if (!aligned || line[line.length - 1].x1 > w.rect.x + 2 || fieldAfter(pg.widgets, line) !== w || (/:$/.test(lineText(line)) && /:$/.test(p.text))) continue;
    return x.baseline < first.baseline ? [...line, ...p.words] : [...p.words, ...line];
  }
  return p.words;
}

/**
 * The lines over a left label that it carries on from, set flush with it ("Exemption from Foreign Account
 * Tax / Compliance Act (FATCA) reporting / code (if any)"): only while the label's line starts in lower case.
 */
export function linesOver(pg: NamingPage, p: Phrase, w: FormWidget): Word[] {
  const out: Word[] = [];
  let first = p.words[0];
  for (let k = 0; k < 3 && /^\p{Ll}/u.test(first.text); k++) {
    const fs = first.fontSize;
    const up = pg.free().filter((x) => x.baseline < first.baseline - fs * 0.8 && x.baseline > first.baseline - fs * 1.7 && Math.abs(x.x0 - first.x0) <= 1.5);
    const next = up.sort((a, b) => b.baseline - a.baseline)[0];
    if (!next) break;
    const line = lineThrough(pg.free(), next, -Infinity, Infinity, pg.stopsFor(w));
    const after = fieldAfter(pg.widgets, line);
    if (line[0] !== next || (after && after !== w)) break;
    out.unshift(...line);
    first = next;
  }
  return out;
}
