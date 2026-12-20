/**
 * Reads one scanned page (a page that is only a picture) into the same data a real page gives:
 * text runs and ruled lines in page units. Renders the page, turns it upright when its content sits
 * sideways or upside down (src/engine/orient.ts), straightens it, finds its lines in the pixels
 * (src/engine/raster.ts), reads the words (a recogniser passed in), and joins the two
 * (src/engine/ocrLayout.ts).
 *
 * Canvas creation and the recogniser are passed in so the same code runs in the browser
 * (src/pdf/ocr.ts, a Web Worker) and in Node tests.
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import { composeScanPage, type OcrWord } from '../engine/ocrLayout';
import { guessTurn, textBand, turnUpright, turnVotes, type TurnGuess } from '../engine/orient';
import type { Turn } from '../engine/pages';
import { estimateSkew, faintThreshold, findRules, flatten, inkOf, textImage, toGray, toPgm, type PixelRules, type Raster } from '../engine/raster';
import { crop, mergeReread, missedRegions, placeWords } from '../engine/reread';
import type { RawTextItem, Rules } from '../engine/types';

/** What a scanned page reads as; stored per document so reopening skips the work. */
export interface ScanPage {
  items: RawTextItem[];
  rules: Rules;
  /** How far the scan is turned (radians); detection works on the straightened page. */
  skew: number;
  /**
   * How far the page's content sits turned clockwise on the page as shown, in degrees; absent when
   * upright. The items and rules are then those of the content turned upright (for a quarter turn, a
   * page as wide as the shown one is tall), and detection turns found blanks back onto the page as shown.
   */
  turn?: Turn;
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
  /** Page size in page units, as shown. */
  pageWidth: number;
  pageHeight: number;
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
  return { canvas, gray: grayOf(canvas.context, width, height), scale, pageWidth: base.width, pageHeight: base.height };
}

/** Lets a rendered page's canvas go; large canvases hold a lot of memory, on iOS until collected. */
export function release(rendered: RenderedPage): void {
  rendered.canvas.canvas.width = rendered.canvas.canvas.height = 0;
}

/** A rendered page evened out, with its ink and a guess at which way up its content sits. */
export interface ShownPage {
  /** The page evened out (paper near 255), as shown. */
  flat: Raster;
  threshold: number;
  ink: Raster;
  guess: TurnGuess;
}

/** Evens out a rendered page and guesses from its letters which way up it is, before anything is read. */
export function lookAt(rendered: RenderedPage): ShownPage {
  const { image: flat, threshold } = flatten(rendered.gray);
  const ink = inkOf(flat, threshold);
  return { flat, threshold, ink, guess: guessTurn(turnVotes(ink, rendered.scale)) };
}

/** A scanned page turned upright and straightened, with the lines and boxes found in its pixels; what text recognition starts from. */
export interface PageLines {
  /** The upright, straightened page evened out (paper near 255). */
  flat: Raster;
  /** Its ink, with the lines and boxes found erased, so only words and marks are left. */
  ink: Raster;
  lines: PixelRules;
  skew: number;
  turn: Turn;
}

/**
 * Turns a rendered page upright, straightens it and finds its lines and boxes. `turn` is how far its
 * content sits turned clockwise, by default the guess from its letters. Lets the page's canvas go.
 */
export function readLines(rendered: RenderedPage, makeCanvas: MakeCanvas, shown = lookAt(rendered), turn: Turn = shown.guess.turn): PageLines {
  const { scale } = rendered;
  let flat = turnUpright(shown.flat, turn);
  let ink = turnUpright(shown.ink, turn);
  let { threshold } = shown;
  const skew = estimateSkew(ink);
  if (Math.abs(skew) >= MIN_SKEW) {
    const { width, height } = ink;
    const straight = makeCanvas(width, height);
    const c = straight.context;
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, width, height);
    c.translate(width / 2, height / 2);
    // The quarter turns and the slant undone in one draw, so the picture is resampled once.
    c.rotate(-skew - (turn * Math.PI) / 180);
    c.drawImage(rendered.canvas.canvas as never, -rendered.gray.width / 2, -rendered.gray.height / 2);
    const gray = grayOf(c, width, height);
    straight.canvas.width = straight.canvas.height = 0;
    ({ image: flat, threshold } = flatten(gray));
    ink = inkOf(flat, threshold);
  }
  release(rendered);
  const lines = findRules(ink, scale, inkOf(flat, faintThreshold(threshold)));
  return { flat, ink, lines, skew, turn };
}

/** Confidence summed over the real words read: words of three or more letters or digits. */
function wordScore(words: OcrWord[]): number {
  return words.reduce((sum, w) => sum + ((w.text.match(/[A-Za-z0-9]/g)?.length ?? 0) >= 3 ? w.conf : 0), 0);
}

/**
 * Settles a doubtful guess at which way up a page is by reading its densest strip of text both ways:
 * text the right way up comes back as confident words, upside down as unsure fragments. A reading
 * that is not clearly better (half as good again) changes nothing, and a page that might be upright
 * stays upright, so a page with little to read is never turned on noise.
 */
export async function settleTurn(shown: ShownPage, scale: number, recognize: Recognize): Promise<Turn> {
  const { turn, other } = shown.guess;
  const down = turn % 180 !== 0;
  const band = textBand(shown.ink, scale, down);
  const { width, height } = shown.ink;
  const box = down ? { x: band.from, y: 0, w: band.to - band.from, h: height } : { x: 0, y: band.from, w: width, h: band.to - band.from };
  const sample = turnUpright(textImage(crop(shown.flat, box), crop(shown.ink, box)), turn);
  const as = wordScore(await recognize(toPgm(sample), 'page'));
  const flipped = wordScore(await recognize(toPgm(turnUpright(sample, 180)), 'page'));
  const clearly = (a: number, b: number) => a > 1.5 * b + 50;
  if (other === 0) return clearly(as, flipped) ? turn : other;
  return clearly(flipped, as) ? other : turn;
}

/** Turns a rendered page upright, straightens it, finds its lines, reads its words and joins them into page text. */
export async function analysePage(rendered: RenderedPage, makeCanvas: MakeCanvas, recognize: Recognize): Promise<ScanPage> {
  const { scale } = rendered;
  const shown = lookAt(rendered);
  const turned = shown.guess.sure ? shown.guess.turn : await settleTurn(shown, scale, recognize);
  const { flat, ink, lines, skew, turn } = readLines(rendered, makeCanvas, shown, turned);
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
  const pageWidth = turn % 180 ? rendered.pageHeight : rendered.pageWidth;
  const { items, rules } = composeScanPage(words, lines, scale, pageWidth, ink);
  return turn ? { items, rules, skew, turn } : { items, rules, skew };
}

export async function readScanPage(page: PDFPageProxy, makeCanvas: MakeCanvas, recognize: Recognize): Promise<ScanPage> {
  return analysePage(await renderPage(page, makeCanvas), makeCanvas, recognize);
}
