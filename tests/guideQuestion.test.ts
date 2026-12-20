/**
 * What Step by step reads off the page (src/ui/guideQuestion.ts): the printed words joined into lines, the
 * line that asks a checkbox's question found before it or just over it, the printed words that name a blank
 * detection left unnamed, where the words printed for a blank sit, and the mark's box kept clear of the words
 * printed just over a blank.
 */
import { describe, expect, it } from 'vitest';
import { linesOf, printedCaption, printedName, questionFor, spotBox, type TextLine } from '../src/ui/guideQuestion';

const run = (x: number, baseline: number, text: string, width = text.length * 5, size = 10) => ({ x, baseline, width, size, text });
const line = (x: number, baseline: number, text: string, right = x + text.length * 5): TextLine => ({ x, right, baseline, text });
const box = (x: number, y: number) => ({ x, y, w: 10, h: 10 });

describe('linesOf', () => {
  it('joins runs on one baseline into a phrase, with a space where the gap reads as one', () => {
    const lines = linesOf([run(140, 100, 'tenancy?', 40), run(50, 100, 'Been evicted from a', 86), run(50, 112, 'or left owing money?', 90)]);
    expect(lines).toEqual([
      { x: 50, right: 180, baseline: 100, text: 'Been evicted from a tenancy?', size: 10 },
      { x: 50, right: 140, baseline: 112, text: 'or left owing money?', size: 10 },
    ]);
  });

  it('runs touching each other join without a space; a wide gap starts another line', () => {
    const lines = linesOf([run(50, 100, 'Pe', 10), run(60, 100, 'ts?', 15), run(200, 100, 'Smoker?', 35)]);
    expect(lines.map((l) => l.text)).toEqual(['Pets?', 'Smoker?']);
  });

  it('drops blank runs and reads runs a little off the baseline as one line, left to right', () => {
    expect(linesOf([run(50, 100, '   ', 10), run(50, 100, 'Any', 15), run(68, 101.5, 'pets?', 25)]).map((l) => l.text)).toEqual(['Any pets?']);
    // Printed a hair higher than the word before it: still after it.
    expect(linesOf([run(68, 99.5, 'pets?', 25), run(50, 100, 'Any', 15)]).map((l) => l.text)).toEqual(['Any pets?']);
  });
});

describe('questionFor', () => {
  it('reads the question printed before the box on its line, up to the question mark', () => {
    const lines = [line(40, 110, 'Pets? If yes, describe', 150), line(220, 110, 'Smoker?', 255)];
    expect(questionFor(box(160, 100), lines)).toBe('Pets?');
    // The nearest question before it on the line, not one further left.
    expect(questionFor(box(270, 100), lines)).toBe('Smoker?');
  });

  it('else reads the nearest line just over the box, across the same column', () => {
    const lines = [line(40, 60, 'Have you ever been convicted of a crime?', 240), line(40, 82, 'Been evicted from a tenancy or left owing money?', 280)];
    expect(questionFor(box(60, 100), lines)).toBe('Been evicted from a tenancy or left owing money?');
  });

  it('finds nothing when no line asks, or the question is too far up or in another column', () => {
    expect(questionFor(box(60, 100), [line(40, 90, 'Applicant information', 150)])).toBe('');
    expect(questionFor(box(60, 100), [line(40, 60, 'Any pets?', 90)])).toBe('');
    expect(questionFor(box(60, 100), [line(300, 90, 'Any pets?', 345)])).toBe('');
    // Printed after the box on its line: the words beside it are its option, not its question.
    expect(questionFor(box(60, 100), [line(80, 110, 'Yes, I agree?', 140)])).toBe('');
  });
});

describe('printedName', () => {
  // Five points a character, as line() measures, so a blank typed as underscores is found where it is drawn.
  const typed = line(100, 200, 'Received on ______________ (date) at __________ (time)');
  const blank = (x: number, w: number, baseline = 200) => ({ rect: { x, y: baseline - 10, w, h: 12 }, baseline });

  it('names an underscore blank by the bracketed hint after it, keeping the words before it', () => {
    // "Received on " is 12 characters: the first run of underscores starts 60 points in.
    expect(printedName(blank(160, 70), [typed])).toEqual({ name: 'Date', before: 'Received on' });
  });

  it('finds the run of underscores the blank sits on along its line', () => {
    // The second run starts after "Received on ______________ (date) at ", 37 characters in.
    expect(printedName(blank(285, 50), [typed])).toEqual({ name: 'Time', before: '' });
  });

  it('names a ruled blank by the words printed before it, without the colon', () => {
    const lines = [line(40, 300, 'Phone:', 70), line(200, 300, 'Fax', 215)];
    expect(printedName(blank(76, 110, 300), lines)).toEqual({ name: 'Phone', before: '' });
    // The nearest words before it on its line, not a line further left.
    expect(printedName(blank(220, 90, 300), lines)).toEqual({ name: 'Fax', before: '' });
  });

  it('gives nothing when no words are printed near it', () => {
    expect(printedName(blank(300, 100, 400), [line(40, 400, 'Name:', 65)])).toBeNull();
    expect(printedName(blank(300, 100, 400), [])).toBeNull();
    // Numbers and marks alone name nothing.
    expect(printedName(blank(80, 100, 400), [line(40, 400, '1.', 50)])).toBeNull();
  });
});

describe('printedCaption', () => {
  const ruled = (x: number, w: number, baseline: number) => ({ rect: { x, y: baseline - 10, w, h: 12 }, baseline, kind: 'unknown' as const });
  const check = (x: number, y: number) => ({ rect: box(x, y), baseline: y + 10, kind: 'check' as const });
  const sized = (x: number, baseline: number, text: string, size: number, right = x + text.length * 5): TextLine => ({ ...line(x, baseline, text, right), size });

  it('takes the words before an underscore blank back to the blank before, with the bracketed hint after it', () => {
    const typed = line(100, 200, 'Received on ______________ (date) at __________ (time)');
    // "Received on" runs to 55 points in, "(date)" from 135 to 165: one box over both, from the capitals' tops to the descenders.
    expect(printedCaption(ruled(160, 70, 200), [typed])).toEqual({ x: 100, y: 192.5, w: 165, h: 10 });
    // The second blank: "at", back to the blank before and past that blank's own hint, and "(time)".
    expect(printedCaption(ruled(285, 50, 200), [typed])).toEqual({ x: 100 + 34 * 5, y: 192.5, w: 20 * 5, h: 10 });
  });

  it('takes the words printed right before a ruled blank, and across a gap only when they end in a colon', () => {
    // "If for Reseller:" ends 112 points before its blank, and points at it.
    expect(printedCaption(ruled(288, 200, 300), [line(108, 300, 'If for Reseller:', 176)])).toEqual({ x: 108, y: 292.5, w: 68, h: 10 });
    // A name 123 points away without a colon is another column's.
    expect(printedCaption(ruled(263, 200, 300), [line(40, 300, 'DEJAVOO SYSTEMS, LLC', 140)])).toBeNull();
    expect(printedCaption(ruled(140, 200, 300), [line(100, 300, 'Name', 120)])).toEqual({ x: 100, y: 292.5, w: 20, h: 10 });
    expect(printedCaption(ruled(150, 200, 300), [line(100, 300, 'Name', 120)])).toBeNull();
  });

  it('finds the words detection named the blank by where they are printed, on its line or just over it', () => {
    const named = (x: number, w: number, baseline: number, caption: string) => ({ ...ruled(x, w, baseline), caption });
    // Printed 60 points to its left without a colon, in capitals: found by the words, whatever their case.
    expect(printedCaption(named(220, 100, 300, 'Monthly Rent'), [line(100, 300, 'MONTHLY RENT $', 170), line(400, 300, 'Monthly Rent', 460)])).toEqual({ x: 100, y: 292.5, w: 60, h: 10 });
    // Over it, across its width.
    expect(printedCaption(named(100, 200, 300, 'Reason for Leaving'), [line(110, 285, 'Reason for leaving', 200)])).toEqual({ x: 110, y: 277.5, w: 90, h: 10 });
    // Printed elsewhere on the page only: not taken.
    expect(printedCaption(named(100, 200, 300, 'Reason for Leaving'), [line(110, 150, 'Reason for leaving', 200)])).toBeNull();
    // With no caption, its label: a rental application's cell headed in its corner, 4 points left of the line.
    const cell = { rect: { x: 45, y: 242.3, w: 89, h: 10.7 }, baseline: 253, kind: 'unknown' as const, label: 'Monthly Rent' };
    expect(printedCaption(cell, [{ ...line(41, 240.8, 'MONTHLY RENT', 97), size: 7 }])).toEqual({ x: 41, y: 240.8 - 5.25, w: 56, h: 7 });
  });

  it('takes from a line holding blanks of its own only the words after the last of them', () => {
    const row = line(40, 500, 'Day: _____ Nt: _____ Fax:');
    const caption = printedCaption(ruled(40 + 25 * 5 + 4, 80, 500), [row])!;
    expect(caption.x).toBeCloseTo(40 + 21 * 5);
    expect(caption.w).toBeCloseTo(4 * 5);
  });

  it('else takes a short heading printed just over the blank from its left edge, at its own size', () => {
    const cell = { rect: { x: 50, y: 400, w: 200, h: 18 }, baseline: 418, kind: 'unknown' as const };
    expect(printedCaption(cell, [sized(52, 398.5, 'Present address', 7, 127)])).toEqual({ x: 52, y: 398.5 - 5.25, w: 75, h: 7 });
    // Too far over, too far in, or a whole line of print over the box: not its heading.
    expect(printedCaption(cell, [sized(52, 380, 'Present address', 7, 127)])).toBeNull();
    expect(printedCaption(cell, [sized(140, 398.5, 'Present address', 7, 215)])).toBeNull();
    expect(printedCaption(cell, [sized(50, 398.5, 'I certify that everything written on this application is true', 7, 400)])).toBeNull();
  });

  it('takes for a checkbox the question it answers, else the words printed right after it', () => {
    expect(printedCaption(check(160, 100), [line(40, 110, 'Pets? If yes, describe', 150)])).toEqual({ x: 40, y: 102.5, w: 25, h: 10 });
    const option = printedCaption(check(60, 100), [line(74, 110, 'Yes, I agree to the terms of this lease')])!;
    // Its first six words.
    expect(option).toEqual({ x: 74, y: 102.5, w: 25 * 5, h: 10 });
    expect(printedCaption(check(60, 100), [line(200, 110, 'Yes')])).toBeNull();
  });
});

describe('spotBox', () => {
  const rect = { x: 50, y: 400, w: 200, h: 18 };
  const sized = (x: number, baseline: number, text: string, size: number, right = x + text.length * 5): TextLine => ({ ...line(x, baseline, text, right), size });

  it("brings the mark's top below the descenders of a caption printed just over the blank", () => {
    // A rental application's cell: its caption's baseline 1.5 points over the box, at 7 points.
    expect(spotBox(rect, [sized(52, 398.5, 'Present address', 7)])).toEqual({ x: 50, y: 398.5 + 1.75 + 0.5, w: 200, h: 418 - 400.75 });
    // A line of print 2.1 points over a ruled blank, at 11 points.
    expect(spotBox(rect, [sized(30, 397.9, 'Name of the person signing', 11)]).y).toBeCloseTo(397.9 + 2.75 + 0.5);
  });

  it("keeps the blank's own box with nothing printed over it, and ignores its own underscores and words beside it", () => {
    expect(spotBox(rect, [])).toEqual(rect);
    expect(spotBox(rect, [line(50, 416, '________________________')])).toEqual(rect);
    expect(spotBox(rect, [line(50, 416, 'Name ____________')])).toEqual(rect);
    expect(spotBox(rect, [sized(260, 398.5, 'Beside it', 7)])).toEqual(rect);
    expect(spotBox(rect, [sized(52, 390, 'Well over it', 7)])).toEqual(rect);
  });

  it("never brings the top past the blank's middle", () => {
    expect(spotBox(rect, [sized(52, 407, 'Big', 30)]).y).toBe(409);
  });
});
