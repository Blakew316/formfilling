/**
 * Writes the placed text, signatures and form values into a copy of the PDF.
 *
 * Everything is drawn into the page content and the form is flattened, so the
 * result looks the same in every viewer and cannot be edited as loose annotations.
 * The whole file is rewritten, which means a cryptographic seal on the source
 * (DocuSign and similar) cannot survive; the dead signature field is removed so
 * the output does not present a broken seal. The UI warns about this up front.
 */
import {
  BlendMode,
  LineCapStyle,
  LineJoinStyle,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
  StandardFonts,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  radians,
  rgb,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
  type Color,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { toUserSpace } from './geometry';
import type { BoxItem, FormWidget, Item, LineItem, PageInfo, PenItem, TextItem } from './types';

export interface RasterText {
  png: Uint8Array;
  /** Size in page units of the box the image should fill, measured from the text item's top-left. */
  width: number;
  height: number;
}

export interface ExportInput {
  bytes: Uint8Array;
  pages: PageInfo[];
  items: Item[];
  /** Values for the PDF's own form fields by field name; checkboxes use 'true' / ''. */
  formValues: Record<string, string>;
  /** Distance from a text item's top to its baseline, as a multiple of the font size. */
  baselineRatio: number;
  /** Renders text the built-in font cannot encode (non-Latin scripts). Without it such characters become '?'. */
  rasterizeText?: (item: TextItem) => Promise<RasterText | null>;
  /**
   * The PDF's own form widgets, in page units. A form value the built-in font cannot encode is
   * drawn over its widget as an image (through `rasterizeText`) instead of printing as '?'.
   */
  widgets?: FormWidget[];
  /** Distance between the lines of multi-line text, as a multiple of the font size. Matches the editor's 1.2. */
  lineHeight?: number;
}

const INK = rgb(0.05, 0.05, 0.07);
/** Highlighter yellow; multiplied over the page so the print underneath stays black. Matches HIGHLIGHT_RGB on screen. */
const HIGHLIGHT = rgb(255 / 255, 226 / 255, 64 / 255);

/** An item's ink colour (#rrggbb) or the default near-black. */
function inkOf(hex: string | undefined): Color {
  if (!hex) return INK;
  const n = parseInt(hex.slice(1, 7), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Highlight, whiteout, strike line and pen strokes, drawn as vector paths exactly where they sit on screen. */
function drawMarkup(item: BoxItem | LineItem | PenItem, page: PDFPage, info: PageInfo): void {
  if (item.type === 'box') {
    const at = toUserSpace(info.viewTransform, item.x, item.y + item.h);
    page.drawRectangle({
      x: at.x,
      y: at.y,
      width: item.w * at.scale,
      height: item.h * at.scale,
      rotate: radians(at.angle),
      color: item.style === 'highlight' ? HIGHLIGHT : rgb(1, 1, 1),
      blendMode: item.style === 'highlight' ? BlendMode.Multiply : undefined,
    });
    return;
  }
  if (item.type === 'line') {
    const a = toUserSpace(info.viewTransform, item.x, item.y);
    const b = toUserSpace(info.viewTransform, item.x + item.dx, item.y + item.dy);
    page.drawLine({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y }, thickness: item.width * a.scale, color: inkOf(item.color), lineCap: LineCapStyle.Round });
    return;
  }
  const scale = toUserSpace(info.viewTransform, item.x, item.y).scale;
  const path = item.strokes.flatMap((s) =>
    Array.from({ length: s.length / 2 }, (_, i) => {
      const p = toUserSpace(info.viewTransform, item.x + s[i * 2], item.y + s[i * 2 + 1]);
      return i === 0 ? moveTo(p.x, p.y) : lineTo(p.x, p.y);
    }),
  );
  if (!path.length) return;
  page.pushOperators(
    pushGraphicsState(),
    setStrokingColor(inkOf(item.color)),
    setLineWidth(item.width * scale),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    ...path,
    stroke(),
    popGraphicsState(),
  );
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Whether every character of `text` exists in the font's encoding (WinAnsi for Helvetica).
 * pdf-lib quietly swaps unknown characters for '?' rather than throwing, so this checks the
 * code points against the font's character set instead of trying to encode.
 */
export function fontCovers(charset: ReadonlySet<number>, text: string): boolean {
  for (const ch of text) if (!charset.has(ch.codePointAt(0)!)) return false;
  return true;
}

/** Tabs have no glyph in the PDF font; they print as a space, as in the editor. */
function printable(text: string): string {
  return text.replace(/\t/g, ' ');
}

interface Painter {
  page: PDFPage;
  info: PageInfo;
  font: PDFFont;
  charset: ReadonlySet<number>;
  images: Map<string, PDFImage>;
  input: ExportInput;
}

async function drawPng(p: Painter, src: string | Uint8Array, key: string, x: number, y: number, w: number, h: number): Promise<void> {
  let image = p.images.get(key);
  if (!image) {
    image = await p.page.doc.embedPng(typeof src === 'string' ? dataUrlBytes(src) : src);
    p.images.set(key, image);
  }
  const at = toUserSpace(p.info.viewTransform, x, y + h);
  p.page.drawImage(image, { x: at.x, y: at.y, width: w * at.scale, height: h * at.scale, rotate: radians(at.angle) });
}

/**
 * One line of text. Text the font covers is written as real (selectable) text; anything else,
 * such as Chinese or Cyrillic, is drawn as an image of the same text at the same place and size.
 * `maxWidth` shrinks such an image to fit a form box.
 */
async function drawTextLine(p: Painter, line: TextItem, maxWidth = Infinity): Promise<void> {
  const text = printable(line.text);
  if (!text.trim()) return;
  if (!fontCovers(p.charset, text)) {
    const raster = await p.input.rasterizeText?.({ ...line, text });
    if (raster) {
      const fit = Math.min(1, maxWidth / raster.width);
      await drawPng(p, raster.png, `text:${line.id}`, line.x, line.y + (raster.height * (1 - fit)) / 2, raster.width * fit, raster.height * fit);
      return;
    }
  }
  const safe = [...text].map((ch) => (p.charset.has(ch.codePointAt(0)!) ? ch : '?')).join('');
  const at = toUserSpace(p.info.viewTransform, line.x, line.y + line.fontSize * p.input.baselineRatio);
  p.page.drawText(safe, { x: at.x, y: at.y, size: line.fontSize * at.scale, font: p.font, color: inkOf(line.color), rotate: radians(at.angle) });
}

/** The text a widget shows for a value: a dropdown shows its option's label. */
function widgetText(widget: FormWidget, value: string): string {
  return widget.type === 'select' ? (widget.options?.find((o) => o.value === value)?.label ?? value) : value;
}

/**
 * Form values the font cannot encode. Each is cleared from the form (its generated appearance
 * would print '?') and returned as text to draw over its widgets once the form is flattened.
 */
function uncoveredFormText(input: ExportInput, charset: ReadonlySet<number>): { values: Record<string, string>; overlays: { widget: FormWidget; text: string }[] } {
  const values = { ...input.formValues };
  const overlays: { widget: FormWidget; text: string }[] = [];
  if (!input.rasterizeText) return { values, overlays };
  for (const [name, value] of Object.entries(input.formValues)) {
    const widgets = (input.widgets ?? []).filter((w) => w.name === name && (w.type === 'text' || w.type === 'select'));
    if (!value || !widgets.length || widgets.every((w) => fontCovers(charset, printable(widgetText(w, value))))) continue;
    values[name] = '';
    for (const widget of widgets) overlays.push({ widget, text: widgetText(widget, value) });
  }
  return { values, overlays };
}

/** Draws a form value over its widget the way the editor shows it: inset 2pt, centred on one line or from the top when multi-line. */
async function drawWidgetText(p: Painter, widget: FormWidget, text: string): Promise<void> {
  const r = widget.rect;
  const lineHeight = p.input.lineHeight ?? 1.2;
  const fontSize = Math.min(widget.fontSize || 11, widget.multiline ? 12 : r.h * 0.72);
  const lines = widget.multiline ? text.split('\n') : [text.replace(/\n/g, ' ')];
  const top = widget.multiline ? r.y + 2 : r.y + (r.h - fontSize * lineHeight) / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = top + i * fontSize * lineHeight;
    if (y + fontSize > r.y + r.h + 1 && i > 0) break;
    await drawTextLine(p, { id: `form:${widget.id}:${i}`, type: 'text', page: widget.page, x: r.x + 2, y, fontSize, text: lines[i] }, r.w - 4);
  }
}

function applyFormValues(doc: PDFDocument, values: Record<string, string>): void {
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) {
    const field = form.getFieldMaybe(name);
    try {
      if (field instanceof PDFTextField) field.setText(value || undefined);
      else if (field instanceof PDFCheckBox) value ? field.check() : field.uncheck();
      else if (field instanceof PDFRadioGroup) value ? field.select(value) : field.clear();
      else if (field instanceof PDFDropdown || field instanceof PDFOptionList) value ? field.select(value) : field.clear();
    } catch {
      // One unwritable field (rich text, bad option) must not sink the whole export.
    }
  }
}

/** Removes signature fields, which a full rewrite always invalidates, then bakes the remaining fields into the page. */
function settleForm(doc: PDFDocument): void {
  const form = doc.getForm();
  for (const field of form.getFields()) {
    if (field instanceof PDFSignature) {
      try {
        form.removeField(field);
      } catch {
        // Leaving a stale field is harmless compared with failing the download.
      }
    }
  }
  form.acroForm.dict.delete(PDFName.of('SigFlags'));
  doc.catalog.delete(PDFName.of('Perms'));
  if (form.getFields().length === 0) return;
  try {
    form.flatten();
  } catch {
    // Some forms lack appearance data pdf-lib can flatten; they stay filled but editable.
  }
}

async function drawItem(item: Item, p: Painter): Promise<void> {
  const { page, info, input } = p;
  if (item.type === 'image') {
    await drawPng(p, item.src, item.src, item.x, item.y, item.w, item.h);
    return;
  }
  if (item.type === 'box' || item.type === 'line' || item.type === 'pen') {
    drawMarkup(item, page, info);
    return;
  }
  if (item.type === 'check') {
    const s = item.size;
    const points: [number, number][] = [
      [item.x + s * 0.14, item.y + s * 0.55],
      [item.x + s * 0.4, item.y + s * 0.82],
      [item.x + s * 0.88, item.y + s * 0.2],
    ];
    const user = points.map(([x, y]) => toUserSpace(info.viewTransform, x, y));
    for (let i = 0; i < 2; i++) {
      page.drawLine({
        start: { x: user[i].x, y: user[i].y },
        end: { x: user[i + 1].x, y: user[i + 1].y },
        thickness: s * 0.12 * user[i].scale,
        color: inkOf(item.color),
      });
    }
    return;
  }
  // Each line of multi-line text sits one line height below the last, as in the editor.
  const lines = item.text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    await drawTextLine(p, { ...item, id: lines.length > 1 ? `${item.id}:${i}` : item.id, text: lines[i], y: item.y + i * item.fontSize * (input.lineHeight ?? 1.2) });
  }
}

/**
 * Produces the finished PDF. Throws an Error with a readable message when the source cannot be
 * opened for writing (password-protected or damaged); callers show that message as is.
 */
export async function exportPdf(input: ExportInput): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input.bytes, { updateMetadata: false });
  } catch (cause) {
    const encrypted = /encrypt/i.test(String(cause));
    throw new Error(
      encrypted
        ? 'Password-protected PDFs can’t be saved.'
        : 'This PDF couldn’t be saved. It may be damaged.',
      { cause },
    );
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const charset: ReadonlySet<number> = new Set(font.getCharacterSet());
  const { values, overlays } = uncoveredFormText(input, charset);
  // Asking pdf-lib for the form creates one, so flat documents are left without.
  if (doc.catalog.has(PDFName.of('AcroForm'))) {
    applyFormValues(doc, values);
    settleForm(doc);
  }

  const images = new Map<string, PDFImage>();
  const pages = doc.getPages();
  const painter = (index: number): Painter | null => {
    const page = pages[index];
    const info = input.pages[index];
    return page && info ? { page, info, font, charset, images, input } : null;
  };
  for (const { widget, text } of overlays) {
    const p = painter(widget.page);
    if (p) await drawWidgetText(p, widget, text);
  }
  for (const item of input.items) {
    const p = painter(item.page);
    if (p) await drawItem(item, p);
  }
  return doc.save();
}
