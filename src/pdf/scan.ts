/**
 * Reads one scanned page (a page that is only a picture) into the same data a real page gives:
 * text runs and ruled lines in page units. Renders the page, straightens it, finds its lines in
 * the pixels (src/engine/raster.ts), reads the words (a recogniser passed in), and joins the two
 * (src/engine/ocrLayout.ts).
 *
 * Canvas creation and the recogniser are passed in so the same code runs in the browser
 * (src/pdf/ocr.ts, a Web Worker) and in Node tests.
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import { composeScanPage, type OcrWord } from '../engine/ocrLayout';
import { estimateSkew, faintThreshold, findRules, flatten, inkOf, textImage, toGray, toPgm, type Raster } from '../engine/raster';
import { crop, mergeReread, missedRegions, placeWords } from '../engine/reread';
import type { RawTextItem, Rules } from '../engine/types';

/** What a scanned page reads as; stored per document so reopening skips the work. */
export interface ScanPage {
  items: RawTextItem[];
  rules: Rules;
  /** How far the scan is turned (radians); detection works on the straightened page. */
  skew: number;
}

interface CanvasLike {
  width: number;
  height: number;
}
interface Context2D {
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  drawImage(image: never, x: number, y: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
}
export type MakeCanvas = (width: number, height: number) => { canvas: CanvasLike; context: Context2D };

/**
 * Reads the words in a grayscale picture given as binary PGM bytes. Coordinates in pixels of that
 * picture. `mode` 'page' finds the layout itself; 'line' reads the picture as one line of text.
 */
export type Recognize = (pgm: Uint8Array, mode: 'page' | 'line') => Promise<OcrWord[]>;

/** Rendering resolution: about 300 dpi, the resolution text recognition is tuned for. */
const DPI = 300;
const MAX_PIXELS = 12_000_000;
/** Turns smaller than this are left alone; straightening would only soften the picture. */
const MIN_SKEW = (0.05 * Math.PI) / 180;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** The parts of a tesseract.js result this module reads (output option `blocks: true`). */
export interface TesseractBlocks {
  blocks: { paragraphs: { lines: { baseline: Box; words: { text: string; confidence: number; bbox: Box }[] }[] }[] }[] | null;
}

/** Flattens a tesseract.js result into words, each with its line's baseline evaluated at the word's centre. */
export function wordsOf(result: TesseractBlocks): OcrWord[] {
  const out: OcrWord[] = [];
  let line = 0;
  for (const block of result.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const l of para.lines) {
        const b = l.baseline;
        const slope = b.x1 > b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0;
        for (const w of l.words) {
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          out.push({ text: w.text, conf: w.confidence, ...w.bbox, baseline: b.y0 + (cx - b.x0) * slope, line });
        }
        line++;
      }
    }
  }
  return out;
}

function grayOf(context: Context2D, width: number, height: number) {
  return toGray(context.getImageData(0, 0, width, height).data, width, height);
}

/** A scanned page drawn at reading resolution: its canvas and the grayscale picture taken from it. */
export interface RenderedPage {
  canvas: ReturnType<MakeCanvas>;
  gray: Raster;
  /** Pixels per page unit. */
  scale: number;
  /** Page width in page units. */
  pageWidth: number;
}

/** Draws a page at about 300 dpi. The picture also identifies the page for the cache (src/pdf/ocr.ts). */
export async function renderPage(page: PDFPageProxy, makeCanvas: MakeCanvas): Promise<RenderedPage> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const width = Math.round(viewport.width);
  const height = Math.round(viewport.height);
  const canvas = makeCanvas(width, height);
  canvas.context.fillStyle = '#ffffff';
  canvas.context.fillRect(0, 0, width, height);
  await page.render({ canvas: canvas.canvas as never, canvasContext: canvas.context as never, viewport }).promise;
  return { canvas, gray: grayOf(canvas.context, width, height), scale, pageWidth: base.width };
}

/** Lets a rendered page's canvas go; large canvases hold a lot of memory, on iOS until collected. */
export function release(rendered: RenderedPage): void {
  rendered.canvas.canvas.width = rendered.canvas.canvas.height = 0;
}

/** Straightens a rendered page, finds its lines, reads its words and joins them into page text. */
export async function analysePage(rendered: RenderedPage, makeCanvas: MakeCanvas, recognize: Recognize): Promise<ScanPage> {
  const { scale } = rendered;
  const { width, height } = rendered.gray;
  let gray = rendered.gray;
  let { image: flat, threshold } = flatten(gray);
  let ink = inkOf(flat, threshold);
  const skew = estimateSkew(ink);
  if (Math.abs(skew) >= MIN_SKEW) {
    const straight = makeCanvas(width, height);
    const c = straight.context;
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, width, height);
    c.translate(width / 2, height / 2);
    c.rotate(-skew);
    c.drawImage(rendered.canvas.canvas as never, -width / 2, -height / 2);
    gray = grayOf(c, width, height);
    straight.canvas.width = straight.canvas.height = 0;
    ({ image: flat, threshold } = flatten(gray));
    ink = inkOf(flat, threshold);
  }
  release(rendered);

  const lines = findRules(ink, scale, inkOf(flat, faintThreshold(threshold)));
  const text = textImage(flat, ink);
  const pass1 = await recognize(toPgm(text), 'page');
  // Second look at ink the page pass skipped or was unsure of, one line at a time.
  let nextLine = pass1.reduce((m, w) => Math.max(m, w.line + 1), 0);
  const reread: OcrWord[] = [];
  for (const box of missedRegions(ink, pass1, scale)) {
    const got = placeWords(await recognize(toPgm(crop(text, box)), 'line'), box, nextLine);
    nextLine = got.reduce((m, w) => Math.max(m, w.line + 1), nextLine);
    reread.push(...got);
  }
  const words = mergeReread(pass1, reread);
  const { items, rules } = composeScanPage(words, lines, scale, rendered.pageWidth, ink);
  return { items, rules, skew };
}

export async function readScanPage(page: PDFPageProxy, makeCanvas: MakeCanvas, recognize: Recognize): Promise<ScanPage> {
  return analysePage(await renderPage(page, makeCanvas), makeCanvas, recognize);
}
