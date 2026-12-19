/**
 * A document that already carries answers: a copy this app exported and the person opens again,
 * or one the other side filled in first. Blanks that already hold writing or ink are not blanks.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { isOthersFor, planAutofill } from '../src/engine/autofill';
import { openBlanks } from '../src/engine/blanks';
import { initialsTargets } from '../src/engine/clearSpot';
import { detectFields } from '../src/engine/detect';
import { exportPdf } from '../src/engine/exportPdf';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, Item } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { buildSampleContract } from '../src/sample/sampleContract';
import { inkForField, textsForField } from '../src/ui/fill';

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
  fullName: 'Avery Stone',
  company: 'Lakeside Trading LLC',
  title: 'Managing Member',
  email: 'avery@example.com',
  street: '12 Harbor Road',
  city: 'Austin',
  state: 'TX',
  zip: '78701',
};
const today = new Date(2026, 10, 25);
/** A 1×1 PNG standing in for drawn ink. */
const INK = { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', aspect: 3 };

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return extractDocument(pdfjs as never, doc as never, bytes);
}

const samePlace = (a: Field, b: Field) => a.page === b.page && Math.abs(a.rect.x - b.rect.x) < 3 && Math.abs(a.baseline - b.baseline) < 3;

/** Auto-fills a document the way the editor does and returns the exported copy plus the blanks it filled. */
async function fillAndExport(source: Uint8Array) {
  const ex = await read(source);
  const { fields, blocks } = detectFields(ex.texts);
  const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: false });
  const items: Item[] = plan.flatMap((a): Item[] => (a.type === 'text' ? textsForField(a.field, a.text) : [inkForField(a.field, INK, a.role)]));
  const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 });
  return { fields, filled: plan.map((a) => a.field), out };
}

describe('a filled copy opened again', () => {
  it('keeps the blanks it already filled, marked filled, so Auto-fill cannot write over them', async () => {
    const { fields, filled, out } = await fillAndExport(await buildSampleContract());
    expect(filled.some((f) => f.kind === 'signature')).toBe(true);
    const again = detectFields((await read(out)).texts);
    // Every printed line written on is still found, so the count does not drop, and says it is filled.
    // (A caption with typed text after it, like the running "Company:" header, reads as printed text, as it always has.)
    const twin = (f: Field) => again.fields.find((g) => samePlace(f, g));
    const lines = filled.filter((f) => f.source !== 'label');
    expect(lines.length).toBeGreaterThan(5);
    for (const f of lines) expect(twin(f)?.filled, `${f.kind} p${f.page + 1}`).toBe(true);
    expect(again.fields).toHaveLength(fields.length - (filled.length - lines.length));
    // The blanks nobody filled are still offered as empty.
    const open = fields.filter((f) => !filled.includes(f));
    for (const f of open) expect(twin(f)?.filled, `${f.kind} p${f.page + 1}`).toBeUndefined();
    // Auto-fill on the copy has nothing left to do for this profile, and the check lists only the open ones.
    const plan = planAutofill({ fields: again.fields, blocks: again.blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: false });
    expect(plan.map((a) => `${a.field.kind} p${a.field.page + 1}`)).toEqual([]);
    const left = openBlanks({ fields: again.fields, items: [], isOthers: isOthersFor(again.blocks, profile) });
    expect(left.every((b) => !again.fields.find((g) => g.id === b.id)!.filled)).toBe(true);
  });
});

/** Two signature blocks with nothing printed in either; the left one already carries the other side's signature. */
async function buildCountersigned(): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const line = (text: string, x: number, top: number) => page.drawText(text, { x, y: 792 - top, size: 11, font });
  line('IN WITNESS WHEREOF, the parties have signed this Agreement.', 72, 110);
  for (const x of [72, 324]) {
    line('By: _____________________', x, 190);
    line('Name: ___________________', x, 220);
    line('Title: ____________________', x, 250);
    line('Date: ___________________', x, 280);
  }
  const png = await doc.embedPng(INK.src);
  // The other side's signature, resting on the left "By:" line the way a pen signature crosses it.
  page.drawImage(png, { x: 100, y: 792 - 190 - 6, width: 110, height: 30 });
  return doc.save();
}

describe('a document the other side signed first', () => {
  it('reads their signed block as theirs and fills only the signer’s own block', async () => {
    const ex = await read(await buildCountersigned());
    const { fields, blocks } = detectFields(ex.texts);
    // Their signature line is still found but marked as written on; their name, title and date lines are empty.
    expect(fields.filter((f) => f.rect.x < 300).map((f) => `${f.kind}${f.filled ? ' filled' : ''}`)).toEqual(['signature filled', 'fullName', 'title', 'date']);
    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: false });
    expect(plan.every((a) => a.field.rect.x > 300)).toBe(true);
    expect(plan.map((a) => a.field.kind).sort()).toEqual(['date', 'fullName', 'signature', 'title']);
  });
});

describe('a form row already filled in for someone else', () => {
  /** A ruled applicant table: names typed into the first row, the rest of the form empty. */
  async function applicantTable(): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([612, 792]);
    const rows = [
      [['LAST NAME', 40], ['FIRST NAME', 200], ['M.I.', 360], ['EMAIL', 420]],
      [['STREET ADDRESS', 40], ['CITY', 300], ['STATE', 420], ['ZIP', 500]],
    ] as const;
    rows.forEach((row, r) => {
      const top = 700 - r * 30;
      page.drawLine({ start: { x: 38, y: top }, end: { x: 572, y: top }, thickness: 0.6 });
      page.drawLine({ start: { x: 38, y: top - 30 }, end: { x: 572, y: top - 30 }, thickness: 0.6 });
      for (const [caption, x] of row) {
        page.drawLine({ start: { x: x - 2, y: top }, end: { x: x - 2, y: top - 30 }, thickness: 0.6 });
        page.drawText(caption, { x, y: top - 9, size: 7, font: bold });
      }
      page.drawLine({ start: { x: 572, y: top }, end: { x: 572, y: top - 30 }, thickness: 0.6 });
    });
    page.drawText('Morgan', { x: 40, y: 675, size: 10, font });
    page.drawText('Riley', { x: 200, y: 675, size: 10, font });
    return doc.save();
  }

  it('leaves that row’s empty cells for the person instead of filling in their own details', async () => {
    const { fields, blocks } = detectFields((await read(await applicantTable())).texts);
    const mi = fields.find((f) => f.kind === 'middleInitial')!;
    expect(mi.confidence).not.toBe('auto');
    const plan = planAutofill({ fields, blocks, profile: { ...profile, fullName: 'Avery J Stone' }, today, filled: new Set(), hasSignature: true, hasInitials: false });
    expect(plan.map((a) => a.field.kind).sort()).toEqual(['city', 'state', 'street', 'zip']);
  });
});

describe('initials asked for on a page someone else already signed', () => {
  async function consentPage(signed: boolean): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const line = (text: string, x: number, top: number) => page.drawText(text, { x, y: 792 - top, size: 11, font });
    line('I authorize the landlord to obtain a consumer report about me.', 72, 110);
    line('Signature: _____________________', 72, 190);
    line('Date: ___________________', 72, 220);
    line('If you would like a free copy of the report, please initial here: ______', 72, 300);
    if (signed) page.drawImage(await doc.embedPng(INK.src), { x: 140, y: 792 - 190 - 6, width: 110, height: 30 });
    return doc.save();
  }

  it('are left for that person', async () => {
    const { fields, blocks } = detectFields((await read(await consentPage(true))).texts);
    expect(fields.find((f) => f.kind === 'initials')?.confidence).not.toBe('auto');
    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
    expect(plan.map((a) => a.field.kind)).toEqual([]);
  });

  it('are the signer’s on a page nobody signed yet', async () => {
    const { fields, blocks } = detectFields((await read(await consentPage(false))).texts);
    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
    expect(plan.map((a) => a.field.kind).sort()).toEqual(['date', 'initials', 'signature']);
  });
});

describe('blanks someone already wrote on', () => {
  /** A consent page signed, printed and dated by hand before it reached the signer, initials included. */
  async function writtenPage(): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const line = (text: string, x: number, top: number) => page.drawText(text, { x, y: 792 - top, size: 11, font });
    line('I authorize the landlord to obtain a consumer report about me.', 72, 110);
    line('Signature: _____________________', 72, 190);
    line('Name Printed: __________________', 72, 220);
    line('Date: ___________________', 72, 250);
    line('Initials: ________', 72, 280);
    page.drawImage(await doc.embedPng(INK.src), { x: 140, y: 792 - 190 - 6, width: 110, height: 30 });
    page.drawText('Morgan Riley', { x: 160, y: 792 - 220 + 1, size: 10, font });
    page.drawText('12/18/2026', { x: 110, y: 792 - 250 + 1, size: 10, font });
    page.drawImage(await doc.embedPng(INK.src), { x: 120, y: 792 - 280 - 4, width: 30, height: 14 });
    return doc.save();
  }

  it('are still counted, but nothing writes into them and the check does not list them', async () => {
    const { fields, blocks } = detectFields((await read(await writtenPage())).texts);
    expect(fields.map((f) => `${f.kind}${f.filled ? ' filled' : ''}`)).toEqual(['signature filled', 'fullName filled', 'date filled', 'initials filled']);
    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
    expect(plan).toEqual([]);
    expect(openBlanks({ fields, items: [], isOthers: () => false })).toEqual([]);
    expect(initialsTargets(1, fields, [], () => false)[0].fields).toEqual([]);
    // A person can still type into one, to correct an earlier answer.
    const name = fields.find((f) => f.kind === 'fullName')!;
    expect(textsForField(name, 'Morgan A. Riley')[0]).toMatchObject({ text: 'Morgan A. Riley', fieldId: name.id });
  });
});
