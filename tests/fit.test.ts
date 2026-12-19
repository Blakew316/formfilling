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
import type { Field } from '../src/engine/types';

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
