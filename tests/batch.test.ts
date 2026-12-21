/**
 * Batch: CSV reading, matching columns to blanks, the values each row writes (formatted as
 * Auto-fill formats them), document names, and writing N documents into the real library on a
 * fake IndexedDB, with the template's PDF stored once and every export zipped.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { autoMap, batchName, batchTargets, headerKind, nameColumn, uniqueName, type Target } from '../src/engine/batch';
import { decodeCsv, detectDelimiter, MAX_CSV_BYTES, parseCsv } from '../src/engine/csv';
import { detectFields } from '../src/engine/detect';
import { EMPTY_PROFILE, formatDate, type Profile } from '../src/engine/profile';
import { fitCells } from '../src/engine/template';
import type { Field, FormWidget, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { buildSampleContract } from '../src/sample/sampleContract';
import type { Content } from '../src/state/editor';
import type { BatchPlan } from '../src/ui/batchRun';
import { textsForField } from '../src/ui/fill';
import { buildTemplateForm } from './fixtures/templateForm';
import { FakeIndexedDB } from './fakeIdb';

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
    rasterizeText: () => null,
  };
});

const { cellText, createBatch, createPreviewer, previewValue, rowContent, zipName } = await import('../src/ui/batchRun');

const profile: Profile = { ...EMPTY_PROFILE, fullName: 'Avery Stone', company: 'Lakeside Trading LLC', dateFormat: 'long' };
const blank: Content = { items: [], formValues: {} };

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  return { ...ex, ...detectFields(ex.texts) };
}

const texts = (c: Content, field: Field) =>
  c.items
    .filter((it): it is TextItem => it.type === 'text' && it.fieldId === field.id)
    .map((it) => it.text)
    .join('|');

describe('parseCsv', () => {
  it('reads quoted cells with commas, doubled quotes and line breaks', () => {
    const csv = parseCsv('Company,Address,Note\r\n"Acme, Inc.","1 Main St\nSuite 2","Say ""hi"""\r\n');
    expect(csv.headers).toEqual(['Company', 'Address', 'Note']);
    expect(csv.rows).toEqual([['Acme, Inc.', '1 Main St\nSuite 2', 'Say "hi"']]);
    expect(csv.delimiter).toBe(',');
  });

  it('drops the byte-order mark and trailing blank lines, and reads semicolons', () => {
    const csv = parseCsv('\uFEFFName;Email\nAvery;a@example.com\n\n\r\n');
    expect(csv.headers).toEqual(['Name', 'Email']);
    expect(csv.rows).toEqual([['Avery', 'a@example.com']]);
    expect(csv.delimiter).toBe(';');
  });

  it('detects tabs, and ignores delimiters inside quotes when detecting', () => {
    expect(detectDelimiter('Name\tCity\nA\tB')).toBe('\t');
    expect(detectDelimiter('"Name, full";City\nA;B')).toBe(';');
    expect(detectDelimiter('Name')).toBe(',');
  });

  it('follows the delimiter every line agrees on, not a stray one in a column name', () => {
    const csv = parseCsv('Company,Terms (net; 30; days)\nAcme,Net 30\nBeta,Net 60\n');
    expect(csv.delimiter).toBe(',');
    expect(csv.headers).toEqual(['Company', 'Terms (net; 30; days)']);
    expect(csv.rows).toEqual([
      ['Acme', 'Net 30'],
      ['Beta', 'Net 60'],
    ]);
    expect(detectDelimiter('Name;Phone, fax;City\nA;1;B\n')).toBe(';');
  });

  it('reads the "sep=" line spreadsheet exports put first, and does not take it for the header', () => {
    for (const [line, delimiter] of [['sep=;', ';'], ['sep=,', ','], ['sep=\t', '\t'], ['"sep=;"', ';']] as const) {
      const d = delimiter;
      const csv = parseCsv(`\uFEFF${line}\r\nName${d}Company\r\nAvery${d}Acme, Inc.\r\n`);
      expect(csv.delimiter).toBe(delimiter);
      expect(csv.headers).toEqual(['Name', 'Company']);
      expect(csv.rows).toEqual([['Avery', d === ',' ? 'Acme' : 'Acme, Inc.']]);
    }
  });

  it('pads short rows with blanks, ignores extra cells and skips empty rows', () => {
    const csv = parseCsv('A,B,C\n1\n,,\n1,2,3,4\n');
    expect(csv.rows).toEqual([
      ['1', '', ''],
      ['1', '2', '3'],
    ]);
  });

  it('keeps a quoted cell open to the end of the file', () => {
    expect(parseCsv('A,B\n"x,y').rows).toEqual([['x,y', '']]);
  });

  it('names unnamed columns', () => {
    expect(parseCsv('Name,,City\n1,2,3').headers).toEqual(['Name', 'Column 2', 'City']);
  });

  it('needs a header row', () => {
    expect(() => parseCsv('')).toThrow('No header row.');
    expect(() => parseCsv('\n,\n')).toThrow('No header row.');
    expect(() => parseCsv('avery@example.com,555-123-4567\n')).toThrow('First row must name the columns.');
  });
});

describe('decodeCsv', () => {
  it('reads UTF-8 and falls back to Windows-1252', () => {
    expect(decodeCsv(new TextEncoder().encode('Name\nCafé'))).toBe('Name\nCafé');
    expect(decodeCsv(new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x43, 0x61, 0x66, 0xe9]))).toBe('Name\nCafé');
  });

  it('reads UTF-16 files, as Excel “Unicode text” and some exports are saved', () => {
    const text = 'Name\tCompany\r\nRenée\tAcmé GmbH\r\n';
    const le = new Uint8Array(2 + text.length * 2);
    const be = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    be.set([0xfe, 0xff]);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      le.set([c & 0xff, c >> 8], 2 + i * 2);
      be.set([c >> 8, c & 0xff], 2 + i * 2);
    }
    expect(decodeCsv(le)).toBe(text);
    expect(decodeCsv(be)).toBe(text);
    expect(parseCsv(decodeCsv(le)).rows).toEqual([['Renée', 'Acmé GmbH']]);
  });

  it('turns down files over 5 MB', () => {
    expect(() => decodeCsv(new Uint8Array(MAX_CSV_BYTES + 1))).toThrow('CSV is over 5 MB.');
  });
});

describe('matching columns', () => {
  it('reads what a header names', () => {
    expect(headerKind('Company Name')).toBe('company');
    expect(headerKind('Organization')).toBe('company');
    expect(headerKind('Contact')).toBe('fullName');
    expect(headerKind('E-mail')).toBe('email');
    expect(headerKind('Postcode')).toBe('zip');
    expect(headerKind('Effective Date')).toBe('date');
    expect(headerKind('Address Line 2')).toBe('unknown');
    expect(headerKind('Signature')).toBe('unknown');
    expect(headerKind('Notes')).toBe('unknown');
  });

  let sample: Awaited<ReturnType<typeof read>>;
  let form: Awaited<ReturnType<typeof read>>;
  beforeAll(async () => {
    sample = await read(await buildSampleContract());
    form = await read((await buildTemplateForm()).bytes);
  });

  it('offers every blank of a kind, counted by place, and single blanks where a kind has several', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    const all = targets.filter((t) => t.type === 'all').map((t) => t.text);
    // The running header on both pages is one place.
    expect(all).toContain('Company · all 3');
    expect(all).toContain('Address · p1');
    expect(targets.find((t) => t.key === 'all:company')!.fields).toHaveLength(4);
    expect(targets.some((t) => t.type === 'one' && t.text.startsWith('Company · p1–2'))).toBe(true);
    // Nothing for signatures.
    expect(targets.some((t) => t.kind === 'signature')).toBe(false);
  });

  it('maps headers to kinds of blanks, and leaves the rest skipped', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    const headers = ['Partner Company', 'Contact', 'Title', 'Address', 'Effective Date', 'Notes'];
    expect(autoMap(headers, targets)).toEqual(['all:company', 'all:fullName', 'all:title', 'all:address', 'all:date', null]);
  });

  it('maps a header to a blank by its caption, and to the PDF’s own field by name', () => {
    const targets = batchTargets(form.fields, form.widgets);
    const byLabel = (label: string) => targets.find((t) => t.type === 'one' && t.label === label)!.key;
    const headers = ['SSN', 'Birth Date', 'Phone', 'Monthly rent', 'taxId', 'Favourite colour'];
    expect(autoMap(headers, targets)).toEqual([byLabel('SSN'), byLabel('Birth Date'), 'all:phone', byLabel('Monthly Rent'), 'form:taxId', null]);
  });

  it('names documents from the company column, else a person, else any name', () => {
    expect(nameColumn(['Email', 'Company', 'Contact'])).toBe(1);
    expect(nameColumn(['Email', 'Contact'])).toBe(1);
    expect(nameColumn(['ID', 'Display name'])).toBe(1);
    expect(nameColumn(['ID', 'Email'])).toBe(0);
  });
});

describe('row values', () => {
  let sample: Awaited<ReturnType<typeof read>>;
  let form: Awaited<ReturnType<typeof read>>;
  beforeAll(async () => {
    sample = await read(await buildSampleContract());
    form = await read((await buildTemplateForm()).bytes);
  });

  const plan = (targets: Target[], mapping: (string | null)[], base: Content = blank): BatchPlan => ({ targets, mapping, base, profile });

  it('lays out phones and dates through the printed templates, as Auto-fill does', () => {
    const targets = batchTargets(form.fields, form.widgets);
    const phone = form.fields.find((f) => f.kind === 'phone' && f.source === 'cell')!;
    const birth = form.fields.find((f) => f.label === 'Birth Date')!;
    const content = rowContent(plan(targets, ['all:phone', targets.find((t) => t.label === 'Birth Date')!.key]), ['512.555.0199', '1990-04-07']);
    const placed = (field: Field) => content.items.filter((it) => it.fieldId === field.id).map(({ id: _, ...rest }) => rest);
    const expected = (field: Field, value: string) => textsForField(field, value, {}).map(({ id: _, ...rest }) => rest);
    expect(placed(phone)).toEqual(expected(phone, '512.555.0199'));
    // The two blanks share a grid row, so the date takes the phone's size: one size per printed line.
    const size = (placed(phone)[0] as TextItem).fontSize;
    expect(placed(birth)).toEqual(textsForField(birth, '1990-04-07', {}, size).map(({ id: _, ...rest }) => rest));
    expect((placed(birth)[0] as TextItem).fontSize).toBe(size);
    // Laid into the printed brackets and slashes part by part.
    expect((placed(phone)[0] as TextItem).spans?.length).toBeGreaterThan(1);
    expect((placed(birth)[0] as TextItem).spans?.length).toBe(3);
  });

  it('writes plain date blanks in the signer’s date style', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    const content = rowContent(plan(targets, ['all:date']), ['2026-03-05']);
    const dates = sample.fields.filter((f) => f.kind === 'date');
    for (const f of dates) expect(texts(content, f)).toBe(formatDate(new Date(2026, 2, 5), 'long'));
  });

  it('fits values to the PDF’s own comb fields', () => {
    const targets = batchTargets(form.fields, form.widgets);
    const content = rowContent(plan(targets, ['form:taxId']), ['12-3456789']);
    const widget = form.widgets.find((w: FormWidget) => w.name === 'taxId')!;
    expect(content.formValues.taxId).toBe(fitCells('12-3456789', widget.maxLength!));
  });

  it('shortens values for capped form fields the way Auto-fill does, and never cuts one off', () => {
    const capped = (name: string, kind: FormWidget['kind'], maxLength: number): FormWidget => ({ id: name, page: 0, rect: { x: 0, y: 0, w: 60, h: 14 }, name, type: 'text', kind, label: name, value: '', maxLength });
    const widgets = [capped('st', 'state', 2), capped('signed', 'date', 8), capped('org', 'company', 10)];
    const targets: Target[] = widgets.map((w) => ({ key: `form:${w.name}`, type: 'one', kind: w.kind, text: w.name, label: w.name, fields: [], widgets: [w] }));
    const content = rowContent(plan(targets, ['form:st', 'form:signed', 'form:org']), ['Texas', '12/19/2026', 'Northwind Payments LLC']);
    // "Texas" was cut to "Te"; the code says the same thing in two letters.
    expect(content.formValues.st).toBe('TX');
    expect(content.formValues.signed).toBe('12192026');
    // A name has no shorter form: it is kept whole for the export to fit, not cut to "Northwind ".
    expect(content.formValues.org).toBe('Northwind Payments LLC');
  });

  it('does not write into a template’s blanks that already hold writing or ink', () => {
    const fields = sample.fields.map((f) => (f.kind === 'company' && f.page === 0 && f.source === 'underscore' ? { ...f, filled: true } : f));
    const written = fields.find((f) => f.filled)!;
    const targets = batchTargets(fields, sample.widgets);
    const all = rowContent(plan(targets, ['all:company']), ['Acme Corp']);
    expect(texts(all, written)).toBe('');
    expect(fields.filter((f) => f.kind === 'company' && !f.filled).every((f) => texts(all, f) === 'Acme Corp')).toBe(true);
    const one = targets.find((t) => t.type === 'one' && t.fields.includes(written));
    if (one) expect(texts(rowContent(plan(targets, [one.key]), ['Acme Corp']), written)).toBe('');
  });

  it('fills only the blanks a kind leaves empty, and a single-blank column replaces what is there', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    const companies = sample.fields.filter((f) => f.kind === 'company');
    const mine = companies.find((f) => f.source === 'underscore' && f.page === 0)!;
    const base: Content = { items: textsForField(mine, 'Lakeside Trading LLC', {}), formValues: {} };
    const content = rowContent(plan(targets, ['all:company']), ['Acme Corp']);
    expect(companies.every((f) => texts(content, f) === 'Acme Corp')).toBe(true);
    const kept = rowContent(plan(targets, ['all:company'], base), ['Acme Corp']);
    expect(texts(kept, mine)).toBe('Lakeside Trading LLC');
    expect(companies.filter((f) => f !== mine).every((f) => texts(kept, f) === 'Acme Corp')).toBe(true);
    const one = targets.find((t) => t.key === `one:${mine.id}`)!;
    const replaced = rowContent(plan(targets, ['all:company', one.key], base), ['Acme Corp', 'Acme Holdings']);
    expect(texts(replaced, mine)).toBe('Acme Holdings');
    expect(replaced.items.filter((it) => it.fieldId === mine.id)).toHaveLength(1);
  });

  it('keeps the template’s blanks left empty on purpose, except ones a column now fills', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    const company = sample.fields.find((f) => f.kind === 'company')!;
    const other = sample.fields.find((f) => f.kind === 'date')!;
    const base: Content = { items: [], formValues: {}, skipped: [company.id, other.id] };
    const content = rowContent(plan(targets, ['all:company'], base), ['Acme Corp']);
    expect(texts(content, company)).toBe('Acme Corp');
    expect(content.skipped).toEqual([other.id]);
    expect(rowContent(plan(targets, ['all:company'], base), ['']).skipped).toEqual([company.id, other.id]);
  });

  it('fills combined address blanks from street, city, state and ZIP columns, joined as Auto-fill joins them', () => {
    const address = sample.fields.find((f) => f.kind === 'address')!;
    const csz: Field = { ...address, id: 'csz', kind: 'cityStateZip', label: 'City, State ZIP', rect: { ...address.rect, y: address.rect.y + 40 } };
    const targets = batchTargets([...sample.fields, csz], sample.widgets);
    const headers = ['Company', 'Street', 'City', 'State', 'ZIP'];
    const mapping = autoMap(headers, targets);
    expect(mapping).toEqual(['all:company', 'part:street', 'part:city', 'part:state', 'part:zip']);
    expect(targets.find((t) => t.key === 'part:city')!.text).toBe('City · into City, State ZIP + Address');
    const expected = (field: Field, value: string) => textsForField(field, value, {}).map((it) => (it as TextItem).text).join('|');
    const row = ['Blue Ridge Payments, LLC', '12 Main St', 'Charlotte', 'NC', '28202'];
    const content = rowContent(plan(targets, mapping), row);
    expect(texts(content, csz)).toBe(expected(csz, 'Charlotte, NC 28202'));
    expect(texts(content, address)).toBe(expected(address, '12 Main St, Charlotte, NC 28202'));
    // A column for the combined blank itself wins; an empty part is left out; no street, no full address.
    const own = rowContent(plan(targets, [null, 'part:street', 'part:city', 'part:state', 'all:address']), ['', '12 Main St', 'Charlotte', '', '9 Elm Rd, Boone']);
    expect(texts(own, address)).toBe(expected(address, '9 Elm Rd, Boone'));
    expect(texts(own, csz)).toBe(expected(csz, 'Charlotte'));
    const noStreet = rowContent(plan(targets, [null, null, 'part:city', 'part:state', 'part:zip']), ['', '', 'Charlotte', 'NC', '28202']);
    expect(texts(noStreet, address)).toBe('');
    // Blanks the template fills are left alone.
    const kept = rowContent(plan(targets, mapping, { items: textsForField(address, '1 Lake Dr', {}), formValues: {} }), row);
    expect(texts(kept, address)).toBe('1 Lake Dr');
  });

  it('changes nothing for an empty cell, and joins lines of a quoted cell', () => {
    const targets = batchTargets(sample.fields, sample.widgets);
    expect(rowContent(plan(targets, ['all:company']), ['  '])).toEqual(blank);
    expect(cellText('1 Main St\r\nSuite 2')).toBe('1 Main St, Suite 2');
    const address = targets.find((t) => t.key === 'all:address')!;
    expect(previewValue(plan(targets, ['all:address']), address, '1 Main St\nSuite 2').text).toBe('1 Main St, Suite 2');
  });
});

describe('preview', () => {
  const plan = {} as BatchPlan;
  function setup() {
    const shots: { src: string; row: number; page: number }[] = [];
    const failures: boolean[] = [];
    const preview = createPreviewer({ shot: (s) => shots.push(s), failed: (f) => failures.push(f) });
    let opens = 0;
    let closes = 0;
    let broken = new Set<number>();
    /** A row's document; rows in `broken` fail to draw, as a document whose export throws would. */
    const open = (row: number) => () => {
      opens++;
      if (broken.has(row)) return Promise.reject(new Error('Could not draw'));
      return Promise.resolve({ render: async (page: number) => `row ${row} page ${page}`, close: () => void closes++ });
    };
    return { preview, shots, failures, open, opens: () => opens, closes: () => closes, breakRows: (...rows: number[]) => (broken = new Set(rows)) };
  }

  it('clears the failure once a later row draws, and draws a row that failed again when asked again', async () => {
    const t = setup();
    t.breakRows(0);
    await t.preview.show(0, plan, 0, t.open(0));
    expect(t.failures.at(-1)).toBe(true);
    await t.preview.show(1, plan, 0, t.open(1));
    expect(t.shots.at(-1)).toEqual({ src: 'row 1 page 0', row: 1, page: 0 });
    expect(t.failures.at(-1)).toBe(false);
    // A row that failed on its own (a brief error), drawn again on the next page or a return to it.
    t.breakRows(2);
    await t.preview.show(2, plan, 0, t.open(2));
    expect(t.failures.at(-1)).toBe(true);
    t.breakRows();
    await t.preview.show(2, plan, 1, t.open(2));
    expect(t.shots.at(-1)).toEqual({ src: 'row 2 page 1', row: 2, page: 1 });
    expect(t.failures.at(-1)).toBe(false);
  });

  it('keeps one row open across its pages, closes the one it leaves, and reports only the latest request', async () => {
    const t = setup();
    await t.preview.show(0, plan, 0, t.open(0));
    await t.preview.show(0, plan, 1, t.open(0));
    expect(t.opens()).toBe(1);
    const first = t.preview.show(1, plan, 0, t.open(1));
    const second = t.preview.show(2, plan, 0, t.open(2));
    await Promise.all([first, second]);
    expect(t.shots.map((s) => s.row)).toEqual([0, 0, 2]);
    expect(t.closes()).toBe(2);
    t.preview.close();
    await Promise.resolve();
    expect(t.closes()).toBe(3);
  });
});

describe('names', () => {
  it('names each document after the template and a column', () => {
    expect(batchName('Reseller Agreement.pdf', 'Acme Corp', 0)).toBe('Reseller Agreement · Acme Corp.pdf');
    expect(batchName('Reseller Agreement.pdf', '', 4)).toBe('Reseller Agreement · Row 5.pdf');
    expect(batchName('NDA', 'A/B: "C"', 0)).toBe('NDA · A B C');
    expect(batchName('NDA.pdf', 'x'.repeat(200), 0)).toBe(`NDA · ${'x'.repeat(80)}.pdf`);
    expect(zipName('Reseller Agreement.pdf')).toBe('Reseller Agreement-batch.zip');
  });

  it('drops dots and spaces a cell ends with, so "Acme, Inc." makes no ".." before the extension', () => {
    expect(batchName('Reseller.pdf', 'Acme, Inc.', 0)).toBe('Reseller · Acme, Inc.pdf');
    expect(batchName('Reseller.pdf', 'Acme Co . . ', 0)).toBe('Reseller · Acme Co.pdf');
    expect(batchName('NDA', 'Acme, Inc.', 0)).toBe('NDA · Acme, Inc');
    expect(batchName('NDA.pdf', '...', 2)).toBe('NDA · Row 3.pdf');
    expect(batchName('NDA.pdf', `${'x'.repeat(79)}. y`, 0)).toBe(`NDA · ${'x'.repeat(79)}.pdf`);
  });

  it('never repeats a name, ignoring case', () => {
    const taken = new Set(['nda · acme.pdf']);
    expect(uniqueName('NDA · Acme.pdf', taken)).toBe('NDA · Acme (2).pdf');
    expect(uniqueName('NDA · Acme.pdf', taken)).toBe('NDA · Acme (3).pdf');
    expect(uniqueName('NDA · Beta.pdf', taken)).toBe('NDA · Beta.pdf');
  });
});

describe('createBatch', () => {
  let fake: FakeIndexedDB;
  let lib: typeof import('../src/state/library');
  let batch: typeof import('../src/ui/batchRun');
  let sample: Awaited<ReturnType<typeof read>>;
  let bytes: Uint8Array;

  beforeAll(async () => {
    bytes = await buildSampleContract();
    sample = await read(bytes);
  });
  beforeEach(async () => {
    fake = new FakeIndexedDB();
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
    lib = await import('../src/state/library');
    batch = await import('../src/ui/batchRun');
  });
  afterEach(() => {
    fake.closed = true;
    vi.unstubAllGlobals();
  });

  const job = (rows: string[][], extra: Partial<Parameters<typeof createBatch>[0]> = {}) => {
    const targets = batchTargets(sample.fields, sample.widgets);
    return {
      template: { name: 'Agreement.pdf', bytes, pages: 2 },
      rows,
      plan: { targets, mapping: ['all:company', 'all:fullName'], base: blank, profile },
      nameColumn: 0,
      names: ['Agreement · Acme.pdf'],
      ...extra,
    };
  };
  const data = () => fake.stores.get('docData')!;

  it('writes one document per row, with the PDF stored once', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`Partner ${i + 1}`, `Person ${i + 1}`]);
    rows[0] = ['Acme', 'Ann Lee'];
    const progress: number[] = [];
    const ids = await batch.createBatch({ ...job(rows), onProgress: (n) => progress.push(n) });
    expect(ids).toHaveLength(30);
    expect(progress.at(-1)).toBe(30);
    const docs = await lib.listDocs();
    expect(docs).toHaveLength(30);
    // Taken by a document already there.
    expect(docs.map((d) => d.name)).toContain('Agreement · Acme (2).pdf');
    // 30 records that point at one shared copy.
    const shared = [...data().keys()].filter((k) => k.startsWith('file:'));
    expect(shared).toHaveLength(1);
    for (const id of ids) expect(data().get(id)).not.toHaveProperty('bytes');
    const first = await lib.loadDoc(ids[0]);
    expect(first!.bytes).toEqual(bytes);
    expect(first).not.toHaveProperty('file');
    const company = sample.fields.find((f) => f.kind === 'company')!;
    expect(texts(first!.content, company)).toBe('Acme');
    expect(docs.find((d) => d.id === ids[0])!.filled).toBeGreaterThan(0);
  });

  it('stops when asked, keeping the documents already written', async () => {
    let n = 0;
    const ids = await batch.createBatch({ ...job([['A'], ['B'], ['C'], ['D']]), onProgress: (d) => (n = d), stopped: () => n >= 2 });
    expect(ids).toHaveLength(2);
    expect(await lib.listDocs()).toHaveLength(2);
  });

  it('keeps the shared copy through saves and drops it with the last document', async () => {
    const ids = await batch.createBatch(job([['A'], ['B']]));
    await lib.loadDoc(ids[0]);
    await lib.saveContent(ids[0], blank, bytes);
    expect(data().get(ids[0])).toEqual({ file: expect.stringMatching(/^file:/), content: blank });
    await lib.deleteDoc(ids[0]);
    expect([...data().keys()].some((k) => k.startsWith('file:'))).toBe(true);
    expect((await lib.loadDoc(ids[1]))!.bytes).toEqual(bytes);
    await lib.deleteDoc(ids[1]);
    expect([...data().keys()]).toEqual([]);
  });

  it('gives a document its own copy when its file is replaced, and keeps the shared one for the rest', async () => {
    const ids = await batch.createBatch(job([['A'], ['B']]));
    const doc = (await lib.loadDoc(ids[0]))!;
    await lib.putDoc(doc);
    expect(data().get(ids[0])).toHaveProperty('bytes');
    expect([...data().keys()].filter((k) => k.startsWith('file:'))).toHaveLength(1);
    await lib.deleteDoc(ids[1]);
    expect([...data().keys()].filter((k) => k.startsWith('file:'))).toHaveLength(0);
    expect((await lib.loadDoc(ids[0]))!.bytes).toEqual(bytes);
  });

  it('backs up a batch with its PDF once, and a restore brings every document back exactly', async () => {
    const { buildBackup, parseBackup, readZip } = await import('../src/state/backup');
    const ids = await batch.createBatch(job([['Acme'], ['Beta'], ['Gamma']]));
    const own = await lib.createDoc('Other.pdf', bytes.slice(), 2, 'thumb', { content: { items: [], formValues: { a: 'b' }, skipped: ['x'] } });
    const before = await lib.allDocs();
    expect(before).toHaveLength(4);
    const profiles = { activeId: 'p', profiles: [{ id: 'p', profile: profile, signature: null, initials: null, updatedAt: 1 }] };
    const zip = new Uint8Array(await buildBackup(before, profiles).arrayBuffer());
    const pdfs = (await readZip(zip)).filter((e) => e.name.startsWith('documents/'));
    // The three batch documents share one stored PDF; the other document has its own.
    expect(pdfs).toHaveLength(2);
    expect(zip.length).toBeLessThan(bytes.length * 2 + 20_000);
    const parsed = await parseBackup(zip);
    // Restored into an empty library on another browser.
    fake = new FakeIndexedDB();
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
    const other = await import('../src/state/library');
    for (const d of parsed.docs) await other.putDoc(d);
    for (const d of before) expect(await other.loadDoc(d.id)).toEqual(d);
    expect((await other.loadDoc(own))!.content.skipped).toEqual(['x']);
    expect(ids.every((id) => parsed.docs.some((d) => d.id === id))).toBe(true);
  });

  it('restoring a batch stores its PDF once again, not once per document', async () => {
    const { buildBackup, parseBackup } = await import('../src/state/backup');
    const ids = await batch.createBatch(job([['Acme'], ['Beta'], ['Gamma']]));
    const own = await lib.createDoc('Other.pdf', bytes.slice(), 2);
    const before = await lib.allDocs();
    const profiles = { activeId: 'p', profiles: [{ id: 'p', profile: profile, signature: null, initials: null, updatedAt: 1 }] };
    const parsed = await parseBackup(new Uint8Array(await buildBackup(before, profiles).arrayBuffer()));
    fake = new FakeIndexedDB();
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
    const other = await import('../src/state/library');
    await other.restoreDocs(parsed.docs);
    // One shared copy for the three batch documents, and the other document's own.
    const copies = [...data()].filter(([, v]) => (v as { bytes?: Uint8Array }).bytes);
    expect(copies.map(([k]) => (k.startsWith('file:') ? 'shared' : k)).sort()).toEqual([own, 'shared'].sort());
    for (const id of ids) expect(data().get(id)).toEqual({ file: expect.stringMatching(/^file:/), content: expect.anything() });
    for (const d of before) expect(await other.loadDoc(d.id)).toEqual(d);
    // The shared copy stays while any of them uses it, through saves, and goes with the last.
    await other.saveContent(ids[0], blank, bytes);
    expect(data().get(ids[0])).toHaveProperty('file');
    for (const id of ids) await other.deleteDoc(id);
    expect([...data().keys()]).toEqual([own]);
  });

  it('zips every document as Download makes it', async () => {
    const ids = await batch.createBatch(job([['Acme'], ['Beta']]));
    const zip = await batch.zipBatch(ids, { pages: sample.pages, fields: sample.fields, widgets: sample.widgets, sealed: false });
    const raw = new Uint8Array(await zip!.arrayBuffer());
    const names = new TextDecoder().decode(raw);
    expect(names.includes('Agreement · Acme (2)-filled.pdf')).toBe(true);
    expect(names.includes('Agreement · Beta-filled.pdf')).toBe(true);
    // Two local file headers.
    let headers = 0;
    for (let i = 0; i + 3 < raw.length; i++) if (raw[i] === 0x50 && raw[i + 1] === 0x4b && raw[i + 2] === 3 && raw[i + 3] === 4) headers++;
    expect(headers).toBe(2);
  });

  it('counts each copy’s own form fields, so a copy with only a signature on a blank form is not called signed', async () => {
    const widget = (name: string): FormWidget => ({ id: `w-${name}`, page: 0, rect: { x: 72, y: 100, w: 160, h: 18 }, name, type: 'text', kind: 'unknown', label: name, value: '' });
    const signature: Content['items'] = [{ id: 's', type: 'image', page: 0, x: 72, y: 600, w: 120, h: 40, role: 'signature', src: 'data:' }];
    const pdf = { sealed: false, widgets: [widget('Name'), widget('City')] };
    const filled = await batch.createBatch({ ...job([['Acme']], { plan: { targets: [], mapping: [null], base: { items: signature, formValues: { Name: 'Avery Stone' } }, profile } }), pdf });
    const blank = await batch.createBatch({ ...job([['Acme']], { plan: { targets: [], mapping: [null], base: { items: signature, formValues: {} }, profile } }), pdf });
    const metas = await lib.listDocs();
    const one = metas.find((m) => m.id === filled[0])!;
    const two = metas.find((m) => m.id === blank[0])!;
    expect(one).toMatchObject({ signed: true, sealed: false, widgets: 2, widgetsLeft: 1 });
    expect(lib.isSigned(one)).toBe(true);
    expect(two).toMatchObject({ signed: true, sealed: false, widgets: 2, widgetsLeft: 2 });
    expect(lib.isSigned(two)).toBe(false);
  });
});
