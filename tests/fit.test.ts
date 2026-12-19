/**
 * An answer that cannot fit its blank, even at the smallest size, is caught before it is written over
 * the words after the blank or off the page, whichever way it was entered.
 */
import { describe, expect, it, vi } from 'vitest';

// Real Helvetica widths, as the canvas measures the PDF's font.
vi.mock('../src/ui/textMetrics', async () => {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  return {
    DOC_FONT: 'Helvetica',
    DOC_LINE_HEIGHT: 1.2,
    MIN_FIT_SIZE: 8,
    baselineRatio: () => 0.9,
    textWidth,
    fitFontSize: (text: string, maxWidth: number, preferred: number) => {
      const natural = textWidth(text, preferred);
      return natural <= maxWidth ? preferred : Math.max(8, Math.floor(((preferred * maxWidth) / natural) * 10) / 10);
    },
    overflows: (text: string, width: number) => textWidth(text, 8) > width + 2,
  };
});

const { spills } = await import('../src/ui/fit');
const { textsForField } = await import('../src/ui/fill');
const { readyCount } = await import('../src/native/useNative');
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field } from '../src/engine/types';
import type { Content } from '../src/state/editor';
import type { Saved } from '../src/state/storage';
import type { OpenDocument } from '../src/ui/context';

const field = (w: number, x = 100): Field =>
  ({ id: 'p0-f0', page: 0, rect: { x, y: 100, w, h: 14 }, baseline: 112, fontSize: 11, kind: 'company', label: 'Company', confidence: 'auto' }) as unknown as Field;

describe('spills', () => {
  it('passes an answer that fits once shrunk', () => {
    const f = field(120);
    const [item] = textsForField(f, 'Northwind Payments LLC');
    expect(spills(f, item, 612)).toBe(false);
  });

  it('catches an answer too long for a short blank even at the smallest size', () => {
    const f = field(42);
    const [item] = textsForField(f, 'Northwind Payments LLC');
    expect(spills(f, item, 612)).toBe(true);
  });

  it('catches an answer that would run off the page', () => {
    const f = field(140, 500);
    const [item] = textsForField(f, '4100 Lakeline Blvd, Suite 210, Austin, TX 78717');
    expect(spills(f, item, 612)).toBe(true);
  });

  it('judges a box being typed into by its size once laid out', () => {
    const f = field(120);
    const [item] = textsForField(f, 'x');
    const typed = { ...item, text: 'Northwind Payments Group LLC' };
    expect(spills(f, typed, 612)).toBe(true);
    expect(spills(f, typed, 612, true)).toBe(false);
  });

  it('never flags an empty box', () => {
    const f = field(10);
    const [item] = textsForField(f, '');
    expect(spills(f, item, 612)).toBe(false);
  });
});

describe('the app\'s Auto-fill count', () => {
  const saved = { profile: { ...EMPTY_PROFILE, fullName: 'Jordan Ellison', state: 'Texas', dateFormat: 'long' }, signature: null, initials: null } as unknown as Saved;
  const doc = (fields: Field[]) => ({ id: 'd', fields, blocks: [], widgets: [], pages: [{ width: 612, height: 792 }] }) as unknown as OpenDocument;
  const blank = (id: string, kind: Field['kind'], w: number): Field =>
    ({ id, page: 0, rect: { x: 300, y: 100, w, h: 14 }, baseline: 112, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore' }) as unknown as Field;
  const empty: Content = { items: [], formValues: {} };

  it('counts a state blank that takes the two-letter code, as Auto-fill writes it', () => {
    // "Texas" does not fit 18 points even at the smallest size; "TX" does, and Auto-fill writes "TX".
    expect(readyCount(doc([blank('st', 'state', 18)]), empty, saved)).toBe(1);
  });

  it('counts a date blank written in the pattern the document already uses', () => {
    const typed: Content = { items: [{ id: 't', type: 'text', page: 0, x: 40, y: 40, fontSize: 11, text: '03/14/2026' }], formValues: {} };
    // "December 19, 2026" is too long for 50 points; "12/19/2026", as the other dates are written, fits.
    expect(readyCount(doc([blank('dt', 'date', 50)]), typed, saved)).toBe(1);
  });

  it('counts an answer too long for its blank: Auto-fill writes it, flagged, rather than leaving the blank empty', () => {
    expect(readyCount(doc([blank('nm', 'fullName', 30)]), empty, saved)).toBe(1);
  });
});
