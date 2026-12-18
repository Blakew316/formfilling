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
import type { BoxItem, Item, LineItem, PageInfo, PenItem, TextItem } from './types';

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

function canEncode(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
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

async function drawItem(
  item: Item,
  page: PDFPage,
  info: PageInfo,
  font: PDFFont,
  images: Map<string, PDFImage>,
  input: ExportInput,
): Promise<void> {
  const doc = page.doc;
  const drawImage = async (src: string | Uint8Array, key: string, x: number, y: number, w: number, h: number) => {
    let image = images.get(key);
    if (!image) {
      image = await doc.embedPng(typeof src === 'string' ? dataUrlBytes(src) : src);
      images.set(key, image);
    }
    const at = toUserSpace(info.viewTransform, x, y + h);
    page.drawImage(image, { x: at.x, y: at.y, width: w * at.scale, height: h * at.scale, rotate: radians(at.angle) });
  };

  if (item.type === 'image') {
    await drawImage(item.src, item.src, item.x, item.y, item.w, item.h);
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
    const line: TextItem = { ...item, id: lines.length > 1 ? `${item.id}:${i}` : item.id, text: lines[i], y: item.y + i * item.fontSize * (input.lineHeight ?? 1.2) };
    if (!line.text.trim()) continue;
    if (!canEncode(font, line.text)) {
      const raster = await input.rasterizeText?.(line);
      if (raster) {
        await drawImage(raster.png, `text:${line.id}`, line.x, line.y, raster.width, raster.height);
        continue;
      }
    }
    const text = [...line.text].map((ch) => (canEncode(font, ch) ? ch : '?')).join('');
    const at = toUserSpace(info.viewTransform, line.x, line.y + line.fontSize * input.baselineRatio);
    page.drawText(text, { x: at.x, y: at.y, size: line.fontSize * at.scale, font, color: inkOf(line.color), rotate: radians(at.angle) });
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
  // Asking pdf-lib for the form creates one, so flat documents are left without.
  if (doc.catalog.has(PDFName.of('AcroForm'))) {
    applyFormValues(doc, input.formValues);
    settleForm(doc);
  }

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const images = new Map<string, PDFImage>();
  const pages = doc.getPages();
  for (const item of input.items) {
    const page = pages[item.page];
    const info = input.pages[item.page];
    if (page && info) await drawItem(item, page, info, font, images, input);
  }
  return doc.save();
}
