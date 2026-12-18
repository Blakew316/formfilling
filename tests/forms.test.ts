/**
 * The PDF's own choice fields (dropdowns and lists), and opening a document from an
 * already parsed file. Choice values are written, flattened and read back with pdf.js.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { choiceLabels, joinChoice, splitChoice, toExportValue } from '../src/engine/choice';
import { exportPdf } from '../src/engine/exportPdf';
import { extractDocument } from '../src/pdf/extract';

// The browser module needs a DOM; opening from a parsed file must never reach it.
const openPdf = vi.fn(() => {
  throw new Error('parsed twice');
});
vi.mock('../src/pdf/pdfjs', () => ({ openPdf }));

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return extractDocument(pdfjs as never, doc as never, bytes);
}

/** A dropdown and a multi-select list whose stored values differ from their labels. */
async function buildChoiceForm(listValue?: string[], listFont = 10): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const form = doc.getForm();
  const pairs = (list: [string, string][]) => doc.context.obj(list.map(([v, l]) => [PDFString.of(v), PDFString.of(l)]));
  const state = form.createDropdown('state');
  state.addOptions(['x']);
  state.addToPage(page, { x: 50, y: 240, width: 150, height: 20 });
  state.acroField.dict.set(PDFName.of('Opt'), pairs([['CA', 'California'], ['TX', 'Texas']]));
  const color = form.createOptionList('color');
  color.addOptions(['x']);
  color.addToPage(page, { x: 50, y: 150, width: 150, height: 60 });
  color.acroField.dict.set(PDFName.of('Opt'), pairs([['r', 'Red'], ['g', 'Green'], ['b', 'Blue']]));
  color.enableMultiselect();
  // addToPage sized the text for the placeholder option; a real form has a normal size.
  color.setFontSize(listFont);
  state.setFontSize(10);
  if (listValue) color.acroField.dict.set(PDFName.of('V'), doc.context.obj(listValue.map((v) => PDFString.of(v))));
  return doc.save();
}

/**
 * Text shown on the first page, and the list highlights (pdf-lib paints them #99c1da) as
 * top and bottom inside the list box, whose content runs from 0 up to its height.
 */
async function shown(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const page = await doc.getPage(1);
  const text = (await page.getTextContent()).items.map((it) => ('str' in it ? it.str : ''));
  const ops = await page.getOperatorList();
  const highlights: { top: number; bottom: number }[] = [];
  let lit = false;
  let shift = 0;
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === pdfjs.OPS.save) shift = 0;
    else if (fn === pdfjs.OPS.transform) shift += args[5];
    else if (fn === pdfjs.OPS.setFillRGBColor) lit = args?.[0] === '#99c1da';
    else if (fn === pdfjs.OPS.constructPath && lit) {
      // Each highlight is drawn downward from a move to its line.
      const [, minY, , maxY] = args[2];
      highlights.push({ top: shift - minY, bottom: shift - maxY });
      lit = false;
    }
  });
  return { text, highlights };
}

describe('choice values', () => {
  const options = [
    { value: 'CA', label: 'California' },
    { value: 'TX', label: 'Texas' },
  ];

  it('keeps several picks in one string', () => {
    expect(splitChoice('')).toEqual([]);
    expect(splitChoice(joinChoice(['r', 'b']))).toEqual(['r', 'b']);
    expect(joinChoice(['r', '', 'b'])).toBe('r\nb');
  });

  it('maps stored values to labels', () => {
    expect(choiceLabels(options, 'TX', false)).toEqual(['Texas']);
    expect(choiceLabels(options, 'TX\nCA\nTX', false)).toEqual(['Texas', 'California']);
    // A label stored by another writer still selects its option.
    expect(choiceLabels(options, 'Texas', false)).toEqual(['Texas']);
    // Typed-in values survive only where the field allows them.
    expect(choiceLabels(options, 'Ohio', true)).toEqual(['Ohio']);
    expect(choiceLabels(options, 'Ohio', false)).toEqual([]);
  });

  it('reads labels stored as values back as export values', () => {
    expect(toExportValue(options, 'Texas')).toBe('TX');
    expect(toExportValue(options, 'TX')).toBe('TX');
    expect(toExportValue(options, 'Ohio')).toBe('Ohio');
    expect(toExportValue(undefined, 'Texas')).toBe('Texas');
  });
});

describe('choice fields', () => {
  it('reads options, multi-select and stored picks', async () => {
    const ex = await read(await buildChoiceForm(['Red', 'b']));
    const state = ex.widgets.find((w) => w.name === 'state')!;
    const color = ex.widgets.find((w) => w.name === 'color')!;
    expect(state).toMatchObject({ type: 'select', value: '', options });
    expect(state.multiple).toBeUndefined();
    expect(color).toMatchObject({ type: 'select', multiple: true, value: 'r\nb' });
  });

  it('downloads the label that was on screen', async () => {
    const source = await buildChoiceForm();
    const ex = await read(source);
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [], formValues: { state: 'TX' }, baselineRatio: 0.9 });
    const { text } = await shown(out);
    expect(text).toContain('Texas');
    expect(text).not.toContain('TX');
  });

  it('keeps list selections, including several', async () => {
    const source = await buildChoiceForm();
    const ex = await read(source);
    const save = (color: string) => exportPdf({ bytes: source, pages: ex.pages, items: [], formValues: { color }, baselineRatio: 0.9 });
    const both = await shown(await save('r\nb'));
    const middle = await shown(await save('g'));
    expect(both.highlights).toHaveLength(2);
    expect(middle.highlights).toHaveLength(1);
    // Green sits between Red and Blue, so its highlight lies between theirs.
    const [low, high] = both.highlights.map((h) => h.top).sort((a, b) => a - b);
    expect(middle.highlights[0].top).toBeGreaterThan(low);
    expect(middle.highlights[0].top).toBeLessThan(high);
  });

  it('shrinks list text so a pick low in the list is not cut off', async () => {
    // 30pt lines in a 60pt box show only the first option.
    const source = await buildChoiceForm(undefined, 30);
    const ex = await read(source);
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [], formValues: { color: 'b' }, baselineRatio: 0.9 });
    const [blue] = (await shown(out)).highlights;
    expect(blue.bottom).toBeGreaterThanOrEqual(0);
    expect(blue.top).toBeLessThanOrEqual(60);
  });

  it('keeps export values and the shown label when the form cannot be flattened', async () => {
    const { PDFDocument, PDFForm } = await import('@cantoo/pdf-lib');
    const source = await buildChoiceForm();
    const ex = await read(source);
    const flatten = vi.spyOn(PDFForm.prototype, 'flatten').mockImplementation(() => {
      throw new Error('no appearance data');
    });
    let out: Uint8Array;
    try {
      out = await exportPdf({ bytes: source, pages: ex.pages, items: [], formValues: { state: 'TX', color: 'r\nb' }, baselineRatio: 0.9 });
    } finally {
      flatten.mockRestore();
    }
    // The file stores the codes, as the format expects...
    const form = (await PDFDocument.load(out)).getForm();
    expect(form.getDropdown('state').acroField.getValues().map((v) => v.decodeText())).toEqual(['TX']);
    expect(form.getOptionList('color').acroField.getValues().map((v) => v.decodeText())).toEqual(['r', 'b']);
    // ...and still shows the label that was on screen.
    const page = await (await pdfjs.getDocument({ data: out.slice() }).promise).getPage(1);
    const ops = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.ENABLE });
    const drawn = ops.fnArray
      .map((fn, i) => (fn === pdfjs.OPS.showText ? (ops.argsArray[i][0] as { unicode?: string }[]).map((g) => g?.unicode ?? '').join('') : ''))
      .filter(Boolean);
    expect(drawn).toContain('Texas');
    expect(drawn).not.toContain('TX');
  });

  it('clears a list when nothing is picked', async () => {
    const source = await buildChoiceForm(['r']);
    const ex = await read(source);
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [], formValues: { color: '' }, baselineRatio: 0.9 });
    expect((await shown(out)).highlights).toHaveLength(0);
  });
});

const options = [
  { value: 'CA', label: 'California' },
  { value: 'TX', label: 'Texas' },
];

describe('openDocument', () => {
  it('uses the parsed file it is given instead of parsing again', async () => {
    const { openDocument } = await import('../src/ui/openDocument');
    const bytes = await buildChoiceForm();
    const proxy = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const parsed = { ...(await extractDocument(pdfjs as never, proxy as never, bytes)), proxy };
    const doc = await openDocument('id', 'form.pdf', bytes, parsed as never);
    expect(openPdf).not.toHaveBeenCalled();
    expect(doc.proxy).toBe(proxy);
    expect(doc.widgets).toHaveLength(2);
    await proxy.loadingTask.destroy();
  });
});
