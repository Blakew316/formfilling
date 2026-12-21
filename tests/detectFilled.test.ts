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
import { guideSteps } from '../src/ui/guideSteps';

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

describe('a stack of tenant lines the first tenant signed in another app', () => {
  /** A handwritten signature and initials as SVG paths (y down), drawn from just under the line to about 20 pt over it. */
  const SIGN = 'M 0 2 C 12 -22, 26 6, 38 -12 S 60 4, 74 -18 S 96 2, 110 -8 S 140 -20, 150 -2 S 176 -14, 190 -6';
  const INITIAL = 'M 0 2 C 4 -14, 10 4, 14 -8 S 20 2, 24 -10';
  const ROWS = [500, 536, 572, 608];
  /** Where the four initials blanks sit on the foot's row, and the row's rule. */
  const INITIALS = [288, 324, 417.6, 453.6];
  const FOOT = 708;
  type Doc = import('@cantoo/pdf-lib').PDFDocument;
  type Page = import('@cantoo/pdf-lib').PDFPage;

  /** A pet agreement's last page: two landlord lines beside four tenant lines, and the initials row at its foot. */
  async function stackPage(mark?: (doc: Doc, page: Page) => Promise<void>): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const text = (str: string, x: number, baseline: number, size: number) => page.drawText(str, { x, y: 792 - baseline, size, font });
    const ending = (str: string, x2: number, baseline: number, size: number) => text(str, x2 - font.widthOfTextAtSize(str, size), baseline, size);
    const rule = (x1: number, x2: number, y: number) => page.drawLine({ start: { x: x1, y: 792 - y }, end: { x: x2, y: 792 - y }, thickness: 0.5 });
    text('Landlord and Tenant agree to the terms of this pet agreement.', 29, 460, 10);
    const signLine = (who: string, x: number, y: number, x2: number) => {
      rule(x, x2, y);
      text(who, x + 2, y + 10, 8);
      text('Date', x2 - 46, y + 10, 8);
    };
    for (const y of ROWS.slice(0, 2)) signLine('Landlord', 29, y, 312);
    for (const y of ROWS) signLine('Tenant', 320, y, 594);
    ending('Initialed for Identification by Tenants:', 284, 706, 9);
    text(',', 319, 706, 9);
    ending(', and Landlord:', 415, 706, 9);
    text(',', 449, 706, 9);
    for (const x of INITIALS) rule(x, x + 28.8, FOOT);
    await mark?.(doc, page);
    return doc.save();
  }

  /** An Ink annotation over `box` (PDF space) whose appearance is one stroked curve through `pts`. */
  function inkAnnotation(doc: Doc, page: Page, pts: [number, number][], box: [number, number, number, number]) {
    const ctx = doc.context;
    let ops = '0.1 0.1 0.5 RG 1.4 w 1 J 1 j ' + `${pts[0][0]} ${pts[0][1]} m `;
    for (let i = 1; i + 2 < pts.length; i += 3) ops += `${pts[i].join(' ')} ${pts[i + 1].join(' ')} ${pts[i + 2].join(' ')} c `;
    const ap = ctx.register(ctx.stream(`${ops}S`, { Type: 'XObject', Subtype: 'Form', BBox: box }));
    page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Ink', Rect: box, F: 4, C: [0.1, 0.1, 0.5], InkList: [pts.flat()], BS: { W: 1.4 }, AP: { N: ap } })));
  }

  /** A wavy stroke from x to x+w (PDF space) starting just under the line at `y` (top down) and rising `rise` over it. */
  function wave(x: number, w: number, y: number, rise: number): [number, number][] {
    const base = 792 - y - 2;
    const pts: [number, number][] = [[x, base]];
    for (let k = 0; k < 6; k++) {
      const a = x + (w * k) / 6;
      const b = x + (w * (k + 1)) / 6;
      pts.push([a + (b - a) / 3, base + rise], [a + (2 * (b - a)) / 3, base - 2], [b, base + (k % 2 ? rise * 0.4 : rise * 0.7)]);
    }
    return pts;
  }

  /** Text typed with another app's text tool and left as a FreeText annotation over `box` (PDF space). */
  async function freeText(doc: Doc, page: Page, str: string, size: number, box: [number, number, number, number]) {
    const { StandardFonts } = await import('@cantoo/pdf-lib');
    const ctx = doc.context;
    const font = await doc.embedFont(StandardFonts.TimesRomanItalic);
    const [x0, y0, x1, y1] = box;
    const ap = ctx.register(
      ctx.stream(`BT /F1 ${size} Tf 0.1 0.1 0.5 rg 2 3 Td (${str}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, x1 - x0, y1 - y0], Resources: { Font: { F1: font.ref } } }),
    );
    page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'FreeText', Rect: box, F: 4, Contents: str, DA: '/Helv 12 Tf 0 g', AP: { N: ap } })));
  }

  /** A handwriting-like pen stroke from x0 to x1 whose loops rise `rise` over the line at `y` (top down) and dip 2 under it. */
  function scrawl(x0: number, x1: number, y: number, rise: number): number[] {
    return Array.from({ length: 41 }, (_, k) => [x0 + ((x1 - x0) * k) / 40, y + 2 - (rise + 2) * (0.5 + 0.5 * Math.sin(k * 1.3))]).flat();
  }

  /** The first tenant's signature and initials drawn with this app's pen and exported, with or without a stylus's pressure. */
  async function penSigned(stylus: boolean): Promise<Uint8Array> {
    const { penFromStrokes } = await import('../src/ui/markup');
    const source = await stackPage();
    const strokes = [scrawl(336, 500, ROWS[0], 18), scrawl(292, 312, FOOT, 10)];
    const pressure = stylus ? strokes.map((s) => Array.from({ length: s.length / 2 }, (_, i) => 0.2 + 0.1 * (i % 3))) : undefined;
    const items: Item[] = [
      penFromStrokes('sign', 0, [strokes[0]], 1.4, '#1a1a80', pressure && [pressure[0]]),
      penFromStrokes('initial', 0, [strokes[1]], 1.2, '#1a1a80', pressure && [pressure[1]]),
    ];
    return exportPdf({ bytes: source, pages: (await read(source)).pages, items, formValues: {}, baselineRatio: 0.9 });
  }

  const copies: [string, () => Promise<Uint8Array>][] = [
    ['drawn as a picture', () =>
      stackPage(async (doc, page) => {
        const png = await doc.embedPng(INK.src);
        page.drawImage(png, { x: 334, y: 792 - ROWS[0] - 4, width: 150, height: 22 });
        page.drawImage(png, { x: 290, y: 792 - FOOT - 3, width: 24, height: 14 });
      })],
    ['drawn as strokes on the page', () =>
      stackPage(async (_, page) => {
        const { rgb } = await import('@cantoo/pdf-lib');
        page.drawSvgPath(SIGN, { x: 334, y: 792 - ROWS[0] - 2, borderColor: rgb(0.1, 0.1, 0.5), borderWidth: 1.4 });
        page.drawSvgPath(INITIAL, { x: 291, y: 792 - FOOT - 2, borderColor: rgb(0.1, 0.1, 0.5), borderWidth: 1.2 });
      })],
    ['drawn as an Ink annotation', () =>
      stackPage(async (doc, page) => {
        inkAnnotation(doc, page, wave(334, 180, ROWS[0], 20), [330, 792 - ROWS[0] - 8, 520, 792 - ROWS[0] + 26]);
        inkAnnotation(doc, page, wave(291, 22, FOOT, 12), [288, 792 - FOOT - 6, 316, 792 - FOOT + 16]);
      })],
    ['typed as FreeText annotations', () =>
      stackPage(async (doc, page) => {
        await freeText(doc, page, '/s/ Jane Q. Tenant', 12, [334, 792 - ROWS[0] - 1, 470, 792 - ROWS[0] + 15]);
        await freeText(doc, page, 'JQT', 9, [290, 792 - FOOT - 1, 314, 792 - FOOT + 11]);
      })],
    ['drawn with this app’s pen', () => penSigned(false)],
    ['drawn with this app’s pen and a stylus', () => penSigned(true)],
  ];

  it.each(copies)('leaves the next tenant their own line, its date and their initials where the first tenant’s ink is %s', async (_, copy) => {
    const { fields, blocks } = detectFields((await read(await copy())).texts);
    const tenantRow = (y: number) => fields.filter((f) => Math.abs(f.baseline - y) < 4 && f.rect.x > 316).sort((a, b) => a.rect.x - b.rect.x);
    const initials = fields.filter((f) => f.kind === 'initials').sort((a, b) => a.rect.x - b.rect.x);
    expect(ROWS.map((y) => tenantRow(y).map((f) => f.kind))).toEqual(ROWS.map(() => ['signature', 'date']));
    expect(initials.map((f) => Math.round(f.rect.x))).toEqual(INITIALS.map(Math.round));
    expect([tenantRow(ROWS[0])[0].filled, initials[0].filled]).toEqual([true, true]);
    const mine = [...tenantRow(ROWS[1]), initials[1]].map((f) => f.id);
    expect(guideSteps({ fields, items: [], isOthers: isOthersFor(blocks, EMPTY_PROFILE) }).map((f) => f.id)).toEqual(mine);
    const plan = planAutofill({ fields, blocks, profile, today, filled: new Set(), hasSignature: true, hasInitials: true });
    expect(plan.map((a) => a.field.id).sort()).toEqual([...mine].sort());
  });

  it('asks the first tenant for their own line where nothing is on it yet', async () => {
    const { fields, blocks } = detectFields((await read(await stackPage())).texts);
    const first = fields.filter((f) => Math.abs(f.baseline - ROWS[0]) < 4 && f.rect.x > 316).sort((a, b) => a.rect.x - b.rect.x);
    const initials = fields.filter((f) => f.kind === 'initials').sort((a, b) => a.rect.x - b.rect.x);
    expect(guideSteps({ fields, items: [], isOthers: isOthersFor(blocks, EMPTY_PROFILE) }).map((f) => f.id)).toEqual([...first, initials[0]].map((f) => f.id));
  });
});

describe('a form’s own drawing on a blank’s line, and notes left on one', () => {
  /**
   * Lines drawn on, if `drawn`, with what forms print themselves: a rounded frame, a sign-here X, a tick, dotted
   * leaders, a ring, a comb drawn as one path; and with what a reviewer leaves on a line that is not writing: a
   * note's icon, a text box left empty.
   */
  async function decorated(drawn: boolean): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const ctx = doc.context;
    const line = (caption: string, top: number, x1: number, x2: number) => {
      page.drawText(caption, { x: 72, y: 792 - top, size: 10, font });
      page.drawLine({ start: { x: x1, y: 792 - top - 2 }, end: { x: x2, y: 792 - top - 2 }, thickness: 0.5 });
    };
    /** An annotation of `subtype` over `box` (PDF space) drawn as `ops`. */
    const note = (subtype: string, box: [number, number, number, number], ops: string, extra: Record<string, unknown> = {}) => {
      const ap = ctx.register(ctx.stream(ops, { Type: 'XObject', Subtype: 'Form', BBox: box }));
      page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: subtype, Rect: box, F: 4, AP: { N: ap }, ...extra })));
    };
    const black = { borderColor: rgb(0, 0, 0), borderWidth: 0.8 };
    line('Name:', 150, 110, 300);
    if (drawn) page.drawSvgPath('M 4 0 H 196 Q 200 0 200 4 V 16 Q 200 20 196 20 H 4 Q 0 20 0 16 V 4 Q 0 0 4 0 Z', { x: 104, y: 792 - 136, ...black });
    line('Signature:', 250, 130, 400);
    if (drawn) {
      page.drawSvgPath('M 0 8 L 8 0 M 0 0 L 8 8', { x: 132, y: 792 - 243, ...black });
      // A comment's icon set on the line, drawn as a curl.
      note('Text', [300, 792 - 254, 330, 792 - 236], '0 0 1 RG 1 w 300 540 m 305 556 310 532 315 550 c 320 556 325 532 330 548 c S', { Contents: 'Sign here' });
    }
    line('Initials:', 350, 120, 200);
    if (drawn) page.drawSvgPath('M 0 5 L 4 10 L 14 -2', { x: 124, y: 792 - 344, ...black });
    line('Date:', 450, 110, 300);
    // Leader dots sitting on the line's own baseline.
    const dots = Array.from({ length: 40 }, (_, i) => `M ${i * 4.5} 0 A 0.6 0.6 0 1 0 ${i * 4.5 + 1.2} 0 A 0.6 0.6 0 1 0 ${i * 4.5} 0 Z`).join(' ');
    if (drawn) page.drawSvgPath(dots, { x: 112, y: 792 - 449.4, color: rgb(0, 0, 0) });
    line('Phone:', 550, 110, 300);
    if (drawn) {
      page.drawEllipse({ x: 140, y: 792 - 548, xScale: 18, yScale: 9, borderColor: rgb(0, 0, 0), borderWidth: 0.8 });
      note('FreeText', [200, 792 - 553, 290, 792 - 538], '', { Contents: '', DA: '/Helv 12 Tf 0 g' });
    }
    page.drawText('ZIP:', { x: 72, y: 792 - 650, size: 10, font });
    // Five comb cells for one letter each, drawn as a single path: the base and its ticks.
    const comb = ['M 0 0 L 70 0', ...[0, 14, 28, 42, 56, 70].map((x) => `M ${x} 0 L ${x} -10`)].join(' ');
    page.drawSvgPath(comb, { x: 110, y: 792 - 652, ...black });
    return doc.save();
  }

  it('is not ink: every blank stays open', async () => {
    const plain = detectFields((await read(await decorated(false))).texts).fields;
    const { fields } = detectFields((await read(await decorated(true))).texts);
    expect(fields.map((f) => f.kind).sort()).toEqual(['date', 'fullName', 'initials', 'phone', 'signature', 'zip']);
    expect(fields.map((f) => `${f.id} ${f.kind}${f.filled ? ' filled' : ''}`)).toEqual(plain.map((f) => `${f.id} ${f.kind}`));
  });
});
