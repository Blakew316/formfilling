import { describe, expect, test } from 'vitest';
import { dateHintIn } from '../src/engine/dateHint';
import type { Field, Item, Slot } from '../src/engine/types';
import { conform, datePatternOf, formatDateLike, numericDates, parseDate } from '../src/ui/format';
import { splitPhone, templateParts } from '../src/ui/template';

const field = (over: Partial<Field>): Field => ({
  id: 'f', page: 0, rect: { x: 0, y: 0, w: 100, h: 12 }, baseline: 10, fontSize: 9, kind: 'unknown', label: '', confidence: 'none', source: 'cell', ...over,
});
const fits = () => true;

describe('format matching', () => {
  test('reads common date forms', () => {
    expect(parseDate('04/24/1996')?.toDateString()).toBe(new Date(1996, 3, 24).toDateString());
    expect(parseDate('December 18, 2026')?.toDateString()).toBe(new Date(2026, 11, 18).toDateString());
    expect(parseDate('2026-12-18')?.getDate()).toBe(18);
    expect(parseDate('02/30/2026')).toBeNull();
    expect(parseDate('Self Employed')).toBeNull();
  });

  test('finds printed date patterns', () => {
    expect(dateHintIn('Date of birth (mm/dd/yyyy)')).toBe('MM/DD/YYYY');
    expect(dateHintIn('Start date DD-MM-YY')).toBe('DD-MM-YY');
    expect(dateHintIn('Date')).toBeUndefined();
  });

  test('writes a date the way the blank asks', () => {
    const d = new Date(2026, 11, 8);
    expect(formatDateLike(d, 'MM/DD/YYYY')).toBe('12/08/2026');
    expect(formatDateLike(d, 'D-M-YY')).toBe('8-12-26');
    expect(conform(field({ kind: 'date' }), 'December 8, 2026', { datePattern: 'MM/DD/YYYY' }, fits)).toBe('12/08/2026');
    expect(conform(field({ dateHint: 'DD/MM/YYYY' }), 'December 8, 2026', {}, fits)).toBe('08/12/2026');
    expect(conform(field({ dateHint: 'DD/MM/YYYY' }), '12/18/2026', {}, fits)).toBe('18/12/2026');
  });

  test('a day-first blank reads typed numbers day-first and keeps them on every relayout', () => {
    const dmy = field({ dateHint: 'DD/MM/YYYY' });
    // 5 April, typed the way the blank prints it: unchanged, and unchanged again when laid out a second time.
    expect(conform(dmy, '05/04/2026', {}, fits)).toBe('05/04/2026');
    expect(conform(dmy, conform(dmy, '05/04/2026', {}, fits), {}, fits)).toBe('05/04/2026');
    expect(conform(dmy, '18/12/2026', {}, fits)).toBe('18/12/2026');
    expect(parseDate('05/04/2026', 'DD/MM/YYYY')?.getMonth()).toBe(3);
    expect(parseDate('05/04/2026')?.getMonth()).toBe(4);
    expect(parseDate('18/12/2026')?.getDate()).toBe(18);
    // A document already written day-first sets the style for blanks that print none.
    expect(datePatternOf([{ id: 'a', type: 'text', page: 0, x: 0, y: 0, fontSize: 10, text: '18/12/2026' }])).toBe('DD/MM/YYYY');
    expect(conform(field({ kind: 'date' }), '05/04/2026', { datePattern: 'DD/MM/YYYY' }, fits)).toBe('05/04/2026');
  });

  test('matches the date style already typed in the document', () => {
    const items = ['04/24/1996', '01/01/2027', 'Erin Baggs'].map((text, i) => ({ id: String(i), type: 'text', page: 0, x: 0, y: 0, fontSize: 9, text }) as Item);
    expect(datePatternOf(items)).toBe('MM/DD/YYYY');
  });

  test('does not repeat a printed dollar sign', () => {
    expect(conform(field({ prefix: '$' }), '$2,200', {}, fits)).toBe('2,200');
  });

  test('writes an SSN typed as nine digits with its dashes, unless the blank prints its own template', () => {
    expect(conform(field({ kind: 'ssn' }), '123456789', {}, fits)).toBe('123-45-6789');
    expect(conform(field({ kind: 'ssn' }), '123 45 6789', {}, fits)).toBe('123-45-6789');
    expect(conform(field({ kind: 'ssn' }), '12345678', {}, fits)).toBe('12345678');
    expect(conform(field({ kind: 'number' }), '123456789', {}, fits)).toBe('123456789');
    const slots: Slot[] = [{ x: 0, w: 20 }, { x: 30, w: 12 }, { x: 50, w: 30 }];
    expect(conform(field({ kind: 'ssn', slots, marks: '--' }), '123456789', {}, fits)).toBe('123456789');
  });

  test('shortens a state only when asked or when it will not fit', () => {
    expect(conform(field({ kind: 'state' }), 'Texas', {}, fits)).toBe('Texas');
    expect(conform(field({ kind: 'state' }), 'Texas', {}, () => false)).toBe('TX');
    expect(conform(field({ kind: 'state', shortState: true }), 'new york', {}, fits)).toBe('NY');
  });

  test('writes a date too long for its blank as the longest of its numeric forms that fits, else the shortest', () => {
    const date = field({ kind: 'date' });
    // A blank that takes this many characters even at the smallest size.
    const upTo = (n: number) => (s: string) => s.length <= n;
    expect(conform(date, 'December 20, 2026', {}, fits, upTo(17))).toBe('December 20, 2026');
    expect(conform(date, 'December 20, 2026', {}, fits, upTo(10))).toBe('12/20/2026');
    expect(conform(date, 'December 20, 2026', {}, fits, upTo(8))).toBe('12/20/26');
    // Nothing fits: the shortest form, flagged as too long but running over least.
    expect(conform(date, 'December 20, 2026', {}, fits, upTo(6))).toBe('12/20/26');
    // Not a date: never reworded.
    expect(conform(date, 'On signing', {}, fits, upTo(4))).toBe('On signing');
  });

  test('keeps day and month in the order the date is written, or the document writes dates', () => {
    const date = field({ kind: 'date' });
    const upTo = (n: number) => (s: string) => s.length <= n;
    expect(numericDates('December 20, 2026')).toEqual(['12/20/2026', '12/20/26']);
    expect(numericDates('2026-12-20')).toEqual(['12/20/2026', '12/20/26']);
    expect(numericDates('20.12.2026')).toEqual(['20.12.2026', '20.12.26']);
    expect(numericDates('Self Employed')).toEqual([]);
    expect(conform(date, '20.12.2026', {}, fits, upTo(8))).toBe('20.12.26');
    expect(conform(date, 'December 20, 2026', { datePattern: 'DD/MM/YYYY' }, fits, upTo(10))).toBe('20/12/2026');
    expect(conform(date, 'December 20, 2026', { datePattern: 'DD/MM/YYYY' }, fits, upTo(8))).toBe('20/12/26');
    // Typed short where the document's style is too long: kept short rather than written in that style.
    expect(conform(date, '12/20/26', { datePattern: 'MM/DD/YYYY' }, fits, upTo(8))).toBe('12/20/26');
  });

  test('keeps the pattern or template printed with a date blank', () => {
    const upTo = (n: number) => (s: string) => s.length <= n;
    expect(conform(field({ kind: 'date', dateHint: 'MM/DD/YYYY' }), 'December 20, 2026', {}, fits, upTo(8))).toBe('12/20/2026');
    // A printed "/   /" lays the date out itself (src/ui/template.ts), so it is handed on whole.
    const slashes = field({ kind: 'date', marks: '//', slots: [{ x: 0, w: 12 }, { x: 16, w: 12 }, { x: 32, w: 20, open: true }] });
    expect(conform(slashes, 'December 20, 2026', {}, fits, upTo(8))).toBe('December 20, 2026');
  });
});

describe('template grouping', () => {
  const slot = (x: number, w: number, extra: Partial<Slot> = {}): Slot => ({ x, w, ...extra });
  const boxes = (x: number, n: number, w = 10): Slot => ({ x, w: n * w, boxes: Array.from({ length: n }, (_, i) => ({ x: x + i * w, w })) });
  const phone = field({ kind: 'phone', marks: '()-', slots: [slot(0, 20), slot(25, 20), slot(50, 40, { open: true })] });

  test('phone numbers split into area code, exchange and line', () => {
    expect(splitPhone('(512) 555-0100')).toEqual(['512', '555', '0100']);
    expect(splitPhone('1-512-555-0100')).toEqual(['512', '555', '0100']);
    expect(splitPhone('555-0100')).toBeNull();
    expect(templateParts(phone, '512.555.0100')?.parts).toEqual(['512', '555', '0100']);
    const twoSlot = field({ kind: 'phone', marks: '()', slots: [slot(0, 20), slot(25, 60, { open: true })] });
    expect(templateParts(twoSlot, '5125550100')?.parts).toEqual(['512', '555-0100']);
    expect(templateParts(phone, 'call me')).toBeNull();
  });

  test('dates follow the printed order', () => {
    const date = field({ marks: '//', slots: [slot(0, 18), slot(22, 18), slot(44, 30, { open: true })] });
    expect(templateParts(date, '12/8/2026')).toEqual({ parts: ['12', '08', '2026'], text: '12/08/2026' });
    expect(templateParts(date, 'December 8, 2026')?.parts).toEqual(['12', '08', '2026']);
    expect(templateParts({ ...date, dateHint: 'DD/MM/YYYY' }, '12/08/2026')?.parts).toEqual(['12', '08', '2026']);
    expect(templateParts({ ...date, dateHint: 'DD/MM/YYYY' }, '12/18/2026')?.parts).toEqual(['18', '12', '2026']);
    expect(templateParts(date, 'pending')).toBeNull();
  });

  test('SSN, EIN and ZIP take their usual shapes', () => {
    const three = field({ marks: '--', slots: [slot(0, 18), slot(22, 14), slot(40, 30, { open: true })] });
    expect(templateParts(three, '123456789')?.parts).toEqual(['123', '45', '6789']);
    expect(templateParts(three, '123-45-6789')?.parts).toEqual(['123', '45', '6789']);
    const ein = field({ marks: '-', slots: [slot(0, 12), slot(16, 50, { open: true })] });
    expect(templateParts(ein, '123456789')?.parts).toEqual(['12', '3456789']);
    const zip = field({ kind: 'zip', marks: '-', slots: [slot(0, 40), slot(44, 30, { open: true })] });
    expect(templateParts(zip, '787011234')?.parts).toEqual(['78701', '1234']);
    expect(templateParts(zip, '78701')?.parts).toEqual(['78701', '']);
  });

  test('comb boxes take one character each', () => {
    const ssn = field({ source: 'comb', marks: '--', slots: [boxes(0, 3), boxes(40, 2), boxes(70, 4)] });
    expect(templateParts(ssn, '123-45-6789')?.parts).toEqual(['123', '45', '6789']);
    expect(templateParts(ssn, '123456789')?.parts).toEqual(['123', '45', '6789']);
    expect(templateParts(ssn, '1234')).toBeNull();
    const zip = field({ source: 'comb', kind: 'zip', marks: '-', slots: [boxes(0, 5), boxes(60, 4)] });
    expect(templateParts(zip, '78701')?.parts).toEqual(['78701', '']);
    const name = field({ source: 'comb', slots: [boxes(0, 12)] });
    expect(templateParts(name, 'Avery Stone')?.parts).toEqual(['Avery Stone']);
    expect(templateParts(name, 'A much longer name')).toBeNull();
    const date = field({ source: 'comb', kind: 'date', slots: [boxes(0, 8)] });
    expect(templateParts(date, '12/08/2026')?.parts).toEqual(['12082026']);
  });

  test('amounts fill dollars and cents', () => {
    const rent = field({ marks: '.', slots: [slot(0, 40), slot(44, 20, { open: true })] });
    expect(templateParts(rent, '2,200')).toEqual({ parts: ['2,200', '00'], text: '2,200.00' });
    expect(templateParts(rent, '2,200.50')?.parts).toEqual(['2,200', '50']);
  });
});
