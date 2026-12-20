/**
 * What Step by step reads off the page (src/ui/guideQuestion.ts): the printed words joined into lines, the
 * line that asks a checkbox's question found before it or just over it, and the printed words that name a
 * blank detection left unnamed.
 */
import { describe, expect, it } from 'vitest';
import { linesOf, printedName, questionFor, type TextLine } from '../src/ui/guideQuestion';

const run = (x: number, baseline: number, text: string, width = text.length * 5, size = 10) => ({ x, baseline, width, size, text });
const line = (x: number, baseline: number, text: string, right = x + text.length * 5): TextLine => ({ x, right, baseline, text });
const box = (x: number, y: number) => ({ x, y, w: 10, h: 10 });

describe('linesOf', () => {
  it('joins runs on one baseline into a phrase, with a space where the gap reads as one', () => {
    const lines = linesOf([run(140, 100, 'tenancy?', 40), run(50, 100, 'Been evicted from a', 86), run(50, 112, 'or left owing money?', 90)]);
    expect(lines).toEqual([
      { x: 50, right: 180, baseline: 100, text: 'Been evicted from a tenancy?' },
      { x: 50, right: 140, baseline: 112, text: 'or left owing money?' },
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
