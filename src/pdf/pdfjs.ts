/**
 * Browser-side setup for the PDF renderer: worker, bundled data files, and opening a document.
 * Everything pdf.js needs is served from this site; nothing is fetched from elsewhere.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractDocument, type ExtractedDocument } from './extract';
import { withReading } from '../engine/scanFrame';
import type { PageSource, Turn } from '../engine/pages';
import { viewportOf } from './orient';
import type { ScanPage } from './scan';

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
  /** Set when pages were turned to show upright (OpenOptions scan.upright): the file to keep in place of the one given. */
  bytes?: Uint8Array;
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
  scan?: {
    onProgress?: (done: number, total: number) => void;
    /**
     * Turns scanned pages whose content sits sideways or upside down so they show upright, rewriting
     * the file (the result's `bytes`). Only for a file just brought in, since answers placed on a saved
     * document sit on its pages as they are shown; never for a protected or signed file. A page left
     * sideways is left unread (src/engine/scanFrame.ts withReading).
     */
    upright?: boolean;
  };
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
  let extracted = await extractDocument(pdfjs, proxy, bytes, { password });
  let turned: Uint8Array | undefined;
  if (opts.scan && extracted.scanPages.length) {
    try {
      // Loaded only here, so text PDFs never fetch the recogniser.
      const { readScans, keepScans } = await import('./ocr');
      const read = await readScans(proxy, extracted.scanPages, bytes, opts.scan.onProgress);
      if (opts.scan.upright && password === undefined && !extracted.hasDigitalSignature && [...read.values()].some((p) => p.turn)) {
        const upright = await showUpright(bytes, read, extracted.pages.length).catch(() => null);
        if (upright) {
          await proxy.loadingTask.destroy();
          ({ proxy, extracted } = upright);
          turned = upright.bytes;
          for (const [i, page] of read) if (page.turn) read.set(i, { items: page.items, rules: page.rules, skew: page.skew });
          void keepScans(turned, read);
        }
      }
      for (const [i, page] of read) extracted.texts[i] = withReading(extracted.texts[i], page);
    } catch (cause) {
      // The document still opens and can be filled by hand; only the found blanks are missing.
      console.warn('Scanned pages could not be read.', cause);
    }
  }
  return { ...extracted, proxy, password, ...(turned && { bytes: turned }) };
}

/**
 * The file with every page whose content was read turned (src/pdf/scan.ts) turned back so it shows
 * upright, as the page strip's turn buttons would, opened again. The file's dates are kept, so
 * bringing in the same file again gives the same bytes and finds the copy already in the library.
 */
async function showUpright(bytes: Uint8Array, read: Map<number, ScanPage>, count: number) {
  const { applyPagePlan } = await import('../engine/pageEdit');
  const plan: PageSource[] = Array.from({ length: count }, (_, index) => ({ from: 'doc', index, turn: ((360 - (read.get(index)?.turn ?? 0)) % 360) as Turn }));
  const turned = await applyPagePlan(bytes, plan, undefined, { keepDates: true });
  const proxy = await pdfjs.getDocument({ data: turned.slice(), ...assetOptions() }).promise;
  try {
    return { bytes: turned, proxy, extracted: await extractDocument(pdfjs, proxy, turned) };
  } catch (cause) {
    await proxy.loadingTask.destroy();
    throw cause;
  }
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
