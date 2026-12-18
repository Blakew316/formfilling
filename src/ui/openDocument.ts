/**
 * Opens PDF bytes for the editor: renders, reads and detects blanks. Used when a document is
 * opened from disk or the library, and again after a page edit replaces the file.
 */
import { detectFields } from '../engine/detect';
import type { OpenDocument } from './context';

export async function openDocument(id: string, name: string, bytes: Uint8Array): Promise<OpenDocument> {
  const { openPdf } = await import('../pdf/pdfjs');
  const pdf = await openPdf(bytes);
  const { fields, blocks } = detectFields(pdf.texts);
  return { id, name, bytes, proxy: pdf.proxy, pages: pdf.pages, fields, blocks, widgets: pdf.widgets, sealed: pdf.hasDigitalSignature };
}
