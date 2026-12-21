/**
 * Step by step on the whole screen (src/ui/guideScreens.ts): a pass's blanks put on screens by the part of the
 * form they sit under, each part a card with its heading, and what each row is called on its card.
 */
import { describe, expect, it } from 'vitest';
import type { Field, FieldKind } from '../src/engine/types';
import { guideScreens, rowLabel } from '../src/ui/guideScreens';

let y = 0;
/** A blank on the next line down of `page`, in reading order. */
function blank(id: string, label: string, section = '', kind: FieldKind = 'unknown', page = 0): Field {
  y += 20;
  return { id, page, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label, confidence: 'auto', source: 'underscore', ...(section && { section }) };
}
/** The Yes box of a printed Yes / No question, with its No box beside it on the same line. */
function question(id: string, section: string, page = 0): Field[] {
  const yes = blank(id, 'Yes', section, 'check', page);
  return [yes, { ...yes, id: `${id}-no`, label: 'No', rect: { ...yes.rect, x: yes.rect.x + 40 } }];
}
/** What each screen holds: its title and its cards, as "Heading: ids" ("-" for a card without one). */
const shape = (steps: Field[], fields = steps, max?: number) =>
  guideScreens(steps, fields, max).map((s) => [s.title, ...s.cards.map((c) => `${c.heading || '-'}: ${c.ids.join(' ')}`)]);

describe('screens of a pass', () => {
  it('lists the blanks under one heading on one card, led by the blank that names it', () => {
    const fields = [
      blank('a', 'Applicant’s Current Address', '', 'address'),
      blank('b', 'Apt. No.', 'Applicant’s Current Address'),
      blank('c', 'Day', 'Phone · Applicant’s Current Address', 'phone'),
      blank('d', 'Rent', 'Applicant’s Current Address', 'money'),
    ];
    expect(shape(fields)).toEqual([['Applicant’s Current Address', 'Applicant’s Current Address: a b c d']]);
  });

  it('keeps blanks under no heading together, a heading only one blank has among them', () => {
    const fields = [blank('a', 'Property Address', '', 'address'), blank('b', 'Move-in Date', 'Anticipated', 'date'), blank('c', 'Monthly Rent', '', 'money')];
    expect(shape(fields)).toEqual([['Page 1', '-: a b c']]);
  });

  it('keeps a list of choices with the blanks one of them asks for', () => {
    const asked = 'Applicant was referred to Landlord by';
    const fields = [
      blank('agent', 'Real estate agent', asked, 'check'),
      blank('name', 'Name', 'Real estate agent', 'fullName'),
      blank('phone', 'Phone', 'Real estate agent', 'phone'),
      blank('paper', 'Newspaper', asked, 'check'),
      blank('other', 'Other', asked, 'check'),
    ];
    expect(shape(fields)).toEqual([[asked, `${asked}: agent name phone paper other`]]);
  });

  it('puts printed Yes / No questions in a row on one card, and one alone (or a lone numbered block) among other blanks with them', () => {
    const one = question('co', 'Is there a co-applicant?');
    const rows = [...question('evicted', 'Has Applicant ever been evicted?', 1), ...question('crime', 'Has Applicant ever been convicted of a crime?', 1)];
    const fields = [blank('name', 'Name', '', 'fullName'), ...one, blank('mail', 'E-mail', '', 'email'), blank('gap', 'Pets', 'Pet 1', 'unknown', 1), ...rows];
    const steps = fields.filter((f) => !f.id.endsWith('-no'));
    expect(shape(steps, fields)).toEqual([
      ['Page 1', '-: name co mail'],
      ['Questions', '-: gap', 'Questions: evicted crime'],
    ]);
  });

  it('keeps numbered blocks on one screen when they fit, and starts a new screen on a new page', () => {
    const people = [1, 2, 3].flatMap((n) => [blank(`n${n}`, 'Name', `Person ${n}`), blank(`a${n}`, 'Age', `Person ${n}`, 'number')]);
    const fields = [...['Name', 'Phone', 'E-mail'].map((l, i) => blank(`e${i}`, l, 'Emergency Contact')), ...people, blank('p2', 'Employer', '', 'company', 1), blank('s', 'Start', 'Employer', 'date', 1), blank('t', 'Title', 'Employer', 'unknown', 1)];
    expect(shape(fields, fields, 8)).toEqual([
      ['Emergency Contact', 'Emergency Contact: e0 e1 e2'],
      ['Person 1–3', 'Person 1: n1 a1', 'Person 2: n2 a2', 'Person 3: n3 a3'],
      ['Employer', 'Employer: p2 s t'],
    ]);
  });

  it('splits numbered blocks too long for one screen between whole blocks', () => {
    const pets = [1, 2, 3].flatMap((n) => ['Type', 'Name', 'Age'].map((l) => blank(`${l}${n}`, l, `Pet ${n}`)));
    expect(shape(pets, pets, 7).map((s) => s[0])).toEqual(['Pet 1–2', 'Pet 3']);
  });
});

describe('a row on its card', () => {
  it('is named without the card’s heading', () => {
    const fields = [blank('a', 'Name', 'Real estate agent', 'fullName'), blank('b', 'Day', 'Phone · Applicant’s Current Address', 'phone'), blank('c', 'Applicant’s Current Address', '', 'address')];
    expect(rowLabel(fields[0], fields, 'Real estate agent')).toBe('Name');
    expect(rowLabel(fields[1], fields, 'Applicant’s Current Address')).toBe('Day · Phone');
    expect(rowLabel(fields[2], fields, 'Applicant’s Current Address')).toBe('Address');
  });

  it('asks a Yes / No question by its question', () => {
    const fields = [...question('n', 'Pet 1 · Neutered?'), ...question('e', 'Has Applicant ever been evicted?')];
    expect(rowLabel(fields[0], fields, 'Pet 1')).toBe('Neutered?');
    expect(rowLabel(fields[2], fields, 'Questions')).toBe('Has Applicant ever been evicted?');
  });
});

describe('a screen’s title', () => {
  it('is its page when the headings on it name under a third of its rows', () => {
    const fields = [...['Fee', 'Deposit', 'Comments', 'Entity', 'Header'].map((l) => blank(l, l, '', 'unknown', 2)), blank('s', 'Submits', 'Applicant', 'check', 2), blank('w', 'Will not submit', 'Applicant', 'check', 2)];
    expect(shape(fields)[0][0]).toBe('Page 3');
  });
});
