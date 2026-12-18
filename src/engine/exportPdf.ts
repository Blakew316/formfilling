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
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFInvalidObject,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
  StandardFonts,
  radians,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { choiceLabels } from './choice';
import { toUserSpace } from './geometry';
import { fitCells } from './template';
import type { Item, PageInfo, TextItem } from './types';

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
}

const INK = rgb(0.05, 0.05, 0.07);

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
      else if (field instanceof PDFCheckBox) value ? field.check() : field.uncheck();
      else if (field instanceof PDFRadioGroup) value ? field.select(value) : field.clear();
      else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        const stored = selectChoice(field, value, form.getDefaultFont());
        if (stored) exports.push([field, stored]);
      }
    } catch {
      // One unwritable field (rich text, bad option) must not sink the whole export.
    }
  }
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
        color: INK,
      });
    }
    return;
  }
  if (item.spans?.length) {
    // Parts laid into a printed template: each drawn at its own offset, all on the item's baseline.
    const baseline = item.y + item.fontSize * input.baselineRatio;
    for (const [i, span] of item.spans.entries()) {
      const fontSize = span.fontSize ?? item.fontSize;
      const part: TextItem = { ...item, id: `${item.id}:${i}`, x: item.x + span.dx, y: baseline - fontSize * input.baselineRatio, fontSize, text: span.text, spans: undefined };
      await drawItem(part, page, info, font, images, input);
    }
    return;
  }
  if (!item.text.trim()) return;
  if (!canEncode(font, item.text)) {
    const raster = await input.rasterizeText?.(item);
    if (raster) {
      await drawImage(raster.png, `text:${item.id}`, item.x, item.y, raster.width, raster.height);
      return;
    }
  }
  const text = [...item.text].map((ch) => (canEncode(font, ch) ? ch : '?')).join('');
  const at = toUserSpace(info.viewTransform, item.x, item.y + item.fontSize * input.baselineRatio);
  page.drawText(text, { x: at.x, y: at.y, size: item.fontSize * at.scale, font, color: INK, rotate: radians(at.angle) });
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
  const doc = await openForWriting(input.bytes, input.password);
  // Asking pdf-lib for the form creates one, so flat documents are left without.
  if (doc.catalog.has(PDFName.of('AcroForm'))) {
    settleForm(doc, applyFormValues(doc, input.formValues));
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
