/**
 * Redaction (src/engine/redact.ts): a redacted page leaves the file as a picture, so what was under
 * the box cannot be extracted; other pages keep their text. The renderer is a stand-in that returns a
 * plain PNG, since Node has no canvas.
 */
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import { exportPdf } from '../src/engine/exportPdf';
import { sha256Hex } from '../src/engine/hash';
import { appendRecord } from '../src/engine/record';
import { mostlyFlat, redactedPages, redactScale, type RasterizePages } from '../src/engine/redact';
import type { Item, PageInfo } from '../src/engine/types';
import { verifyCopy } from '../src/engine/verify';
import { crc32 } from '../src/state/backup';

const SECRET = 'ACCT-4417-SECRET';
const FIELD_SECRET = 'FIELD-VALUE-SECRET';

/** A grey RGB PNG of the given size. */
function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array([...new TextEncoder().encode(type), ...data]);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = new Uint8Array(height * (1 + width * 3)).fill(200);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0;
  return new Uint8Array([...[137, 80, 78, 71, 13, 10, 26, 10], ...chunk('IHDR', ihdr), ...chunk('IDAT', deflateSync(raw)), ...chunk('IEND', new Uint8Array())]);
}

/** Two pages: the first with an account number, a filled form field and a note annotation; the second plain. */
async function twoPages(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const one = doc.addPage([612, 792]);
  one.drawText('Account statement', { x: 72, y: 720, size: 14, font });
  one.drawText(SECRET, { x: 72, y: 680, size: 12, font });
  const field = doc.getForm().createTextField('acct');
  field.setText(FIELD_SECRET);
  field.addToPage(one, { x: 72, y: 600, width: 200, height: 20 });
  one.node.set(PDFName.of('Annots'), doc.context.obj([...(one.node.Annots()?.asArray() ?? []), doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 600, 320, 620], Contents: 'note' }))]));
  const two = doc.addPage([612, 792]);
  two.drawText('Second page stays searchable', { x: 72, y: 720, size: 12, font });
  return doc.save();
}

function pagesOf(doc: PDFDocument): PageInfo[] {
  return doc.getPages().map((p, index) => ({ index, width: p.getWidth(), height: p.getHeight(), viewTransform: [1, 0, 0, -1, 0, p.getHeight()] }));
}

async function textOf(bytes: Uint8Array): Promise<string[]> {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    out.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await task.destroy();
  return out;
}

/** Every stream in the file, decompressed where pdf-lib can, as latin1 text, plus the raw file. */
async function everything(bytes: Uint8Array): Promise<string> {
  const latin1 = new TextDecoder('latin1');
  const doc = await PDFDocument.load(bytes);
  const parts = [latin1.decode(bytes)];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    try {
      parts.push(latin1.decode(decodePDFRawStream(obj).decode()));
    } catch {
      // Image data pdf-lib cannot decode; the raw file is already included.
    }
  }
  return parts.join('\n');
}

describe('redaction', () => {
  const box: Item = { id: 'r', type: 'box', page: 0, x: 66, y: 98, w: 140, h: 22, style: 'redact' };

  it('removes what was under the box and keeps text on other pages', async () => {
    const source = await twoPages();
    const pages = pagesOf(await PDFDocument.load(source));
    const before = await textOf(source);
    expect(before[0]).toContain(SECRET);
    const rasterize = vi.fn<RasterizePages>(async (_pdf, redacted) => redacted.map(() => ({ data: png(17, 22), format: 'png' as const })));
    const out = await exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9, rasterizePages: rasterize });

    expect(rasterize).toHaveBeenCalledOnce();
    const [rendered, asked] = rasterize.mock.calls[0];
    expect(asked).toEqual([{ index: 0, boxes: [{ x: 66, y: 98, w: 140, h: 22 }] }]);
    // The renderer gets the finished page, with the form already flattened onto it.
    expect(await textOf(rendered)).toEqual([expect.stringContaining(FIELD_SECRET), expect.stringContaining('Second page')]);

    const after = await textOf(out);
    expect(after[0].trim()).toBe('');
    expect(after[1]).toContain('Second page stays searchable');
    const all = await everything(out);
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(FIELD_SECRET);
    expect(all).not.toContain('Account statement');

    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    const page = doc.getPage(0);
    expect(page.getSize()).toEqual({ width: 612, height: 792 });
    expect(page.node.get(PDFName.of('Annots'))).toBeUndefined();
    const xobjects = page.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    expect(xobjects?.keys().map(String)).toEqual(['/Im0']);
    expect(doc.getPage(1).node.Resources()?.lookup(PDFName.of('Font'), PDFDict)).toBeDefined();
  });

  it('keeps the picture of a redacted page, so the page is not blank', async () => {
    const source = await twoPages();
    const pages = pagesOf(await PDFDocument.load(source));
    const out = await exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9, rasterizePages: async (_p, r) => r.map(() => ({ data: png(17, 22), format: 'png' as const })) });
    const doc = await PDFDocument.load(out);
    const xobjects = doc.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    const image = doc.context.lookup(xobjects?.get(PDFName.of('Im0')));
    expect(image).toBeInstanceOf(PDFRawStream);
    const dict = (image as PDFRawStream).dict;
    expect([dict.get(PDFName.of('Subtype'))?.toString(), dict.get(PDFName.of('Width'))?.toString(), dict.get(PDFName.of('Height'))?.toString()]).toEqual(['/Image', '17', '22']);
    // pdf.js paints it.
    const task = pdfjs.getDocument({ data: out.slice() });
    const ops = await (await (await task.promise).getPage(1)).getOperatorList();
    await task.destroy();
    expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
  });

  it('flattens a rotated page into an upright picture of the displayed size', async () => {
    const src = await PDFDocument.load(await twoPages());
    src.getPage(0).setRotation({ type: 'degrees', angle: 90 } as never);
    const source = await src.save();
    const pages: PageInfo[] = [{ index: 0, width: 792, height: 612, viewTransform: [0, 1, 1, 0, 0, 0] }, pagesOf(src)[1]];
    const out = await exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9, rasterizePages: async (_p, r) => r.map(() => ({ data: png(22, 17), format: 'png' })) });
    const page = (await PDFDocument.load(out)).getPage(0);
    expect(page.getRotation().angle).toBe(0);
    expect(page.getSize()).toEqual({ width: 792, height: 612 });
  });

  it('writes a page the view turned the way the file shows it, as its other pages are', async () => {
    // The file shows the first page 612 wide with its text sideways; the view turns it a quarter clockwise to read it.
    const source = await twoPages();
    const pages: PageInfo[] = [{ index: 0, width: 792, height: 612, viewTransform: [0, 1, 1, 0, 0, 0], turn: 90 }, pagesOf(await PDFDocument.load(source))[1]];
    const rasterize = vi.fn<RasterizePages>(async (_p, r) => r.map(() => ({ data: png(22, 17), format: 'png' as const })));
    const out = await exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9, rasterizePages: rasterize });
    // The picture is of the page as the app showed it, so the box is burned in where it was drawn.
    expect(rasterize.mock.calls[0][1]).toEqual([{ index: 0, boxes: [{ x: 66, y: 98, w: 140, h: 22 }], turn: 90 }]);
    const page = (await PDFDocument.load(out)).getPage(0);
    expect(page.getSize()).toEqual({ width: 792, height: 612 });
    expect(page.getRotation().angle).toBe(270);
    // Other viewers show it as the file did: upright 612 by 792, like the second page.
    const task = pdfjs.getDocument({ data: out.slice() });
    const doc = await task.promise;
    const shown = await Promise.all([1, 2].map(async (n) => (await doc.getPage(n)).getViewport({ scale: 1 })));
    await task.destroy();
    expect(shown.map((v) => [v.width, v.height])).toEqual([
      [612, 792],
      [612, 792],
    ]);
  });

  it('leaves the signing record checkable after redaction', async () => {
    const source = await twoPages();
    const pages = pagesOf(await PDFDocument.load(source));
    const filled = await exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9, rasterizePages: async (_p, r) => r.map(() => ({ data: png(17, 22), format: 'png' })) });
    const out = await appendRecord(filled, { name: 'r.pdf', pages: 0, marks: [], originalSha: await sha256Hex(source), filledSha: await sha256Hex(filled), filledBytes: filled.length, preparedAt: 0 });
    expect(await verifyCopy(out)).toMatchObject({ status: 'unchanged' });
  });

  it('refuses to export a redaction without a renderer', async () => {
    const source = await twoPages();
    const pages = pagesOf(await PDFDocument.load(source));
    await expect(exportPdf({ bytes: source, pages, items: [box], formValues: {}, baselineRatio: 0.9 })).rejects.toThrow('Redaction');
  });

  it('drops form fields whose widgets were only on a redacted page', async () => {
    const source = await twoPages();
    const pdf = await PDFDocument.load(source);
    // Keep the form live, as when a form cannot be flattened, by passing the bytes straight to burnIn.
    const { burnIn } = await import('../src/engine/redact');
    const out = await burnIn(source, [{ index: 0, boxes: [] }], [{ data: png(4, 4), format: 'png' }], pagesOf(pdf));
    const doc = await PDFDocument.load(out);
    const fields = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.lookupMaybe(PDFName.of('Fields'), PDFArray);
    expect(fields?.size() ?? 0).toBe(0);
    expect(await everything(out)).not.toContain(FIELD_SECRET);
  });
});

describe('redaction helpers', () => {
  it('groups boxes by page and ignores other markup and empty boxes', () => {
    const items: Item[] = [
      { id: 'a', type: 'box', page: 2, x: 1, y: 2, w: 3, h: 4, style: 'redact' },
      { id: 'b', type: 'box', page: 0, x: 0, y: 0, w: 10, h: 10, style: 'whiteout' },
      { id: 'c', type: 'box', page: 0, x: 5, y: 5, w: 0, h: 10, style: 'redact' },
      { id: 'd', type: 'box', page: 2, x: 9, y: 9, w: 1, h: 1, style: 'redact' },
      { id: 'e', type: 'box', page: 7, x: 9, y: 9, w: 1, h: 1, style: 'redact' },
    ];
    expect(redactedPages(items, 3)).toEqual([{ index: 2, boxes: [{ x: 1, y: 2, w: 3, h: 4 }, { x: 9, y: 9, w: 1, h: 1 }] }]);
  });

  it('renders at about 200 DPI and less for very large pages', () => {
    expect(redactScale(612, 792)).toBeCloseTo(200 / 72);
    const big = redactScale(2384, 3370); // A0
    expect(2384 * big * 3370 * big).toBeLessThanOrEqual(6_000_001);
  });

  it('tells flat renders from photographic ones', () => {
    const width = 50;
    const flat = new Uint8ClampedArray(width * 4 * 4).fill(255);
    expect(mostlyFlat(flat, width)).toBe(true);
    const noisy = flat.map((_, i) => (i * 7919) % 251);
    expect(mostlyFlat(noisy, width)).toBe(false);
  });
});
