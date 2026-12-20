/**
 * Synthetic page text for detection tests: words placed by hand at their baselines, with drawn rules and
 * boxes, the way pdf.js hands a page over (top-left origin, y down). Each rule for naming a blank can be
 * tested on a few words without building a PDF.
 */
import type { PageText } from '../../src/engine/detect';
import type { RawTextItem, Rect, Rules } from '../../src/engine/types';

/** About how wide Helvetica sets a character, in ems. */
function em(ch: string): number {
  if (ch === ' ') return 0.28;
  if (ch === '_') return 0.56;
  if (/[A-Z]/.test(ch)) return 0.67;
  if (/[il.,:;'’!|()]/.test(ch)) return 0.28;
  if (/[mwMW]/.test(ch)) return 0.83;
  return 0.52;
}

/** One run of text starting at x on a baseline, as wide as Helvetica sets it. */
export function word(str: string, x: number, baseline: number, size = 10): RawTextItem {
  const width = [...str].reduce((w, ch) => w + em(ch) * size, 0);
  return { str, x, y: baseline, width, fontSize: size, fontName: 'Helvetica' };
}

/** Where a run of text ends. */
export const endOf = (item: RawTextItem) => item.x + item.width;

/** A drawn horizontal rule from x1 to x2 at y. */
export const rule = (x1: number, x2: number, y: number): Rules['h'][number] => ({ x1, x2, y });

/** A drawn square box whose bottom edge sits on the baseline. */
export const box = (x: number, baseline: number, size = 8): Rect => ({ x, y: baseline - size, w: size, h: size });

/** A letter-size page of these words, rules and boxes. */
export function pageOf(items: RawTextItem[], h: Rules['h'] = [], boxes: Rect[] = []): PageText {
  return { width: 612, height: 792, items, rules: { h, v: [], boxes } };
}
