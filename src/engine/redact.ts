/**
 * Redaction that removes, not just covers. Every page carrying a redaction box is replaced by a
 * picture of itself with the boxes burned in solid black: its text, vector art, images, annotations
 * and form widgets are gone from the file, so nothing under a box can be selected, searched, copied
 * or pulled out of the bytes. The page keeps its size and position in the document; it loses its
 * selectable text.
 *
 * exportPdf (src/engine/exportPdf.ts) draws fills and markup first, saves, has the redacted pages
 * rendered (by `RasterizePages`, injected so tests run without a canvas), then calls burnIn. The
 * signing record is appended after all of this.
 *
 * Pages are rebuilt from nothing but their place in the page tree, so inherited settings (crop box,
 * rotation, resources) cannot bring old content back. Afterwards every object the document no longer
 * reaches is dropped, which is what takes the old content streams, fonts and images out of the file.
 * The tagged-structure tree goes too: it can hold the page's text as alternate text.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRef,
  PDFStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFContext,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { pruneFields } from './pageEdit';
import { normalTurn } from './pages';
import type { Item, PageInfo, Rect } from './types';

/** An encoded picture of one page, the size of the page as displayed. */
export interface PageRaster {
  data: Uint8Array;
  format: 'png' | 'jpeg';
}

export interface RedactedPage {
  index: number;
  /** Redaction boxes in page units (points from the displayed page's top-left). */
  boxes: Rect[];
  /**
   * The page's turn in the view (PageInfo.turn): the picture is drawn turned the same way, so the boxes fall where they
   * were drawn, and the page is written with that turn undone (burnIn).
   */
  turn?: number;
}

/**
 * Renders the given pages of `pdf` with their boxes painted solid black over everything (annotations
 * included), one picture per page in order. The annotations themselves are dropped from those pages.
 */
export type RasterizePages = (pdf: Uint8Array, pages: RedactedPage[]) => Promise<PageRaster[]>;

/** Pages that carry a redaction, each with its boxes, in page order. */
export function redactedPages(items: readonly Item[], pageCount: number): RedactedPage[] {
  const byPage = new Map<number, Rect[]>();
  for (const it of items) {
    if (it.type !== 'box' || it.style !== 'redact' || it.page < 0 || it.page >= pageCount || !(it.w > 0 && it.h > 0)) continue;
    byPage.set(it.page, [...(byPage.get(it.page) ?? []), { x: it.x, y: it.y, w: it.w, h: it.h }]);
  }
  return [...byPage.entries()].sort((a, b) => a[0] - b[0]).map(([index, boxes]) => ({ index, boxes }));
}

const TYPE = PDFName.of('Type');
const PARENT = PDFName.of('Parent');
const ANNOTS = PDFName.of('Annots');
const SUBTYPE = PDFName.of('Subtype');
const WIDGET = PDFName.of('Widget');

/** Every widget still annotated on some page. */
function widgetsOnPages(doc: PDFDocument): Set<string> {
  const out = new Set<string>();
  for (const page of doc.getPages()) {
    const annots = doc.context.lookupMaybe(page.node.get(ANNOTS), PDFArray);
    for (const ref of annots?.asArray() ?? []) {
      if (ref instanceof PDFRef && doc.context.lookupMaybe(ref, PDFDict)?.get(SUBTYPE) === WIDGET) out.add(ref.toString());
    }
  }
  return out;
}

/** Every field and widget in the form's field tree. */
function fieldRefs(context: PDFContext, form: PDFDict): Set<string> {
  const out = new Set<string>();
  const walk = (obj: PDFObject | undefined, depth: number) => {
    if (!(obj instanceof PDFRef) || depth > 32 || out.has(obj.toString())) return;
    out.add(obj.toString());
    const kids = context.lookupMaybe(context.lookupMaybe(obj, PDFDict)?.get(PDFName.of('Kids')), PDFArray);
    for (const kid of kids?.asArray() ?? []) walk(kid, depth + 1);
  };
  for (const f of context.lookupMaybe(form.get(PDFName.of('Fields')), PDFArray)?.asArray() ?? []) walk(f, 0);
  return out;
}

/** Drops every object no longer reachable from the trailer. References to missing objects become null. */
function dropUnreachable(context: PDFContext): void {
  const reached = new Set<string>();
  const visit = (obj: PDFObject | undefined): void => {
    if (!obj) return;
    if (obj instanceof PDFRef) {
      const key = obj.toString();
      if (reached.has(key)) return;
      reached.add(key);
      visit(context.lookup(obj));
    } else if (obj instanceof PDFDict) {
      for (const [k, v] of obj.entries()) {
        if (v instanceof PDFRef && context.lookup(v) === undefined) k === PARENT ? obj.delete(k) : obj.set(k, PDFNull);
        else visit(v);
      }
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const v = obj.get(i);
        if (v instanceof PDFRef && context.lookup(v) === undefined) obj.set(i, PDFNull);
        else visit(v);
      }
    } else if (obj instanceof PDFStream) visit(obj.dict);
  };
  const { Root, Info, Encrypt } = context.trailerInfo;
  visit(Root);
  visit(Info);
  visit(Encrypt);
  for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref.toString())) context.delete(ref);
}

/**
 * Replaces each redacted page of `pdf` with its picture. `infos` gives every page's displayed size, which becomes
 * the new page's size. The picture is the page as the app showed it; a page the view turned (RedactedPage.turn) is
 * given the turn back as its rotation, so other viewers show it the way the file showed it, like its other pages.
 */
export async function burnIn(pdf: Uint8Array, pages: RedactedPage[], rasters: PageRaster[], infos: PageInfo[]): Promise<Uint8Array> {
  if (rasters.length !== pages.length) throw new Error('Redacted pages couldn’t be prepared.');
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const context = doc.context;
  for (const [i, { index, turn }] of pages.entries()) {
    const page = doc.getPage(index);
    const info = infos[index];
    if (!page || !info) throw new Error('Redacted pages couldn’t be prepared.');
    const raster = rasters[i];
    const image = raster.format === 'png' ? await doc.embedPng(raster.data) : await doc.embedJpg(raster.data);
    // pdf-lib writes an embedded image's object only on save. Write it now, or the sweep below sees a
    // reference to nothing, nulls it, and the page saves blank.
    await image.embed();
    const node = page.node;
    for (const key of node.keys()) if (key !== TYPE && key !== PARENT) node.delete(key);
    const box = context.obj([0, 0, info.width, info.height]);
    node.set(PDFName.of('MediaBox'), box);
    // Set here rather than left out, so nothing inherited from the page tree applies.
    node.set(PDFName.of('CropBox'), box);
    node.set(PDFName.of('Rotate'), PDFNumber.of((360 - normalTurn(turn ?? 0)) % 360));
    node.set(PDFName.of('Resources'), context.obj({ XObject: { Im0: image.ref } }));
    const content = context.contentStream([
      pushGraphicsState(),
      concatTransformationMatrix(info.width, 0, 0, info.height, 0, 0),
      drawObject('Im0'),
      popGraphicsState(),
    ]);
    node.set(PDFName.of('Contents'), context.register(content));
  }
  const catalog = doc.catalog;
  catalog.delete(PDFName.of('StructTreeRoot'));
  catalog.delete(PDFName.of('MarkInfo'));
  const form = context.lookupMaybe(catalog.get(PDFName.of('AcroForm')), PDFDict);
  if (form) {
    pruneFields(context, form, widgetsOnPages(doc));
    // The calculation order lists fields too; a pruned field listed there would keep its value in the file.
    const order = context.lookupMaybe(form.get(PDFName.of('CO')), PDFArray);
    if (order) {
      const live = fieldRefs(context, form);
      form.set(PDFName.of('CO'), context.obj(order.asArray().filter((r) => r instanceof PDFRef && live.has(r.toString()))));
    }
  }
  dropUnreachable(context);
  return doc.save({ updateFieldAppearances: false, addDefaultPage: false });
}

/** Render resolution for redacted pages, and the most pixels one page may take (memory on phones). */
export const REDACT_DPI = 200;
export const REDACT_MAX_PIXELS = 6_000_000;

/** Pixels per page unit for a redacted page: about 200 DPI, less for a page too large to hold at that. */
export function redactScale(width: number, height: number): number {
  return Math.min(REDACT_DPI / 72, Math.sqrt(REDACT_MAX_PIXELS / Math.max(1, width * height)));
}

/**
 * Whether rows of a render are mostly flat colour (type, rules, empty paper), which PNG stores
 * small and sharp, rather than photographic (scans, pictures), which JPEG stores small.
 * `rgba` holds whole rows of `width` pixels. Flat means most pixels repeat their left neighbour exactly.
 */
export function mostlyFlat(rgba: ArrayLike<number>, width: number, share = 0.9): boolean {
  const rows = Math.floor(rgba.length / 4 / width);
  let same = 0;
  let total = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 1; x < width; x++) {
      const i = (y * width + x) * 4;
      total++;
      if (rgba[i] === rgba[i - 4] && rgba[i + 1] === rgba[i - 3] && rgba[i + 2] === rgba[i - 2]) same++;
    }
  }
  return total > 0 && same / total >= share;
}
