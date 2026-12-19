/**
 * The file handed to the person (src/ui/output.ts). A digitally sealed PDF (DocuSign and similar)
 * downloaded with nothing added must be the original bytes, or its seal no longer verifies.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../src/pdf/extract';
import { deliveredPdf, downloadName, finishedPdf, type Delivery } from '../src/ui/output';

// The real module measures text with a canvas, which tests do not have.
// Text is measured to keep it inside its blank and on the page (src/ui/fit.ts); a rough width does here.
vi.mock('../src/ui/textMetrics', () => ({ baselineRatio: () => 0.9, DOC_LINE_HEIGHT: 1.2, MIN_FIT_SIZE: 8, textWidth: (t: string, size: number) => t.length * size * 0.5, rasterizeText: async () => null }));

/** A one-page PDF with a text field and a signature field whose value carries a /ByteRange, as a sealed file does. */
async function buildSealed(): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFString, PDFHexString } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  form.createTextField('Note').addToPage(page, { x: 50, y: 700, width: 200, height: 20 });
  const ctx = doc.context;
  const sig = ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of('00'.repeat(32)) }));
  const widget = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Seal'), V: sig, Rect: [0, 0, 0, 0], F: 132, P: page.ref }));
  page.node.addAnnot(widget);
  form.acroForm.addField(widget);
  form.acroForm.dict.set(PDFName.of('SigFlags'), ctx.obj(3));
  return doc.save();
}

async function delivery(bytes: Uint8Array, content: Delivery['content']): Promise<Delivery> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, pdf as never, bytes);
  return { bytes, pages: ex.pages, content, name: 'Sealed.pdf', sealed: true, widgets: ex.widgets };
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

describe('downloading a sealed PDF', () => {
  it('hands over the original bytes when nothing was added', async () => {
    const bytes = await buildSealed();
    const out = await deliveredPdf('download', await delivery(bytes, { items: [], formValues: {} }));
    expect(same(out, bytes)).toBe(true);
  });

  it('counts a field set back to what the file already had as nothing added', async () => {
    const bytes = await buildSealed();
    const out = await deliveredPdf('download', await delivery(bytes, { items: [], formValues: { Note: '' } }));
    expect(same(out, bytes)).toBe(true);
  });

  it('writes a new file once something is added', async () => {
    const bytes = await buildSealed();
    const d = await delivery(bytes, { items: [{ id: 't', type: 'text', page: 0, x: 50, y: 50, fontSize: 11, text: 'Added' }], formValues: {} });
    expect(same(await deliveredPdf('download', d), bytes)).toBe(false);
    const filled = await delivery(bytes, { items: [], formValues: { Note: 'Typed' } });
    expect(same(await deliveredPdf('download', filled), bytes)).toBe(false);
  });
});

describe('the downloaded file’s name', () => {
  it('is the original’s when nothing was added, and says filled or signed otherwise', async () => {
    const bytes = await buildSealed();
    expect(downloadName(await delivery(bytes, { items: [], formValues: { Note: '' } }))).toBe('Sealed.pdf');
    expect(downloadName(await delivery(bytes, { items: [], formValues: { Note: 'Typed' } }))).toBe('Sealed-filled.pdf');
    const ink = { id: 'i', type: 'image', page: 0, x: 50, y: 50, w: 100, h: 30, src: 'data:image/png;base64,' } as Delivery['content']['items'][number];
    expect(downloadName(await delivery(bytes, { items: [ink], formValues: {} }))).toBe('Sealed-signed.pdf');
    expect(downloadName({ ...(await delivery(bytes, { items: [ink], formValues: {} })), name: 'Sealed · signed' })).toBe('Sealed · signed.pdf');
  });
});

describe('the modification date of the finished file', () => {
  async function dated(): Promise<Uint8Array> {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    doc.setModificationDate(new Date('2001-02-03T04:05:06Z'));
    return doc.save();
  }

  async function modDate(bytes: Uint8Array): Promise<number | undefined> {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    return (await PDFDocument.load(bytes, { updateMetadata: false })).getModificationDate()?.getTime();
  }

  it('is the time of export once something is added', async () => {
    const bytes = await dated();
    const d = await delivery(bytes, { items: [{ id: 't', type: 'text', page: 0, x: 50, y: 50, fontSize: 11, text: 'Added' }], formValues: {} });
    const start = Date.now() - 1000;
    const date = await modDate(await finishedPdf(d.bytes, d.pages, d.content));
    expect(date).toBeGreaterThanOrEqual(start);
    expect(date).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('stays as it was when nothing is added', async () => {
    const bytes = await dated();
    const d = await delivery(bytes, { items: [], formValues: {} });
    expect(await modDate(await finishedPdf(d.bytes, d.pages, d.content))).toBe(Date.parse('2001-02-03T04:05:06Z'));
  });
});
