/**
 * Checkboxes printed as a character of a symbol font that hands over no ballot box: Wingdings, Wingdings 2,
 * ZapfDingbats and Webdings set their squares at plain letters ("o", "q", "n", "R", "c"), at private-use
 * codes (U+F09E) or at raw control codes (U+0000), and some files even map the square to a bullet ("•").
 *
 * The character alone cannot say it is a box: the same codes print bullets, arrows and invisible spacing.
 * So a run counts only when its font prints no word on the page, it holds that one glyph, the glyph is about
 * as wide as a box (a list bullet is half an em or less) and no smaller than the words beside it (an arrow or
 * a separator is set small), and it stands where an option's box stands: beside another of the same glyphs
 * on its row ("❑ Yes ❑ No"), after a question or other words on its row with a short option after it
 * ("Sex: ❑ Male"), or in a column of the same glyphs that each name a short option ("❑ Yes" over "❑ No").
 * A glyph before a whole sentence with nothing beside it is a bullet or an arrow, and glyphs stacked on one
 * another are spacing, never boxes.
 * Once a glyph has shown itself a box on the page, the same glyph at the same width is a box wherever a word
 * sits right after or before it ("Yes ❑ No ❑"), and a run of it that only fits as boxes with spaces between
 * ("❑ ❑ ❑" set as one run) is read box by box.
 * Called by textModel.ts, which reads each such glyph as a ballot box.
 */
import { BOX_GLYPH } from './rowText';
import type { RawTextItem } from './types';

/** Raw codes a font gave no Unicode for: C0 and C1 control codes. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** Characters a symbol font's square can arrive as: letters, Latin-1 signs, private-use codes, the bullet. */
const CANDIDATE = /^(?:\p{L}|[\u00a1-\u00bf\u2022\ue000-\uf8ff])$/u;
/** Two different letters in a row: a word. A symbol font repeats one letter for a row of boxes ("qqq"). */
const WORD = /(\p{L})(?!\1)\p{L}/u;
/** Words in a row of options: a short option has at most this many. */
const SHORT = 4;

/** A run that shows one glyph in a font printing no word on the page. */
interface Glyph {
  it: RawTextItem;
  /** The glyph itself, or the raw code it was printed as. */
  ch: string;
  raw: boolean;
  /** The run is that glyph alone, so its width is the glyph's. */
  pure: boolean;
  x0: number;
  x1: number;
  em: number;
}

/** How a run reads once its boxes are known: its text, of the same length, and where each box sits. */
export interface BoxRun {
  text: string;
  /** Character index of each box in `text`, with the box's left and right edge. */
  boxes: { i: number; x0: number; x1: number }[];
}

/** The one glyph a run prints, raw spacing codes aside, or undefined when it prints more or none. */
function glyphOf(it: RawTextItem): Pick<Glyph, 'ch' | 'raw' | 'pure'> | undefined {
  const shown = it.str.split('').filter((ch) => !CONTROL.test(ch) && ch.trim());
  // A character that already names a box (U+2610, Wingdings' U+F071) is read as one by rowText.ts.
  if (shown.length === 1) return CANDIDATE.test(shown[0]) && !BOX_GLYPH.test(shown[0]) ? { ch: shown[0], raw: false, pure: it.str === shown[0] } : undefined;
  const codes = it.str.trim().split('');
  return !shown.length && codes.length === 1 && CONTROL.test(codes[0]) ? { ch: codes[0], raw: true, pure: it.str === codes[0] } : undefined;
}

/** Wide enough to be a box: a raw code up to just under an em (a whole em is an empty glyph), a bullet from 0.7 em. */
function boxWide(g: Glyph): boolean {
  if (g.ch === '\u2022') return g.em >= 0.7 && g.em <= 0.95;
  if (g.raw) return g.em >= 0.55 && g.em <= 0.95;
  // A run may carry the font's raw space after its glyph ("R\u0003"), which widens it.
  return g.em >= 0.55 && g.em <= (g.pure ? 1.1 : 1.3);
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/**
 * The runs on a page that print a checkbox as a symbol font's glyph, by the rules above, each with the text
 * it reads as: the box glyph becomes `box`, the font's other glyphs and raw codes in the run become spaces.
 */
export function glyphBoxes(items: RawTextItem[], box: string): Map<RawTextItem, BoxRun> {
  const out = new Map<RawTextItem, BoxRun>();
  // A font that prints a word anywhere on the page sets text, not symbols.
  const worded = new Set(items.filter((it) => WORD.test(it.str)).map((it) => it.fontName));
  const glyphs: Glyph[] = [];
  for (const it of items) {
    // Under 6pt a box would be too small to mark: such a glyph is a footer's separator or tagging.
    if (worded.has(it.fontName) || it.fontSize < 6 || it.width <= 0) continue;
    const g = glyphOf(it);
    if (!g) continue;
    const glyph: Glyph = { it, ...g, x0: it.x, x1: it.x + it.width, em: it.width / it.fontSize };
    if (boxWide(glyph)) glyphs.push(glyph);
  }
  if (!glyphs.length) return out;
  // Printed words; in a symbol font only figures count ("1."), since its letters are glyphs.
  const words = items.filter((it) => (worded.has(it.fontName) ? /[\p{L}\p{N}]/u : /\p{N}/u).test(it.str));
  const sameRow = (a: RawTextItem, b: RawTextItem) => Math.abs(a.y - b.y) < Math.max(2, a.fontSize * 0.3);
  const kin = (a: Glyph, b: Glyph) => a !== b && a.it.fontName === b.it.fontName && a.ch === b.ch;
  // Glyphs set over one another (a column of spacing codes a point apart) print no box.
  const stacked = (g: Glyph) => glyphs.some((o) => kin(g, o) && Math.abs(o.x0 - g.x0) < g.it.fontSize * 0.5 && Math.abs(o.it.y - g.it.y) < g.it.fontSize * 0.6);
  /** The nearest word after the glyph on its row and the gap to it; likewise before it. */
  const after = (g: Glyph) => {
    const w = words.filter((o) => sameRow(o, g.it) && o.x >= g.x1 - 1).sort((a, b) => a.x - b.x)[0];
    return w && { w, gap: w.x - g.x1 };
  };
  const before = (g: Glyph) => {
    const w = words.filter((o) => sameRow(o, g.it) && o.x + o.width <= g.x0 + 1).sort((a, b) => b.x + b.width - (a.x + a.width))[0];
    return w && { w, gap: g.x0 - (w.x + w.width) };
  };
  // An arrow or a separator is set smaller than the words beside it; a box is as big as its words or bigger.
  const small = (g: Glyph) => [after(g), before(g)].some((n) => n && n.gap < g.it.fontSize * 3 && n.w.fontSize > g.it.fontSize * 1.25);

  /** The words after a glyph on its row, up to the next glyph or a column's gap: its option. */
  const optionOf = (g: Glyph): string => {
    const next = glyphs.filter((o) => o !== g && sameRow(o.it, g.it) && o.x0 > g.x0).sort((a, b) => a.x0 - b.x0)[0];
    const row = words.filter((w) => sameRow(w, g.it) && w.x >= g.x1 - 1 && (!next || w.x < next.x0)).sort((a, b) => a.x - b.x);
    let text = '';
    let end = g.x1;
    for (const w of row) {
      // The first word may stand a little off the box; after it, a gap wider than a word space starts a new column.
      if (w.x - end > (text ? Math.max(w.fontSize * 1.2, 4) : g.it.fontSize * 2.5)) break;
      text += ` ${w.str}`;
      end = w.x + w.width;
    }
    return text.replace(/_{2,}.*$/, '').trim();
  };
  const short = (text: string) => /\p{L}/u.test(text) && text.split(/\s+/).length <= SHORT && text.length <= 32;
  /** Words printed before the glyph on its row, close enough to lead into it. */
  const ledInto = (g: Glyph) => {
    const b = before(g);
    return !!b && b.gap < g.it.fontSize * 4;
  };

  const strict = new Set<Glyph>();
  for (const g of glyphs) {
    if (stacked(g) || small(g)) continue;
    const option = optionOf(g);
    // Beside another of the same glyphs on its row, each naming an option.
    const rowMate = !!option && glyphs.some((o) => kin(g, o) && !stacked(o) && sameRow(o.it, g.it) && Math.abs(o.x0 - g.x0) >= g.it.fontSize * 1.5 && !!optionOf(o));
    // After a question or other words on its row, with a short option after it.
    const inRow = short(option) && ledInto(g);
    // In a column of the same glyphs a few lines apart, each before a short option ("❑ Yes" over "❑ No").
    const column =
      short(option) && glyphs.some((o) => kin(g, o) && !stacked(o) && Math.abs(o.x0 - g.x0) < 2 && Math.abs(o.it.y - g.it.y) >= g.it.fontSize && Math.abs(o.it.y - g.it.y) <= g.it.fontSize * 3.2 && short(optionOf(o)));
    if (rowMate || inRow || column) strict.add(g);
  }

  // What each glyph proved to be on this page: its width as a box, and the range of widths it was seen at.
  const keyOf = (font: string, ch: string) => `${font}\u0000${ch}`;
  const proven = new Map<string, { em: number; lo: number; hi: number }>();
  for (const k of new Set([...strict].map((g) => keyOf(g.it.fontName, g.ch)))) {
    const seen = [...strict].filter((g) => keyOf(g.it.fontName, g.ch) === k);
    const pure = seen.filter((g) => g.pure).map((g) => g.em);
    const ems = seen.map((g) => g.em);
    proven.set(k, { em: median(pure.length ? pure : ems), lo: Math.min(...ems), hi: Math.max(...ems) });
  }
  for (const g of glyphs) {
    const p = proven.get(keyOf(g.it.fontName, g.ch));
    if (!p) continue;
    const a = after(g);
    const b = before(g);
    // The same glyph at a width it was proven at, with a word right after it or right before it.
    const near = (!!a && a.gap < g.it.fontSize * 1.5) || (!!b && b.gap < g.it.fontSize * 0.6);
    const fits = g.em >= Math.min(p.lo, p.em) - 0.06 && g.em <= Math.max(p.hi, p.em) + 0.06;
    if (strict.has(g) || (fits && near && !stacked(g) && !small(g))) out.set(g.it, readAs(g.it, g.ch, [0], box, g.pure ? undefined : p.em));
  }

  // A run of a proven glyph repeated: boxes with the font's spaces between them, when that is what fits.
  for (const it of items) {
    if (out.has(it) || worded.has(it.fontName) || it.fontSize < 6) continue;
    const shown = it.str.split('').filter((ch) => !CONTROL.test(ch) && ch.trim());
    if (shown.length < 2 || shown.some((ch) => ch !== shown[0]) || BOX_GLYPH.test(shown[0])) continue;
    const p = proven.get(keyOf(it.fontName, shown[0]));
    if (!p) continue;
    const size = p.em * it.fontSize;
    const n = shown.length;
    if (it.width < size * 0.94) continue;
    const every = (k: number, step: number) => Array.from({ length: k }, (_, j) => j * step);
    if (it.width >= n * size * 0.94) {
      // Room for every glyph as a box: boxes with spaces between.
      out.set(it, readAs(it, shown[0], every(n, 1), box, p.em, (it.width - n * size) / (n - 1)));
      continue;
    }
    // Set solid ("•••••"), an odd count can be box, space, box: the font's space printed as the same glyph.
    const k = (n + 1) / 2;
    const space = (it.width - k * size) / (k - 1);
    if (n % 2 && !/\s/.test(it.str) && space >= it.fontSize * 0.2 && space <= it.fontSize * 1.2) {
      out.set(it, readAs(it, shown[0], every(k, 2), box, p.em, space));
      continue;
    }
    // Otherwise the run opens with the box and the rest is the font's spacing.
    out.set(it, readAs(it, shown[0], [0], box, p.em));
  }
  // Elsewhere in its font a proven glyph is spacing or a box with nothing to say ("Yes ❑ • No"): never a word.
  for (const it of items) {
    if (out.has(it) || worded.has(it.fontName)) continue;
    const text = it.str.split('').map((c) => (!CONTROL.test(c) && proven.has(keyOf(it.fontName, c)) ? ' ' : c)).join('');
    if (text !== it.str) out.set(it, { text, boxes: [] });
  }
  return out;
}

/**
 * The text a run reads as when the glyph's occurrences numbered in `which` (0 = its first) are boxes: those
 * become `box`, every other occurrence and raw code a space. With the box's width in ems known, the boxes sit
 * from the run's start, one box and one space apart; otherwise a lone box takes the whole run.
 */
function readAs(it: RawTextItem, ch: string, which: number[], box: string, em?: number, space = 0): BoxRun {
  const size = em ? Math.min(it.width, em * it.fontSize) : it.width;
  // A lone box after the run's spacing ("\u0003R") sits at the run's end.
  const end = which.length === 1 && it.str.indexOf(ch) > 0 ? it.width - size : 0;
  const boxes: BoxRun['boxes'] = [];
  let seen = 0;
  const text = it.str
    .split('')
    .map((c, i) => {
      if (c !== ch) return CONTROL.test(c) ? ' ' : c;
      const j = which.indexOf(seen++);
      if (j < 0) return ' ';
      const x0 = it.x + end + j * (size + space);
      boxes.push({ i, x0, x1: Math.min(it.x + it.width, x0 + size) });
      return box;
    })
    .join('');
  return { text, boxes };
}
