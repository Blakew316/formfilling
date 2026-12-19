/**
 * How much room a blank gives its answer: a caption followed by a drawn line spans the whole line,
 * and an underscore line that ends its row with nothing after it may be written past its end, so
 * Auto-fill neither drops values as too long nor shrinks them below the size of their neighbours.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { planAutofill } from '../src/engine/autofill';
import { detectFields } from '../src/engine/detect';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { textsForField } from '../src/ui/fill';
import { overflows } from '../src/ui/textMetrics';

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

const profile: Profile = {
  ...EMPTY_PROFILE,
  fullName: 'Jordan A. Avery',
  company: 'Northwind Payments LLC',
  title: 'Managing Member',
  email: 'jordan@northwindpay.com',
  phone: '(512) 555-0147',
  street: '4100 Lakeline Blvd, Suite 210',
  city: 'Austin',
  state: 'TX',
  zip: '78717',
};
const today = new Date(2026, 11, 19);

async function detect(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return detectFields((await extractDocument(pdfjs as never, pdf as never, bytes)).texts);
}

/** Auto-fill as the editor runs it: the placed answers, with values that cannot fit left out. */
function autofill(fields: Field[], blocks: ReturnType<typeof detectFields>['blocks'] = []) {
  const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
  const placed: { field: Field; item: TextItem }[] = [];
  let tight = 0;
  for (const a of plan) {
    if (a.type !== 'text') continue;
    if (overflows(a.text, a.field.rect.w)) tight++;
    else placed.push({ field: a.field, item: textsForField(a.field, a.text)[0] });
  }
  return { placed, tight };
}

describe('a caption followed by a drawn line', () => {
  /** "Name:" and the rest, each followed by a line drawn from x 150 to 480 just under the baseline. */
  async function vendorForm(): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    ['Name', 'Company', 'Title', 'Email', 'Phone', 'Address', 'Date'].forEach((r, i) => {
      const y = 660 - i * 40;
      page.drawText(`${r}:`, { x: 72, y, size: 11, font });
      page.drawLine({ start: { x: 150, y: y - 2 }, end: { x: 480, y: y - 2 }, thickness: 0.7 });
    });
    return doc.save();
  }

  it('spans the whole line', async () => {
    const { fields } = await detect(await vendorForm());
    expect(fields).toHaveLength(7);
    for (const f of fields) {
      expect(f.rect.x, f.label).toBeCloseTo(150, 0);
      expect(f.rect.x + f.rect.w, f.label).toBeCloseTo(480, 0);
    }
  });

  it('takes every answer at the size of the printed captions', async () => {
    const { fields } = await detect(await vendorForm());
    const { placed, tight } = autofill(fields);
    expect(tight).toBe(0);
    expect(placed).toHaveLength(7);
    expect(new Set(placed.map((p) => p.item.fontSize))).toEqual(new Set([11]));
  });
});

describe('an underscore line that ends its row', () => {
  /** A signature block in the right column: short printed lines with the rest of the column empty. */
  async function signatureBlock(extra?: (page: import('@cantoo/pdf-lib').PDFPage, font: import('@cantoo/pdf-lib').PDFFont) => void): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText('This agreement is signed by the parties on the dates written below, and each', { x: 72, y: 720, size: 12, font });
    page.drawText('signer has the authority to sign it for the party named above the signature.', { x: 72, y: 705, size: 12, font });
    ['By: _______________', 'Name: _________', 'Title: _________'].forEach((t, i) => page.drawText(t, { x: 324, y: 660 - i * 30, size: 12, font }));
    extra?.(page, font);
    return doc.save();
  }

  it('may be written past its end, and every answer keeps the size of the text', async () => {
    const { fields, blocks } = await detect(await signatureBlock());
    const name = fields.find((f) => f.kind === 'fullName')!;
    const title = fields.find((f) => f.kind === 'title')!;
    expect(name.rect.w).toBeGreaterThan(120);
    expect(name.rect.x + name.rect.w).toBeLessThanOrEqual(540);
    expect(title.rect.w).toBeLessThanOrEqual(180);
    const { placed, tight } = autofill(fields, blocks);
    expect(tight).toBe(0);
    const sizes = placed.filter((p) => p.field.kind === 'fullName' || p.field.kind === 'title').map((p) => p.item.fontSize);
    expect(sizes).toEqual([12, 12]);
  });

  it('stops before the next text on the row', async () => {
    const bytes = await signatureBlock((page, font) => page.drawText('Seal', { x: 470, y: 630, size: 12, font }));
    const name = (await detect(bytes)).fields.find((f) => f.kind === 'fullName')!;
    expect(name.rect.x + name.rect.w).toBeLessThanOrEqual(462);
  });

  it('stops at a drawn border', async () => {
    const bytes = await signatureBlock((page) => page.drawLine({ start: { x: 450, y: 600 }, end: { x: 450, y: 680 }, thickness: 0.7 }));
    const name = (await detect(bytes)).fields.find((f) => f.kind === 'fullName')!;
    expect(name.rect.x + name.rect.w).toBeLessThanOrEqual(448);
  });

  it('keeps a signature line its printed length', async () => {
    const { fields } = await detect(await signatureBlock());
    const by = fields.find((f) => f.kind === 'signature')!;
    expect(by.rect.x + by.rect.w).toBeLessThan(470);
  });
});

describe('a signature block', () => {
  it('takes its answers at one size even where one caption is printed smaller', async () => {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.drawText('IN WITNESS WHEREOF, the parties have signed this Agreement.', { x: 72, y: 700, size: 12, font });
    page.drawText('By: ______________________', { x: 324, y: 640, size: 12, font });
    page.drawText('Name: ____________________', { x: 324, y: 610, size: 12, font });
    page.drawText('Title: _____________________', { x: 324, y: 580, size: 12, font });
    page.drawText('Date:', { x: 324, y: 550, size: 11, font });
    const { fields, blocks } = await detect(await doc.save());
    const { placed } = autofill(fields, blocks);
    expect(placed.map((p) => p.field.kind)).toEqual(['fullName', 'title', 'date']);
    expect(new Set(placed.map((p) => p.item.fontSize)).size).toBe(1);
  });
});

describe('a template with a narrow printed space', () => {
  it('writes every piece of the answer at one size', () => {
    // A phone cell with small printed brackets, as on the rental application: "512" only fits them a little smaller.
    const field: Field = {
      id: 'p0-g10',
      page: 0,
      rect: { x: 140, y: 166.3, w: 94.6, h: 10.7 },
      baseline: 175.7,
      fontSize: 8.75,
      kind: 'phone',
      label: 'Phone',
      confidence: 'auto',
      source: 'cell',
      marks: '()',
      slots: [
        { x: 142.3, w: 15.5 },
        { x: 164.3, w: 70.3, open: true },
      ],
    };
    const item = textsForField(field, '(512) 555-0147')[0];
    expect(item.spans!.map((s) => s.text)).toEqual(['512', '555-0147']);
    expect(new Set(item.spans!.map((s) => s.fontSize ?? item.fontSize)).size).toBe(1);
  });
});
