/**
 * Writes the placed text, signatures and form values into a copy of the PDF.
 *
 * Everything is drawn into the page content and the form is flattened, so the
 * result looks the same in every viewer and cannot be edited as loose annotations.
 * The whole file is rewritten, which means a cryptographic seal on the source
 * (DocuSign and similar) cannot survive; the dead signature field is removed so
 * the output does not present a broken seal. The UI warns about this up front.
 *
 * Pages with a redaction box are then replaced by pictures of themselves with the boxes
 * burned in (src/engine/redact.ts), after everything else is drawn on them.
 */
import {
  BlendMode,
  LineCapStyle,
  LineJoinStyle,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFForm,
  PDFInvalidObject,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
  StandardFonts,
  TextAlignment,
  appendBezierCurve,
  closePath,
  fill,
  layoutCombedText,
  layoutMultilineText,
  layoutSinglelineText,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  radians,
  rgb,
  setLineCap,
  setLineJoin,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  stroke,
  type Color,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { shortForm } from './autofill';
import { choiceLabels } from './choice';
import { toUserSpace } from './geometry';
import { discCurves, penOutline, plainStrokes } from './penInk';
import { RECORD_KEY } from './record';
import { burnIn, redactedPages, type RasterizePages } from './redact';
import { fitCells } from './template';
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
  /** Opens an encrypted source ('' for one that opens without a password). The result is written unencrypted. */
  password?: string;
  /**
   * The PDF's own form widgets, in page units. A form value the built-in font cannot encode is
   * drawn over its widget as an image (through `rasterizeText`) instead of printing as '?'.
   */
  widgets?: FormWidget[];
  /** Distance between the lines of multi-line text, as a multiple of the font size. Matches the editor's 1.2. */
  lineHeight?: number;
  /**
   * Renders pages for redaction (src/engine/redact.ts). Without it a document carrying a redaction is
   * refused rather than written with the content still under the box.
   */
  rasterizePages?: RasterizePages;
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

/**
 * Highlight, whiteout, redaction, strike line and pen strokes, drawn as vector paths exactly where they
 * sit on screen. A redaction is drawn solid black here and burned into its page's picture afterwards.
 */
function drawMarkup(item: BoxItem | LineItem | PenItem, page: PDFPage, info: PageInfo): void {
  if (item.type === 'box') {
    const at = toUserSpace(info.viewTransform, item.x, item.y + item.h);
    page.drawRectangle({
      x: at.x,
      y: at.y,
      width: item.w * at.scale,
      height: item.h * at.scale,
      rotate: radians(at.angle),
      color: item.style === 'highlight' ? HIGHLIGHT : item.style === 'redact' ? rgb(0, 0, 0) : rgb(1, 1, 1),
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
  const at = (x: number, y: number) => toUserSpace(info.viewTransform, x, y);
  const scale = at(item.x, item.y).scale;
  // Strokes drawn without pressure: one line of the item's width, as always.
  const path = plainStrokes(item).flatMap((s) =>
    Array.from({ length: s.length / 2 }, (_, i) => {
      const p = at(s[i * 2], s[i * 2 + 1]);
      return i === 0 ? moveTo(p.x, p.y) : lineTo(p.x, p.y);
    }),
  );
  // Stylus strokes: the same filled outline the screen shows (src/engine/penInk.ts), one nonzero fill.
  // A thousandth of a point is far finer than any printer, and keeps the numbers short.
  const fine = (x: number, y: number) => {
    const p = at(x, y);
    return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
  };
  const outline = penOutline(item).flatMap((shape) => {
    if (shape.type === 'quad') {
      const q = shape.pts;
      const corners = [0, 2, 4, 6].map((k) => fine(q[k], q[k + 1]));
      return [moveTo(corners[0].x, corners[0].y), ...corners.slice(1).map((c) => lineTo(c.x, c.y)), closePath()];
    }
    const { start, curves } = discCurves(shape.x, shape.y, shape.r);
    const s0 = fine(start[0], start[1]);
    return [
      moveTo(s0.x, s0.y),
      ...curves.map((c) => {
        const [a, b, e] = [fine(c[0], c[1]), fine(c[2], c[3]), fine(c[4], c[5])];
        return appendBezierCurve(a.x, a.y, b.x, b.y, e.x, e.y);
      }),
      closePath(),
    ];
  });
  if (!path.length && !outline.length) return;
  page.pushOperators(
    pushGraphicsState(),
    ...(path.length
      ? [setStrokingColor(inkOf(item.color)), setLineWidth(item.width * scale), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), ...path, stroke()]
      : []),
    ...(outline.length ? [setFillingColor(inkOf(item.color)), ...outline, fill()] : []),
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
    // pdf-lib lays out line breaks itself (wrapping each line of a multi-line box), so they do not count as uncovered.
    if (!value || !widgets.length || widgets.every((w) => fontCovers(charset, printable(widgetText(w, value)).replace(/\r?\n|\r/g, '')))) continue;
    values[name] = '';
    for (const widget of widgets) overlays.push({ widget, text: widgetText(widget, value) });
  }
  return { values, overlays };
}

/**
 * Values longer than their text field's character limit, which the field refuses. Each takes its
 * short form (a state code, a date as digits) when that says the same thing. One without a short
 * form is kept whole rather than cut or dropped: printed over its widget, or, where the widget's
 * place is not known, written with the field's limit lifted.
 */
function overLimitText(form: PDFForm, values: Record<string, string>, widgets: FormWidget[] = []): { widget: FormWidget; text: string; fit: true }[] {
  const overlays: { widget: FormWidget; text: string; fit: true }[] = [];
  for (const [name, value] of Object.entries(values)) {
    const field = form.getFieldMaybe(name);
    if (!(field instanceof PDFTextField) || !value) continue;
    const maxLength = field.getMaxLength();
    if (maxLength === undefined || value.length <= maxLength) continue;
    const comb = field.isCombed();
    const placed = widgets.filter((w) => w.name === name && w.type === 'text');
    const short = shortForm({ kind: placed[0]?.kind ?? 'unknown', maxLength, comb }, value);
    if (short) values[name] = short;
    else if (placed.length) {
      values[name] = '';
      for (const widget of placed) overlays.push({ widget, text: value, fit: true });
    } else {
      if (comb) field.disableCombing();
      field.setMaxLength(undefined);
    }
  }
  return overlays;
}

/**
 * Draws a form value over its widget the way the editor shows it: inset 2pt, centred on one line or
 * from the top when multi-line. With `fit`, a single line too long for the box is set smaller to fit.
 */
async function drawWidgetText(p: Painter, widget: FormWidget, text: string, fit = false): Promise<void> {
  const r = widget.rect;
  const lineHeight = p.input.lineHeight ?? 1.2;
  let fontSize = Math.min(widget.fontSize || 11, widget.multiline ? 12 : r.h * 0.72);
  if (fit && !widget.multiline) fontSize = Math.max(4, Math.min(fontSize, (r.w - 4) / Math.max(1e-6, p.font.widthOfTextAtSize(printable(text), 1))));
  const lines = widget.multiline ? text.split('\n') : [text.replace(/\n/g, ' ')];
  const top = widget.multiline ? r.y + 2 : r.y + (r.h - fontSize * lineHeight) / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = top + i * fontSize * lineHeight;
    if (y + fontSize > r.y + r.h + 1 && i > 0) break;
    await drawTextLine(p, { id: `form:${widget.id}:${i}`, type: 'text', page: widget.page, x: r.x + 2, y, fontSize, text: lines[i] }, r.w - 4);
  }
}

/** The font operator in a /DA string, as pdf-lib reads it (the last one wins). */
const TF = /\/([^\0\t\n\f\r ]+)[\0\t\n\f\r ]+(\d*\.\d+|\d+)[\0\t\n\f\r ]+Tf/g;

/** Font size set by a /DA string; 0 means fit to the box, undefined means none is set. */
function daSize(da: string | undefined): number | undefined {
  const last = [...(da ?? '').matchAll(TF)].at(-1);
  return last ? Number(last[2]) : undefined;
}

function withSize(da: string, size: number): string {
  const last = [...da.matchAll(TF)].at(-1)!;
  return `${da.slice(0, last.index)}/${last[1]} ${size} Tf${da.slice(last.index! + last[0].length)}`;
}

/** The editor's text size for a field set to auto size: 11pt, or 72% of a shorter box (src/ui/PageView.tsx). */
const AUTO_TEXT = 11;

/**
 * Text fields and dropdowns whose /DA asks for auto size (Acrobat's default). pdf-lib grows such text
 * to fill the box, 17pt in an ordinary 21pt box and more in comb boxes, while the editor shows it at
 * 11pt. Each widget about to be drawn gets the editor's size, or pdf-lib's fit where that is smaller
 * (text too wide for its box). A size the form sets itself is left alone.
 */
function sizeAutoText(form: PDFForm, font: PDFFont): void {
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField || field instanceof PDFDropdown)) continue;
    try {
      if (!field.needsAppearancesUpdate()) continue;
      const text = field instanceof PDFTextField ? (field.getText() ?? '') : (field.getSelected()[0] ?? '');
      if (!text) continue;
      const fieldDa = field.acroField.getDefaultAppearance();
      for (const widget of field.acroField.getWidgets()) {
        const own = widget.getDefaultAppearance();
        const da = daSize(own) !== undefined ? own : fieldDa;
        if (daSize(da)) continue;
        // The box as pdf-lib lays it out: turned with the widget, inside its border and padding.
        const rect = widget.getRectangle();
        const turned = (widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0;
        const [w, h] = turned ? [rect.height, rect.width] : [rect.width, rect.height];
        const comb = field instanceof PDFTextField && field.isCombed();
        const inset = (widget.getBorderStyle()?.getWidth() ?? 0) + (comb ? 0 : 1);
        const bounds = { x: inset, y: inset, width: w - 2 * inset, height: h - 2 * inset };
        const fit =
          field instanceof PDFTextField && field.isMultiline()
            ? layoutMultilineText(text, { alignment: field.getAlignment(), fontSize: 0, font, bounds }).fontSize
            : comb
              ? layoutCombedText(text, { fontSize: 0, font, bounds, cellCount: field.getMaxLength() ?? 0 }).fontSize
              : layoutSinglelineText(text, { alignment: TextAlignment.Left, fontSize: 0, font, bounds }).fontSize;
        const size = Math.max(4, Math.floor(Math.min(fit, AUTO_TEXT, h * 0.72) * 10) / 10);
        widget.setDefaultAppearance(daSize(da) === 0 ? withSize(da!, size) : `${da ?? ''} /Helv ${size} Tf`.trim());
      }
    } catch {
      // pdf-lib's own fit stays for a field it cannot lay out here.
    }
  }
}

/**
 * pdf-lib draws a list from its first option and cannot scroll, so a pick further down would be
 * cut off in the download while the screen shows it. Shrinks the text until the last pick fits.
 */
function fitPicks(field: PDFOptionList, labels: string[], font: PDFFont): void {
  const order = field.getOptions();
  if (field.isSorted()) order.sort();
  const rows = Math.max(...labels.map((l) => order.indexOf(l))) + 1;
  if (rows <= 0) return;
  const fieldDa = field.acroField.getDefaultAppearance();
  for (const widget of field.acroField.getWidgets()) {
    const own = widget.getDefaultAppearance();
    const da = daSize(own) !== undefined ? own : fieldDa;
    const size = daSize(da);
    // Auto size already fits every option.
    if (!da || !size) continue;
    const border = widget.getBorderStyle()?.getWidth() ?? 0;
    const rect = widget.getRectangle();
    const turned = (widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0;
    const height = (turned ? rect.width : rect.height) - 2 * (border + 1);
    // pdf-lib spaces lines at 1.2 times the font height.
    const fit = Math.floor((height / rows / 1.2 / font.heightAtSize(1)) * 10) / 10;
    if (fit < size) widget.setDefaultAppearance(withSize(da, Math.max(4, fit)));
  }
}

/**
 * Selects the options a stored choice value names. pdf-lib matches labels, while the editor
 * stores export values, so "TX" is selected as "Texas". Returns the export values for
 * the field's /V, to put back if the form cannot be flattened.
 */
function selectChoice(field: PDFDropdown | PDFOptionList, stored: string, font: PDFFont): PDFHexString[] | null {
  const options = field.acroField.getOptions().map(({ value, display }) => ({
    value: value.decodeText(),
    label: (display ?? value).decodeText(),
  }));
  const labels = choiceLabels(options, stored, field instanceof PDFDropdown);
  if (!labels.length) {
    field.clear();
    return null;
  }
  field.select(labels.length === 1 ? labels[0] : labels);
  if (field instanceof PDFOptionList) fitPicks(field, labels, font);
  const values = labels.map((l) => options.find((o) => o.label === l)?.value ?? l);
  return values.some((v, i) => v !== labels[i]) ? values.map((v) => PDFHexString.fromText(v)) : null;
}

/**
 * Sets a check box the way the screen shows it. Boxes that share one name (a Yes box and a No box)
 * each have their own on-value, named by the box's state or by its label in /Opt; a value naming
 * one turns on that box and turns the others off. Off or empty leaves every box empty. Any other
 * value is a plain tick.
 */
function setCheckBox(field: PDFCheckBox, value: string): void {
  if (!value || value === 'Off') {
    field.uncheck();
    return;
  }
  const widgets = field.acroField.getWidgets();
  const labels = field.acroField.getExportValues();
  const picked = widgets.findIndex((w, i) => labels?.[i]?.decodeText() === value || w.getOnValue()?.decodeText() === value);
  const on = picked >= 0 ? widgets[picked].getOnValue() : undefined;
  if (!on) {
    field.check();
    return;
  }
  field.acroField.dict.set(PDFName.of('V'), on);
  for (const w of widgets) w.setAppearanceState(w.getOnValue() === on ? on : PDFName.of('Off'));
}

/** Writes the form values. Returns a step that restores export values if the form stays live. */
function applyFormValues(doc: PDFDocument, values: Record<string, string>): () => void {
  const form = doc.getForm();
  const exports: [PDFDropdown | PDFOptionList, PDFHexString[]][] = [];
  for (const [name, value] of Object.entries(values)) {
    const field = form.getFieldMaybe(name);
    try {
      if (field instanceof PDFTextField) {
        // Comb fields take one character per cell; an answer with separators is fitted to the cells.
        const cells = field.isCombed() ? field.getMaxLength() : undefined;
        field.setText((cells && value ? fitCells(value, cells) : value) || undefined);
      }
      else if (field instanceof PDFCheckBox) setCheckBox(field, value);
      else if (field instanceof PDFRadioGroup) value ? field.select(value) : field.clear();
      else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        const stored = selectChoice(field, value, form.getDefaultFont());
        if (stored) exports.push([field, stored]);
      }
    } catch {
      // One unwritable field (rich text, bad option) must not sink the whole export.
    }
  }
  sizeAutoText(form, form.getDefaultFont());
  return () => {
    for (const [field, stored] of exports) {
      try {
        // Draw the labels now: a drawn field is clean, so the save keeps this picture
        // instead of redrawing it from the codes written next.
        field.defaultUpdateAppearances(form.getDefaultFont());
        field.acroField.dict.set(PDFName.of('V'), stored.length === 1 ? stored[0] : doc.context.obj(stored));
      } catch {
        // The label stays as the value, which still reads right on screen.
      }
    }
  };
}

/**
 * Removes signature fields, which a full rewrite always invalidates, then bakes the remaining fields into the page.
 * `unflattened` runs when the form has to stay live.
 */
function settleForm(doc: PDFDocument, unflattened: () => void): void {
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
    unflattened();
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
    // One path with a mitred corner and flat ends, like the screen's SVG; two separate lines leave a notch.
    page.pushOperators(
      pushGraphicsState(),
      setStrokingColor(inkOf(item.color)),
      setLineWidth(s * 0.12 * user[0].scale),
      setLineCap(LineCapStyle.Butt),
      setLineJoin(LineJoinStyle.Miter),
      moveTo(user[0].x, user[0].y),
      lineTo(user[1].x, user[1].y),
      lineTo(user[2].x, user[2].y),
      stroke(),
      popGraphicsState(),
    );
    return;
  }
  if (item.spans?.length) {
    // Parts laid into a printed template: each drawn at its own offset, all on the item's baseline.
    const baseline = item.y + item.fontSize * input.baselineRatio;
    for (const [i, span] of item.spans.entries()) {
      const fontSize = span.fontSize ?? item.fontSize;
      await drawTextLine(p, { ...item, id: `${item.id}:${i}`, x: item.x + span.dx, y: baseline - fontSize * input.baselineRatio, fontSize, text: span.text, spans: undefined });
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
 * Loads the source for writing, decrypted. A file locked with only an owner password (printing or
 * copying restrictions, nothing needed to open it) decrypts with an empty password, so that is tried
 * whenever no password was given. Throws an Error with a readable message otherwise.
 */
async function openForWriting(bytes: Uint8Array, password: string | undefined): Promise<PDFDocument> {
  const load = async (pw: string | undefined) => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ...(pw !== undefined && { password: pw }) });
    if (pw !== undefined) dropEncryptionLeftovers(doc);
    return doc;
  };
  try {
    return await load(password);
  } catch (cause) {
    const encrypted = /encrypt|password/i.test(String(cause));
    if (encrypted && password === undefined) {
      try {
        return await load('');
      } catch {
        // Needs a real password: report the original failure.
      }
    }
    throw new Error(encrypted ? 'Password-protected PDFs can’t be saved.' : 'This PDF couldn’t be saved. It may be damaged.', { cause });
  }
}

/**
 * pdf-lib decrypts objects but cannot read the source's own cross-reference stream once decrypting, so it
 * copies that through untouched, /Encrypt entry and all. Readers that follow the new cross-reference
 * ignore it, but pdf-lib itself would then take the saved file for an encrypted one and refuse to open
 * it again (to add the signing record or re-apply the password). Drop it, and the unused encryption
 * dictionary with it.
 */
function dropEncryptionLeftovers(doc: PDFDocument): void {
  const latin1 = new TextDecoder('latin1');
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFInvalidObject) {
      const raw = new Uint8Array(obj.sizeInBytes());
      obj.copyBytesInto(raw, 0);
      const head = latin1.decode(raw.subarray(0, 4096));
      if (/\/Type\s*\/XRef\b|\/Encrypt\b/.test(head)) doc.context.delete(ref);
    } else if (obj instanceof PDFDict && obj.get(PDFName.of('Filter')) === PDFName.of('Standard') && obj.has(PDFName.of('O')) && obj.has(PDFName.of('U'))) {
      doc.context.delete(ref);
    }
  }
}

/**
 * Produces the finished PDF. Throws an Error with a readable message when the source cannot be
 * opened for writing (password-protected or damaged); callers show that message as is.
 */
export async function exportPdf(input: ExportInput): Promise<Uint8Array> {
  // A redacted page becomes a picture drawn the way the editor shows it, so each box covers what it was drawn over.
  const redactions = redactedPages(input.items, input.pages.length).map((r) => {
    const turn = input.pages[r.index]?.turn;
    return turn ? { ...r, turn } : r;
  });
  if (redactions.length && !input.rasterizePages) throw new Error('Redaction isn’t available here.');
  const doc = await openForWriting(input.bytes, input.password);
  // A copy of a copy: the old signing record's numbers describe a file that no longer exists.
  doc.catalog.delete(PDFName.of(RECORD_KEY));
  if (input.items.length || Object.keys(input.formValues).length) doc.setModificationDate(new Date());
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const charset: ReadonlySet<number> = new Set(font.getCharacterSet());
  const { values, overlays } = uncoveredFormText(input, charset);
  const fitted: { widget: FormWidget; text: string; fit?: true }[] = overlays;
  // Asking pdf-lib for the form creates one, so flat documents are left without.
  if (doc.catalog.has(PDFName.of('AcroForm'))) {
    fitted.push(...overLimitText(doc.getForm(), values, input.widgets));
    settleForm(doc, applyFormValues(doc, values));
  }

  const images = new Map<string, PDFImage>();
  const pages = doc.getPages();
  const painter = (index: number): Painter | null => {
    const page = pages[index];
    const info = input.pages[index];
    return page && info ? { page, info, font, charset, images, input } : null;
  };
  for (const { widget, text, fit } of fitted) {
    const p = painter(widget.page);
    if (p) await drawWidgetText(p, widget, text, fit);
  }
  for (const item of input.items) {
    const p = painter(item.page);
    if (p) await drawItem(item, p);
  }
  const filled = await doc.save();
  if (!redactions.length) return filled;
  const rasters = await input.rasterizePages!(filled, redactions);
  return burnIn(filled, redactions, rasters, input.pages);
}
