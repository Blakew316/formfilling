/**
 * Text size of the PDF's own fields in the download. A field whose /DA asks for auto size ("0 Tf",
 * Acrobat's default) is shown in the editor at 11pt, or 72% of a shorter box; the download must use
 * the same size instead of pdf-lib's fill-the-box size, and shrink only text too wide for its box.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/engine/exportPdf';
import { extractDocument } from '../src/pdf/extract';

const AUTO = '/Helv 0 Tf 0 g';

/** Text fields and a dropdown, each with the given /DA on the field and its widget, and no appearance yet. */
async function buildForm(): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 400]);
  const form = doc.getForm();
  const fields: [string, (y: number) => void][] = [];
  const text = (name: string, h: number, opts: { multiline?: boolean; comb?: number; value?: string } = {}) => (y: number) => {
    const f = form.createTextField(name);
    if (opts.multiline) f.enableMultiline();
    if (opts.comb) {
      f.setMaxLength(opts.comb);
      f.enableCombing();
    }
    if (opts.value) f.setText(opts.value);
    f.addToPage(page, { x: 150, y, width: opts.comb ? 100 : 250, height: h, borderWidth: 0 });
  };
  fields.push(['Name', text('Name', 21)]);
  fields.push(['Zip', text('Zip', 21, { comb: 5 })]);
  fields.push(['Notes', text('Notes', 51, { multiline: true })]);
  fields.push(['Long', text('Long', 21)]);
  fields.push(['Short', text('Short', 12)]);
  fields.push(['Kept', text('Kept', 21, { value: 'Typed before' })]);
  fields.push(['Fixed', text('Fixed', 21)]);
  fields.push([
    'State',
    (y) => {
      const dd = form.createDropdown('State');
      dd.addOptions(['Texas', 'Oregon']);
      dd.addToPage(page, { x: 150, y, width: 120, height: 21, borderWidth: 0 });
    },
  ]);
  fields.forEach(([, add], i) => add(360 - i * 44));
  for (const field of form.getFields()) {
    const da = field.getName() === 'Fixed' ? '/Helv 9 Tf 0 g' : AUTO;
    field.acroField.dict.set(PDFName.of('DA'), PDFString.of(da));
    for (const w of field.acroField.getWidgets()) {
      w.dict.set(PDFName.of('DA'), PDFString.of(da));
      w.dict.delete(PDFName.of('AP'));
    }
  }
  form.acroForm.dict.set(PDFName.of('DA'), PDFString.of(AUTO));
  return doc.save({ updateFieldAppearances: false });
}

/** Each drawn string on the first page with the font size it was drawn at. */
async function drawn(bytes: Uint8Array): Promise<Map<string, number>> {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ops = await (await doc.getPage(1)).getOperatorList();
  const out = new Map<string, number>();
  let size = 0;
  let pending = '';
  const flush = () => {
    if (pending) out.set(pending, size);
    pending = '';
  };
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === pdfjs.OPS.setFont) {
      flush();
      size = args[1];
    } else if (fn === pdfjs.OPS.showText) pending += (args[0] as { unicode?: string }[]).map((g) => g?.unicode ?? '').join('');
    else if (fn === pdfjs.OPS.endText) flush();
  });
  flush();
  return out;
}

describe('auto-size form text in the download', () => {
  it('uses the size the editor shows, shrinking only text too wide for its box', async () => {
    const bytes = await buildForm();
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
    const long = 'A much longer answer than this box can hold at eleven points';
    const out = await exportPdf({
      bytes,
      pages: ex.pages,
      items: [],
      widgets: ex.widgets,
      baselineRatio: 0.9,
      formValues: { Name: 'Avery Stone', Zip: '78701', Notes: 'Line one\nLine two', Long: long, Short: 'Small box', Fixed: 'Nine points', State: 'Oregon' },
    });
    const sizes = await drawn(out);
    expect(sizes.get('Avery Stone')).toBe(11);
    expect(sizes.get('78701')).toBe(11);
    // Both lines of the multi-line answer are drawn in one text object.
    expect(sizes.get('Line oneLine two')).toBe(11);
    expect(sizes.get('Oregon')).toBe(11);
    // A short box: 72% of its height, as on screen.
    expect(sizes.get('Small box')).toBeCloseTo(8.6, 1);
    // An answer left in the file, drawn fresh because it had no picture yet.
    expect(sizes.get('Typed before')).toBe(11);
    // A size the form sets itself stays.
    expect(sizes.get('Nine points')).toBe(9);
    // Too wide at 11pt: smaller, so all of it is in the box.
    expect(sizes.get(long)).toBeLessThan(11);
    expect(sizes.get(long)).toBeGreaterThan(4);
  });
});

describe('multi-line answers with line breaks', () => {
  /** One multi-line auto-size field, 250 by 51 points, at x 150. */
  async function buildNotes(): Promise<Uint8Array> {
    const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 400]);
    const notes = doc.getForm().createTextField('Notes');
    notes.enableMultiline();
    notes.addToPage(page, { x: 150, y: 200, width: 250, height: 51, borderWidth: 0 });
    notes.acroField.dict.set(PDFName.of('DA'), PDFString.of(AUTO));
    for (const w of notes.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'));
    return doc.save({ updateFieldAppearances: false });
  }

  it('wraps each line inside the box, as the editor does', async () => {
    const bytes = await buildNotes();
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
    const value = 'First line\nThis second line is much longer than the box is wide, so it wraps';
    const out = await exportPdf({
      bytes,
      pages: ex.pages,
      items: [],
      widgets: ex.widgets,
      baselineRatio: 0.9,
      formValues: { Notes: value },
      // The browser always passes a rasterizer; nothing here needs it.
      rasterizeText: async () => null as never,
    });
    const doc = await pdfjs.getDocument({ data: out.slice() }).promise;
    const items = (await (await doc.getPage(1)).getTextContent()).items.flatMap((it) => ('str' in it && it.str.trim() ? [it] : []));
    expect(items.map((it) => it.str).join(' ').replace(/\s+/g, ' ')).toBe(value.replace(/\n/g, ' '));
    for (const it of items) expect(it.transform[4] + it.width).toBeLessThanOrEqual(400);
  });
});
