/**
 * End-to-end checks of the engine against a generated contract: detect the blanks,
 * decide whose they are, write values into the PDF, then read the result back with
 * the viewer library to confirm the ink landed where the blank was.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ownerOf, planAutofill, planFormFill, spreadTo } from '../src/engine/autofill';
import { classifyBlank, classifyLabel, inSection, thingNamed } from '../src/engine/classify';
import { detectFields } from '../src/engine/detect';
import { exportPdf } from '../src/engine/exportPdf';
import { EMPTY_PROFILE, formatDate, initialsOf, valueFor, type Profile } from '../src/engine/profile';
import { fitCells } from '../src/engine/template';
import type { Field, Item, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { hasSignatureSeal } from '../src/pdf/seal';
import { buildSampleContract } from '../src/sample/sampleContract';
import { relaidText, textsForField } from '../src/ui/fill';
import { relayout } from '../src/ui/relayout';
import { buildTemplateForm, type Span } from './fixtures/templateForm';

// Placement measures text with the browser canvas; here it measures with the export font's own metrics.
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

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return extractDocument(pdfjs as never, doc as never, bytes);
}

describe('classifyBlank', () => {
  it.each([
    ['By:', '', 'signature'],
    ['Print Name:', '', 'fullName'],
    ['Reseller Name:', '', 'company'],
    ['ISO Name:', '', 'company'],
    ['ISV Legal Name:', '', 'company'],
    ['Partner:', '', 'company'],
    ['Title:', '', 'title'],
    ['executed by', ', its', 'fullName'],
    ['executed by ____, its', 'who represents', 'title'],
    ['and between', '(“RESELLER”), located at', 'company'],
    ['(“RESELLER”), located at', ',', 'address'],
    ['Attn:', '', 'fullName'],
    ['shall be construed as follows:', '', 'unknown'],
  ])('%s … %s is %s', (before, after, kind) => {
    expect(classifyBlank(before, after).kind).toBe(kind);
  });

  it('only suggests an effective date, never fills it unasked', () => {
    expect(classifyBlank('is effective as of', '. (the “Effective Date”)')).toMatchObject({ kind: 'date', confidence: 'suggest' });
    expect(classifyBlank('is made on', '(“Effective Date”)')).toMatchObject({ kind: 'date', confidence: 'suggest' });
  });
});

describe('profile values', () => {
  it('joins the address parts and skips missing ones', () => {
    expect(valueFor('address', profile, today)).toBe('12 Harbor Road, Austin, TX 78701');
    expect(valueFor('cityStateZip', { ...profile, state: '' }, today)).toBe('Austin 78701');
  });
  it('formats dates and initials', () => {
    expect(formatDate(today, 'long')).toBe('November 25, 2026');
    expect(formatDate(today, 'us')).toBe('11/25/2026');
    expect(initialsOf('mary-jane o’neil')).toBe('MJO');
  });
});

describe('sample contract', () => {
  it('finds every blank and names it', async () => {
    const ex = await read(await buildSampleContract());
    const { fields, blocks } = detectFields(ex.texts);
    const page1 = fields.filter((f) => f.page === 0).map((f) => f.kind);
    expect(page1).toEqual(['company', 'date', 'company', 'address', 'fullName', 'title']);
    const page2 = fields.filter((f) => f.page === 1).map((f) => f.kind).sort();
    expect(page2).toEqual(['company', 'company', 'date', 'date', 'fullName', 'signature', 'signature', 'title']);
    expect(blocks).toHaveLength(2);
    expect(fields.filter((f) => f.repeatKey)).toHaveLength(2);
  });

  it('auto-fills the signer’s side and leaves the pre-printed party alone', async () => {
    const ex = await read(await buildSampleContract());
    const { fields, blocks } = detectFields(ex.texts);
    const theirs = fields.filter((f) => ownerOf(f, blocks, profile) === 'other');
    expect(theirs.map((f) => f.kind).sort()).toEqual(['date', 'signature']);
    expect(theirs.every((f) => f.rect.x < 300)).toBe(true);

    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: false });
    expect(plan.some((a) => theirs.includes(a.field))).toBe(false);
    expect(plan.filter((a) => a.type === 'image')).toHaveLength(1);
    expect(plan.find((a) => a.field.kind === 'date' && a.field.page === 0)).toBeUndefined();
    const texts = plan.flatMap((a) => (a.type === 'text' ? [a.text] : []));
    expect(texts).toContain('Lakeside Trading LLC');
    expect(texts).toContain('12 Harbor Road, Austin, TX 78701');
    expect(texts).toContain('November 25, 2026');
  });

  it('treats a block as the signer’s when the printed name is theirs', async () => {
    const ex = await read(await buildSampleContract());
    const { fields, blocks } = detectFields(ex.texts);
    const dana = { ...profile, fullName: 'Dana Whitfield' };
    const left = fields.find((f) => f.kind === 'signature' && f.rect.x < 300)!;
    expect(ownerOf(left, blocks, dana)).toBe('me');
  });

  it.each([0, 90, 180, 270] as const)('writes upright text at the chosen spot on a page rotated %i°', async (rotate) => {
    const source = await buildSampleContract({ rotate });
    const ex = await read(source);
    const baselineRatio = 0.9;
    const items: Item[] = [
      { id: 't', type: 'text', page: 1, x: 120, y: 300 - 11 * baselineRatio, fontSize: 11, text: 'Managing Member' },
      { id: 'c', type: 'check', page: 0, x: 100, y: 400, size: 12 },
    ];
    const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio });
    const written = (await read(out)).texts[1].items.find((it) => it.str === 'Managing Member')!;
    expect(written.x).toBeCloseTo(120, 0);
    expect(written.y).toBeCloseTo(300, 0);
  });

  it('puts text on the detected blank', async () => {
    const source = await buildSampleContract();
    const ex = await read(source);
    const target = detectFields(ex.texts).fields.find((f) => f.page === 1 && f.kind === 'title')!;
    expect(target.rect.x).toBeGreaterThan(350);
    expect(target.rect.x).toBeLessThan(362);
    expect(target.baseline).toBeCloseTo(250, 0);
  });

  it('substitutes characters the built-in font lacks instead of failing', async () => {
    const source = await buildSampleContract();
    const ex = await read(source);
    const items: Item[] = [{ id: 't', type: 'text', page: 0, x: 80, y: 500, fontSize: 11, text: 'Zoë 山田' }];
    const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 });
    expect((await read(out)).texts[0].items.some((it) => it.str.startsWith('Zoë ??'))).toBe(true);
  });
});

describe('form fields', () => {
  it('fills, flattens and reports widgets', async () => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 300]);
    const form = doc.getForm();
    form.createTextField('Full Name').addToPage(page, { x: 50, y: 200, width: 200, height: 20 });
    form.createCheckBox('agree').addToPage(page, { x: 50, y: 150, width: 14, height: 14 });
    const source = await doc.save();

    const ex = await read(source);
    expect(ex.widgets.map((w) => [w.type, w.kind])).toEqual([['text', 'fullName'], ['checkbox', 'unknown']]);
    expect(Math.abs(ex.widgets[0].rect.x - 50)).toBeLessThanOrEqual(1);
    expect(Math.abs(ex.widgets[0].rect.y - 80)).toBeLessThanOrEqual(1);

    const out = await exportPdf({
      bytes: source,
      pages: ex.pages,
      items: [],
      formValues: { 'Full Name': 'Avery Stone', agree: 'true' },
      baselineRatio: 0.9,
    });
    const after = await read(out);
    expect(after.widgets).toHaveLength(0);
    expect(after.texts[0].items.map((it) => it.str).join(' ')).toContain('Avery Stone');
    expect(hasSignatureSeal(out)).toBe(false);
  });
});

/** Builds a small grid-style application: captioned cells, a second-person section, Yes/No boxes and a signature line. */
async function buildGridForm(): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  const H = 792;
  const text = (t: string, x: number, top: number, size = 7, f = font) => page.drawText(t, { x, y: H - top, size, font: f });
  const hline = (x1: number, x2: number, top: number) => page.drawRectangle({ x: x1, y: H - top - 0.25, width: x2 - x1, height: 0.5, color: rgb(0, 0, 0) });
  const vline = (x: number, top: number, bottom: number) => page.drawRectangle({ x: x - 0.25, y: H - bottom, width: 0.5, height: bottom - top, color: rgb(0, 0, 0) });
  const row = (top: number, captions: [string, number][], ruled: number[]) => {
    hline(36, 540, top);
    hline(36, 540, top + 22);
    for (const x of [36, ...ruled, 540]) vline(x, top, top + 22);
    for (const [c, x] of captions) text(c, x + 5, top + 8);
  };
  text('APPLICANT INFORMATION', 41, 70, 11, bold);
  row(76, [['LAST NAME', 36], ['FIRST NAME', 136], ['M.I.', 236], ['EMAIL', 336]], [336]);
  row(98, [['BIRTH DATE', 36], ['HOME PHONE', 136], ['STREET ADDRESS', 236]], [136, 236]);
  text('PREVIOUS ADDRESS', 41, 140, 11, bold);
  row(146, [['STREET ADDRESS', 36], ['LANDLORD NAME', 336]], [336]);
  text('Been evicted?', 41, 190);
  page.drawRectangle({ x: 41, y: H - 205, width: 5.3, height: 5.3, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
  text('Yes', 48.2, 205);
  page.drawRectangle({ x: 62, y: H - 205, width: 5.3, height: 5.3, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
  text('No', 69.2, 205);
  hline(41, 270, 300);
  text('(Signed/Applicant)', 41, 310);
  text('Date', 255, 310);
  return doc.save();
}

describe('grid forms', () => {
  it('finds captioned cells, checkboxes and the signature line', async () => {
    const ex = await read(await buildGridForm());
    const { fields } = detectFields(ex.texts);
    const by = (label: string) => fields.filter((f) => f.label === label);
    expect(by('Last name')[0]).toMatchObject({ kind: 'lastName', confidence: 'auto', source: 'cell' });
    expect(by('First name')[0]).toMatchObject({ kind: 'firstName', confidence: 'auto' });
    expect(by('M.I.')[0]).toMatchObject({ kind: 'middleInitial' });
    expect(by('Email')[0]).toMatchObject({ kind: 'email', confidence: 'auto' });
    expect(by('Phone')[0]).toMatchObject({ kind: 'phone', confidence: 'auto' });
    // Cells end where the next caption starts even with no ruled divider between them.
    const last = by('Last name')[0];
    expect(last.rect.x + last.rect.w).toBeLessThan(by('First name')[0].rect.x);
    expect(fields.filter((f) => f.kind === 'check').map((f) => f.label)).toEqual(['Yes', 'No']);
    expect(fields.find((f) => f.source === 'line' && f.kind === 'signature')).toBeTruthy();
    expect(fields.find((f) => f.source === 'line' && f.kind === 'date')).toBeTruthy();
  });

  it('never auto-fills other people or non-signer dates', async () => {
    const ex = await read(await buildGridForm());
    const { fields } = detectFields(ex.texts);
    const auto = (label: string) => fields.filter((f) => f.label === label).map((f) => f.confidence);
    // A birth date keeps its kind for the date keyboard, but nothing saved answers it.
    expect(fields.find((f) => f.label === 'Birth Date')).toMatchObject({ kind: 'date', confidence: 'none' });
    expect(fields.find((f) => f.label === 'Landlord Name')).toMatchObject({ confidence: 'none' });
    // Street address appears twice: the applicant's auto-fills, the previous address does not.
    const streets = fields.filter((f) => /street/i.test(f.label)).sort((a, b) => a.rect.y - b.rect.y);
    expect(streets.map((f) => f.confidence)).toEqual(['auto', 'none']);
    expect(auto('Signature')).toEqual(['auto']);
  });

  it('splits a full name into its parts', () => {
    expect(valueFor('firstName', { ...profile, fullName: 'Avery J Stone' }, today)).toBe('Avery');
    expect(valueFor('lastName', { ...profile, fullName: 'Avery J Stone' }, today)).toBe('Stone');
    expect(valueFor('middleInitial', { ...profile, fullName: 'Avery J Stone' }, today)).toBe('J');
    expect(valueFor('middleInitial', profile, today)).toBe('');
  });
});

describe('printed templates', async () => {
  const form = await buildTemplateForm();
  const ex = await read(form.bytes);
  const { fields } = detectFields(ex.texts);
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const helvetica = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const width = (t: string, size: number) => [...t].reduce((w, ch) => w + helvetica.widthOfTextAtSize(ch, size), 0);
  const near = (x: number, y: number) => fields.find((f) => Math.abs(f.rect.x - x) < 3 && Math.abs(f.baseline - y) < 4)!;
  const cell = (label: string) => fields.find((f) => f.source === 'cell' && f.label === label)!;
  const comb = (label: string) => fields.find((f) => f.slots?.[0]?.boxes && f.label === label)!;
  /** Where each span of a placed answer sits: text and horizontal centre. */
  const centres = (item: TextItem) => item.spans!.map((s) => ({ text: s.text, mid: item.x + s.dx + width(s.text, s.fontSize ?? item.fontSize) / 2 }));
  const mid = (a: Span) => (a.x0 + a.x1) / 2;
  const between = (a: Span, b: Span) => (a.x1 + b.x0) / 2;
  const place = (f: Field, value: string) => textsForField(f, value)[0];

  it('reads separators printed in grid cells as slots', () => {
    expect(cell('Phone')).toMatchObject({ marks: '()', kind: 'phone' });
    expect(cell('Phone').slots!.map((s) => !!s.open)).toEqual([false, true]);
    expect(cell('Birth Date')).toMatchObject({ marks: '//' });
    expect(cell('Birth Date').slots).toHaveLength(3);
    expect(cell('SSN')).toMatchObject({ marks: '--' });
    expect(cell('Monthly Rent')).toMatchObject({ marks: '.', prefix: '$' });
  });

  it('finds comb boxes drawn as boxes, ticks on a line, and one box split by dividers', () => {
    const sizes = (f: Field) => f.slots!.map((s) => s.boxes!.length);
    expect(sizes(comb('Social Security Number'))).toEqual([3, 2, 4]);
    expect(comb('Social Security Number')).toMatchObject({ source: 'comb', marks: '--' });
    expect(sizes(near(160, 210))).toEqual([5]);
    expect(near(160, 210)).toMatchObject({ kind: 'zip', confidence: 'auto' });
    // The "/" printed in two of the date's boxes splits it; those boxes take nothing.
    expect(sizes(comb('Date'))).toEqual([2, 2, 4]);
    expect(comb('Date')).toMatchObject({ kind: 'date', marks: '//' });
    expect(sizes(comb('Account Number'))).toEqual([8]);
    expect(sizes(comb('Policy Number'))).toEqual([6]);
    // A comb inside a captioned cell or after "Zip:" becomes that blank's template.
    expect(sizes(cell('Routing Number'))).toEqual([9]);
    expect(fields.find((f) => f.source === 'label' && f.kind === 'zip')!.slots![0].boxes).toHaveLength(5);
    // Comb boxes are never mistaken for checkboxes.
    expect(fields.filter((f) => f.kind === 'check')).toHaveLength(0);
  });

  it('reads underscore templates as one blank', () => {
    const phone = fields.find((f) => f.source === 'underscore' && f.kind === 'phone')!;
    expect(phone).toMatchObject({ marks: '()-' });
    expect(phone.slots).toHaveLength(3);
    expect(fields.find((f) => f.source === 'underscore' && f.marks === '//')!.slots).toHaveLength(3);
    const spaced = fields.find((f) => f.source === 'underscore' && f.marks === '--')!;
    expect(spaced.slots!.map((s) => s.boxes!.length)).toEqual([3, 2, 4]);
  });

  it('puts the area code centred inside printed brackets and the rest after them, as before', () => {
    const f = cell('Phone');
    const item = place(f, '(512) 555-0100');
    const [area, rest] = centres(item);
    expect(area.text).toBe('512');
    expect(area.mid).toBeCloseTo(between(form.marks.phone[0], form.marks.phone[1]), 1);
    // Same spot the previous area-code layout used: 6.5pt past the bracketed space.
    const [inside] = f.slots!;
    expect(item.x + item.spans![1].dx).toBeCloseTo(inside.x + inside.w + 6.5, 0);
    expect(rest.text).toBe('555-0100');
  });

  it('lays a date into "/   /" and digits into "-   -"', () => {
    const date = place(cell('Birth Date'), 'December 8, 2026');
    expect(date.text).toBe('12/08/2026');
    const [mm, dd, yyyy] = centres(date);
    const [s1, s2] = form.marks.birth;
    expect(mm.text).toBe('12');
    expect(mm.mid).toBeCloseTo((cell('Birth Date').slots![0].x * 2 + cell('Birth Date').slots![0].w) / 2, 1);
    expect(dd.text).toBe('08');
    expect(dd.mid).toBeCloseTo(between(s1, s2), 1);
    expect(yyyy.text).toBe('2026');
    expect(date.x + date.spans![2].dx).toBeGreaterThan(s2.x1);
    const ssn = centres(place(cell('SSN'), '123456789'));
    expect(ssn.map((s) => s.text)).toEqual(['123', '45', '6789']);
    expect(ssn[1].mid).toBeCloseTo(between(form.marks.ssn[0], form.marks.ssn[1]), 1);
    expect(place(cell('Monthly Rent'), '$2,200').spans!.map((s) => s.text)).toEqual(['2,200', '00']);
  });

  it('centres one character in each comb box', () => {
    const check = (f: Field, value: string, boxes: Span[], expected: string) => {
      const placed = centres(place(f, value));
      expect(placed.map((p) => p.text).join('')).toBe(expected);
      placed.forEach((p, i) => expect(p.mid).toBeCloseTo(mid(boxes[i]), 2));
    };
    check(comb('Social Security Number'), '123-45-6789', form.boxes.ssn, '123456789');
    check(near(160, 210), '78701', form.boxes.zip, '78701');
    check(comb('Date'), '2026-12-08', form.boxes.date, '12082026');
    check(comb('Account Number'), '00123456', form.boxes.account, '00123456');
    check(comb('Policy Number'), 'AB 123', form.boxes.policy.filter((_, i) => i !== 2), 'AB123');
    check(cell('Routing Number'), '021000021', form.boxes.routing, '021000021');
    check(fields.find((f) => f.source === 'label' && f.kind === 'zip')!, '78701', form.boxes.zipLabel, '78701');
  });

  it('lays answers into underscore templates', () => {
    const phone = centres(place(fields.find((f) => f.source === 'underscore' && f.kind === 'phone')!, '512.555.0100'));
    expect(phone.map((p) => p.text)).toEqual(['512', '555', '0100']);
    phone.forEach((p, i) => expect(p.mid).toBeCloseTo(mid(form.runs.phone[i]), 1));
    const ssn = centres(place(fields.find((f) => f.source === 'underscore' && f.marks === '--')!, '123-45-6789'));
    ssn.forEach((p, i) => expect(p.mid).toBeCloseTo(mid(form.runs.ssn[i]), 2));
  });

  it('writes a value without the template’s shape as plain text after the template', () => {
    const f = cell('Phone');
    const item = place(f, 'Ask for Pat');
    expect(item.spans).toBeUndefined();
    expect(item.x).toBeCloseTo(f.slots![1].x, 5);
    expect(place(comb('Social Security Number'), '1234').spans).toBeUndefined();
  });

  it('re-lays an edited answer into its template, and only rewords one moved by hand', () => {
    const f = comb('Social Security Number');
    const typed: TextItem = { ...place(f, ''), text: '123456789' };
    const [next] = relaidText(f, typed)!;
    expect(next.id).toBe(typed.id);
    expect(next.spans).toHaveLength(9);
    const moved = { ...next, x: next.x + 200, text: '987654321' };
    expect(relaidText(f, moved)![0]).toMatchObject({ x: moved.x, text: '987654321', spans: undefined });
  });

  it('merges a phone saved as two pieces into one answer when the document is reopened', () => {
    const f = cell('Phone');
    const [inside, after] = f.slots!;
    const base = f.baseline - 1 - 9 * 0.9;
    const saved = [
      { id: 'a', type: 'text', page: 0, x: inside.x + 1, y: base, fontSize: 9, text: '512' },
      { id: 'b', type: 'text', page: 0, x: after.x, y: base, fontSize: 9, text: '555-0100', fieldId: f.id },
    ] as Item[];
    const { items } = relayout({ items: saved, formValues: {} }, fields);
    expect(items).toHaveLength(1);
    expect((items[0] as TextItem).spans!.map((s) => s.text)).toEqual(['512', '555-0100']);
  });

  it('keeps a phone answer as one item, so removing or re-filling it leaves no stray area code', () => {
    const f = cell('Phone');
    const placed = textsForField(f, '512-555-0100');
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ fieldId: f.id, text: '512-555-0100' });
    expect(placed[0].spans!.map((s) => s.text)).toEqual(['512', '555-0100']);
    // Removing the answer removes every part of it; filling again gives one item with the new parts.
    const removed = placed.filter((it) => it.fieldId !== f.id);
    expect(removed).toHaveLength(0);
    const again = [...removed, ...textsForField(f, '(737) 555-0142')];
    expect(again).toHaveLength(1);
    expect(again[0].spans!.map((s) => s.text)).toEqual(['737', '555-0142']);
    // Reopening re-lays it in place: still one item, same parts.
    const { items } = relayout({ items: again, formValues: {} }, fields);
    expect(items).toHaveLength(1);
    expect((items[0] as TextItem).spans!.map((s) => s.text)).toEqual(['737', '555-0142']);
  });

  it('on reopening, drops an old stray area code beside a full number and leaves a lone one where it is', () => {
    const f = cell('Phone');
    const [inside] = f.slots!;
    const base = f.baseline - 1 - 9 * 0.9;
    const stray = { id: 'old', type: 'text', page: 0, x: inside.x + 1, y: base, fontSize: 9, text: '512' } as TextItem;
    const refilled = { ...textsForField(f, '(737) 555-0142')[0], id: 'new' };
    const { items } = relayout({ items: [stray, refilled], formValues: {} }, fields);
    expect(items.map((it) => (it as TextItem).text)).toEqual(['(737) 555-0142']);
    expect((items[0] as TextItem).spans!.map((s) => s.text)).toEqual(['737', '555-0142']);
    // With no number left in the blank, the stray piece is not adopted, moved or merged.
    const alone = relayout({ items: [stray], formValues: {} }, fields);
    expect(alone.items).toEqual([stray]);
  });

  it('writes each piece where it was placed in the saved PDF', async () => {
    const items = [
      place(comb('Social Security Number'), '123-45-6789'),
      place(cell('Phone'), '512-555-0100'),
      place(comb('Date'), '12/08/2026'),
    ];
    const out = await exportPdf({ bytes: form.bytes, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 });
    const written = (await read(out)).texts[0].items;
    // The viewer joins neighbouring glyphs into runs such as "1 2 3"; digits in a run share one pitch.
    const digits = (top: number, bottom: number) =>
      written
        .filter((w) => w.y > top && w.y < bottom && /^[\d ]+$/.test(w.str) && /\d/.test(w.str))
        .flatMap((w) => {
          const chars = w.str.replace(/ /g, '');
          const d = width('0', w.fontSize);
          const pitch = chars.length > 1 ? (w.width - d) / (chars.length - 1) : 0;
          return [...chars].map((ch, i) => ({ ch, mid: w.x + d / 2 + i * pitch }));
        })
        .sort((a, b) => a.mid - b.mid);
    const ssn = digits(170, 186);
    expect(ssn.map((d) => d.ch).join('')).toBe('123456789');
    form.boxes.ssn.forEach((b, i) => expect(Math.abs(ssn[i].mid - mid(b))).toBeLessThan(0.05));
    const date = digits(228, 246);
    expect(date.map((d) => d.ch).join('')).toBe('12082026');
    form.boxes.date.forEach((b, i) => expect(Math.abs(date[i].mid - mid(b))).toBeLessThan(0.05));
    const brackets = between(form.marks.phone[0], form.marks.phone[1]);
    const area = written.find((w) => w.str === '512' && w.y > 107 && w.y < 120)!;
    expect(Math.abs(area.x + area.width / 2 - brackets)).toBeLessThan(0.05);
    expect(written.find((w) => w.str === '555-0100')).toBeTruthy();
  });

  it('fills an interactive comb field one character per cell', async () => {
    const widget = ex.widgets.find((w) => w.name === form.combField.name)!;
    expect(widget).toMatchObject({ comb: true, maxLength: 9 });
    const out = await exportPdf({ bytes: form.bytes, pages: ex.pages, items: [], formValues: { taxId: '12-3456789' }, baselineRatio: 0.9 });
    // The dash would not fit nine cells, so it is dropped; each digit sits in its own cell.
    const run = (await read(out)).texts[0].items.find((w) => w.y > 430 && w.y < 452 && /\d/.test(w.str))!;
    expect(run.str.replace(/ /g, '')).toBe('123456789');
    const cellW = form.combField.w / form.combField.cells;
    const digit = width('0', run.fontSize);
    const pitch = (run.width - digit) / 8;
    expect(Math.abs(pitch - cellW)).toBeLessThan(0.5);
    expect(Math.abs(run.x + digit / 2 - (form.combField.x + cellW / 2))).toBeLessThan(1);
  });

  it('fits values to comb cells', () => {
    expect(fitCells('123-45-6789', 9)).toBe('123456789');
    expect(fitCells('12/8/2026', 8)).toBe('12082026');
    expect(fitCells('12/08/2026', 6)).toBe('120826');
    expect(fitCells('+1 (512) 555-0100', 10)).toBe('5125550100');
    expect(fitCells('78701', 9)).toBe('78701');
  });
});

/** A flat form written with underscores: the applicant's rows, rows about other people, and headed sections. */
async function buildLabelForm(): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  let y = 740;
  const row = (label: string) => {
    page.drawText(`${label}: ______________________________`, { x: 72, y, size: 11, font });
    y -= 26;
  };
  const heading = (text: string) => {
    y -= 8;
    page.drawText(text, { x: 72, y, size: 12, font: bold });
    y -= 24;
  };
  heading('APPLICANT');
  ['Applicant Name', 'Phone', 'Current Address'].forEach(row);
  ['Emergency Contact Name', 'Emergency Contact Phone', 'Landlord Name', 'Landlord Phone', 'Previous Address', 'Employer Address', 'Bank Name', 'Witness Signature'].forEach(row);
  heading('EMERGENCY CONTACT');
  ['Name', 'Phone', 'Email'].forEach(row);
  heading('SIGNATURE');
  ['Signature', 'Date'].forEach(row);
  return doc.save();
}

describe('someone else’s blanks', () => {
  it('reads labels about other people as theirs', () => {
    // The kind stays, for the keyboard and the format; 'none' keeps the signer's own details out.
    expect(classifyBlank('Landlord Name:', '')).toMatchObject({ kind: 'fullName', confidence: 'none', label: 'Landlord Name', others: true });
    expect(classifyBlank('Emergency Contact Phone:', '')).toMatchObject({ kind: 'phone', confidence: 'none' });
    expect(classifyBlank('Previous Address:', '')).toMatchObject({ kind: 'address', confidence: 'none' });
    expect(classifyBlank('Witness Signature:', '')).toMatchObject({ kind: 'signature', confidence: 'suggest', label: 'Witness Signature' });
    expect(classifyBlank('Print Name:', '')).toMatchObject({ kind: 'fullName', confidence: 'auto' });
    expect(classifyBlank('Company Name:', '')).toMatchObject({ kind: 'company', confidence: 'auto' });
    expect(classifyBlank('Agent:', '')).toMatchObject({ kind: 'company', confidence: 'auto' });
    const phone = classifyBlank('Phone:', '');
    expect(inSection(phone, 'EMERGENCY CONTACT')).toMatchObject({ kind: 'phone', confidence: 'none', others: true });
    expect(inSection(phone, 'APPLICANT INFORMATION')).toBe(phone);
    // A heading that only contains a section word inside another word is not that section.
    expect(inSection(phone, 'NON-COMPETITION')).toBe(phone);
  });

  it('reads a thing’s name as plain text, not a person’s name', () => {
    // No saved name is offered for a bank's or a pet's name, and nothing fills it.
    expect(classifyBlank('Bank Name:', '')).toMatchObject({ kind: 'unknown', confidence: 'none', label: 'Bank Name', others: true });
    expect(classifyBlank('Pet’s Name:', '')).toMatchObject({ kind: 'unknown', confidence: 'none', others: true });
    expect(classifyBlank('Pet 2 Name:', '')).toMatchObject({ kind: 'unknown' });
    // The owner of the name is the word before it: a property owner is a person.
    expect(classifyBlank('Property Owner Name:', '')).toMatchObject({ kind: 'fullName' });
    // A bare "Name" goes by the part of the form it sits in.
    const name = classifyBlank('Name:', '');
    expect(inSection(name, 'PET AUTHORIZATION AND PET DESCRIPTION')).toMatchObject({ kind: 'unknown', confidence: 'none', others: true });
    expect(inSection(name, 'EMERGENCY CONTACT')).toMatchObject({ kind: 'fullName', confidence: 'none', others: true });
    expect(thingNamed('fullName', 'Landlord Name', 'PETS')).toBe('fullName');
    expect(thingNamed('phone', 'Bank Phone')).toBe('phone');
  });

  it('keeps a weight on the text keyboard, written with its unit', () => {
    expect(classifyLabel('Weight:')).toBe('unknown');
    expect(classifyLabel('Age:')).toBe('number');
  });

  it('auto-fills only the signer’s rows on an underscore form', async () => {
    const ex = await read(await buildLabelForm());
    const { fields, blocks } = detectFields(ex.texts);
    const summary = fields.map((f) => `${f.label}:${f.kind}/${f.confidence}`);
    expect(summary).toEqual([
      'Name:fullName/auto', 'Phone:phone/auto', 'Address:address/auto',
      'Emergency Contact Name:fullName/none', 'Emergency Contact Phone:phone/none', 'Landlord Name:fullName/none', 'Landlord Phone:phone/none',
      'Previous Address:address/none', 'Employer Address:address/none', 'Bank Name:unknown/none', 'Witness Signature:signature/suggest',
      'Name:fullName/none', 'Phone:phone/none', 'Email:email/none',
      'Signature:signature/auto', 'Date:date/auto',
    ]);
    const plan = planAutofill({ fields, blocks, profile: { ...profile, phone: '512-555-0100' }, today, filled: new Set(), hasSignature: true, hasInitials: false });
    expect(plan.map((a) => (a.type === 'text' ? a.text : a.role))).toEqual(['Avery Stone', '512-555-0100', '12 Harbor Road, Austin, TX 78701', 'signature', valueFor('date', profile, today)]);
  });

  it('leaves the PDF’s own form fields about other people unfilled', async () => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const form = doc.getForm();
    ['PrintName', 'LandlordName', 'Bank_Name', 'EmergencyContactPhone', 'Phone'].forEach((name, i) =>
      form.createTextField(name).addToPage(page, { x: 50, y: 340 - i * 40, width: 200, height: 20 }),
    );
    const ex = await read(await doc.save());
    expect(ex.widgets.map((w) => w.kind)).toEqual(['fullName', 'unknown', 'unknown', 'unknown', 'phone']);
    expect(planFormFill(ex.widgets, {}, { ...profile, phone: '512-555-0100' }, today)).toEqual({ PrintName: 'Avery Stone', Phone: '512-555-0100' });
  });
});

describe('printed blanks under form fields', () => {
  it('fills a form field once, not again on the underline printed beneath it', async () => {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const form = doc.getForm();
    const row = (label: string, y: number, widget?: string) => {
      page.drawText(`${label}: ______________________________`, { x: 72, y, size: 11, font });
      if (widget) form.createTextField(widget).addToPage(page, { x: 72 + font.widthOfTextAtSize(`${label}: `, 11), y: y - 4, width: 180, height: 16, borderWidth: 0 });
    };
    row('Print Name', 700, 'PrintName');
    row('Email', 660, 'Email');
    row('Title', 620);
    const ex = await read(await doc.save());
    expect(ex.widgets).toHaveLength(2);
    const { fields } = detectFields(ex.texts);
    // Only the underline with no form field over it is a blank of its own.
    expect(fields.map((f) => f.kind)).toEqual(['title']);
  });
});

describe('blanks repeated across pages', () => {
  /** Two pages with one captioned blank each at the same spot: `y` up from the foot of the page, in the header by default. */
  async function twoPages(first: string, second: string, y = 750) {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const label of [first, second]) {
      const page = doc.addPage([612, 792]);
      page.drawText(label, { x: 72, y, size: 11, font });
      page.drawText('____________________', { x: 160, y, size: 11, font });
      page.drawText('Body text about the application.', { x: 72, y: y - 50, size: 11, font });
    }
    return detectFields((await read(await doc.save())).texts);
  }

  it('links only blanks that ask the same thing, not every blank at the same spot', async () => {
    const different = (await twoPages('Print Name:', 'Date:')).fields;
    expect(different.map((f) => f.kind)).toEqual(['fullName', 'date']);
    expect(different.every((f) => !f.repeatKey)).toBe(true);
    const same = (await twoPages('Print Name:', 'Print Name:')).fields;
    expect(same[0].repeatKey).toBeTruthy();
    expect(same[1].repeatKey).toBe(same[0].repeatKey);
  });

  it('links a blank that recurs at the foot of the pages', async () => {
    const { fields } = await twoPages('Print Name:', 'Print Name:', 60);
    expect(fields.map((f) => f.kind)).toEqual(['fullName', 'fullName']);
    expect(fields[0].repeatKey).toBeTruthy();
    expect(fields[1].repeatKey).toBe(fields[0].repeatKey);
  });

  // A worksheet printed on two pages asks each page's line for its own figure (W-4 "1a", a room-by-room list).
  it('does not link blanks set at the same spot down the body of two pages, though captioned alike', async () => {
    const { fields } = await twoPages('Amount:', 'Amount:', 500);
    expect(fields).toHaveLength(2);
    expect(fields.every((f) => !f.repeatKey)).toBe(true);
  });

  it('writes an answer typed in one of them in that blank only', async () => {
    const { fields, blocks } = await twoPages('Amount:', 'Amount:', 500);
    expect(spreadTo(fields[0], { fields, blocks, profile: EMPTY_PROFILE, taken: new Set() })).toEqual([]);
  });
});
