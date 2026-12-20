/**
 * The printed words that name a box from outside any other cell: the nearest run before it on its row,
 * the lines right over it, else the line right under it. Split from tableCells.ts so both stay small.
 *
 * A long paragraph over a box is not its caption, unless it ends in a colon: then it asks for what goes in
 * the box, and its last sentence, cut to the thing asked for, names it ("…consider the following repairs
 * or treatments should Applicant and Landlord enter into a lease:" names "repairs or treatments"). The
 * words under such a box start what follows it and never name it.
 */
import { named, phrase, reading, runs, wordX, wordY, type Word } from './cellWords';
import type { Unit } from './cellTree';
import { tidyCaption } from './rowText';

/** Where a caption is printed: in the cell over it, the cell before it, or just over, before, under or after its box. */
export type CaptionFrom = 'header' | 'label' | 'above' | 'left' | 'under' | 'right';

/** Words that name a blank, where they are printed, and whether they head several columns. */
export interface Caption {
  words: Word[];
  from: CaptionFrom;
  spanning: boolean;
}

/** What outsideCaption reads: the page's cells, the words in no cell, and each cell's siblings. */
export interface CaptionPage {
  units: Unit[];
  free: Word[];
  siblings: (u: Unit) => Unit[];
}

const right = (r: { x: number; w: number }) => r.x + r.w;
const bottom = (r: { y: number; h: number }) => r.y + r.h;
/** A word that ends a sentence: a full stop after a word of some length (not "No." or an initial), or ? or !. */
const SENTENCE_END = /(?:\p{L}{4,}|\d)[.]["”’)]*$|[?!]["”’)]*$/u;

/**
 * The words of a paragraph's last sentence, when the paragraph ends in a colon: cut to what the sentence
 * asks for when tidyCaption finds it among them, else the whole sentence. Null when the paragraph does not
 * end in a colon or no words are left.
 */
export function askedFor(paragraph: Word[]): Word[] | null {
  const ws = reading(paragraph);
  if (!ws.length || !/:$/.test(ws[ws.length - 1].text)) return null;
  let start = 0;
  for (let i = ws.length - 2; i >= 0; i--) {
    if (SENTENCE_END.test(ws[i].text)) {
      start = i + 1;
      break;
    }
  }
  const sentence = ws.slice(start);
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const asked = tidyCaption(phrase(sentence)).text.split(/\s+/).map(bare).filter(Boolean);
  for (let i = 0; asked.length && i + asked.length <= sentence.length; i++) {
    if (asked.every((t, j) => bare(sentence[i + j].text) === t)) return sentence.slice(i, i + asked.length);
  }
  return named(sentence) ? sentence : null;
}

/** Reads the caption printed outside a box's own cell, for every box of one page. */
export function outsideCaption({ units, free, siblings }: CaptionPage) {
  return (u: Unit, only?: 'above'): Caption | null => {
    const pool = (u.parent ? u.parent.words : free).filter((w) => !w.answer && !w.mark && w.up === undefined);
    const r = u.box;
    if (!only) {
      // Before it on its row, the nearest run of words, unless another cell stands between.
      const rowY = (w: Word) => wordY(w) >= r.y - 1 && wordY(w) <= bottom(r) + 1;
      const left = runs(pool.filter((w) => rowY(w) && w.x1 <= r.x + 2 && r.x - w.x1 < 160)).filter(named);
      const nearest = left.sort((a, b) => Math.max(...b.map((w) => w.x1)) - Math.max(...a.map((w) => w.x1)))[0];
      if (nearest) {
        const end = Math.max(...nearest.map((w) => w.x1));
        const between = siblings(u).some((s) => s !== u && s.frame.x >= end - 1 && right(s.frame) <= r.x + 1 && s.frame.y < bottom(r) && bottom(s.frame) > r.y);
        if (!between) return { words: nearest, from: 'left', spanning: false };
      }
    }
    // Just over its top edge: the nearest line with words over the box, and lines stacked right over those words.
    const overlapping = (w: Word, x0: number, x1: number) => w.x1 > x0 && w.x0 < x1;
    const over = runs(pool.filter((w) => w.baseline <= r.y + 1 && r.y - w.baseline < 14)).filter((run) => named(run) && run.some((w) => overlapping(w, r.x - 2, right(r) + 2)));
    if (over.length) {
      const lowest = Math.max(...over.map((run) => run[0].baseline));
      let chosen = over.filter((run) => Math.abs(run[0].baseline - lowest) < 2).flat();
      for (;;) {
        const x0 = Math.min(...chosen.map((w) => w.x0));
        const x1 = Math.max(...chosen.map((w) => w.x1));
        const top = Math.min(...chosen.map((w) => w.baseline));
        const next = runs(pool.filter((w) => w.baseline < top - 2 && top - w.baseline < w.fontSize * 1.7)).filter((run) => named(run) && run.some((w) => overlapping(w, x0, x1)));
        if (!next.length) break;
        const line = Math.max(...next.map((run) => run[0].baseline));
        chosen = [...next.filter((run) => Math.abs(run[0].baseline - line) < 2).flat(), ...chosen];
      }
      const width = Math.max(...chosen.map((w) => w.x1)) - Math.min(...chosen.map((w) => w.x0));
      // The end of a paragraph over a box is not its caption; a heading kept within its column's width can be
      // long, and over a narrow column runs to several short lines.
      const lines = new Set(chosen.map((w) => Math.round(w.baseline))).size;
      const fits = width <= Math.max(r.w, u.frame.w) + 12;
      if ((lines <= 3 && chosen.length <= 12) || (fits && lines <= 6 && chosen.length <= 20)) return { words: chosen, from: 'above', spanning: width > Math.max(r.w, u.frame.w) * 1.6 + 6 };
      // A paragraph ending in a colon asks for what goes in a box standing on its own under it (over a
      // table, it introduces the table, whose cells are named by their headings).
      const alone = !siblings(u).some((s) => s !== u && s.frame.y < bottom(r) - 2 && bottom(s.frame) > r.y + 2);
      if (alone && /:$/.test(reading(chosen).slice(-1)[0].text)) {
        const asked = askedFor(chosen);
        return asked ? { words: asked, from: 'above', spanning: false } : null;
      }
    }
    if (only) return null;
    // Just under its bottom edge, when no box follows right under those words (they would be that box's caption).
    const under = pool.filter((w) => w.y0 >= bottom(r) - 1 && w.y0 - bottom(r) < 8 && wordX(w) >= r.x - 2 && wordX(w) <= right(r) + 2);
    if (named(under)) {
      const line = Math.min(...under.map((w) => w.baseline));
      const words = under.filter((w) => Math.abs(w.baseline - line) < 2);
      const next = units.some((s) => s !== u && s.box.y > line && s.box.y - line < 10 && s.box.x < right(r) && right(s.box) > r.x);
      if (!next) return { words, from: 'under', spanning: false };
    }
    return null;
  };
}
