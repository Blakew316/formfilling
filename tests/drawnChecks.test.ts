/**
 * Checkboxes drawn as squares (drawnChecks.ts, squares.ts) on synthetic pages: squares drawn as four strokes or
 * as larger cells, boxes set after their options, and shapes that are no checkbox (a circled number, an
 * arrowhead, a comb, a guessed square on "CAF No.", outlined letters).
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Field, RawTextItem, Rect, Rules } from '../src/engine/types';
import { box, endOf, rule, word } from './fixtures/pageText';

/** A page with words, rules, boxes and cells drawn by hand. */
function page(items: RawTextItem[], rules: Partial<Rules>): PageText {
  return { width: 612, height: 792, items, rules: { h: rules.h ?? [], v: rules.v ?? [], boxes: rules.boxes ?? [], cells: rules.cells ?? [] } };
}

/** The page's checkboxes in reading order. */
const checks = (p: PageText): Field[] =>
  detectFields([p])
    .fields.filter((f) => f.kind === 'check')
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
/** A square drawn as four separate strokes. */
const strokes = (r: Rect): Pick<Rules, 'h' | 'v'> => ({
  h: [rule(r.x, r.x + r.w, r.y), rule(r.x, r.x + r.w, r.y + r.h)],
  v: [
    { x: r.x, y1: r.y, y2: r.y + r.h },
    { x: r.x + r.w, y1: r.y, y2: r.y + r.h },
  ],
});

describe('drawn checkboxes', () => {
  it('takes a square drawn as four strokes, named by the words after it', () => {
    const found = checks(page([word('Individual income tax returns (Forms 1040)', 112, 100)], strokes({ x: 100, y: 92, w: 8, h: 8 })));
    expect(found).toHaveLength(1);
    expect(found[0].rect).toEqual({ x: 100, y: 92, w: 8, h: 8 });
    expect(found[0].caption).toBe('Individual income tax returns (Forms 1040)');
  });

  it('takes an 18pt square before its option', () => {
    const found = checks(page([word('US Citizen', 122, 96)], { cells: [{ x: 100, y: 82, w: 18, h: 18 }] }));
    expect(found.map((f) => f.caption)).toEqual(['US Citizen']);
  });

  it('names boxes set after their options by the word before each', () => {
    const single = word('Single', 100, 100);
    const married = word('Married', endOf(single) + 32, 100);
    const cells = [
      { x: endOf(single) + 2, y: 91, w: 10, h: 10 },
      { x: endOf(married) + 2, y: 91, w: 10, h: 10 },
    ];
    expect(checks(page([single, married], { cells })).map((f) => f.caption)).toEqual(['Single', 'Married']);
  });
});

describe('shapes that are no checkbox', () => {
  it('leaves out a square with a number printed inside', () => {
    expect(checks(page([word('1', 103.5, 99.5, 9), word('Total', 116, 100)], { cells: [{ x: 100, y: 90, w: 12, h: 12 }] }))).toHaveLength(0);
  });

  it('leaves out the head of an arrow', () => {
    expect(checks(page([word('Continue', 312, 100)], { boxes: [box(300, 100)], h: [rule(250, 304, 96)] }))).toHaveLength(0);
  });

  it('leaves out the squares of a comb', () => {
    const cells = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 100 + i * 10, y: 90, w: 10, h: 10 }));
    expect(checks(page([word('SSN', 60, 100)], { cells }))).toHaveLength(0);
  });

  it('leaves out a square guessed before the "No." of "CAF No."', () => {
    expect(checks(page([word('CAF No.', 352.8, 274.3, 8)], { h: [rule(388.6, 533, 274)] }))).toHaveLength(0);
  });

  it('leaves out the loops of letters drawn as outlines', () => {
    const boxes = [232.8, 241.1, 253.1, 262.5, 294.9, 319.3, 334.3].map((x, i) => (i % 2 ? { x, y: 153.5, w: 4.1, h: 4.9 } : { x, y: 151.8, w: 4.3, h: 6.6 }));
    expect(checks(page([word('RACGP Standards for general practices. This means', 232.8, 169.3, 9)], { boxes }))).toHaveLength(0);
  });
});
