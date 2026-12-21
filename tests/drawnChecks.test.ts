/**
 * Checkboxes drawn as squares (drawnChecks.ts, squares.ts) and the words that name them (checkboxes.ts with
 * checkQuestions.ts), on synthetic pages: squares drawn as four strokes or as larger cells, boxes set after
 * their options, boxes over their Yes and No, a box at the end of leader dots, wide Yes / No boxes, and shapes
 * that are no checkbox (a circled number, an arrowhead, a comb, a guessed square on "CAF No.", outlined letters).
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Field, RawTextItem, Rect, Rules } from '../src/engine/types';
import { yesNoPartner } from '../src/ui/guideSteps';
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
const at = (fields: Field[], x: number, y: number) => fields.find((f) => Math.abs(f.rect.x - x) < 0.5 && Math.abs(f.rect.y - y) < 0.5);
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

  it('names the boxes at the end of a row after their options when a box before them stands apart', () => {
    const sent = word('Check if to be sent copies of notices', 36, 261, 8);
    const address = word('Check if new: Address', 300, 261, 8);
    const phone = word('Telephone No.', endOf(address) + 26, 261, 8);
    const boxes = [box(endOf(sent) + 16, 262), box(endOf(address) + 3.6, 262), box(endOf(phone) + 3.6, 262)];
    const found = checks(page([sent, address, phone], { boxes }));
    expect(found.map((f) => f.caption).sort()).toEqual(['Address', 'Check if to be sent copies of notices', 'Telephone No.']);
    expect(at(found, boxes[2].x, boxes[2].y)?.section).toBe('Check if new');
  });

  it('reads a box over its YES or NO, with the question printed to the left over its lines', () => {
    const items = [
      word('1. Have you ever been convicted of a felony, or are', 45, 426.6),
      word('criminal charges pending against you? Include traffic', 58.7, 438.8),
      word('offenses where the charge involves alcohol.', 58.7, 451.1),
      word('YES', 514.6, 453.2),
      word('NO', 551.2, 453.2),
    ];
    const cells = [
      { x: 513.8, y: 425.2, w: 18, h: 18 },
      { x: 547.3, y: 425.2, w: 18, h: 18 },
    ];
    const found = checks(page(items, { cells }));
    expect(found.map((f) => f.caption)).toEqual(['YES', 'NO']);
    for (const f of found) expect(f.section).toBe('Have you ever been convicted of a felony, or are criminal charges pending against you?');
    expect(yesNoPartner(found[0], found)).toBe(found[1]);
  });

  it('takes a box at the end of leader dots, named by the item its paragraph opens', () => {
    let dots = 'processed within 10 business days';
    while (endOf(word(dots, 64.8, 397.2, 8)) < 548) dots += ' .';
    const items = [
      word('a Return Transcript, which includes most of the line items of a return', 50.4, 378, 8),
      word('as filed with the IRS. Most requests will be', 64.8, 387.6, 8),
      word(dots, 64.8, 397.2, 8),
    ];
    const found = checks(page(items, { boxes: [{ x: 568, y: 392, w: 8, h: 8 }] }));
    expect(found).toHaveLength(1);
    expect(found[0].caption).toBe('Return Transcript');
  });

  it('names a lone box after "check this box if" by its condition, and a cue set apart by the sentence before it', () => {
    const w9 = word('or estate, check this box if you have any foreign partners. See instructions . . .', 40, 270, 8);
    const de4 = word('3. I claim exemption from withholding for 2026.', 36, 314.1, 9);
    const cue = word('(Check box here)', 495, 314.1, 9);
    const found = checks(page([w9, de4, cue], { boxes: [box(endOf(w9) + 12, 270), box(endOf(cue) + 4, 314.1, 8.4)] }));
    expect(found.map((f) => f.caption)).toEqual(['If you have any foreign partners', 'I claim exemption from withholding for 2026']);
  });

  it('takes wide Yes and No boxes as one question, also when the question is in the paragraph above', () => {
    const items = [
      word('Are you eligible to work in the US?', 36, 359.4, 11),
      word('YES', 460.8, 359.4, 11),
      word('NO', 555.8, 359.4, 11),
      word('Can you perform the essential functions of the position, with or without', 36, 537, 11),
      word('accommodation? If you have questions, please ask prior to answering.', 36, 552, 11),
      word('YES', 460.8, 567.6, 11),
      word('NO', 555.8, 567.6, 11),
    ];
    const cells = [348.1, 556.2].flatMap((y) => [
      { x: 404.5, y, w: 54.9, h: 14.9 },
      { x: 498.8, y, w: 55.6, h: 14.9 },
    ]);
    const found = checks(page(items, { cells }));
    expect(found.map((f) => f.caption)).toEqual(['YES', 'NO', 'YES', 'NO']);
    expect(found.map((f) => f.section)).toEqual([
      ...Array(2).fill('Are you eligible to work in the US?'),
      ...Array(2).fill('Can you perform the essential functions of the position, with or without accommodation?'),
    ]);
    expect(yesNoPartner(found[0], found)).toBe(found[1]);
    expect(yesNoPartner(found[2], found)).toBe(found[3]);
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
