/**
 * Turns a pdf.js document into the plain data the engine works on.
 *
 * This is the only place that knows pdf.js object shapes. It takes the pdf.js
 * module as an argument so the same code runs in the browser build and in the
 * Node build used by the tests.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { classifyBlank } from '../engine/classify';
import type { PageText } from '../engine/detect';
import { joinChoice, toExportValue } from '../engine/choice';
import { applyMatrix, multiply } from '../engine/geometry';
import { parseTurned, TURNED_KEY } from '../engine/pages';
import type { CharWidthLookup, FormWidget, Matrix, PageInfo, RawTextItem, Rect, Rules } from '../engine/types';
import { chooseTurn, turnCounts, viewportOf } from './orient';
import { needsRendering } from './rawPdf';
import { readSeal, type SealInfo } from './seal';

type PdfJs = typeof import('pdfjs-dist');

export interface ExtractedDocument {
  pages: PageInfo[];
  texts: PageText[];
  widgets: FormWidget[];
  /** True when the file is digitally signed (a DocuSign seal, a certified document): editing voids it (src/pdf/seal.ts). */
  hasDigitalSignature: boolean;
  /** Adobe usage rights (every IRS form): not a signature, and shown nowhere. */
  usageRights: boolean;
  /** An XFA-only form: its fields live in Adobe's XFA data, which cannot be read here, and its pages say "Please wait...". */
  xfaOnly: boolean;
  /** Pages that are only a picture (scanned or photographed), with no text to read; src/pdf/ocr.ts reads them. */
  scanPages: number[];
}

/** A page with fewer readable characters than this, mostly covered by a picture, is treated as a scan. */
const SCAN_MAX_CHARS = 200;
/** Share of the page a picture must cover for it to count as a scan. */
const SCAN_MIN_COVER = 0.5;

/** Path commands inside constructPath data (pdf.js DrawOPS). */
const MOVE = 0, LINE = 1, CURVE = 2, QUAD = 3, CLOSE = 4;

/** What is drawn on a page besides its text and rules, in page units (src/engine/detect.ts PageText images, inks). */
interface Marks {
  images: Rect[];
  inks: Rect[];
}

/**
 * Where pictures and hand-drawn ink are on the page. Pictures: scanned pages, logos, and ink such as a
 * signature already placed on a line as a picture, also inside annotations (a stamped signature). Ink: a path
 * drawn the way a hand writes (pen strokes, a signature drawn in another app or with this app's pen, an Ink
 * annotation), told by inkBox from the lines, boxes and round shapes a form prints. Only Ink annotations
 * (`inkAnnotations`, by id) are read for drawn ink: a note's icon or a stamp's frame is no one's writing.
 */
async function marksOn(pdfjs: PdfJs, page: PDFPageProxy, view: Matrix, inkAnnotations: Set<string>): Promise<Marks> {
  const paints = new Set([
    pdfjs.OPS.paintImageXObject,
    pdfjs.OPS.paintInlineImageXObject,
    pdfjs.OPS.paintImageMaskXObject,
    pdfjs.OPS.paintImageXObjectRepeat,
  ]);
  const out: Marks = { images: [], inks: [] };
  try {
    const ops = await page.getOperatorList();
    const stack: Matrix[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    // The annotations being drawn, innermost last, and whether each is one whose paths are ink.
    const annotations: boolean[] = [];
    const asMatrix = (m: unknown): Matrix | null => (Array.isArray(m) || ArrayBuffer.isView(m) ? (Array.from(m as ArrayLike<number>) as Matrix) : null);
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === pdfjs.OPS.save) stack.push(ctm);
      else if (fn === pdfjs.OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === pdfjs.OPS.transform) ctm = multiply(ctm, args as Matrix);
      else if (fn === pdfjs.OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        const m = asMatrix(args[0]);
        if (m) ctm = multiply(ctm, m);
      } else if (fn === pdfjs.OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
      else if (fn === pdfjs.OPS.beginAnnotation) {
        // An annotation's appearance is drawn from the page's own space, placed by its two matrices.
        stack.push(ctm);
        annotations.push(inkAnnotations.has(String(args[0])));
        const t = asMatrix(args[2]);
        const m = asMatrix(args[3]);
        ctm = t && m ? multiply(t, m) : [1, 0, 0, 1, 0, 0];
      } else if (fn === pdfjs.OPS.endAnnotation) {
        ctm = stack.pop() ?? ctm;
        annotations.pop();
      } else if (paints.has(fn)) {
        // Images are drawn into the unit square of the current transform.
        const m = multiply(view, ctm);
        const pts = [applyMatrix(m, 0, 0), applyMatrix(m, 1, 0), applyMatrix(m, 0, 1), applyMatrix(m, 1, 1)];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        out.images.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
      } else if (fn === pdfjs.OPS.constructPath && args[0] !== pdfjs.OPS.endPath && (!annotations.length || annotations[annotations.length - 1])) {
        // A path ended without painting (a clip region) draws nothing.
        const raw = Array.isArray(args[1]) ? args[1][0] : args[1];
        const ink = raw && typeof raw.length === 'number' ? inkBox(Array.from(raw as ArrayLike<number>), multiply(view, ctm)) : null;
        if (ink) out.inks.push(ink);
      }
    }
  } catch {
    // Unreadable drawing commands: treat as nothing drawn, so the page is handled as a normal page.
  }
  return out;
}

/** How often a path turns up and down before it reads as handwriting: a box, a ring or a tick turns twice at most. */
const INK_TURNS = 4;

/**
 * The box on the page of a path drawn the way a hand writes, or null for what a form prints: a path of level
 * and upright lines only (a rule, a box, a table), or one that turns up and down fewer than INK_TURNS times (a
 * rounded frame, a ring, a tick, a sign-here X). Ink is at least 10 pt wide and 4 pt tall, so a row of dots
 * printed as a leader is not ink either. `m` takes the path's points to the page.
 */
function inkBox(data: number[], m: Matrix): Rect | null {
  let shaped = false;
  let turns = 0;
  let heading = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let last: [number, number] | null = null;
  // One point of the path, taken to the page: where it reaches, and whether the path turns up or down there.
  const reach = (x: number, y: number) => {
    const p = applyMatrix(m, x, y);
    [x0, y0, x1, y1] = [Math.min(x0, p[0]), Math.min(y0, p[1]), Math.max(x1, p[0]), Math.max(y1, p[1])];
    const dy = last ? p[1] - last[1] : 0;
    if (Math.abs(dy) >= 0.25) {
      if (heading && Math.sign(dy) !== heading) turns++;
      heading = Math.sign(dy);
    }
    const from = last;
    last = p;
    return from;
  };
  for (let k = 0; k < data.length; ) {
    const op = data[k++];
    if (op === MOVE || op === LINE) {
      const from = reach(data[k], data[k + 1]);
      k += 2;
      if (op === LINE && from && Math.abs(last![0] - from[0]) > 0.1 && Math.abs(last![1] - from[1]) > 0.1) shaped = true;
    } else if (op === CURVE || op === QUAD) {
      const n = op === CURVE ? 3 : 2;
      for (let j = 0; j < n; j++) reach(data[k + 2 * j], data[k + 2 * j + 1]);
      k += 2 * n;
      shaped = true;
    } else if (op !== CLOSE) break;
  }
  const w = x1 - x0;
  const h = y1 - y0;
  return shaped && turns >= INK_TURNS && w >= 10 && h >= 4 ? { x: x0, y: y0, w, h } : null;
}

/** Share of the page covered by pictures. */
function imageCover(images: Rect[], area: number): number {
  return Math.min(1, images.reduce((n, r) => n + (r.w * r.h) / area, 0));
}

/** Reads real glyph widths out of the page's drawing commands, so blanks inside a longer run can be located exactly. */
async function glyphWidths(pdfjs: PdfJs, page: PDFPageProxy): Promise<CharWidthLookup> {
  const table = new Map<string, Map<string, number>>();
  try {
    const ops = await page.getOperatorList();
    const stack: string[] = [];
    let font = '';
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === pdfjs.OPS.save) stack.push(font);
      else if (fn === pdfjs.OPS.restore) font = stack.pop() ?? font;
      else if (fn === pdfjs.OPS.setFont) font = String(args[0]);
      else if (fn === pdfjs.OPS.showText) {
        let widths = table.get(font);
        if (!widths) table.set(font, (widths = new Map()));
        for (const glyph of args[0] as unknown[]) {
          const g = glyph as { unicode?: string; width?: number } | null;
          if (g && typeof g === 'object' && typeof g.unicode === 'string' && typeof g.width === 'number') {
            widths.set(g.unicode, g.width);
          }
        }
      }
    }
  } catch {
    // Width data is an accuracy improvement only; detection falls back to estimates.
  }
  return (fontName, ch) => table.get(fontName)?.get(ch);
}

/**
 * Collects horizontal and vertical lines and small squares from the page's drawing commands.
 * Thin filled rectangles and stroked segments both count as lines; stroked or filled rectangles
 * contribute their four edges, so table cells are found however the PDF happened to draw them.
 */
async function extractRules(pdfjs: PdfJs, page: PDFPageProxy, view: Matrix): Promise<Rules> {
  const rules: Rules = { h: [], v: [], boxes: [] };
  try {
    const ops = await page.getOperatorList();
    const stack: Matrix[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    const addBox = (pts: [number, number][]) => {
      const m = multiply(view, ctm);
      const tp = pts.map(([x, y]) => applyMatrix(m, x, y));
      const xs = tp.map((p) => p[0]);
      const ys = tp.map((p) => p[1]);
      const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
      const w = x2 - x1, h = y2 - y1;
      // Short vertical strokes count too: comb boxes are often ticks standing on a line.
      if (w <= 2.5 && h > 3) rules.v.push({ x: (x1 + x2) / 2, y1, y2 });
      else if (h <= 2.5 && w > 6) rules.h.push({ y: (y1 + y2) / 2, x1, x2 });
      else if (w >= 4 && w <= 14 && h >= 4 && h <= 14 && Math.abs(w - h) < 2.5) rules.boxes.push({ x: x1, y: y1, w, h });
      else {
        // Other small rectangles are usually comb boxes (one character each). Every corner must be a
        // corner of the box, so curved shapes such as logo lettering are not mistaken for one.
        const corners = tp.every(([x, y]) => Math.min(Math.abs(x - x1), Math.abs(x - x2)) < 0.5 && Math.min(Math.abs(y - y1), Math.abs(y - y2)) < 0.5);
        if (corners && tp.length >= 4 && w >= 4 && h >= 4 && w <= 30 && h <= 30) (rules.cells ??= []).push({ x: x1, y: y1, w, h });
        if (w > 14 && h > 6 && w < 2000) {
          rules.h.push({ y: y1, x1, x2 }, { y: y2, x1, x2 });
          rules.v.push({ x: x1, y1, y2 }, { x: x2, y1, y2 });
        }
      }
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === pdfjs.OPS.save) stack.push(ctm);
      else if (fn === pdfjs.OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === pdfjs.OPS.transform) ctm = multiply(ctm, args as Matrix);
      else if (fn === pdfjs.OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (Array.isArray(args[0]) || ArrayBuffer.isView(args[0])) ctm = multiply(ctm, Array.from(args[0] as ArrayLike<number>) as Matrix);
      } else if (fn === pdfjs.OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
      else if (fn === pdfjs.OPS.constructPath) {
        // A path ended without painting (a clip region) draws nothing: it is never a line on the page.
        if (args[0] === pdfjs.OPS.endPath) continue;
        const raw = Array.isArray(args[1]) ? args[1][0] : args[1];
        if (!raw || typeof raw.length !== 'number') continue;
        const data = Array.from(raw as ArrayLike<number>);
        let pts: [number, number][] = [];
        const flush = () => {
          if (pts.length >= 2) addBox(pts);
          pts = [];
        };
        for (let k = 0; k < data.length; ) {
          const op = data[k++];
          if (op === MOVE) {
            flush();
            pts.push([data[k++], data[k++]]);
          } else if (op === LINE) pts.push([data[k++], data[k++]]);
          else if (op === CURVE) {
            pts.push([data[k + 4], data[k + 5]]);
            k += 6;
          } else if (op === QUAD) {
            pts.push([data[k + 2], data[k + 3]]);
            k += 4;
          } else if (op === CLOSE) flush();
          else break;
        }
        flush();
      }
    }
  } catch {
    // Without line data, grid detection is simply skipped.
  }
  return rules;
}

/** The page's text runs in page units, keeping only text upright on the page as shown. */
function extractText(pdfjs: PdfJs, runs: readonly unknown[], transform: Matrix): RawTextItem[] {
  const items: RawTextItem[] = [];
  for (const raw of runs) {
    const it = raw as { str?: string; transform: number[]; width: number; fontName: string };
    if (!it.str) continue;
    const m = pdfjs.Util.transform(transform, it.transform) as number[];
    // Text that is not upright on the displayed page cannot be a blank someone types on. Slanted
    // (faux-italic) text still counts: its baseline runs level and only its strokes lean, so its size
    // is its height alone.
    const slant = Math.abs(m[2]) > 0.01;
    if (Math.abs(m[1]) > 0.01 || m[0] <= 0 || (slant && Math.abs(m[2]) > Math.abs(m[3]) * 0.35)) continue;
    items.push({
      str: it.str,
      x: m[4],
      y: m[5],
      width: it.width,
      fontSize: slant ? Math.abs(m[3]) : Math.hypot(m[2], m[3]),
      fontName: it.fontName,
    });
  }
  return items;
}

interface WidgetAnnotation {
  id?: string;
  subtype?: string;
  /** A FreeText annotation's words, as pdf.js reads them from its appearance. */
  textContent?: string[];
  fieldType?: string;
  fieldName?: string;
  fieldValue?: unknown;
  rect: number[];
  alternativeText?: string;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string;
  options?: { exportValue: string; displayValue: string }[];
  multiSelect?: boolean;
  multiLine?: boolean;
  maxLen?: number;
  comb?: boolean;
  readOnly?: boolean;
  hidden?: boolean;
  defaultAppearanceData?: { fontSize?: number; fontColor?: ArrayLike<number> | null };
  borderColor?: ArrayLike<number> | null;
  backgroundColor?: ArrayLike<number> | null;
  borderStyle?: { width?: number };
}

/** A pdf.js colour (0-255 per channel; empty for transparent) as CSS. */
function cssColor(c: ArrayLike<number> | null | undefined): string | undefined {
  return c && c.length === 3 ? `rgb(${c[0]} ${c[1]} ${c[2]})` : undefined;
}

function toWidget(a: WidgetAnnotation, pageIndex: number, n: number, rect: number[]): FormWidget | null {
  if (!a.fieldName || a.hidden || a.pushButton) return null;
  const type = a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? 'select' : a.checkBox ? 'checkbox' : a.radioButton ? 'radio' : null;
  if (!type) return null;
  const hint = a.alternativeText || a.fieldName.split('.').pop()!.replace(/\[\d+\]/g, '').replace(/[_-]+/g, ' ');
  const c = classifyBlank(hint.replace(/([a-z])([A-Z])/g, '$1 $2'), '');
  const options = a.options?.map((o) => ({ value: o.exportValue, label: o.displayValue }));
  const raws = (Array.isArray(a.fieldValue) ? a.fieldValue : [a.fieldValue]).filter((v): v is string => typeof v === 'string');
  const multiple = type === 'select' && !!a.multiSelect;
  const value = type === 'select' ? joinChoice(raws.slice(0, multiple ? raws.length : 1).map((v) => toExportValue(options, v))) : raws[0] ?? '';
  return {
    id: `p${pageIndex}-w${n}`,
    page: pageIndex,
    rect: { x: rect[0], y: rect[1], w: rect[2] - rect[0], h: rect[3] - rect[1] },
    name: a.fieldName,
    type,
    // Only a name that clearly asks for the signer's own detail is filled on its own; "Landlord Name" is not.
    kind: type === 'text' && c.confidence === 'auto' ? c.kind : 'unknown',
    label: a.alternativeText || '',
    value,
    exportValue: a.exportValue ?? a.buttonValue,
    options,
    multiple: multiple || undefined,
    multiline: a.multiLine,
    maxLength: a.maxLen || undefined,
    comb: (type === 'text' && a.comb && !!a.maxLen) || undefined,
    readOnly: a.readOnly,
    fontSize: a.defaultAppearanceData?.fontSize || undefined,
    color: cssColor(a.defaultAppearanceData?.fontColor),
    borderColor: cssColor(a.borderColor),
    borderWidth: cssColor(a.borderColor) ? (a.borderStyle?.width ?? 1) : undefined,
    background: cssColor(a.backgroundColor),
  };
}

interface DocInfo {
  IsXFAPresent?: boolean;
  IsAcroFormPresent?: boolean;
  Custom?: unknown;
}

/**
 * An XFA-only form: XFA data and no ordinary fields (pdf.js counts a form as AcroForm only when it lists fields,
 * document signatures aside; IRS forms list both, and open as usual), or XFA data in a file whose catalog says
 * /NeedsRendering, which Adobe Reader draws from its XFA alone whatever fields it also lists. Only the last needs the
 * bytes searched (src/pdf/rawPdf.ts), so it is a promise.
 */
function xfaOnlyOf(info: DocInfo | undefined, bytes?: Uint8Array): Promise<boolean> {
  if (!info?.IsXFAPresent) return Promise.resolve(false);
  if (!info.IsAcroFormPresent) return Promise.resolve(true);
  return bytes ? needsRendering(bytes).catch(() => false) : Promise.resolve(false);
}

/** What the document information says about the whole file: an XFA-only form (xfaOnlyOf), and the pages turned by hand. */
async function documentInfo(doc: PDFDocumentProxy, bytes?: Uint8Array): Promise<{ xfaOnly: Promise<boolean>; turnedByHand: Set<number> }> {
  try {
    const { info } = (await doc.getMetadata()) as { info?: DocInfo };
    const custom = info?.Custom;
    const marked = custom instanceof Map ? custom.get(TURNED_KEY) : (custom as Record<string, unknown> | undefined)?.[TURNED_KEY];
    return { xfaOnly: xfaOnlyOf(info, bytes), turnedByHand: parseTurned(marked) };
  } catch {
    return { xfaOnly: Promise.resolve(false), turnedByHand: new Set() };
  }
}

/**
 * Collects page geometry, text and form widgets for every page. Reads pages one at a time to keep memory flat.
 * `password` is the one that opened an encrypted file, so its signatures can be read (src/pdf/seal.ts).
 * A page whose text mostly runs sideways or upside down is read turned upright (src/pdf/orient.ts), unless the
 * person turned it by hand. Whether the file is signed, and whether it is XFA-only, are read alongside the pages
 * and awaited after them: a file holding a signature loads pdf-lib to tell, which need not hold up its pages.
 */
export async function extractDocument(pdfjs: PdfJs, doc: PDFDocumentProxy, bytes?: Uint8Array, opts: { password?: string } = {}): Promise<ExtractedDocument> {
  const unsigned: SealInfo = { sealed: false, usageRights: false };
  // readSeal answers signed when it cannot read the file; a failure of its own is treated the same way.
  const sealing = bytes ? readSeal(bytes, opts.password).catch((): SealInfo => ({ sealed: true, usageRights: false })) : Promise.resolve(unsigned);
  const { xfaOnly, turnedByHand } = await documentInfo(doc, bytes);
  const out: ExtractedDocument = { pages: [], texts: [], widgets: [], hasDigitalSignature: false, usageRights: false, xfaOnly: false, scanPages: [] };
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const shown = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const counts = turnCounts(content.items, shown.transform as Matrix);
    const annotations = (await page.getAnnotations()) as WidgetAnnotation[];
    const inkAnnotations = new Set(annotations.flatMap((a) => (a.subtype === 'Ink' && a.id ? [a.id] : [])));
    let marks = await marksOn(pdfjs, page, shown.transform as Matrix, inkAnnotations);
    let turn = turnedByHand.has(i) ? 0 : chooseTurn(counts);
    // A scan is read by text recognition as the file shows it (src/pdf/ocr.ts): only a page with text enough of its own turns.
    if (turn && counts[turn] < SCAN_MAX_CHARS && imageCover(marks.images, shown.width * shown.height) >= SCAN_MIN_COVER) turn = 0;
    const viewport = turn ? viewportOf(page, 1, turn) : shown;
    const transform = viewport.transform as Matrix;
    if (turn) marks = await marksOn(pdfjs, page, transform, inkAnnotations);
    const { images } = marks;
    out.pages.push({ index: i, width: viewport.width, height: viewport.height, viewTransform: transform, ...(turn ? { turn } : {}) });

    // Words typed onto the page with another app's text tool, left there as an annotation, are writing too.
    const inks = [...marks.inks];
    for (const a of annotations) {
      if (a.subtype !== 'FreeText' || !(a.textContent ?? []).join('').trim()) continue;
      const [x1, y1] = applyMatrix(transform, a.rect[0], a.rect[1]);
      const [x2, y2] = applyMatrix(transform, a.rect[2], a.rect[3]);
      inks.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
    }
    const widgets: FormWidget[] = [];
    for (const a of annotations) {
      if (a.subtype !== 'Widget') continue;
      if (a.fieldType === 'Sig') continue;
      const [x1, y1] = applyMatrix(transform, a.rect[0], a.rect[1]);
      const [x2, y2] = applyMatrix(transform, a.rect[2], a.rect[3]);
      const rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
      const widget = toWidget(a, i, out.widgets.length + widgets.length, rect);
      if (widget) widgets.push(widget);
    }
    out.widgets.push(...widgets);

    const items = extractText(pdfjs, content.items, transform);
    const needsWidths = items.some((it) => /_{3,}/.test(it.str) && /[^_\s]/.test(it.str));
    out.texts.push({
      width: viewport.width,
      height: viewport.height,
      items,
      charWidth: needsWidths ? await glyphWidths(pdfjs, page) : undefined,
      rules: await extractRules(pdfjs, page, transform),
      ...(widgets.length ? { widgets: widgets.map((w) => w.rect) } : {}),
      ...(images.length ? { images } : {}),
      ...(inks.length ? { inks } : {}),
    });
    const chars = items.reduce((n, it) => n + (it.fontSize >= 3 ? it.str.replace(/\s+/g, '').length : 0), 0);
    if (!turn && chars < SCAN_MAX_CHARS && imageCover(images, viewport.width * viewport.height) >= SCAN_MIN_COVER) out.scanPages.push(i);
    page.cleanup();
  }
  const seal = await sealing;
  out.hasDigitalSignature = seal.sealed;
  out.usageRights = seal.usageRights;
  out.xfaOnly = await xfaOnly;
  return out;
}
