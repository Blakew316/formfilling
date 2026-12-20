/**
 * Checkboxes printed as a symbol font's glyph that hands over no ballot box (Wingdings "o", ZapfDingbats "n",
 * a raw U+0000, a private-use code, a bullet), and the glyphs of those fonts that are no box: bullets, arrows,
 * footer separators and spacing. Pages are built from synthetic text runs, never from real forms.
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import { glyphBoxes } from '../src/engine/glyphBoxes';
import { buildSegments } from '../src/engine/textModel';
import type { RawTextItem } from '../src/engine/types';
import { pageOf, word } from './fixtures/pageText';

const checks = (page: PageText) => detectFields([page]).fields.filter((f) => f.kind === 'check');
/** One glyph of a symbol font that prints no word on the page, `em` of its size wide. */
const glyph = (ch: string, x: number, baseline: number, em: number, size = 10, fontName = 'Dings'): RawTextItem => ({
  str: ch,
  x,
  y: baseline,
  width: em * size,
  fontSize: size,
  fontName,
});

describe('a symbol font’s checkbox glyph', () => {
  it('reads as a box beside another of its kind on the row, named by the words after each', () => {
    const items = [word('Sex', 36, 100), glyph('R', 60, 100, 0.76), word('Female', 72, 100), glyph('R', 120, 100, 0.76), word('Male', 132, 100)];
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['Female', 'Male']);
    expect(found.every((f) => f.section === 'Sex')).toBe(true);
  });

  it('reads as a box in a column of raw codes that each name a short option', () => {
    const items = [glyph('\u0000', 90, 100, 0.6, 11), word('Yes', 106, 100, 11), glyph('\u0000', 90, 116, 0.6, 11), word('No', 106, 116, 11)];
    expect(checks(pageOf(items)).map((f) => f.caption)).toEqual(['Yes', 'No']);
  });

  it('reads as a box after a question with a short option, sitting on the glyph', () => {
    const items = [word('Smoker?', 36, 100), glyph('\uf09e', 80, 100, 0.9, 11), word('Yes', 94, 100)];
    const found = checks(pageOf(items));
    expect(found).toHaveLength(1);
    expect(found[0].caption).toBe('Yes');
    expect(found[0].rect.x).toBeGreaterThanOrEqual(80);
    expect(found[0].rect.x + found[0].rect.w).toBeLessThanOrEqual(80 + 9.9 + 0.01);
  });

  it('is named by the word before it when the options come first, with the heading over them as its question', () => {
    const items = [
      word('Name Change', 36, 90, 6),
      word('Yes', 36, 100, 7),
      glyph('\u2022', 49, 100, 0.89, 9),
      word('No', 66, 100, 7),
      glyph('\u2022', 76, 100, 0.89, 9),
    ];
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    expect(found.map((f) => f.section)).toEqual(['Name Change', 'Name Change']);
  });

  it('once proven a box, reads a run of it set solid with its spaces box by box', () => {
    const items = [
      word('Smoker?', 36, 100),
      glyph('q', 80, 100, 0.89, 12),
      word('Yes', 94, 100),
      glyph('q', 130, 100, 0.89, 12),
      word('No', 144, 100),
      // Three boxes with the font's space, printed as the same glyph, between them.
      { str: 'qqqqq', x: 300, y: 160, width: 3 * 0.89 * 12 + 2 * 8, fontSize: 12, fontName: 'Dings' },
    ];
    const run = [...glyphBoxes(items, '\u2610').entries()].find(([it]) => it.str === 'qqqqq')?.[1];
    expect(run?.text).toBe('\u2610 \u2610 \u2610');
    expect(run?.boxes.map((b) => Math.round(b.x0))).toEqual([300, 319, 337]);
  });
});

describe('a symbol font’s glyph that is no checkbox', () => {
  it('stays out when it is a list bullet before whole sentences', () => {
    const lines = [100, 114, 128].map((y) => [glyph('l', 36, y, 0.75), word('Pay the rent on the first day of every month without fail', 50, y)]);
    expect(checks(pageOf(lines.flat()))).toHaveLength(0);
  });

  it('stays out when it is an arrow set smaller than the words it points at', () => {
    const items = [
      glyph('\u00a9', 160, 77, 1, 6),
      word('See instructions on back.', 170, 78, 8),
      glyph('\u00a9', 292, 77, 1, 6),
      word('Do not attach this form', 302, 78, 8),
    ];
    expect(checks(pageOf(items))).toHaveLength(0);
  });

  it('stays out when it is a footer separator too small to mark', () => {
    const items = [word('Board of Licensure', 300, 767, 5), glyph('\uf06c', 350, 767, 0.75, 5), word('Instructions', 356, 767, 5)];
    expect(checks(pageOf(items))).toHaveLength(0);
  });

  it('stays out when copies are stacked a point apart, as spacing is', () => {
    // Words lead into the first copy and a short word follows it, as they would a box.
    const items = [word('Phone', 380, 225, 6), ...[225, 226, 227, 228].map((y) => glyph('o', 402, y, 0.89, 8)), word('Area', 412, 225, 6)];
    expect(checks(pageOf(items))).toHaveLength(0);
  });

  it('stays out when its font prints words on the page', () => {
    const items = [word('Choose', 36, 100), word('o', 80, 100), word('Yes', 90, 100), word('o', 120, 100), word('No', 130, 100)];
    expect(checks(pageOf(items))).toHaveLength(0);
  });

  it('reads as a space where its font uses it as spacing beside a proven box', () => {
    const items = [
      word('Smoker?', 36, 100),
      glyph('\u2022', 80, 100, 0.89, 9),
      word('Yes', 92, 100, 7),
      glyph('\u2022', 106, 100, 0.89, 9),
      word('No', 118, 100, 7),
      // The same character a whole em wide: the font's spacing.
      glyph('\u2022', 200, 130, 1, 8),
      word('Area Code', 210, 130, 6),
    ];
    const text = buildSegments(items).map((s) => s.text).join('|');
    expect(text).not.toContain('\u2022');
  });
});
