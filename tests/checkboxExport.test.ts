/**
 * The PDF's own check boxes in the downloaded file. Boxes that share one name (a Yes and a No box
 * that answer the same question) each carry their own on-value; the download must tick the one
 * that was picked, and a box left Off must stay empty, as on screen.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/engine/exportPdf';
import { extractDocument } from '../src/pdf/extract';

/**
 * One field, "Married", with a Yes box and a No box. With `opt`, the on-values are 0 and 1 and the
 * labels live in /Opt (how pdf-lib and many editors write them); without, the on-values are Yes and No.
 * Each box's own on picture is a filled square and its off picture is empty.
 */
async function buildPair(opt: boolean): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const ctx = doc.context;
  const picture = (ops: string) => ctx.register(ctx.stream(ops, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 14, 14] }));
  const field = ctx.obj({ FT: 'Btn', Ff: 0, T: PDFString.of('Married'), V: 'Off', Kids: [] });
  const fieldRef = ctx.register(field);
  const states = opt ? ['0', '1'] : ['Yes', 'No'];
  const kids = states.map((state, i) =>
    ctx.register(
      ctx.obj({
        Type: 'Annot',
        Subtype: 'Widget',
        Rect: [50 + i * 100, 100, 64 + i * 100, 114],
        P: page.ref,
        Parent: fieldRef,
        F: 4,
        AS: 'Off',
        AP: { N: { [state]: picture('0 0 14 14 re f'), Off: picture('') } },
      }),
    ),
  );
  field.set(PDFName.of('Kids'), ctx.obj(kids));
  if (opt) field.set(PDFName.of('Opt'), ctx.obj([PDFString.of('Yes'), PDFString.of('No')]));
  page.node.set(PDFName.of('Annots'), ctx.obj(kids));
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [fieldRef] }));
  return doc.save();
}

/** For each flattened box, in field order: whether its picture paints anything (ticked). */
async function ticked(bytes: Uint8Array): Promise<boolean[]> {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ops = await (await doc.getPage(1)).getOperatorList();
  const paints = new Set([pdfjs.OPS.constructPath, pdfjs.OPS.fill, pdfjs.OPS.eoFill, pdfjs.OPS.stroke, pdfjs.OPS.fillStroke]);
  const boxes: boolean[] = [];
  let depth = 0;
  ops.fnArray.forEach((fn) => {
    if (fn === pdfjs.OPS.paintFormXObjectBegin && depth++ === 0) boxes.push(false);
    else if (fn === pdfjs.OPS.paintFormXObjectEnd) depth--;
    else if (depth > 0 && paints.has(fn)) boxes[boxes.length - 1] = true;
  });
  return boxes;
}

async function download(bytes: Uint8Array, value: string): Promise<boolean[]> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
  return ticked(await exportPdf({ bytes, pages: ex.pages, items: [], widgets: ex.widgets, baselineRatio: 0.9, formValues: { Married: value } }));
}

describe.each([true, false])('check boxes sharing one name (labels in /Opt: %s)', (opt) => {
  it('reads each box with its own value', async () => {
    const bytes = await buildPair(opt);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
    expect(ex.widgets.map((w) => [w.type, w.exportValue])).toEqual([
      ['checkbox', 'Yes'],
      ['checkbox', 'No'],
    ]);
  });

  it('ticks the No box when No was picked', async () => {
    expect(await download(await buildPair(opt), 'No')).toEqual([false, true]);
  });

  it('ticks the Yes box when Yes was picked', async () => {
    expect(await download(await buildPair(opt), 'Yes')).toEqual([true, false]);
  });

  it('leaves both boxes empty for Off, as the screen shows them', async () => {
    expect(await download(await buildPair(opt), 'Off')).toEqual([false, false]);
  });

  it('leaves both boxes empty when cleared', async () => {
    expect(await download(await buildPair(opt), '')).toEqual([false, false]);
  });
});
