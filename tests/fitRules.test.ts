/**
 * Answers that do not fit their blank. Shrunk first, down to the readable floor; still too long, they are
 * kept, flagged and listed in the check before export, and the export writes them inside their blank so
 * they never print over the words after it or off the page. Answers on one printed line share one size,
 * and an answer in a grid cell keeps clear of the cell's ruled line. Blank geometry is taken from the
 * real documents the owner fills (Reseller p1, Addendum p1, the rental application's grid).
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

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
    rasterizeText: async () => null,
  };
});

const { asPrinted, evenLines, isLong, laidTexts, longAnswers, spills, textRight } = await import('../src/ui/fit');
const { relaidText, textForField, textsForField } = await import('../src/ui/fill');
const { finishedPdf } = await import('../src/ui/output');
const { relayout } = await import('../src/ui/relayout');
const { rowContent, rowLong } = await import('../src/ui/batchRun');
import { batchTargets } from '../src/engine/batch';
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field, Item, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';

const blank = (over: Partial<Field> & Pick<Field, 'id' | 'kind' | 'rect' | 'baseline'>): Field =>
  ({ page: 0, fontSize: 12, label: '', confidence: 'auto', source: 'underscore', ...over }) as Field;

// Reseller p1: "Company ____ Address ____" on one line, the Address blank 78 points short of the page's edge.
const company = blank({ id: 'p0-f0', kind: 'company', label: 'Company', rect: { x: 139.7, y: 130.6, w: 181.3, h: 15 }, baseline: 142 });
const address = blank({ id: 'p0-f1', kind: 'address', label: 'Address', rect: { x: 446.2, y: 130.6, w: 88.1, h: 15 }, baseline: 142 });
// Addendum p1: Name and Title on one line, and a short Company blank in the middle of the sentence.
const name = blank({ id: 'p0-f3', kind: 'fullName', label: 'Name', rect: { x: 338.8, y: 218.5, w: 85.7, h: 15 }, baseline: 229.9 });
const title = blank({ id: 'p0-f4', kind: 'title', label: 'Title', rect: { x: 444.9, y: 218.5, w: 91.8, h: 15 }, baseline: 229.9 });
const midSentence = blank({ id: 'p0-f1b', kind: 'company', label: 'Company', rect: { x: 74.8, y: 218.5, w: 41.9, h: 15 }, baseline: 229.9 });
// Rental application: the Monthly Rent cell, after its printed "$".
const rent = blank({ id: 'p0-g21', kind: 'unknown', label: 'Monthly Rent', source: 'cell', prefix: '$', fontSize: 8.8, rect: { x: 45.1, y: 242.3, w: 88.7, h: 10.7 }, baseline: 251.8 });

const ADDRESS = '4100 Lakeline Blvd, Suite 210, Austin, TX 78717';
const LONG_COMPANY = 'Northwind Payments International Holdings LLC';
const one = (f: Field, text: string) => textsForField(f, text)[0];
const width = () => 612;
const baselineOf = (it: TextItem) => it.y + it.fontSize * 0.9;

describe('a too-long answer placed by click or Enter', () => {
  it('is shrunk to fit its blank once typing ends, not left at the size typing started at', () => {
    // Typing starts a box at the blank's size; the whole name fits once shrunk.
    const typed = { ...textForField(company, 'N'), text: LONG_COMPANY };
    expect(spills(company, typed, 612)).toBe(true);
    const next = relaidText(company, typed);
    expect(next).not.toBeNull();
    expect(next![0].fontSize).toBeLessThan(12);
    expect(next![0].fontSize).toBeGreaterThanOrEqual(8);
    expect(spills(company, next![0], 612)).toBe(false);
  });

  it('is listed in the check before export, with the blank it is on', () => {
    const items: Item[] = [one(company, 'Northwind Payments LLC'), one(address, ADDRESS), one(midSentence, LONG_COMPANY)];
    expect(longAnswers([company, address, midSentence], items, width)).toEqual([
      { id: address.id, page: 0, rect: address.rect, label: 'Address' },
      { id: midSentence.id, page: 0, rect: midSentence.rect, label: 'Company' },
    ]);
    // An answer the person moved by hand is their placement, not flagged.
    expect(isLong({ ...one(address, ADDRESS), placed: 'user' }, address, 612)).toBe(false);
  });

  it('keeps the readable floor while stored, and is written inside its blank, on its baseline, never cut', () => {
    const item = one(address, ADDRESS);
    expect(item.fontSize).toBe(8);
    // At the floor it would run off the page: 448 + 167 points on a 612-point page.
    expect(textRight(item)).toBeGreaterThan(612);
    const printed = asPrinted(item, address, 612);
    expect(printed.text).toBe(ADDRESS);
    expect(textRight(printed)).toBeLessThanOrEqual(address.rect.x + address.rect.w + 0.01);
    expect(baselineOf(printed)).toBeCloseTo(baselineOf(item), 5);
    // A mid-sentence blank: never over the words printed after it.
    const mid = asPrinted(one(midSentence, LONG_COMPANY), midSentence, 612);
    expect(textRight(mid)).toBeLessThanOrEqual(midSentence.rect.x + midSentence.rect.w + 0.01);
    // An answer that fits is written as it is.
    const fits = one(company, 'Northwind Payments LLC');
    expect(asPrinted(fits, company, 612)).toBe(fits);
  });

  it('never runs off the page, even when it is not on a blank', () => {
    const loose: TextItem = { id: 'l', type: 'text', page: 0, x: 500, y: 300, fontSize: 11, text: 'Signed in Austin, Texas on the date above' };
    expect(textRight(asPrinted(loose, undefined, 612))).toBeLessThanOrEqual(612);
  });

  it('comes out of the downloaded PDF inside its blank, not past the page edge or over the printed words', async () => {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Address:', { x: 396, y: 792 - 142, size: 12, font });
    page.drawText('_______________', { x: address.rect.x, y: 792 - 142, size: 12, font });
    page.drawText(', Inc.', { x: 536, y: 792 - 142, size: 12, font });
    const bytes = await doc.save();
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const { pages } = await extractDocument(pdfjs as never, pdf as never, bytes);
    const out = await finishedPdf(bytes, pages, { items: [one(address, ADDRESS)], formValues: {} }, { fields: [address] });
    const text = await (await (await pdfjs.getDocument({ data: out }).promise).getPage(1)).getTextContent();
    const written = text.items.find((t) => 'str' in t && t.str.startsWith('4100')) as { str: string; transform: number[]; width: number };
    expect(written.str).toBe(ADDRESS);
    const right = written.transform[4] + written.width;
    expect(right).toBeLessThanOrEqual(address.rect.x + address.rect.w + 0.5);
    expect(right).toBeLessThan(536);
    expect(792 - written.transform[5]).toBeCloseTo(141, 0);
  });
});

describe('Auto-fill and copies to the blanks that repeat an answer', () => {
  it('write an answer too long for a mid-sentence blank, flagged and counted, instead of leaving the blank empty', () => {
    // Addendum p1: "Company" header blank fits; the short mid-sentence blank does not, even at the floor.
    const { items, long } = laidTexts([company, midSentence], 'Northwind Payments LLC', {}, width);
    expect(items.map((it) => it.fieldId)).toEqual([company.id, midSentence.id]);
    expect(long).toBe(1);
    expect(items[1].fontSize).toBe(8);
    expect(longAnswers([company, midSentence], items, width).map((b) => b.id)).toEqual([midSentence.id]);
    // Written inside the blank, never over the printed words after it.
    expect(textRight(asPrinted(items[1], midSentence, 612))).toBeLessThanOrEqual(midSentence.rect.x + midSentence.rect.w + 0.01);
  });
});

describe('an answer in a grid cell', () => {
  it('keeps clear of the cell’s ruled line: below the floor it is too long, not squeezed against the line', () => {
    const item = one(rent, '$12,345,678.00 per month');
    expect(item.text).toBe('12,345,678.00 per month');
    expect(item.fontSize).toBe(8);
    // The cell's box stops 3 points short of its line; the answer at the floor runs past it.
    expect(textRight(item)).toBeGreaterThan(rent.rect.x + rent.rect.w);
    expect(spills(rent, item, 576)).toBe(true);
    expect(longAnswers([rent], [item], () => 576)).toHaveLength(1);
    // Exported inside the cell, clear of the line.
    expect(textRight(asPrinted(item, rent, 576))).toBeLessThanOrEqual(rent.rect.x + rent.rect.w + 0.01);
    expect(spills(rent, one(rent, '$1,850.00'), 576)).toBe(false);
  });
});

describe('one size per printed line', () => {
  it('gives Name and Title on one line the largest size at which both fit', () => {
    const items: Item[] = [one(name, 'Jordan A. Avery'), one(title, 'Managing Member')];
    const sizes = items.map((it) => (it as TextItem).fontSize);
    expect(sizes[0]).not.toBe(sizes[1]);
    const even = evenLines(items, [name, title], width) as TextItem[];
    expect(even[0].fontSize).toBe(Math.min(...sizes));
    expect(even[1].fontSize).toBe(Math.min(...sizes));
    expect(even.map((it) => it.text)).toEqual(['Jordan A. Avery', 'Managing Member']);
    expect(even.every((it, i) => it.id === items[i].id && !spills([name, title][i], it, 612))).toBe(true);
    // Already even: nothing changes.
    expect(evenLines(even, [name, title], width)).toBe(even);
  });

  it('lets an answer too long even at the floor shrink alone, without pulling the line down', () => {
    const items: Item[] = [one(company, 'Northwind Payments LLC'), one(address, ADDRESS)];
    const even = evenLines(items, [company, address], width) as TextItem[];
    expect(even[0].fontSize).toBe(12);
    expect(even[1].fontSize).toBe(8);
    expect(isLong(even[1], address, 612)).toBe(true);
  });

  it('grows the line back once the answer that held it down is gone, and keeps one size on reopening', () => {
    const small = evenLines([one(name, 'Jordan A. Avery'), one(title, 'Managing Member')], [name, title], width) as TextItem[];
    const alone = evenLines([small[0]], [name, title], width) as TextItem[];
    expect(alone[0].fontSize).toBe(one(name, 'Jordan A. Avery').fontSize);
    const reopened = relayout({ items: [one(name, 'Jordan A. Avery'), one(title, 'Managing Member')], formValues: {} }, [name, title]).items as TextItem[];
    expect(reopened[0].fontSize).toBe(reopened[1].fontSize);
  });
});

describe('Batch', () => {
  const street = (y: number) => blank({ id: `s${y}`, kind: 'company', rect: { x: 100, y, w: 300, h: 15 }, baseline: y + 11.4 });
  const plan = (fields: Field[], mapping: (string | null)[]) => ({
    targets: batchTargets(fields, []),
    mapping,
    base: { items: [], formValues: {} },
    profile: EMPTY_PROFILE,
    pages: [{ width: 612 }],
  });

  it('writes a joined address too long for its blank, and flags every column it came from', () => {
    const p = plan([company, address], ['all:company', 'part:street', 'part:city', 'part:state', 'part:zip']);
    const row = ['Acme Merchant Services Inc.', '77 Brickell Ave, Ste 900', 'Miami', 'FL', '33131'];
    const content = rowContent(p, row);
    const written = content.items.find((it) => it.fieldId === address.id) as TextItem;
    expect(written.text).toBe('77 Brickell Ave, Ste 900, Miami, FL 33131');
    expect(isLong(written, address, 612)).toBe(true);
    const long = rowLong(p, row);
    expect(long.count).toBe(1);
    expect([...long.cols].sort()).toEqual([1, 2, 3, 4]);
    expect(rowLong(p, ['Zeta POS', '12 Main St', '', '', '']).count).toBe(0);
  });

  it('flags a column whose value spills from any of its blanks, not only the first', () => {
    const p = plan([street(300), midSentence], ['all:company']);
    expect(rowLong(p, [LONG_COMPANY])).toEqual({ cols: new Set([0]), count: 1 });
  });

  it('gives the answers on one line one size', () => {
    const p = plan([name, title], ['all:fullName', 'all:title']);
    const items = rowContent(p, ['Jordan A. Avery', 'Managing Member']).items as TextItem[];
    expect(items[0].fontSize).toBe(items[1].fontSize);
  });
});
