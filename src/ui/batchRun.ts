/**
 * Batch, the work behind the screen (src/ui/Batch.tsx): a CSV row becomes fill-ins on the template,
 * formatted the way Auto-fill formats them (src/ui/fill.ts: printed date patterns, phone brackets,
 * comb boxes, state codes), then N library documents are written, and all of them can be exported
 * as one zip through the normal download path (src/ui/output.ts).
 *
 * Mapping and naming are src/engine/batch.ts.
 */
import { shortForm } from '../engine/autofill';
import { batchName, combinedValue, COMBINED, isPart, uniqueName, type PartKind, type Target } from '../engine/batch';
import { widgetCounts } from '../engine/blanks';
import { withTurns } from '../engine/pages';
import { formatDate, type Profile } from '../engine/profile';
import type { Field, FormWidget, Item, PageInfo } from '../engine/types';
import { writeZip, type ZipEntry } from '../state/backup';
import type { Content } from '../state/editor';
import { createDoc, loadDoc, shareFile } from '../state/library';
import { withPlaces } from '../state/places';
import { emptyAfter, readSeal } from '../pdf/seal';
import { formatContext, textsForField } from './fill';
import { evenLines, isLong } from './fit';
import { deliveredPdf, finishedPdf, outputName } from './output';
import { parseDate, type FormatContext } from './format';
import { relayout } from './relayout';

/** Everything a row needs to become a document's fill-ins. */
export interface BatchPlan {
  targets: Target[];
  /** Target key per CSV column; null skips the column. */
  mapping: (string | null)[];
  /** What every document starts with: nothing, the signer's own details, or the template as it is. */
  base: Content;
  profile: Profile;
  /**
   * The template's pages as shown: their sizes, so an answer running off the page counts as too long for its blank,
   * and their turns, which each row's content records (Content.turns).
   */
  pages?: readonly Pick<PageInfo, 'width' | 'turn'>[];
}

/** A cell as one line: line breaks inside a quoted cell become ", ", runs of spaces one space. */
export function cellText(value: string | undefined): string {
  return (value ?? '')
    .split(/\s*[\r\n]+\s*/)
    .filter(Boolean)
    .join(', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The text a blank gets for a value. A plain date blank (no printed pattern, no date style used in
 * the template) takes the signer's date style, as Auto-fill writes dates; everything else is laid out
 * by textsForField.
 */
function textFor(field: Field, value: string, ctx: FormatContext, profile: Profile): string {
  if (field.kind === 'date' && !field.dateHint && !ctx.datePattern && !field.slots?.length) {
    const date = parseDate(value);
    if (date) return formatDate(date, profile.dateFormat);
  }
  return value;
}

/**
 * The value for one of the PDF's own text fields. Over the field's limit it takes the short form
 * Auto-fill writes (a state code, a date as digits); a value with no short form is kept whole, never
 * cut, and the export prints it in full.
 */
function widgetText(w: FormWidget, value: string): string {
  if (!w.maxLength) return value;
  return shortForm(w, value, w.kind === 'date' ? (parseDate(value) ?? undefined) : undefined) || value;
}

function taken(content: Content): Set<string> {
  return new Set(content.items.flatMap((it) => (it.fieldId ? [it.fieldId] : [])));
}

const pageWidthOf = (plan: BatchPlan) => (page: number) => plan.pages?.[page]?.width ?? Infinity;

/** The wording context every row starts from: the template's date style and page widths (formatContext). */
const planContext = (plan: BatchPlan): FormatContext =>
  formatContext(plan.base.items, plan.targets.flatMap((t) => t.fields), pageWidthOf(plan));

/**
 * The fill-ins for one row. Columns aimed at one blank replace whatever the template has there;
 * columns aimed at every blank of a kind fill only blanks the template leaves empty and that no
 * single-blank column claims, and so do combined blanks joined from the row's street, city, state and
 * ZIP. Empty cells change nothing. Blanks the template skips stay skipped unless filled. Answers are
 * sized as the editor sizes them: shrunk to fit, down to the readable floor, and one size per printed
 * line (src/ui/fit.ts); one still too long is written and counted (rowLong), never dropped.
 */
export function rowContent(plan: BatchPlan, row: string[]): Content {
  return rowFill(plan, row).content;
}

/** rowContent, and the CSV columns each written fill-in came from (by item id). */
function rowFill(plan: BatchPlan, row: string[]): { content: Content; from: Map<string, number[]> } {
  const { base, profile } = plan;
  const byKey = new Map(plan.targets.map((t) => [t.key, t]));
  const ctx = planContext(plan);
  const used: { target: Target; value: string; cols: number[] }[] = [];
  plan.mapping.forEach((key, col) => {
    const target = key ? byKey.get(key) : undefined;
    const value = cellText(row[col]);
    if (target && value) used.push({ target, value, cols: [col] });
  });
  // Combined blanks no column fills on its own ("City, State ZIP", a full "Address") are joined from the parts.
  const parts: Partial<Record<PartKind, string>> = {};
  const partCols: Partial<Record<PartKind, number>> = {};
  for (const { target, value, cols } of used) {
    if (!isPart(target.kind) || parts[target.kind]) continue;
    parts[target.kind] = value;
    partCols[target.kind] = cols[0];
  }
  for (const { kind, parts: from } of COMBINED) {
    const target = byKey.get(`all:${kind}`);
    if (!target || used.some((u) => u.target.type === 'all' && u.target.kind === kind)) continue;
    const value = combinedValue(kind, parts);
    if (value) used.push({ target, value, cols: from.flatMap((p) => (partCols[p] === undefined ? [] : [partCols[p]!])) });
  }
  const claimed = new Set<string>();
  const claimedForms = new Set<string>();
  for (const { target } of used) {
    if (target.type !== 'one') continue;
    for (const f of target.fields) claimed.add(f.id);
    for (const w of target.widgets) claimedForms.add(w.name);
  }
  const filled = taken(base);
  const written = new Set<string>();
  const added: Item[] = [];
  const from = new Map<string, number[]>();
  const formValues = { ...base.formValues };
  for (const { target, value, cols } of used) {
    const one = target.type === 'one';
    for (const f of target.fields) {
      // A blank the template's PDF already holds writing or ink on is never written over.
      if (f.filled || written.has(f.id) || (!one && (claimed.has(f.id) || filled.has(f.id)))) continue;
      written.add(f.id);
      const laid = textsForField(f, textFor(f, value, ctx, profile), ctx);
      for (const it of laid) from.set(it.id, cols);
      added.push(...laid);
    }
    for (const w of target.widgets) {
      if (!one && (claimedForms.has(w.name) || (base.formValues[w.name] ?? w.value).trim())) continue;
      formValues[w.name] = widgetText(w, value);
    }
  }
  const kept = base.items.filter((it) => !(it.fieldId && written.has(it.fieldId)));
  const items = evenLines([...kept, ...added], plan.targets.flatMap((t) => t.fields), pageWidthOf(plan), ctx);
  // Blanks the template leaves empty on purpose stay that way, unless a column has just filled one.
  const skipped = base.skipped?.filter((id) => !written.has(id));
  const content: Content = skipped?.length ? { items, formValues, skipped } : { items, formValues };
  return { content: withTurns(content, plan.pages ?? []), from };
}

/**
 * What a row writes that is too long for its blank, by the editor's rule (isLong, src/ui/fit.ts):
 * the CSV columns it came from (every part of a joined address) and how many answers.
 */
export function rowLong(plan: BatchPlan, row: string[]): { cols: Set<number>; count: number } {
  const { content, from } = rowFill(plan, row);
  const width = pageWidthOf(plan);
  const fields = new Map(plan.targets.flatMap((t) => t.fields.map((f) => [f.id, f] as const)));
  const cols = new Set<number>();
  let count = 0;
  for (const it of content.items) {
    const source = from.get(it.id);
    const field = it.fieldId ? fields.get(it.fieldId) : undefined;
    if (!source || !field || !isLong(it, field, width(field.page))) continue;
    count++;
    for (const c of source) cols.add(c);
  }
  return { cols, count };
}

/** What the first target field of a column shows for a value. Whether it fits is rowLong's. */
export function previewValue(plan: BatchPlan, target: Target, raw: string): { text: string } {
  const value = cellText(raw);
  const field = target.fields[0];
  if (!value || !field) return { text: value };
  const ctx = planContext(plan);
  const [item] = textsForField(field, textFor(field, value, ctx, plan.profile), ctx);
  return { text: item.type === 'text' ? item.text : value };
}

export interface BatchTemplate {
  name: string;
  bytes: Uint8Array;
  pages: number;
  thumb?: string;
  locked?: boolean;
}

/** One document per row in the library. Waits a turn between rows so the screen keeps drawing. */
export async function createBatch(job: {
  template: BatchTemplate;
  rows: string[][];
  plan: BatchPlan;
  nameColumn: number;
  /** Names already in the library; batch names never repeat them. */
  names: Iterable<string>;
  onProgress?: (done: number) => void;
  /** Checked before each row; true stops after the rows already written. */
  stopped?: () => boolean;
  /** Each document as it is written, so a failure part-way still reports the ones saved. */
  onCreated?: (id: string) => void;
  /** The template as opened: whether it is signed, and its own fields, so each copy's tile counts those left empty. */
  pdf?: Pick<BatchPdf, 'sealed' | 'widgets'>;
  /** Every blank of the template, so each document is stored with the places of the blanks it names (src/state/places.ts). */
  fields?: readonly Field[];
}): Promise<string[]> {
  const { template, rows, plan, nameColumn, pdf } = job;
  // One copy of the PDF for the whole batch, and one reading of its signatures (the opened template's, when given).
  const shared = await shareFile(template.bytes).catch(() => null);
  const read = pdf ? undefined : await readSeal(template.bytes);
  const sealed = pdf?.sealed ?? read?.sealed ?? false;
  // The template's own fields, and those still empty in a copy holding `content`.
  const fields = (content: Content) => {
    if (pdf) return widgetCounts(pdf.widgets, content.formValues);
    const widgetsLeft = read && emptyAfter(read, content.formValues);
    return widgetsLeft === undefined ? undefined : { widgetsLeft };
  };
  const names = new Set([...job.names].map((n) => n.toLowerCase()));
  const ids: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (job.stopped?.()) break;
    const content = withPlaces(rowContent(plan, rows[i]), job.fields ?? plan.targets.flatMap((t) => t.fields));
    const name = uniqueName(batchName(template.name, cellText(rows[i][nameColumn]), i), names);
    const id = await createDoc(name, template.bytes, template.pages, template.thumb, { locked: template.locked, content, shared, sealed, fields: fields(content) });
    ids.push(id);
    job.onCreated?.(id);
    job.onProgress?.(i + 1);
    await nextTurn();
  }
  return ids;
}

export function nextTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** What the template's PDF reads as, shared by every document of the batch. */
export interface BatchPdf {
  pages: PageInfo[];
  fields: Field[];
  widgets: FormWidget[];
  sealed: boolean;
  password?: string;
}

/** A name safe as a zip entry on every file system, never repeated within the zip. */
function entryName(name: string, used: Set<string>): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim() || 'document.pdf';
  return uniqueName(safe, used);
}

/**
 * The finished PDFs of the batch in one zip, each exactly as Download makes it (signing record,
 * password kept). The template is read once; each document only differs in its fill-ins.
 */
export async function zipBatch(
  ids: string[],
  pdf: BatchPdf,
  opts: { onProgress?: (done: number) => void; stopped?: () => boolean } = {},
): Promise<Blob | null> {
  const entries: ZipEntry[] = [];
  const used = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    if (opts.stopped?.()) return null;
    const record = await loadDoc(ids[i]);
    if (record) {
      const content = relayout(record.content, pdf.fields, pdf.pages);
      const data = await deliveredPdf('download', {
        bytes: record.bytes,
        pages: pdf.pages,
        content,
        name: record.name,
        sealed: pdf.sealed,
        password: pdf.password,
        widgets: pdf.widgets,
        fields: pdf.fields,
      });
      entries.push({ name: entryName(outputName(record.name, content), used), data });
    }
    opts.onProgress?.(i + 1);
    await nextTurn();
  }
  return writeZip(entries);
}

/** "Reseller Agreement.pdf" → "Reseller Agreement-batch.zip". */
export function zipName(template: string): string {
  return `${template.replace(/\.pdf$/i, '')}-batch.zip`;
}

/** One row's finished PDF, open for drawing page by page in the preview. */
export interface PreviewDoc {
  /** Page (0-based) as an image URL. */
  render: (page: number) => Promise<string>;
  close: () => void;
}

export interface PreviewShot {
  src: string;
  row: number;
  page: number;
}

/**
 * The preview's drawing, outside React so it can be tested: keeps one row's document open while its
 * pages are drawn, opens another when the row or the plan changes, and reports the drawn page, or that
 * drawing failed. Only the latest request reports. A page that draws clears an earlier failure, and a
 * row whose document failed to open is opened again when asked for again.
 */
export function createPreviewer(report: { shot: (shot: PreviewShot) => void; failed: (failed: boolean) => void }) {
  let cached: { row: number; plan: BatchPlan; doc: Promise<PreviewDoc> } | null = null;
  let seq = 0;
  return {
    show(row: number, plan: BatchPlan, page: number, open: () => Promise<PreviewDoc>): Promise<void> {
      const n = ++seq;
      if (!cached || cached.row !== row || cached.plan !== plan) {
        cached?.doc.then((d) => d.close()).catch(() => undefined);
        const entry = { row, plan, doc: open() };
        // A document that failed to open is opened again next time, not kept as a failure.
        entry.doc.catch(() => void (cached === entry && (cached = null)));
        cached = entry;
      }
      return cached.doc
        .then((d) => d.render(page))
        .then((src) => {
          if (n !== seq) return;
          report.shot({ src, row, page });
          report.failed(false);
        })
        .catch(() => void (n === seq && report.failed(true)));
    },
    close(): void {
      cached?.doc.then((d) => d.close()).catch(() => undefined);
      cached = null;
    },
  };
}

/** Exports a row's document the way Download does (without the signing record) and opens it for drawing. */
export async function openPreview(template: { bytes: Uint8Array }, pdf: BatchPdf, content: Content, width = 900): Promise<PreviewDoc> {
  // Loaded here: the renderer needs a browser page, and the rest of this file runs in tests.
  const { pdfjs, renderThumb } = await import('../pdf/pdfjs');
  // Drawn as the document will be stored and opened: with its blanks' places, so exactly as it is (src/ui/relayout.ts).
  const bytes = await finishedPdf(template.bytes, pdf.pages, relayout(withPlaces(content, pdf.fields), pdf.fields), { password: pdf.password, widgets: pdf.widgets, fields: pdf.fields });
  // The export is written unencrypted, so no password is needed to draw it.
  const assets = new URL('./pdfjs/', document.baseURI).href;
  const task = pdfjs.getDocument({ data: bytes, cMapUrl: `${assets}cmaps/`, standardFontDataUrl: `${assets}standard_fonts/`, wasmUrl: `${assets}wasm/`, iccUrl: `${assets}iccs/` });
  const proxy = await task.promise;
  return {
    render: (page) => {
      const n = Math.min(page, proxy.numPages - 1);
      return renderThumb(proxy, width, n + 1, pdf.pages[n]?.turn);
    },
    close: () => void task.destroy(),
  };
}
