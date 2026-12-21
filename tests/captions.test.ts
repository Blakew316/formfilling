/**
 * How a blank is named from the words printed around it, on synthetic page text: the caption left of a
 * drawn line, several on one row, an inner colon, a "$" before the line, a caption with no colon, a bracketed
 * hint after or under the line, rules that are no blanks, and never a caption borrowed from the row above or
 * below. Step by step titles each blank from these (stepTitle), so a wrong caption is a wrong step title.
 */
import { describe, expect, it } from 'vitest';
import { detectFields } from '../src/engine/detect';
import type { Field } from '../src/engine/types';
import { stepTitle } from '../src/ui/guideSteps';
import { box, endOf, pageOf, rule, word } from './fixtures/pageText';

const detect = (page: ReturnType<typeof pageOf>) => detectFields([page]).fields;
const titles = (fields: Field[]) => fields.map((f) => stepTitle(f, fields));

describe('a drawn line named by its row', () => {
  it('takes the caption left of it on the same baseline, and writes on the line itself', () => {
    const name = word('Name:', 36, 100);
    const fields = detect(pageOf([name], [rule(endOf(name) + 6, 300, 101)]));
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ source: 'line', kind: 'fullName', caption: 'Name' });
    expect(fields[0].rect.x).toBeCloseTo(endOf(name) + 6, 0);
    expect(fields[0].rect.x + fields[0].rect.w).toBeCloseTo(300, 0);
    expect(fields[0].captionRect?.x).toBeCloseTo(36, 0);
  });

  it('gives each line on a row the caption just before it', () => {
    const name = word('Name:', 36, 100);
    const phone = word('Phone:', 230, 100);
    const email = word('Email:', 390, 100);
    const fields = detect(pageOf([name, phone, email], [rule(endOf(name) + 6, 220, 101), rule(endOf(phone) + 6, 380, 101), rule(endOf(email) + 6, 576, 101)]));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([['Name', 'fullName'], ['Phone', 'phone'], ['Email', 'email']]);
  });

  it('splits an inner colon into the part and the caption', () => {
    const label = word('Anticipated: Move-in Date:', 36, 100);
    const [field] = detect(pageOf([label], [rule(endOf(label) + 6, 300, 101)]));
    expect(field).toMatchObject({ caption: 'Move-in Date', section: 'Anticipated', kind: 'date', confidence: 'none' });
  });

  it('reads short parts after "Phone: Day:" as more phones, typed by hand', () => {
    const day = word('Phone: Day:', 36, 100);
    const nt = word('Nt:', 200, 100);
    const mb = word('Mb:', 340, 100);
    const fields = detect(pageOf([day, nt, mb], [rule(endOf(day) + 4, 195, 101), rule(endOf(nt) + 4, 335, 101), rule(endOf(mb) + 4, 480, 101)]));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([['Day', 'phone'], ['Nt', 'phone'], ['Mb', 'phone']]);
    expect(fields.slice(1).map((f) => f.confidence)).toEqual(['none', 'none']);
  });

  it('drops the "$" before the line from the caption and keeps it as the answer’s prefix', () => {
    const label = word('Monthly rent: $', 36, 100);
    const [field] = detect(pageOf([label], [rule(endOf(label) + 2, 200, 101)]));
    expect(field).toMatchObject({ caption: 'Monthly rent', prefix: '$', kind: 'money', confidence: 'none' });
  });

  it('names a line from a caption with no colon', () => {
    const label = word('Occupation', 36, 100);
    const fields = detect(pageOf([label], [rule(endOf(label) + 6, 300, 101)]));
    expect(fields.map((f) => f.caption)).toEqual(['Occupation']);
    expect(titles(fields)).toEqual(['Occupation']);
  });

  it('takes a bracketed hint printed after the line', () => {
    const [field] = detect(pageOf([word('(city)', 205, 100)], [rule(36, 200, 101)]));
    expect(field).toMatchObject({ caption: 'city', kind: 'city' });
    expect(field.captionRect?.x).toBeCloseTo(205, 0);
  });

  it('takes a bracketed hint printed under a line that stands alone', () => {
    const [field] = detect(pageOf([word('(print name)', 36, 111, 8)], [rule(36, 300, 101)]));
    expect(field).toMatchObject({ caption: 'print name', kind: 'fullName' });
  });

  it('runs a caption that starts its row in lower case on from the row above', () => {
    const lease = word('lease:', 36, 113);
    const fields = detect(
      pageOf([word('requests Landlord consider the following repairs or treatments should Applicant and Landlord enter into a', 36, 100), lease], [rule(endOf(lease) + 4, 576, 114), rule(36, 576, 127)]),
    );
    expect(fields.map((f) => [f.caption, f.section])).toEqual([['repairs or treatments', 'line 1'], ['repairs or treatments', 'line 2']]);
  });
});

describe('rules that are not blanks', () => {
  it('reads a rule under a heading from its first letter as decoration', () => {
    expect(detect(pageOf([word('APPLICANT INFORMATION', 36, 100, 12)], [rule(36, 576, 103)]))).toEqual([]);
  });

  it('still reads a rule under a whole "Label:" row as its blank', () => {
    const fields = detect(pageOf([word('Name:', 36, 100)], [rule(36, 300, 101)]));
    expect(fields.map((f) => f.caption)).toEqual(['Name']);
  });

  it('reads rules a table row apart as one row to write in, not two lines', () => {
    const lead = word('Special provisions:', 36, 100);
    // About a line of text apart: lines of one answer.
    expect(detect(pageOf([lead], [rule(36, 576, 115), rule(36, 576, 128), rule(36, 576, 141)])).map((f) => f.section)).toEqual(['line 1', 'line 2', 'line 3']);
    // Further apart, the rules frame a row of a table: no line blanks.
    expect(detect(pageOf([lead], [rule(36, 576, 115), rule(36, 576, 136)])).filter((f) => f.source === 'line')).toEqual([]);
  });
});

describe('never a caption from the row above or below', () => {
  it('keeps each underscore row’s own label', () => {
    const fields = detect(pageOf([word('Email: ____________________', 36, 100), word('Phone: ____________________', 36, 112)]));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([['Email', 'email'], ['Phone', 'phone']]);
  });

  it('reads a row of blanks under another row of blanks by its own words', () => {
    const row = 'Co-applicant’s name______________________relationship____________';
    const fields = detect(pageOf([word(row, 36, 100), word(row, 36, 113)]));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([
      ['Co-applicant’s name', 'fullName'], ['relationship', 'unknown'],
      ['Co-applicant’s name', 'fullName'], ['relationship', 'unknown'],
    ]);
    // Someone else's name: the name keyboard, never the signer's own name.
    expect(fields.every((f) => f.confidence === 'none')).toBe(true);
  });

  it('never heads a line with the hint of the line above it', () => {
    const lines = [287, 306, 325, 344];
    const hints = ['(address)', '(city, state, zip)', '(phone)', '(e-mail)'];
    const fields = detect(pageOf(hints.map((h, i) => word(h, 435, lines[i] - 1.6)), lines.map((y) => rule(90, 432, y))));
    expect(fields.map((f) => f.caption)).toEqual(['address', 'city, state, zip', 'phone', 'e-mail']);
    expect(fields.map((f) => f.section)).toEqual([undefined, undefined, undefined, undefined]);
    expect(titles(fields)).toEqual(['Address', 'City, state, zip', 'Phone', 'E-mail']);
  });

  it('names nothing from a sentence above a bare line', () => {
    const sentence = 'Applicant agrees to the terms stated above and below here.';
    const fields = detect(pageOf([word(sentence, 36, 100)], [rule(36, 300, 125)]));
    expect(fields.filter((f) => f.caption === sentence || f.section === sentence)).toEqual([]);
  });
});

describe('underscore blanks', () => {
  it('splits "Phone:Day:" into the part and each blank’s own caption, all phones', () => {
    const fields = detect(pageOf([word('Phone:Day:____________ Nt:____________ Mb:____________', 36, 100)]));
    expect(fields.map((f) => [f.caption, f.section, f.kind])).toEqual([
      ['Day', 'Phone', 'phone'],
      ['Nt', 'Phone', 'phone'],
      ['Mb', 'Phone', 'phone'],
    ]);
    // Only the first is the signer's phone; the others take a number typed by hand.
    expect(fields.map((f) => f.confidence)).toEqual(['auto', 'none', 'none']);
  });

  it('takes a hint after the underscores as the caption and its kind', () => {
    const [field] = detect(pageOf([word('Received on ______________ (date)', 36, 100)]));
    expect(field).toMatchObject({ caption: 'date', kind: 'date', confidence: 'none' });
  });

  it('names a defined term in quotes without its quotes', () => {
    const fields = detect(pageOf([word('This Addendum is made on ______________ (“Effective Date”) by the parties.', 36, 100)]));
    expect(fields.map((f) => f.caption)).toEqual(['Effective Date']);
  });
});

describe('checkbox choices in a sentence', () => {
  it('names each choice by its own words, the negated one up to its verb', () => {
    const subject = word('Applicant', 36, 288);
    const first = word('submits', 99, 288);
    const second = word('will not submit an application deposit of $', 160, 288);
    const fields = detect(pageOf([subject, first, second], [rule(endOf(second) + 2, 440, 289)], [box(87, 288), box(148, 288)]));
    const checks = fields.filter((f) => f.kind === 'check');
    expect(checks.map((f) => [f.caption, f.section])).toEqual([['submits', 'Applicant'], ['will not submit', 'Applicant']]);
    expect(fields.find((f) => f.kind === 'money')).toMatchObject({ caption: 'application deposit', prefix: '$' });
  });

  it('names a write-in choice, box and line, by the question they answer', () => {
    const page = pageOf([word('Applicant was notified by:', 36, 86), word('phone', 48, 100)], [rule(97, 240, 100.5)], [box(36, 100), box(86, 100)]);
    const fields = detect(page);
    const asked = { section: 'Applicant was notified by', label: 'Applicant Was Notified by' };
    expect(fields.find((f) => f.source === 'line')).toMatchObject(asked);
    expect(fields.find((f) => f.kind === 'check' && !f.caption)).toMatchObject(asked);
    expect(fields.find((f) => f.caption === 'phone')).toMatchObject({ kind: 'check', label: 'Phone', section: 'Applicant was notified by' });
  });
});
