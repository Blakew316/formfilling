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
import type { CharWidthLookup, FormWidget, Matrix, PageInfo, RawTextItem, Rect, Rules } from '../engine/types';

type PdfJs = typeof import('pdfjs-dist');

export interface ExtractedDocument {
  pages: PageInfo[];
  texts: PageText[];
  widgets: FormWidget[];
  /** True when the file carries a cryptographic signature (for example a DocuSign seal). */
  hasDigitalSignature: boolean;
  /** Pages that are only a picture (scanned or photographed), with no text to read; src/pdf/ocr.ts reads them. */
  scanPages: number[];
}

/** A page with fewer readable characters than this, mostly covered by a picture, is treated as a scan. */
const SCAN_MAX_CHARS = 200;

/**
 * Where pictures are drawn on the page, in page units: scanned pages, logos, and ink such as a
 * signature already placed on a line. Pictures inside annotations (a stamped signature) count too.
 */
async function imageRects(pdfjs: PdfJs, page: PDFPageProxy, view: Matrix): Promise<Rect[]> {
  const paints = new Set([
    pdfjs.OPS.paintImageXObject,
    pdfjs.OPS.paintInlineImageXObject,
    pdfjs.OPS.paintImageMaskXObject,
    pdfjs.OPS.paintImageXObjectRepeat,
  ]);
  const out: Rect[] = [];
  try {
    const ops = await page.getOperatorList();
    const stack: Matrix[] = [];
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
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
        const t = asMatrix(args[2]);
        const m = asMatrix(args[3]);
        ctm = t && m ? multiply(t, m) : [1, 0, 0, 1, 0, 0];
      } else if (fn === pdfjs.OPS.endAnnotation) ctm = stack.pop() ?? ctm;
      else if (paints.has(fn)) {
        // Images are drawn into the unit square of the current transform.
        const m = multiply(view, ctm);
        const pts = [applyMatrix(m, 0, 0), applyMatrix(m, 1, 0), applyMatrix(m, 0, 1), applyMatrix(m, 1, 1)];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        out.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
      }
    }
  } catch {
    // Unreadable drawing commands: treat as no picture, so the page is handled as a normal page.
  }
  return out;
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

/** Path commands inside constructPath data (pdf.js DrawOPS). */
const MOVE = 0, LINE = 1, CURVE = 2, QUAD = 3, CLOSE = 4;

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

async function extractText(pdfjs: PdfJs, page: PDFPageProxy, transform: Matrix): Promise<RawTextItem[]> {
  const content = await page.getTextContent();
  const items: RawTextItem[] = [];
  for (const it of content.items) {
    if (!('str' in it) || !it.str) continue;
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
  subtype?: string;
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

/**
 * A signature field (/Sig) as a widget of type 'signature', for Step by step to sign with the app's own ink; null when
 * hidden, read-only or too small to sign in (DocuSign leaves hidden ones of no size). Numbered on its own ("p0-s0"),
 * so the other fields' ids stay as they were.
 */
function signatureWidget(a: WidgetAnnotation, pageIndex: number, n: number, rect: number[]): FormWidget | null {
  const w = rect[2] - rect[0];
  const h = rect[3] - rect[1];
  if (!a.fieldName || a.hidden || a.readOnly || w < 4 || h < 4) return null;
  return {
    id: `p${pageIndex}-s${n}`,
    page: pageIndex,
    rect: { x: rect[0], y: rect[1], w, h },
    name: a.fieldName,
    type: 'signature',
    kind: /initial/i.test(`${a.alternativeText ?? ''} ${a.fieldName}`) ? 'initials' : 'signature',
    label: a.alternativeText || '',
    value: '',
  };
}

/** True when the raw file contains a signature dictionary, which is how DocuSign and similar tools seal a PDF. */
export function hasSignatureSeal(bytes: Uint8Array): boolean {
  const needle = [0x2f, 0x42, 0x79, 0x74, 0x65, 0x52, 0x61, 0x6e, 0x67, 0x65]; // "/ByteRange"
  outer: for (let i = bytes.length - needle.length; i >= 0; i--) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** Collects page geometry, text and form widgets for every page. Reads pages one at a time to keep memory flat. */
export async function extractDocument(pdfjs: PdfJs, doc: PDFDocumentProxy, bytes?: Uint8Array): Promise<ExtractedDocument> {
  const out: ExtractedDocument = { pages: [], texts: [], widgets: [], hasDigitalSignature: bytes ? hasSignatureSeal(bytes) : false, scanPages: [] };
  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const transform = viewport.transform as Matrix;
    out.pages.push({ index: i, width: viewport.width, height: viewport.height, viewTransform: transform });

    const annotations = (await page.getAnnotations()) as WidgetAnnotation[];
    const widgets: FormWidget[] = [];
    // Signature fields are signed, not typed in, and detection never sees them (only `widgets` go to it below).
    const signs: FormWidget[] = [];
    const before = out.widgets.filter((w) => w.type !== 'signature').length;
    for (const a of annotations) {
      if (a.subtype !== 'Widget') continue;
      const [x1, y1] = applyMatrix(transform, a.rect[0], a.rect[1]);
      const [x2, y2] = applyMatrix(transform, a.rect[2], a.rect[3]);
      const rect = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
      if (a.fieldType === 'Sig') {
        const sign = signatureWidget(a, i, signs.length, rect);
        if (sign) signs.push(sign);
        continue;
      }
      const widget = toWidget(a, i, before + widgets.length, rect);
      if (widget) widgets.push(widget);
    }
    out.widgets.push(...widgets, ...signs);

    const items = await extractText(pdfjs, page, transform);
    const needsWidths = items.some((it) => /_{3,}/.test(it.str) && /[^_\s]/.test(it.str));
    const images = await imageRects(pdfjs, page, transform);
    out.texts.push({
      width: viewport.width,
      height: viewport.height,
      items,
      charWidth: needsWidths ? await glyphWidths(pdfjs, page) : undefined,
      rules: await extractRules(pdfjs, page, transform),
      ...(widgets.length ? { widgets: widgets.map((w) => w.rect) } : {}),
      ...(images.length ? { images } : {}),
    });
    const chars = items.reduce((n, it) => n + (it.fontSize >= 3 ? it.str.replace(/\s+/g, '').length : 0), 0);
    if (chars < SCAN_MAX_CHARS && imageCover(images, viewport.width * viewport.height) >= 0.5) out.scanPages.push(i);
    page.cleanup();
  }
  return out;
}
