/**
 * Reads scanned pages in the browser, fully offline. Text recognition is tesseract.js running in
 * Web Workers, with its worker, WebAssembly core and English data served from this site under
 * ./ocr/ (vite.config.ts copies them there); nothing is fetched from elsewhere.
 *
 * Results are cached per page and per file (src/state/scanCache.ts), so reopening a scan,
 * downloading it again or editing its pages skips the work.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import { loadFile, loadPage, scanKey, storePage } from '../state/scanCache';
import { analysePage, release, renderPage, wordsOf, type MakeCanvas, type Recognize, type ScanPage } from './scan';

const assets = new URL('./ocr/', document.baseURI).href;

/** WebAssembly SIMD support: the same one-instruction probe module wasm-feature-detect uses. */
const simd = WebAssembly.validate(
  new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]),
);

/** Page layout analysis for whole pages, a single text line for second looks (see src/engine/reread.ts). */
const PAGE_MODE = { page: '3', line: '7' } as const;

type Mode = keyof typeof PAGE_MODE;

interface Slot {
  worker: Worker;
  mode: Mode | null;
}

/** A few recognisers shared by the pages being read; each runs one picture at a time. */
class Pool {
  private idle: Slot[] = [];
  private waiting: ((slot: Slot) => void)[] = [];
  private started: Promise<Slot>[] = [];

  constructor(private readonly size: number) {}

  private async spawn(): Promise<Slot> {
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${assets}worker.min.js`,
      // The core finds its .wasm next to the worker script, which is why both live in ./ocr/.
      corePath: `${assets}${simd ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js'}`,
      langPath: assets,
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
    });
    await worker.setParameters({ user_defined_dpi: '300' });
    return { worker, mode: null };
  }

  private acquire(): Promise<Slot> {
    const free = this.idle.pop();
    if (free) return Promise.resolve(free);
    if (this.started.length < this.size) {
      const slot = this.spawn();
      this.started.push(slot);
      return slot;
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private release(slot: Slot): void {
    const next = this.waiting.shift();
    if (next) next(slot);
    else this.idle.push(slot);
  }

  recognize: Recognize = async (pgm, mode) => {
    const slot = await this.acquire();
    try {
      if (slot.mode !== mode) {
        await slot.worker.setParameters({ tessedit_pageseg_mode: PAGE_MODE[mode] as never });
        slot.mode = mode;
      }
      // Typed as Buffer, but the browser build takes any byte array (loadImage copies it).
      const { data } = await slot.worker.recognize(pgm as never, {}, { blocks: true, text: false });
      return wordsOf(data as never);
    } finally {
      this.release(slot);
    }
  };

  async close(): Promise<void> {
    await Promise.all(this.started.map((s) => s.then((slot) => slot.worker.terminate()).catch(() => undefined)));
  }
}

const makeCanvas: MakeCanvas = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable.');
  return { canvas, context };
};

/** How many pages to read at once: two on capable devices, one where memory or cores are short. */
function concurrency(pages: number): number {
  const cores = navigator.hardwareConcurrency || 2;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  return Math.max(1, Math.min(pages, memory < 4 ? 1 : 2, Math.floor(cores / 2)));
}

/**
 * Reads the given pages (0-based) of a document. A file read before comes straight from the cache;
 * otherwise each page is drawn, and a page already read in another file (a saved copy, or this file
 * before a page edit) is reused, so only new pages go through recognition.
 * `onProgress` gets the number of pages done and the total.
 */
export async function readScans(
  proxy: PDFDocumentProxy,
  pages: number[],
  bytes: Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<Map<number, ScanPage>> {
  const fileKey = await scanKey(bytes);
  const out = await loadFile(fileKey);
  const todo = pages.filter((i) => !out.has(i));
  if (!todo.length) return out;

  let done = pages.length - todo.length;
  onProgress?.(done, pages.length);
  const width = concurrency(todo.length);
  // Recognisers start on the first page that needs one, so pages found in the cache cost no download.
  const pool = new Pool(width);
  const queue = [...todo];
  const reader = async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const page = await proxy.getPage(i + 1);
      const rendered = await renderPage(page, makeCanvas);
      const pageKey = fileKey && `${rendered.gray.width}x${rendered.gray.height}:${await scanKey(rendered.gray.data)}`;
      let read = await loadPage(pageKey);
      if (read) release(rendered);
      else read = await analysePage(rendered, makeCanvas, pool.recognize);
      page.cleanup();
      out.set(i, read);
      await storePage(fileKey, i, pageKey, read);
      onProgress?.(++done, pages.length);
    }
  };
  try {
    await Promise.all(Array.from({ length: width }, reader));
  } finally {
    queue.length = 0;
    await pool.close();
  }
  return out;
}

/**
 * Lists pages already read under another file: the same document rewritten with those pages turned
 * to show upright (src/pdf/pdfjs.ts), so opening that file later needs no drawing or recognition.
 * Stored under the file's own page names, since the pages as drawn there were never fingerprinted.
 */
export async function keepScans(bytes: Uint8Array, pages: Map<number, ScanPage>): Promise<void> {
  const fileKey = await scanKey(bytes);
  for (const [index, page] of pages) await storePage(fileKey, index, `${fileKey}:${index}`, page);
}
