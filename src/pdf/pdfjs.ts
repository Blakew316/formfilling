/**
 * Browser-side setup for the PDF renderer: worker, bundled data files, and opening a document.
 * Everything pdf.js needs is served from this site; nothing is fetched from elsewhere.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractDocument, type ExtractedDocument } from './extract';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const assets = new URL('./pdfjs/', document.baseURI).href;

export interface OpenedPdf extends ExtractedDocument {
  proxy: PDFDocumentProxy;
}

/** Asks openPdf to read scanned pages too (src/pdf/ocr.ts). `key` is the saved document's id, for the cache. */
export interface ScanOptions {
  key?: string;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Opens a PDF for display and analysis. With `scan`, pages that are only a picture are read with
 * text recognition so detection works on them; without it they are left without text.
 * Throws an Error with a message fit to show the person when the file is locked or not a readable PDF.
 */
export async function openPdf(bytes: Uint8Array, scan?: ScanOptions): Promise<OpenedPdf> {
  let proxy: PDFDocumentProxy;
  try {
    proxy = await pdfjs.getDocument({
      // pdf.js takes ownership of the buffer it is given, so it gets its own copy.
      data: bytes.slice(),
      cMapUrl: `${assets}cmaps/`,
      standardFontDataUrl: `${assets}standard_fonts/`,
      wasmUrl: `${assets}wasm/`,
      iccUrl: `${assets}iccs/`,
    }).promise;
  } catch (cause) {
    const name = (cause as { name?: string })?.name;
    throw new Error(
      name === 'PasswordException'
        ? 'Password-protected PDFs aren’t supported.'
        : 'Not a readable PDF.',
      { cause },
    );
  }
  const extracted = await extractDocument(pdfjs, proxy, bytes);
  if (scan && extracted.scanPages.length) {
    try {
      const { readScans } = await import('./ocr');
      const read = await readScans(proxy, extracted.scanPages, scan.key, scan.onProgress);
      for (const [i, page] of read) extracted.texts[i] = { ...extracted.texts[i], items: page.items, rules: page.rules, skew: page.skew };
    } catch (cause) {
      // The document still opens and can be filled by hand; only the found blanks are missing.
      console.warn('Scanned pages could not be read.', cause);
    }
  }
  return { ...extracted, proxy };
}

export { pdfjs };

/** Renders the first page as a small JPEG for previews. */
export async function renderThumb(proxy: PDFDocumentProxy, width = 360): Promise<string> {
  const page = await proxy.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.82);
}
