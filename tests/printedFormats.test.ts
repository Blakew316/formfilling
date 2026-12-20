/**
 * Blanks whose printed wording or template says how the answer is written: a date pattern next to
 * the line, "the ___ day of ___, 20__", a "Date Signed" caption, a two-letter "ST" box. Each case
 * runs the way the editor does it: detect, plan Auto-fill, drop what overflows, lay the text out.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { blankValueFor, planAutofill } from '../src/engine/autofill';
import { classifyBlank, classifyLabel } from '../src/engine/classify';
import { detectFields } from '../src/engine/detect';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, Item } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { openBlanks } from '../src/engine/blanks';
import { inkForField, textsForField } from '../src/ui/fill';
import { laidTexts } from '../src/ui/fit';
import { prefill } from '../src/ui/guideSteps';
import { relayout } from '../src/ui/relayout';
import { formatDateLike } from '../src/ui/format';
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
  fullName: 'Jordan Ellison',
  company: 'Northwind Payments LLC',
  title: 'Managing Member',
  email: 'jordan@northwind.example',
  phone: '(512) 555-0147',
  street: '1200 Lavaca Street',
  city: 'Austin',
  state: 'Texas',
  zip: '78701',
  dateFormat: 'long',
};
const today = new Date(2026, 11, 19);

/** A one-page PDF with each line set in 11pt Helvetica, `gap` points apart. */
async function detectLines(lines: string[], gap = 30): Promise<Field[]> {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  lines.forEach((t, i) => page.drawText(t, { x: 72, y: 692 - i * gap, size: 11, font }));
  const bytes = await doc.save();
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
  return detectFields(ex.texts).fields;
}

/** What Auto-fill writes on each blank, as the editor runs it (values that cannot fit are left out). */
async function autofilled(lines: string[], gap = 30): Promise<{ fields: Field[]; written: Map<Field, string> }> {
  const fields = await detectLines(lines, gap);
  const plan = planAutofill({ fields, blocks: [], profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
  const written = new Map<Field, string>();
  for (const a of plan) {
    if (a.type !== 'text') written.set(a.field, `<${a.role}>`);
    else if (!overflows(a.text, a.field.rect.w)) written.set(a.field, textsForField(a.field, a.text).map((t) => t.text).join(' '));
  }
  return { fields, written };
}

describe('captions that name the date', () => {
  it('reads "Date Signed", "Signature Date" and "Today’s Date" as the date, not a signature line', () => {
    for (const label of ['Date Signed', 'Signature Date', 'Today’s Date', "Today's Date", 'Date of Signing', 'Date (MM/DD/YYYY)']) {
      expect(classifyLabel(`${label}:`), label).toBe('date');
    }
  });

  it('does not take the place of signing for a signature', () => {
    expect(classifyBlank('Signed at', ', Texas').kind).not.toBe('signature');
  });

  it('puts the date, not ink, on a "Date Signed:" line', async () => {
    const { fields, written } = await autofilled(['Date Signed: ____________________']);
    expect(fields.map((f) => f.kind)).toEqual(['date']);
    expect([...written.values()]).toEqual(['December 19, 2026']);
  });
});

describe('date patterns printed with the blank', () => {
  it('writes the pattern printed after the line', async () => {
    const { written } = await autofilled(['Date: ______________ (MM/DD/YY)', 'Start: ______________ (DD/MM/YYYY)']);
    expect([...written.values()]).toEqual(['12/19/26']);
  });

  it('writes the pattern printed in the caption', async () => {
    const { written } = await autofilled(['Date (DD/MM/YYYY): ______________']);
    expect([...written.values()]).toEqual(['19/12/2026']);
  });

  it('fills a ___/___/____ template even when the saved date style is written out', async () => {
    const { written } = await autofilled(['Date: ___/___/____']);
    expect([...written.values()]).toEqual(['12/19/2026']);
  });
});

describe('a date line too short for the date written out', () => {
  it('takes the date as numbers that fit, the same from Auto-fill, one-click filling and Step by step', async () => {
    const [date] = await detectLines(['Date: __________   Company: ______________________']);
    expect(date.kind).toBe('date');
    const [plan] = planAutofill({ fields: [date], blocks: [], profile, today, filled: new Set(), hasSignature: false, hasInitials: false });
    const auto = laidTexts([date], plan.type === 'text' ? plan.text : '', {}, () => 612);
    expect(auto.items.map((t) => t.text)).toEqual(['12/19/2026']);
    expect(auto.long).toBe(0);
    expect(textsForField(date, blankValueFor(date, profile, today)).map((t) => t.text)).toEqual(['12/19/2026']);
    expect(prefill(date, [], profile, today)).toBe('12/19/2026');
  });
});

describe('"this ___ day of ___, 20__"', () => {
  const line = 'Signed this ______ day of ______________, 20____.';

  it('reads the day, month and year blanks as parts of the date, with no signature among them', async () => {
    const fields = await detectLines([line]);
    expect(fields.map((f) => f.kind)).toEqual(['date', 'date', 'date']);
    expect(fields.map((f) => f.dateHint)).toEqual(['Do', 'MMMM', 'YY']);
  });

  it('writes each part as the sentence reads when filled', async () => {
    const fields = await detectLines([line]);
    const texts = fields.map((f) => textsForField(f, formatDateLike(today, 'MM/DD/YYYY'))[0].text);
    expect(texts).toEqual(['19th', 'December', '26']);
  });

  it('reads a year blank written out after the month', async () => {
    const fields = await detectLines(['Dated this ____ day of ______________, ________.']);
    expect(fields.map((f) => f.dateHint)).toEqual(['Do', 'MMMM', 'YYYY']);
    expect(textsForField(fields[2], formatDateLike(today, 'MM/DD/YYYY'))[0].text).toBe('2026');
  });

  it('writes ordinals as they are read', () => {
    const days = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((d) => formatDateLike(new Date(2026, 0, d), 'Do'));
    expect(days).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st']);
  });
});

describe('address captions', () => {
  it('reads "ST" as the state and writes the two-letter code', async () => {
    expect(classifyLabel('ST:')).toBe('state');
    const { written } = await autofilled(['City: ______________  ST: ________  ZIP: __________']);
    expect([...written.values()]).toEqual(['Austin', 'TX', '78701']);
  });

  it('writes the code in an "ST" box even for a state whose name would not fit', async () => {
    const fields = await detectLines(['ST: ________']);
    const plan = planAutofill({ fields, blocks: [], profile: { ...profile, state: 'Massachusetts' }, today, filled: new Set(), hasSignature: false, hasInitials: false });
    const fits = plan.filter((a) => a.type === 'text' && !overflows(a.text, a.field.rect.w));
    expect(fits.map((a) => (a.type === 'text' ? textsForField(a.field, a.text)[0].text : ''))).toEqual(['MA']);
  });

  it('reads "City, State, ZIP" and "City, State ZIP" as the whole line', async () => {
    expect(classifyBlank('City, State, ZIP:', '').kind).toBe('cityStateZip');
    expect(classifyBlank('City, State ZIP:', '').kind).toBe('cityStateZip');
    expect(classifyBlank('Address, City, State, Zip:', '').kind).toBe('address');
  });

  it('writes only the street on an "Address" line when city, state and ZIP have their own blanks', async () => {
    for (const gap of [24, 30, 36, 44]) {
      const below = await autofilled(['Address: ______________________________', 'City: ______________ State: ______ Zip: __________'], gap);
      expect([...below.written.values()], `${gap}pt apart`).toEqual(['1200 Lavaca Street', 'Austin', 'Texas', '78701']);
    }
    const beside = await autofilled(['Address: ______________________ City, State ZIP: ______________________']);
    expect([...beside.written.values()]).toEqual(['1200 Lavaca Street', 'Austin, Texas 78701']);
    const alone = await autofilled(['Address: ____________________________________________']);
    expect([...alone.written.values()]).toEqual(['1200 Lavaca Street, Austin, Texas 78701']);
  });

  it('shortens the state to its code when the address line is too short for the name', async () => {
    // The short line has another blank after it on its row, so it cannot be written past.
    const [short, , roomy] = await detectLines(['City, State ZIP: ______________ Phone: ______________', 'City, State ZIP: ________________________________']);
    expect(short.kind).toBe('cityStateZip');
    expect(textsForField(short, 'Austin, Texas 78701')[0].text).toBe('Austin, TX 78701');
    expect(textsForField(roomy, 'Austin, Texas 78701')[0].text).toBe('Austin, Texas 78701');
  });

  it('keeps a street abbreviation away from the state', () => {
    expect(classifyLabel('St. Address:')).not.toBe('state');
  });
});

describe('templates with two-underscore parts', () => {
  it('reads "__/__/____" as one date blank and fills it', async () => {
    const { fields, written } = await autofilled(['Date: __/__/____']);
    expect(fields).toHaveLength(1);
    expect(fields[0].slots).toHaveLength(3);
    expect([...written.values()]).toEqual(['12/19/2026']);
  });

  it('keeps every part of "___-__-____" and "$______.__" in one blank, so a typed answer lands in its parts', async () => {
    const [ssn, amount] = await detectLines(['SSN: ___-__-____', 'Amount: $______.__']);
    expect(textsForField(ssn, '123456789')[0].spans?.map((s) => s.text)).toEqual(['123', '45', '6789']);
    expect(textsForField(amount, '1250')[0].spans?.map((s) => s.text)).toEqual(['1250', '00']);
  });

  it('does not take a lone pair of underscores for a blank', async () => {
    expect(await detectLines(['Name: ____________ __ see above'])).toHaveLength(1);
  });
});

describe('a document filled before its blanks were numbered as they are now', () => {
  // Blank ids count blanks in reading order, so reading "___-__-____" as one blank instead of two
  // renumbers every blank after it. Saved answers still carry the old ids.
  it('ties each saved answer to the blank it sits in, so Auto-fill neither writes over it nor skips the blank its old id now names', async () => {
    const fields = await detectLines(['SSN: ___-__-____', 'Name: ______________________', 'Date: ________________', 'Signature: ______________________']);
    const [, name, date, sign] = fields;
    expect([name.id, date.id, sign.id]).toEqual(['p0-f1', 'p0-f2', 'p0-f3']);
    // As saved when the SSN template counted as two blanks: name p0-f2, date p0-f3, signature p0-f4.
    const ink = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', aspect: 3 };
    const saved: Item[] = [
      { ...textsForField(name, 'Jordan Ellison')[0], fieldId: 'p0-f2' },
      { ...inkForField(sign, ink, 'signature'), fieldId: 'p0-f4' },
    ];
    const { items } = relayout({ items: saved, formValues: {} }, fields);
    expect(items.map((it) => it.fieldId)).toEqual([name.id, sign.id]);
    const filled = new Set(items.flatMap((it) => (it.fieldId ? [it.fieldId] : [])));
    const plan = planAutofill({ fields, blocks: [], profile, today, filled, hasSignature: true, hasInitials: true });
    expect(plan.map((a) => a.field.id)).toEqual([date.id]);
  });
});

describe('the effective date', () => {
  it('is a date both parties settle: Auto-fill leaves it, and the check before export does not ask the signer for it', async () => {
    const lines = [
      'This Agreement is made on ____________ ("Effective Date") by and between the parties.',
      'This Agreement is effective as of ____________. (the "Effective Date").',
      'Name: ____________________',
      'Date: ____________________',
    ];
    const { fields, written } = await autofilled(lines, 40);
    const effective = fields.filter((f) => f.kind === 'date' && f.confidence !== 'auto');
    expect(effective).toHaveLength(2);
    for (const f of effective) expect(written.has(f)).toBe(false);
    const left = openBlanks({ fields, items: [], isOthers: () => false });
    expect(left.map((b) => b.label)).toEqual(['Name', 'Date']);
  });
});
