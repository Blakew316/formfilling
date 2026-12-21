/**
 * XFA-only forms keep their fields in Adobe's XFA data, which cannot be read here; the sidebar says so instead of
 * leaving the "Please wait..." page as the only answer. Hybrid forms (every IRS form) carry XFA next to ordinary
 * fields and must open as usual.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { extractDocument } from '../src/pdf/extract';

/**
 * A one-page PDF whose form holds XFA data, with an ordinary text field too when `hybrid`. `needsRendering` sets the
 * catalog's /NeedsRendering; `packed: false` keeps the catalog plain text instead of in a compressed object stream.
 */
async function build(hybrid: boolean, opts: { needsRendering?: boolean; packed?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  // getForm() drops XFA, so the field goes in first and the XFA after it.
  if (hybrid) doc.getForm().createTextField('Name').addToPage(page, { x: 72, y: 600, width: 200, height: 20 });
  const { context } = doc;
  const template = context.register(context.flateStream('<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"/>'));
  const xfa = context.obj([PDFString.of('template'), template]);
  const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (form) form.set(PDFName.of('XFA'), xfa);
  else doc.catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [], XFA: xfa }));
  if (opts.needsRendering !== undefined) doc.catalog.set(PDFName.of('NeedsRendering'), context.obj(opts.needsRendering));
  return doc.save({ updateFieldAppearances: false, useObjectStreams: opts.packed ?? true });
}

async function read(bytes: Uint8Array) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    return await extractDocument(pdfjs as never, doc as never, bytes);
  } finally {
    await task.destroy();
  }
}

describe('XFA forms', () => {
  it('knows a form whose only fields are XFA', async () => {
    const ex = await read(await build(false));
    expect(ex.xfaOnly).toBe(true);
    expect(ex.widgets).toHaveLength(0);
  });

  it('opens a hybrid form, XFA beside ordinary fields, as usual', async () => {
    const ex = await read(await build(true));
    expect(ex.xfaOnly).toBe(false);
    expect(ex.widgets.map((w) => w.name)).toEqual(['Name']);
  });

  it('knows a form Adobe draws from its XFA alone, whatever ordinary fields it also lists', async () => {
    // /NeedsRendering true: Reader ignores the field and the page, which says "Please wait...".
    for (const packed of [true, false]) {
      const ex = await read(await build(true, { needsRendering: true, packed }));
      expect(ex.xfaOnly).toBe(true);
      expect(ex.widgets.map((w) => w.name)).toEqual(['Name']);
    }
    expect((await read(await build(true, { needsRendering: false }))).xfaOnly).toBe(false);
  });

  it('says nothing about a form without XFA', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    expect((await read(await doc.save())).xfaOnly).toBe(false);
  });
});
