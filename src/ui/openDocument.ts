/**
 * Opens PDF bytes for the editor: renders, reads and detects blanks. Used when a document is
 * opened from disk or the library, and again after a page edit replaces the file.
 */
import { detectFields } from '../engine/detect';
import { captionWidgets } from '../engine/widgetCaptions';
import type { OpenedPdf } from '../pdf/pdfjs';
import type { OpenDocument } from './context';

/** `opened` is the same bytes already parsed by the caller, so a new file is read once. */
export async function openDocument(id: string, name: string, bytes: Uint8Array, opened?: OpenedPdf): Promise<OpenDocument> {
  // After a page edit, scanned pages are read again; unchanged ones come from the cache (src/pdf/ocr.ts).
  const pdf = opened ?? (await (await import('../pdf/pdfjs')).openPdf(bytes, { scan: {} }));
  const { fields, blocks } = detectFields(pdf.texts);
  // A fillable PDF's fields are named from the words printed around them.
  pdf.texts.forEach((t, i) => captionWidgets(t, pdf.widgets.filter((w) => w.page === i)));
  return {
    id,
    name,
    bytes,
    proxy: pdf.proxy,
    pages: pdf.pages,
    fields,
    blocks,
    widgets: pdf.widgets,
    sealed: pdf.hasDigitalSignature,
    password: pdf.password,
    ...(pdf.xfaOnly && { xfaOnly: true }),
  };
}
