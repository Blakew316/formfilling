/**
 * Blanks written with underscores: where each run of underscores in a segment starts and ends (one blank,
 * a template of slots such as "(____) ____-______", or comb boxes), whether something was already written
 * over it, and the caption it gets, named the way ruleBlanks.ts names a drawn line so every blank reads
 * alike in Step by step. Used by detect.ts.
 */
import { classifyLabel } from './classify';
import { CONNECTOR, hintText, isUnit, tidyCaption } from './rowText';
import { underscoreCombs } from './template';
import type { Segment } from './textModel';
import type { Rect, Slot } from './types';

export interface Blank {
  start: number;
  end: number;
  slots?: Slot[];
  marks?: string;
}

/**
 * The blanks written with underscores in one segment. Runs joined only by printed separators,
 * such as "(____) ____-______" or "___/___/____", are one blank whose runs are its slots;
 * single underscores with spaces between ("_ _ _ - _ _") are comb boxes, one character each.
 */
export function underscoreBlanks(seg: Segment): Blank[] {
  const blanks: Blank[] = [];
  // Pairs count too, as parts of a template: "__/__/____", "___-__-____", "$______.__".
  for (const run of seg.text.matchAll(/_{2,}/g)) {
    const start = run.index;
    const end = start + run[0].length;
    const slot: Slot = { x: seg.x0[start], w: seg.x1[end - 1] - seg.x0[start] };
    const last = blanks[blanks.length - 1];
    const between = last ? seg.text.slice(last.end, start) : '';
    if (last && between.length <= 5 && /^[ ()\-/.]*[()\-/.][ ()\-/.]*$/.test(between)) {
      last.end = end;
      last.slots!.push(slot);
      last.marks += between.replace(/ /g, '');
      continue;
    }
    const opener = /\(\s*$/.test(seg.text.slice(0, start)) ? '(' : '';
    blanks.push({ start, end, slots: [slot], marks: opener });
  }
  for (const b of blanks) {
    if (b.slots!.length < 2) {
      delete b.slots;
      delete b.marks;
    }
  }
  // A pair of underscores on its own is too short to be a blank.
  const kept = blanks.filter((b) => b.slots || b.end - b.start >= 3);
  kept.push(...underscoreCombs(seg));
  return kept.sort((a, b) => a.start - b.start);
}

/** True when other text sits on the underscores from `start` to `end` of `seg`: the blank was filled in before. */
export function writtenOver(seg: Segment, start: number, end: number, segments: Segment[]): boolean {
  const x0 = seg.x0[start];
  const x1 = seg.x1[end - 1];
  return segments.some((s) => {
    // Typed answers sit on the line or a little above it, never a whole line away.
    if (s.right < x0 || s.left > x1 || s.baseline < seg.baseline - seg.fontSize * 0.9 || s.baseline > seg.baseline + seg.fontSize * 0.3) return false;
    for (let i = 0; i < s.text.length; i++) {
      if ((s === seg && i >= start && i < end) || s.text[i] === ' ' || s.text[i] === '_') continue;
      const mid = (s.x0[i] + s.x1[i]) / 2;
      if (mid > x0 + 1 && mid < x1 - 1) return true;
    }
    return false;
  });
}

/** What names one underscore blank: its caption, where that is printed, and the part it belongs to. */
export interface RunCaption {
  caption: string;
  captionRect?: Rect;
  section?: string;
  /**
   * Where the caption came from: a bracketed hint after the blank, a label ending in ":" before it, other
   * words before it on its segment, or the segment beside it (left on its row, or the line above).
   */
  from?: 'hint' | 'label' | 'words' | 'beside';
}

/**
 * Whether words before a blank can name the part its hint belongs to: a few words, not a lone connector.
 * "Reseller Agreement (this “Addendum”) is made on ____ (“Effective Date”)" or "between ____ (“RESELLER”)"
 * name no part.
 */
const partName = (t: string | undefined): t is string => !!t && t.split(/\s+/).length <= 4 && !CONNECTOR.test(t) && !/^(?:between|with|as|is|are|being|made)\b/i.test(t);

/** Where characters i (inclusive) to j (exclusive) of a segment are printed. */
const charsRect = (seg: Segment, i: number, j: number): Rect => ({ x: seg.x0[i], y: seg.baseline - seg.fontSize * 0.8, w: seg.x1[j - 1] - seg.x0[i], h: seg.fontSize });

/**
 * The caption of an underscore blank: a bracketed hint printed right after it ("____ (date)"), else the
 * words before it on its segment, tidied ("Phone:Day:" gives "Day" under "Phone"), else the words beside it
 * (`beside`: the segment just left of it on its row, or the line above) when the blank opens its segment. Blanks after the first on a row keep the first one's part ("Phone:Day:___ Nt:___"
 * puts "Nt" under "Phone"); the hint of the blank before is never this one's caption.
 */
export function underscoreCaption(seg: Segment, from: number, start: number, end: number, to: number, beside: Segment | undefined, prior: RunCaption | undefined): RunCaption {
  let a = from;
  // The bracketed hint that closed the blank before: "____ (date) at ____ (time)".
  const closing = from > 0 ? /^\s*\([^()]*\)/.exec(seg.text.slice(from, start)) : null;
  if (closing) a += closing[0].length;
  while (a < start && /[\s,;]/.test(seg.text[a])) a++;
  let b = start;
  while (b > a && /\s/.test(seg.text[b - 1])) b--;
  const own = tidyCaption(seg.text.slice(a, b));
  const ownText = own.text && !CONNECTOR.test(own.text) && own.text.length > 1 ? own.text : '';
  const section = own.lead ?? (from > 0 ? prior?.section : undefined);
  const after = seg.text.slice(end, to);
  const hint = hintText(after);
  if (hint && !isUnit(hint)) {
    const i = end + after.indexOf('(');
    const lead = [ownText, section, prior?.section].find(partName);
    return { caption: tidyCaption(hint).text, captionRect: charsRect(seg, i, i + hint.length + 2), from: 'hint', ...(lead ? { section: lead } : {}) };
  }
  const label = /[:$#]\s*$/.test(seg.text.slice(a, b)) || !!own.lead;
  if (ownText) return { caption: ownText, captionRect: charsRect(seg, a, b), from: label ? 'label' : 'words', ...(section ? { section } : {}) };
  // Nothing before it on its segment: the words just left of it on its row, or on the line above.
  if (from === 0 && a === start && beside) {
    const t = tidyCaption(beside.text);
    const labelled = /[:$#]\s*$/.test(beside.text) || !!t.lead;
    if (t.text) return { caption: t.text, captionRect: { x: beside.left, y: beside.baseline - beside.fontSize * 0.8, w: beside.right - beside.left, h: beside.fontSize }, from: labelled ? 'label' : 'beside', ...(t.lead ? { section: t.lead } : {}) };
  }
  return { caption: '' };
}

/**
 * Whether a found caption may name the blank. A bracketed hint or a short "Label:" always may. Other words
 * name it only when they read as a caption, not as prose: in "…located at ________" or beside another
 * party's printed name the kind ("Address", "Company") is the better title.
 */
export function keepsCaption(named: RunCaption, kind: string, prose: boolean): boolean {
  const words = named.caption.split(/\s+/).length;
  if (!/\p{L}/u.test(named.caption) || named.caption.includes('_')) return false;
  if (named.from === 'hint') return true;
  // A condition ("If for Reseller:") heads the blanks under it; it names none of a known kind. A lone
  // pronoun ("…, its ________") names nothing.
  if (kind !== 'unknown' && /^(?:if|when|unless|where)\b/i.test(named.caption)) return false;
  if (/^(?:its|his|her|hers|their|our|your|my|the|this|that)$/i.test(named.caption)) return false;
  if (named.from === 'label') return words <= (kind === 'unknown' ? 8 : 4);
  // Words with no colon name the blank when they are a short caption that asks for its kind ("Co-applicant’s
  // name____"), or when nothing else names it.
  return !prose && words <= 5 && (kind === 'unknown' || classifyLabel(named.caption) === kind);
}
