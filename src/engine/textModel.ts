/**
 * Rebuilds readable lines from the viewer's loose text runs.
 *
 * Output is a list of segments: stretches of text on one visual line with no
 * column-sized gap inside. Each segment knows the horizontal extent of every
 * character, which is what lets detect.ts locate a blank inside a longer run.
 * Raw control codes a symbol font hands over are read here once: its checkbox
 * as a ballot box, anything else as a space, so none reaches a caption.
 */
import { glyphBoxes, type BoxRun } from './glyphBoxes';
import type { CharWidthLookup, RawTextItem } from './types';

/** Horizontal gap beyond which text on one line belongs to a different column: wide for body text, tighter for small form captions. */
function columnGap(fontSize: number): number {
  return Math.min(36, Math.max(14, fontSize * 2.6));
}

export interface Segment {
  text: string;
  /** Left and right edge of each character in `text`. */
  x0: number[];
  x1: number[];
  left: number;
  right: number;
  baseline: number;
  fontSize: number;
  /** Index of the visual line; segments on the same line share it. */
  line: number;
  /** The fonts its text is set in, as the viewer names them. */
  fonts: string[];
}

/** Rough widths per 1000 units, used only for characters the font data does not cover. */
function fallbackWidth(ch: string): number {
  if (ch === ' ') return 278;
  if ("iljtfI.,:;'|!".includes(ch)) return 278;
  if ('mwMW@'.includes(ch)) return 833;
  if (ch >= 'A' && ch <= 'Z') return 667;
  return 520;
}

/** Splits one text run into per-character extents that sum exactly to the run's reported width. */
function charExtents(item: RawTextItem, lookup?: CharWidthLookup): { x0: number[]; x1: number[] } {
  const chars = item.str.split(""); // UTF-16 units, so indices line up with regex matches on the text
  const known = chars.map((ch) => lookup?.(item.fontName, ch));
  const sample = known.filter((w): w is number => typeof w === 'number' && w > 0);
  // Fallback widths assume 1000 units per em; rescale them to whatever unit this font reports.
  const unit = sample.length ? sample.reduce((a, b) => a + b, 0) / sample.length / 520 : 1;
  const widths = chars.map((ch, i) => known[i] ?? fallbackWidth(ch) * unit);
  const total = widths.reduce((a, b) => a + b, 0) || 1;
  const x0: number[] = [];
  const x1: number[] = [];
  let x = item.x;
  for (const w of widths) {
    const step = (w / total) * item.width;
    x0.push(x);
    x1.push(x + step);
    x += step;
  }
  return { x0, x1 };
}

/** Raw codes a font gave no Unicode for: C0 and C1 control codes. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** What a checkbox printed as a raw code reads as. */
export const BOX_CHAR = '\u2610';

/**
 * The text of runs that hold raw codes or a symbol font's checkbox, as it reads. A symbol font with no Unicode
 * table hands its glyphs over as control codes: TXR forms print their checkbox as "\x89" and a space as "\x03".
 * In a font that prints no letters on the page, a code set alone in a run 0.7 to 0.95 em wide is that font's
 * checkbox (a space or an empty glyph is narrower, or a whole em) and reads as a ballot box wherever the font
 * uses it. Other symbol fonts set their square at a letter, a private-use code or a bullet; glyphBoxes.ts says
 * which of those runs stand where a checkbox stands, and they read as a ballot box too. Every other control code
 * reads as a space, so none reaches a caption. The text keeps the run's length, so character extents still match.
 */
function readable(items: RawTextItem[]): Map<RawTextItem, BoxRun> {
  const out = new Map<RawTextItem, BoxRun>();
  const raw = items.filter((it) => CONTROL.test(it.str));
  const glyphs = glyphBoxes(items, BOX_CHAR);
  if (!raw.length && !glyphs.size) return out;
  const lettered = new Set(items.filter((it) => /\p{L}/u.test(it.str)).map((it) => it.fontName));
  const boxes = new Map<string, Set<string>>();
  for (const it of raw) {
    const ch = it.str.trim();
    const em = it.width / Math.max(1, it.fontSize);
    if (ch.length !== 1 || !CONTROL.test(ch) || lettered.has(it.fontName) || em < 0.7 || em > 0.95) continue;
    if (!boxes.has(it.fontName)) boxes.set(it.fontName, new Set());
    boxes.get(it.fontName)!.add(ch);
  }
  for (const it of new Set([...raw, ...glyphs.keys()])) {
    const box = boxes.get(it.fontName);
    const run = glyphs.get(it);
    const text = (run?.text ?? it.str).split('').map((ch) => (!CONTROL.test(ch) ? ch : box?.has(ch) ? BOX_CHAR : ' ')).join('');
    out.set(it, { text, boxes: run?.boxes ?? [] });
  }
  return out;
}

/** Groups text runs into visual lines and column segments, in top-to-bottom, left-to-right order. */
export function buildSegments(items: RawTextItem[], lookup?: CharWidthLookup): Segment[] {
  const read = readable(items);
  const usable = items
    // Text under 3pt is invisible tagging (e-sign anchors and the like), not something a person reads.
    .filter((it) => (read.get(it)?.text ?? it.str).trim() !== '' && it.width > 0 && it.fontSize >= 3)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const lines: RawTextItem[][] = [];
  for (const it of usable) {
    const last = lines[lines.length - 1];
    const tolerance = Math.max(2, it.fontSize * 0.25);
    if (last && Math.abs(last[0].y - it.y) <= tolerance) last.push(it);
    else lines.push([it]);
  }

  const segments: Segment[] = [];
  lines.forEach((line, lineIndex) => {
    line.sort((a, b) => a.x - b.x);
    let current: Segment | null = null;
    for (const it of line) {
      // Widths come from the codes the font drew; the text is what they read as (same length), and a box
      // whose place in its run is known takes that place.
      const { x0, x1 } = charExtents(it, lookup);
      const run = read.get(it);
      for (const b of run?.boxes ?? []) {
        x0[b.i] = b.x0;
        x1[b.i] = b.x1;
      }
      const str = run?.text ?? it.str;
      const gap = current ? it.x - current.right : 0;
      if (!current || gap > columnGap(it.fontSize)) {
        current = {
          text: '',
          x0: [],
          x1: [],
          left: it.x,
          right: it.x,
          baseline: it.y,
          fontSize: it.fontSize,
          line: lineIndex,
          fonts: [],
        };
        segments.push(current);
      } else if (gap > it.fontSize * 0.12 && !/\s$/.test(current.text) && !/^\s/.test(str)) {
        current.text += ' ';
        current.x0.push(current.right);
        current.x1.push(it.x);
      }
      current.text += str;
      current.x0.push(...x0);
      current.x1.push(...x1);
      current.right = Math.max(current.right, it.x + it.width);
      current.fontSize = Math.max(current.fontSize, it.fontSize);
      if (!current.fonts.includes(it.fontName)) current.fonts.push(it.fontName);
    }
  });
  return segments;
}
