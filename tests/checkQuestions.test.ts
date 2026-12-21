/**
 * The questions and captions of checkboxes read past one line (checkQuestions.ts with checkboxes.ts), on synthetic
 * pages: a question that runs on under its boxes' line, a box's words that wrap onto the next line, a box set
 * between the two lines of its words, words within the height of a taller box, the slash and the bracket round
 * a set of choices, the lead-in nearest the boxes, the heading over a column of boxes, twin questions told apart
 * by their rows' labels, Yes / No boxes set after their words with an "if yes" after them, a row of Yes / No
 * boxes that asks two questions, and a statement printed over a bare Yes / No row.
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Field, RawTextItem } from '../src/engine/types';
import { yesNoPartner } from '../src/ui/guideSteps';
import { endOf, pageOf, word } from './fixtures/pageText';

/** A ballot box printed as a character, `size` points. */
const tick = (x: number, baseline: number, size = 9): RawTextItem => ({ str: '\u2610', x, y: baseline, width: size * 0.8, fontSize: size, fontName: 'Helvetica' });

/** The page's checkboxes in reading order. */
const checks = (p: PageText): Field[] =>
  detectFields([p])
    .fields.filter((f) => f.kind === 'check')
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

/** Words, then a box hard after them: the box's place. */
const after = (item: RawTextItem, gap = 2) => endOf(item) + gap;

describe('questions read past one line', () => {
  it('reads a question that runs on under the line before its boxes to its question mark', () => {
    const opening = word('Has the vehicle been damaged so badly that the total cost of its parts', 36, 100, 9);
    const yes = tick(after(opening, 12), 100);
    const yesWord = word('Yes', endOf(yes) + 3, 100, 9);
    const no = tick(endOf(yesWord) + 12, 100);
    const items = [opening, yes, yesWord, no, word('No', endOf(no) + 3, 100, 9), word('and labor to rebuild it is more than its value at the time of loss?', 36, 110, 9)];
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    const question = 'Has the vehicle been damaged so badly that the total cost of its parts and labor to rebuild it is more than its value at the time of loss?';
    expect(found.map((f) => f.section)).toEqual([question, question]);
    expect(yesNoPartner(found[0], found)).toBe(found[1]);
  });

  it('reads a box’s words on where they wrap onto the line under them, to the end of the sentence', () => {
    const wrapped = word('person(s) named in Section 1 to register this vehicle in that person’s name. I', 36, 207.4, 7);
    const own = word('My signature authorizes the', 0, 200, 8);
    own.x = endOf(wrapped) - own.width;
    const items = [word('AUTHORIZATION', 36, 200, 8), tick(own.x - 9, 200, 7), own, wrapped, word('have provided the current ownership document.', 36, 214.8, 7)];
    expect(checks(pageOf(items)).map((f) => f.caption)).toEqual(['My signature authorizes the person(s) named in Section 1 to register this vehicle in that person’s name']);
  });

  it('keeps a short caption whole when a longer line under it starts in lower case', () => {
    const items = [word('Type:', 36, 300), tick(70, 300), word('Other', 82, 300), word('the kind of vehicle as the title lists it, in full and without short forms', 36, 311)];
    expect(checks(pageOf(items)).map((f) => f.caption)).toEqual(['Other']);
  });

  it('reads the words of a box set between their two lines, level with neither', () => {
    const options = [
      [41, 'Licensed Social', 'Worker (LSW)'],
      [149, 'Licensed Graduate', 'Social Worker (LGSW)'],
      [275, 'Licensed Independent', 'Social Worker (LISW)'],
    ] as const;
    const items = [word('I am applying for the following license type (check one):', 40, 88.7, 10)];
    for (const [x, top, bottom] of options) items.push(tick(x, 114, 10), word(top, x + 16, 106.6, 10), word(bottom, x + 16, 118.8, 10));
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['Licensed Social Worker (LSW)', 'Licensed Graduate Social Worker (LGSW)', 'Licensed Independent Social Worker (LISW)']);
    expect(new Set(found.map((f) => f.section))).toEqual(new Set(['I am applying for the following license type (check one)']));
  });

  it('leaves the slash between two choices out of the first one’s words', () => {
    const lead = word('The condition (', 36, 400, 9);
    const has = tick(after(lead, 4), 400);
    const hasWord = word('has /', endOf(has) + 3, 400, 9);
    const hasNot = tick(endOf(hasWord) + 4, 400);
    const items = [lead, has, hasWord, hasNot, word('has not) also resulted in a course of continuing treatment', endOf(hasNot) + 3, 400, 9)];
    expect(checks(pageOf(items)).map((f) => f.caption)).toEqual(['has', 'has not']);
  });

  it('ends the last of a bracketed set of choices at its bracket, each read in its own words', () => {
    const items: RawTextItem[] = [word('Due to the condition, the patient (', 36, 500, 9)];
    let x = endOf(items[0]) + 4;
    for (const text of ['is not able /', 'was not able /', 'will not be able) to perform one or more of the essential job functions']) {
      const box = tick(x, 500);
      const words = word(text, endOf(box) + 3, 500, 9);
      items.push(box, words);
      x = endOf(words) + 4;
    }
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['is not able', 'was not able', 'will not be able']);
    expect(found.map((f) => f.section)).toEqual(Array(3).fill('Due to the condition, the patient'));
  });

  it('takes the lead-in nearest before the boxes when two end in a colon on the line over them', () => {
    const items = [word('LICENSE NUMBER:', 40, 410.2, 10), word('CURRENT LICENSE TYPE:', 227, 410.2, 10)];
    for (const [x, text] of [[341, 'LSW'], [400, 'LGSW']] as const) items.push(tick(x, 417, 10), word(text, x + 17, 417, 14));
    const found = checks(pageOf(items));
    expect(found.map((f) => [f.caption, f.section])).toEqual([['LSW', 'CURRENT LICENSE TYPE'], ['LGSW', 'CURRENT LICENSE TYPE']]);
  });

  it('gives a column of boxes the heading over it, not the words that name the blanks on their rows', () => {
    const items = [word('PUBLIC ADDRESS:', 40, 166.2, 10), word('TYPE (check one):', 503.2, 166.2, 10), word('(required)', 40, 176.7, 8)];
    items.push(word('CITY:', 40, 193, 10), word('ZIP CODE:', 404.2, 193, 10), word('________', 460, 193, 10));
    for (const [baseline, text] of [[179.6, 'Home'], [193.2, 'Business'], [206.6, 'Other']] as const) items.push(tick(514.2, baseline, 8.5), word(text, 526.9, baseline, 10));
    const found = checks(pageOf(items));
    expect(found.map((f) => [f.caption, f.section])).toEqual([
      ['Home', 'TYPE (check one)'],
      ['Business', 'TYPE (check one)'],
      ['Other', 'TYPE (check one)'],
    ]);
  });

  it('keeps the lead-in of a row for its box in a column under a heading', () => {
    const items = [word('PINPAD:', 238, 186, 10), word('PRIMARY COMMUNICATION METHOD:', 26, 221, 10)];
    for (const [baseline, text] of [[197, 'Internal'], [209, 'Purchase'], [221, 'Dial']] as const) items.push(tick(240, baseline, 8), word(text, 251, baseline, 10));
    const found = checks(pageOf(items));
    expect(found.map((f) => [f.caption, f.section])).toEqual([
      ['Internal', 'PINPAD'],
      ['Purchase', 'PINPAD'],
      ['Dial', 'PRIMARY COMMUNICATION METHOD'],
    ]);
  });

  it('reads the words set within the height of a box taller than they are as its own', () => {
    const items = [word('New Supplier Setup Checklist:', 30, 166.9, 10)];
    const lines = ['Required – Section 1 – Form Purpose', 'Required – Section 2 – Supplier Information'];
    lines.forEach((text, i) => items.push(tick(31.2, 185.5 + i * 15.7, 17), word(text, 48.2, 179.5 + i * 15.2, 10)));
    expect(checks(pageOf(items)).map((f) => f.caption)).toEqual(lines);
  });

  it('does not join the words of the box below to a box set off its own line', () => {
    const items = [tick(40, 104, 10), word('Option A', 56, 100, 10), tick(40, 116, 10), word('Option B', 56, 112, 10)];
    const captions = checks(pageOf(items)).map((f) => f.caption ?? '');
    expect(captions.some((c) => c.includes('Option A') && c.includes('Option B'))).toBe(false);
  });
});

describe('Yes / No questions', () => {
  it('tells twin questions printed over their boxes apart by the label over each row', () => {
    const row = (label: string, top: number) => {
      const yes = word('Yes', 326, top + 18, 9);
      const yesBox = tick(after(yes), top + 18);
      const no = word('No', endOf(yesBox) + 6, top + 18, 9);
      return [word(label, 36, top, 7), word('Name Change', 326, top + 8, 6), yes, yesBox, no, tick(after(no), top + 18)];
    };
    const found = checks(pageOf([...row('NAME OF PRIMARY REGISTRANT (Last, First, Middle)', 188), ...row('NAME OF CO-REGISTRANT (Last, First, Middle)', 245)]));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No', 'Yes', 'No']);
    expect(found.map((f) => f.section)).toEqual([
      'NAME OF PRIMARY REGISTRANT · Name Change',
      'NAME OF PRIMARY REGISTRANT · Name Change',
      'NAME OF CO-REGISTRANT · Name Change',
      'NAME OF CO-REGISTRANT · Name Change',
    ]);
  });

  it('names boxes set after their YES and NO when an "if yes" follows, with the question in the line above', () => {
    const question = 'Have you or any household member ever committed fraud in connection with any housing program?';
    const yes = word('YES', 26.4, 439.2, 9);
    const yesBox = tick(after(yes, 3.4), 439.2);
    const no = word('NO', endOf(yesBox) + 8.3, 439.2, 9);
    const noBox = tick(after(no, 3.4), 439.2);
    const found = checks(pageOf([word(question, 26.4, 428.4, 9), yes, yesBox, no, noBox, word('; if YES, please explain:', endOf(noBox) + 0.8, 439.2, 9)]));
    expect(found.map((f) => f.caption)).toEqual(['YES', 'NO']);
    expect(found.map((f) => f.section)).toEqual([question, question]);
    expect(yesNoPartner(found[0], found)).toBe(found[1]);
  });

  it('reads each question of a row that asks two, from the words since the boxes before', () => {
    const first = word('Were you then under a lease? YES', 26.4, 689, 9);
    const a = tick(after(first), 689);
    const no1 = word('NO', endOf(a) + 8, 689, 9);
    const b = tick(after(no1), 689);
    const second = word('If YES, did you remain for its term? YES', endOf(b) + 24, 689, 9);
    const c = tick(after(second), 689);
    const no2 = word('NO', endOf(c) + 8, 689, 9);
    const found = checks(pageOf([first, a, no1, b, second, c, no2, tick(after(no2), 689)]));
    expect(found.map((f) => f.caption)).toEqual(['YES', 'NO', 'YES', 'NO']);
    expect(found.map((f) => f.section)).toEqual(['Were you then under a lease?', 'Were you then under a lease?', 'If YES, did you remain for its term?', 'If YES, did you remain for its term?']);
  });

  it('takes the statement printed right over a bare Yes / No row as what it answers', () => {
    const statement = 'I consent to being contacted with reminders to help me maintain my health';
    const yes = word('Yes', 49.7, 548.2, 9);
    const no = word('No', 84.1, 548.2, 9);
    const cells = [
      { x: endOf(yes) + 2.6, y: 533.4, w: 15.4, h: 15.4 },
      { x: endOf(no) + 2.6, y: 533.4, w: 15.4, h: 15.4 },
    ];
    const page: PageText = { width: 612, height: 792, items: [word(statement, 49.7, 524, 9), yes, no], rules: { h: [], v: [], boxes: [], cells } };
    const found = checks(page);
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    expect(found.map((f) => f.section)).toEqual([statement, statement]);
  });

  it('gives the box after "Yes or" the same question as the Yes box', () => {
    const question = word('Do you wish to move?', 36, 400, 11);
    const yesBox = tick(after(question, 10), 400);
    const yes = word('Yes or', endOf(yesBox) + 3, 400, 11);
    const noBox = tick(after(yes, 10), 400);
    const found = checks(pageOf([question, yesBox, yes, noBox, word('No', endOf(noBox) + 3, 400, 11)]));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    expect(found.map((f) => f.section)).toEqual(['Do you wish to move?', 'Do you wish to move?']);
    expect(yesNoPartner(found[0], found)).toBe(found[1]);
  });

  it('reads a question before boxes set after their YES and NO on to its question mark on the next line', () => {
    const opening = word('1. Are you homeless due to displacement by natural forces such as fire, earthquake, flood, natural cause or', 26.4, 327.6);
    const yes = word('YES', after(opening, 11), 327.6);
    const yesBox = tick(after(yes, 3.7), 327.6);
    const no = word('NO', endOf(yesBox) + 13, 327.6);
    const items = [opening, yes, yesBox, no, tick(after(no, 3.7), 327.6), word('declared disaster?', 40, 339.6)];
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['YES', 'NO']);
    const question = 'Are you homeless due to displacement by natural forces such as fire, earthquake, flood, natural cause or declared disaster?';
    expect(found.map((f) => f.section)).toEqual([question, question]);
  });

  it('cuts a No at the ", if Yes" after it, but keeps a condition of an option’s own', () => {
    const question = word('Have you ever had any serious illness?', 36, 500);
    const yesBox = tick(after(question, 10), 500);
    const yes = word('Yes', endOf(yesBox) + 3, 500);
    const noBox = tick(after(yes, 10), 500);
    const found = checks(pageOf([question, yesBox, yes, noBox, word('No, if Yes, please explain', endOf(noBox) + 3, 500)]));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    const option = 'Where the buyer signed the contract, lives now, or lived when the contract was made, if this claim is about a retail installment contract';
    expect(checks(pageOf([tick(36, 600), word(option, 48, 600, 8)])).map((f) => f.caption)).toEqual([option]);
  });

  it('gives a Yes / No pair set before a statement that statement, and the No its own word', () => {
    const yesBox = tick(48.8, 576.2, 11);
    const yes = word('Yes', 63.1, 576.2, 11);
    const noBox = tick(86.2, 576.2, 11);
    const no = word('No Within the past two (2) years, I/We have sold or given away assets (including cash, real estate, etc.) for', 103, 576.2, 11);
    const items = [word('2.', 28.8, 576.2, 11), yesBox, yes, noBox, no];
    items.push(word('more than $1,000 below the fair market value (FMV). If yes, the difference between the FMV and the amount received is', 28.8, 589.8, 11));
    items.push(word('referenced in the chart above.', 28.8, 603.2, 11));
    const found = checks(pageOf(items));
    expect(found.map((f) => f.caption)).toEqual(['Yes', 'No']);
    const statement = 'Within the past two (2) years, I/We have sold or given away assets (including cash, real estate, etc.) for more than $1,000 below the fair market value (FMV)';
    expect(found.map((f) => f.section)).toEqual([statement, statement]);
    expect(found[1].captionRect!.w).toBeLessThan(20);
  });
});
