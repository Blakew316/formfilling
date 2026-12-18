import { describe, expect, test } from 'vitest';
import { dateHintIn } from '../src/engine/dateHint';
import type { Field, Item } from '../src/engine/types';
import { conform, datePatternOf, formatDateLike, parseDate } from '../src/ui/format';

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
    expect(conform(field({ dateHint: 'DD/MM/YYYY' }), '12/08/2026', {}, fits)).toBe('08/12/2026');
  });

  test('matches the date style already typed in the document', () => {
    const items = ['04/24/1996', '01/01/2027', 'Erin Baggs'].map((text, i) => ({ id: String(i), type: 'text', page: 0, x: 0, y: 0, fontSize: 9, text }) as Item);
    expect(datePatternOf(items)).toBe('MM/DD/YYYY');
  });

  test('does not repeat a printed dollar sign', () => {
    expect(conform(field({ prefix: '$' }), '$2,200', {}, fits)).toBe('2,200');
  });

  test('shortens a state only when asked or when it will not fit', () => {
    expect(conform(field({ kind: 'state' }), 'Texas', {}, fits)).toBe('Texas');
    expect(conform(field({ kind: 'state' }), 'Texas', {}, () => false)).toBe('TX');
    expect(conform(field({ kind: 'state', shortState: true }), 'new york', {}, fits)).toBe('NY');
  });
});
