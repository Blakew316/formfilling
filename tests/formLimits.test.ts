/**
 * The PDF's own text fields often cap how many characters they take: a two-letter state, a
 * five-digit ZIP, ten phone digits. Auto-fill must write a value the field accepts, or nothing,
 * because a value over the cap is refused when the file is written and the field comes out empty.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { planFormFill } from '../src/engine/autofill';
import { exportPdf } from '../src/engine/exportPdf';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import { extractDocument } from '../src/pdf/extract';

const profile: Profile = {
  ...EMPTY_PROFILE,
  fullName: 'Alexandra Montgomery-Whitfield',
  phone: '(512) 555-0147',
  street: '1200 Lavaca Street',
  city: 'Austin',
  state: 'Texas',
  zip: '78701-1234',
  dateFormat: 'long',
};
const today = new Date(2026, 11, 19);

/** A form with capped text fields, each named the way form tools name them. */
async function cappedForm(): Promise<Uint8Array> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  const fields: [string, number, number][] = [
    ['State', 2, 40],
    ['Zip', 5, 60],
    ['Phone', 10, 120],
    ['Date', 10, 120],
    ['Full Name', 20, 200],
    ['City', 30, 200],
  ];
  fields.forEach(([name, max, w], i) => {
    const f = form.createTextField(name);
    f.setMaxLength(max);
    f.addToPage(page, { x: 72, y: 700 - i * 40, width: w, height: 18 });
  });
  return doc.save();
}

async function open(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return extractDocument(pdfjs as never, doc as never, bytes);
}

describe('form fields with a character limit', () => {
  it('fills each one with a value it takes, and leaves a name that would be cut short to the person', async () => {
    const bytes = await cappedForm();
    const ex = await open(bytes);
    const values = planFormFill(ex.widgets, {}, profile, today);
    expect(values).toEqual({ State: 'TX', Zip: '78701', Phone: '5125550147', Date: '12/19/2026', City: 'Austin' });
  });

  it('keeps every planned value in the written file', async () => {
    const bytes = await cappedForm();
    const ex = await open(bytes);
    const formValues = planFormFill(ex.widgets, {}, profile, today);
    const out = await exportPdf({ bytes, pages: ex.pages, items: [], formValues, baselineRatio: 0.9, widgets: ex.widgets });
    // The form is flattened on export: each value is printed on the page.
    const printed = (await open(out)).texts[0].items.map((it) => it.str.trim());
    for (const [name, value] of Object.entries(formValues)) expect(printed, name).toContain(value);
  });
});

describe('comb fields and phones with a country code', () => {
  it('shapes values for one character per box, and leaves out a name that would be cut short', async () => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const form = doc.getForm();
    const add = (name: string, max: number, comb: boolean, y: number) => {
      const f = form.createTextField(name);
      f.setMaxLength(max);
      if (comb) f.enableCombing();
      f.addToPage(page, { x: 72, y, width: max * 14, height: 18 });
    };
    add('Date', 6, true, 700);
    add('Zip', 9, true, 660);
    add('Full Name', 12, true, 620);
    add('Phone', 10, false, 580);
    const bytes = await doc.save();
    const ex = await open(bytes);
    const values = planFormFill(ex.widgets, {}, { ...profile, phone: '+1 (512) 555-0147' }, today);
    expect(values).toEqual({ Date: '121926', Zip: '787011234', Phone: '5125550147' });
  });
});

describe('Fill again on a form with capped fields', () => {
  it('keeps the signer’s details written in their short form', async () => {
    const { carryOver } = await import('../src/engine/reuse');
    const ex = await open(await cappedForm());
    const formValues = planFormFill(ex.widgets, {}, profile, today);
    const again = carryOver({ items: [], formValues }, [], [], ex.widgets, profile);
    expect(again.formValues).toEqual({ State: 'TX', Zip: '78701', Phone: '5125550147', City: 'Austin' });
  });
});

describe('writing a value longer than its field allows', () => {
  it('writes the short form when there is one, and the whole value when there is not', async () => {
    const bytes = await cappedForm();
    const ex = await open(bytes);
    // Values from a batch row or an older copy, written before they were shortened.
    const formValues = { State: 'Texas', Date: 'December 19, 2026', 'Full Name': 'Alexandra Montgomery-Whitfield' };
    const out = await exportPdf({ bytes, pages: ex.pages, items: [], formValues, baselineRatio: 0.9, widgets: ex.widgets });
    const printed = (await open(out)).texts[0].items.map((it) => it.str.trim()).join(' | ');
    expect(printed).toContain('TX');
    expect(printed).toContain('Alexandra Montgomery-Whitfield');
    // A date written out in words has no shorter form the field can read back; it is printed whole too.
    expect(printed).toContain('December 19, 2026');
  });

  it('prints the whole value even without the widget layout', async () => {
    const bytes = await cappedForm();
    const ex = await open(bytes);
    const out = await exportPdf({ bytes, pages: ex.pages, items: [], formValues: { 'Full Name': 'Alexandra Montgomery-Whitfield' }, baselineRatio: 0.9 });
    const printed = (await open(out)).texts[0].items.map((it) => it.str.trim()).join(' | ');
    expect(printed).toContain('Alexandra Montgomery-Whitfield');
  });
});
