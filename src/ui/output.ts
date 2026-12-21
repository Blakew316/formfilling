/**
 * Produces the finished PDF for a document and hands it to the person: as a download or to the print dialog.
 * Used by the editor and by the saved-documents list.
 */
import { sha256Hex } from '../engine/hash';
import type { Field, FormWidget, PageInfo } from '../engine/types';
import type { Content } from '../state/editor';
import { noteIssued } from '../state/issued';
import { loadProfiles } from '../state/profiles';
import { printedItems } from './fit';
import { recordEnabled } from './recordSetting';
import { baselineRatio, DOC_LINE_HEIGHT, rasterizeText } from './textMetrics';
import { isNative, nativePrint, nativeShare } from '../native/bridge';

/**
 * `password` opens an encrypted source; the result is always unencrypted. `widgets` lets form values in
 * scripts the PDF font lacks (Chinese, Cyrillic…) print as drawn text instead of '?'. Redacted pages are
 * rendered here with pdf.js (src/pdf/rasterize.ts), loaded only when a document has a redaction.
 * Text is written as the editor shows it (printedItems, src/ui/fit.ts): an answer too long for its blank
 * (`fields` says where each blank ends) ends where the blank ends, and no text runs off the page.
 */
export async function finishedPdf(
  bytes: Uint8Array,
  pages: PageInfo[],
  content: Content,
  opts: { password?: string; widgets?: FormWidget[]; fields?: readonly Field[] } = {},
): Promise<Uint8Array> {
  const { exportPdf } = await import('../engine/exportPdf');
  return exportPdf({
    bytes,
    pages,
    items: printedItems(content.items, opts.fields ?? [], (page) => pages[page]?.width ?? Infinity),
    formValues: content.formValues,
    baselineRatio: baselineRatio(),
    rasterizeText: (item) => rasterizeText(item.text, item.fontSize, item.color),
    lineHeight: DOC_LINE_HEIGHT,
    password: opts.password,
    widgets: opts.widgets,
    rasterizePages: async (pdf, pages) => (await import('../pdf/rasterize')).rasterizePages(pdf, pages),
  });
}

export interface Delivery {
  /** Library id, so Verify can say which saved document a copy came from. */
  id?: string;
  /** The original file as saved in the library. */
  bytes: Uint8Array;
  pages: PageInfo[];
  content: Content;
  name: string;
  /** Carries a DocuSign-style seal: no signing record is added. */
  sealed: boolean;
  /** Set for an encrypted original (see OpenDocument.password). */
  password?: string;
  /** The PDF's own form fields, so their values print in any script. */
  widgets?: FormWidget[];
  /** The detected blanks, so an answer too long for its blank is written inside it. */
  fields?: readonly Field[];
}

/** Whose signature an image is, for marks placed before signers were recorded: the saved profile that owns that ink. */
function signerOfInk(src: string): string | undefined {
  const owner = loadProfiles().profiles.find((p) => p.signature?.src === src || p.initials?.src === src);
  return owner?.profile.fullName.trim() || undefined;
}

/** Re-applies the original's password to the finished file, with every permission granted to whoever has it. */
async function protect(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.encrypt({
    userPassword: password,
    ownerPassword: password,
    permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true },
  });
  return doc.save();
}

/** Nothing placed and no form field changed from what the file already holds (unchecked is '' or 'Off'). */
function addsNothing(d: Delivery): boolean {
  const blank = (v: string) => v === '' || v === 'Off';
  return (
    d.content.items.length === 0 &&
    Object.entries(d.content.formValues).every(([name, value]) => {
      const had = d.widgets?.find((w) => w.name === name)?.value ?? '';
      return value === had || (blank(value) && blank(had));
    })
  );
}

/**
 * The file the person receives. Adds the signing record page when that is switched on (never on a sealed
 * document), and keeps a password-protected original protected with the same password when downloaded.
 * Printing stays unencrypted because the copy never leaves the device and the print frame cannot ask for it.
 * A sealed document with nothing added goes out as the original bytes, so its seal still verifies.
 */
export async function deliveredPdf(mode: 'download' | 'print', d: Delivery): Promise<Uint8Array> {
  if (d.sealed && addsNothing(d) && (mode === 'download' || !d.password)) return d.bytes;
  let bytes = await finishedPdf(d.bytes, d.pages, d.content, { password: d.password, widgets: d.widgets, fields: d.fields });
  const encrypt = mode === 'download' && !!d.password;
  if (recordEnabled() && !d.sealed) {
    const { appendRecord } = await import('../engine/record');
    const [originalSha, filledSha] = await Promise.all([sha256Hex(d.bytes), sha256Hex(bytes)]);
    const marks = d.content.items.flatMap((it) =>
      it.type === 'image' ? [{ role: it.role, page: it.page + 1, signer: it.signer || signerOfInk(it.src), placedAt: it.placedAt }] : [],
    );
    bytes = await appendRecord(bytes, {
      name: d.name,
      pages: d.pages.length,
      marks,
      originalSha,
      filledSha,
      filledBytes: bytes.length,
      encrypted: encrypt,
      preparedAt: Date.now(),
    });
    noteIssued({ filled: filledSha, original: originalSha, id: d.id, name: d.name, at: Date.now() });
  } else {
    // Without a record, Verify recognises the copy by the whole file.
    const [originalSha, filledSha] = await Promise.all([sha256Hex(d.bytes), sha256Hex(bytes)]);
    noteIssued({ filled: filledSha, original: originalSha, id: d.id, name: d.name, at: Date.now() });
  }
  return encrypt ? protect(bytes, d.password!) : bytes;
}

export async function deliver(mode: 'download' | 'print', d: Delivery): Promise<void> {
  const bytes = await deliveredPdf(mode, d);
  if (mode === 'print') printPdf(bytes);
  else downloadPdf(bytes, downloadName(d));
}

/** The downloaded file's name: the original's when nothing was added (a sealed file then goes out unchanged), else outputName. */
export function downloadName(d: Delivery): string {
  return addsNothing(d) ? `${d.name.replace(/\.pdf$/i, '')}.pdf` : outputName(d.name, d.content);
}

/**
 * File name for the finished copy, by the name the library shows ("Rental_Application.pdf" is "Rental
 * Application"): "Rental Application – signed.pdf" once a signature is on it, otherwise "– filled".
 */
export function outputName(name: string, content: Content): string {
  // A copy a partner signed is already named "<original> · signed" (signedName, src/sign/flow.ts).
  if (/ · signed(\.pdf)?$/i.test(name)) return `${name.replace(/\.pdf$/i, '')}.pdf`;
  const signed = content.items.some((it) => it.type === 'image');
  const shown = name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').replace(/(?<=\S)-(?=\d{4}\b)/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return `${shown || 'Document'} – ${signed ? 'signed' : 'filled'}.pdf`;
}

export function downloadPdf(bytes: Uint8Array, name: string): void {
  if (isNative()) return nativeShare(bytes, name);
  downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), name);
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Opens the browser's print dialog for the PDF. Falls back to a new tab where a frame cannot print (some mobile browsers). */
export function printPdf(bytes: Uint8Array): void {
  if (isNative()) return nativePrint(bytes);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const frame = Object.assign(document.createElement('iframe'), { src: url, title: 'Print' });
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.onload = () => {
    try {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch {
      window.open(url, '_blank');
    }
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  document.body.append(frame);
}
