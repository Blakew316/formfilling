/**
 * Browser-side setup for the PDF renderer: worker, bundled data files, and opening a document.
 * Everything pdf.js needs is served from this site; nothing is fetched from elsewhere.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractDocument, type ExtractedDocument } from './extract';
import { viewportOf } from './orient';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const assets = new URL('./pdfjs/', document.baseURI).href;

/** Where pdf.js finds its on-demand data (character maps, fallback fonts, image decoders), served by this site. */
export function assetOptions() {
  return {
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
  };
}

export interface OpenedPdf extends ExtractedDocument {
  proxy: PDFDocumentProxy;
  /**
   * Undefined for an unencrypted file. For an encrypted one, the password that opened it:
   * '' when it opens without one (only editing or printing is restricted).
   */
  password?: string;
}

export interface OpenOptions {
  /** Tried first, for a file already unlocked this session. */
  password?: string;
  /** Asks the person for the password; `retry` is true after a wrong one. Resolve null to give up. */
  askPassword?: (retry: boolean) => Promise<string | null>;
  /**
   * Read pages that are only a picture with text recognition (src/pdf/ocr.ts), so detection works on
   * them; without it they are left without text. Gets the pages done and the total as it goes.
   */
  scan?: { onProgress?: (done: number, total: number) => void };
}

/** Thrown when the person closes the password prompt; callers stop quietly. */
export class OpenCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'OpenCancelled';
  }
}

/**
 * Opens a PDF for display and analysis, asking for the password when the file is protected.
 * Throws an Error with a message fit to show the person when the file cannot be read.
 */
export async function openPdf(bytes: Uint8Array, opts: OpenOptions = {}): Promise<OpenedPdf> {
  let proxy: PDFDocumentProxy;
  let password: string | undefined;
  let cancelled = false;
  const task = pdfjs.getDocument({
    // pdf.js takes ownership of the buffer it is given, so it gets its own copy.
    data: bytes.slice(),
    password: opts.password,
    ...assetOptions(),
  });
  // pdf.js only asks when the file is protected and the password it has (if any) does not open it.
  let asked = false;
  task.onPassword = (update: (password: string) => void, reason: number) => {
    asked = true;
    const retry = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
    if (!opts.askPassword) {
      task.destroy();
      return;
    }
    opts.askPassword(retry).then(
      (answer) => {
        if (answer === null) {
          cancelled = true;
          task.destroy();
        } else {
          password = answer;
          update(answer);
        }
      },
      () => task.destroy(),
    );
  };
  try {
    proxy = await task.promise;
  } catch (cause) {
    if (cancelled) throw new OpenCancelled();
    const name = (cause as { name?: string })?.name;
    throw new Error(name === 'PasswordException' || (asked && !opts.askPassword) ? 'This PDF needs a password.' : 'Not a readable PDF.', { cause });
  }
  if (!asked) password = (await isEncrypted(proxy)) ? (opts.password ?? '') : undefined;
  const extracted = await extractDocument(pdfjs, proxy, bytes, { password });
  if (opts.scan && extracted.scanPages.length) {
    try {
      // Loaded only here, so text PDFs never fetch the recogniser.
      const { readScans } = await import('./ocr');
      const read = await readScans(proxy, extracted.scanPages, bytes, opts.scan.onProgress);
      for (const [i, page] of read) extracted.texts[i] = { ...extracted.texts[i], items: page.items, rules: page.rules, skew: page.skew };
    } catch (cause) {
      // The document still opens and can be filled by hand; only the found blanks are missing.
      console.warn('Scanned pages could not be read.', cause);
    }
  }
  return { ...extracted, proxy, password };
}

async function isEncrypted(proxy: PDFDocumentProxy): Promise<boolean> {
  try {
    const meta = (await proxy.getMetadata()) as { info?: { EncryptFilterName?: string | null } };
    return !!meta.info?.EncryptFilterName;
  } catch {
    return false;
  }
}

export { pdfjs };

/**
 * Renders a page (the first unless told otherwise) as a small JPEG for previews, turned as the editor shows it
 * (`turn`, from the page's PageInfo).
 */
export async function renderThumb(proxy: PDFDocumentProxy, width = 360, pageNumber = 1, turn?: number): Promise<string> {
  const page = await proxy.getPage(pageNumber);
  const base = viewportOf(page, 1, turn);
  const viewport = viewportOf(page, width / base.width, turn);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  try {
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    // iOS counts canvas memory until collection; a zero-size canvas gives it back now.
    canvas.width = canvas.height = 0;
  }
}
