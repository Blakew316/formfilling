/**
 * A blank in a running header: a short highlighted underscore line under the document's title on
 * every page, with the rest of its row empty. The highlight is drawn as a filled box hugging the
 * underscores, and its edges are not a border after the blank, so the answer may run on into the
 * empty row like any other line that ends its row.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectFields } from '../src/engine/detect';
import { extractDocument } from '../src/pdf/extract';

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

const { laidTexts } = await import('../src/ui/fit');

type Page = import('@cantoo/pdf-lib').PDFPage;
type Font = import('@cantoo/pdf-lib').PDFFont;

/**
 * Three pages, each headed by the agreement's title in 9pt with a highlighted "__________" under it
 * and the page number at the right margin, then body text. `after` adds to each page's header row.
 */
async function headedDocument(after?: (page: Page, font: Font, lineRight: number) => void): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const line = '__________';
  const lineWidth = font.widthOfTextAtSize(line, 9);
  for (let n = 1; n <= 3; n++) {
    const page = doc.addPage([612, 792]);
    page.drawText('Addendum to the Terminals and Managed Services Reseller Agreement', { x: 72, y: 792 - 44.6, size: 9, font });
    page.drawText(String(n), { x: 534.6, y: 792 - 46.1, size: 10.5, font });
    // The highlight: a filled box exactly behind the underscores, from the top of the letters to just under the line.
    page.drawRectangle({ x: 72, y: 792 - 58, width: lineWidth, height: 11, color: rgb(1, 1, 0) });
    page.drawText(line, { x: 72, y: 792 - 55.6, size: 9, font });
    after?.(page, font, 72 + lineWidth);
    for (let i = 0; i < 20; i++) {
      page.drawText('The defined terms in the agreement apply to this addendum except as set out below, and', { x: 72, y: 792 - 110 - i * 16, size: 12, font });
    }
  }
  return doc.save();
}

async function headers(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const { fields } = detectFields((await extractDocument(pdfjs as never, pdf as never, bytes)).texts);
  return fields.filter((f) => f.baseline < 60);
}

describe('a highlighted blank in a running header', () => {
  it('is one blank per page that a company name fits, so one click fills every page', async () => {
    const found = await headers(await headedDocument());
    expect(found).toHaveLength(3);
    for (const f of found) {
      expect(f.repeatKey).toBeTruthy();
      expect(f.rect.x).toBeCloseTo(72, 0);
      expect(f.rect.w).toBeGreaterThan(150);
      // Still short of the page number at the right margin.
      expect(f.rect.x + f.rect.w).toBeLessThan(534);
    }
    const laid = laidTexts(found, 'Northwind Payments LLC', {}, () => 612);
    expect(laid.items).toHaveLength(3);
    expect(laid.long).toBe(0);
  });

  it('still stops before printed text later on its row', async () => {
    let word = 0;
    const found = await headers(
      await headedDocument((page, font, right) => {
        word = right + 60;
        page.drawText('Confidential', { x: word, y: 792 - 55.6, size: 9, font });
      }),
    );
    expect(found).toHaveLength(3);
    for (const f of found) {
      expect(f.rect.w).toBeGreaterThan(90);
      expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(word - 9);
    }
  });

  it('still stops at a border drawn across its row', async () => {
    let border = 0;
    const found = await headers(
      await headedDocument((page, _font, right) => {
        border = right + 40;
        page.drawLine({ start: { x: border, y: 792 - 40 }, end: { x: border, y: 792 - 70 }, thickness: 0.7 });
      }),
    );
    expect(found).toHaveLength(3);
    for (const f of found) expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(border - 3);
  });
});
