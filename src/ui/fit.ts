/**
 * Whether a written answer stays inside its blank. Text that runs past the blank's end covers the
 * printed words after it, or leaves the page; Auto-fill, one-click filling, typing, Batch, the check
 * before export and the export itself share this rule, so the screen, the check and the PDF agree.
 */
import { blankLabel, type OpenBlank } from '../engine/blanks';
import type { Field, Item, TextItem } from '../engine/types';
import { onBlank, textsForField } from './fill';
import type { FormatContext } from './format';
import { baselineRatio, MIN_FIT_SIZE, textWidth } from './textMetrics';

/** Slack past the end of an underline or caption blank, in points: the same allowance as textMetrics' overflows(). */
const SLACK = 4;

/** Closest written text comes to the page's right edge, in points. */
export const PAGE_EDGE = 4;

/**
 * Where an answer must end. A grid cell's box already stops 3 points short of its ruled line
 * (src/engine/grid.ts), so an answer in a cell gets no slack: it stays clear of the line.
 */
function blankEnd(field: Field): number {
  return field.rect.x + field.rect.w + (field.source === 'cell' ? 0 : SLACK);
}

/** Right edge of a written answer in page units: its longest line, or its last placed piece. */
export function textRight(item: TextItem, size = item.fontSize): number {
  if (item.spans?.length) return item.x + Math.max(...item.spans.map((s) => s.dx + textWidth(s.text, s.fontSize ?? size)));
  return item.x + Math.max(...item.text.split('\n').map((line) => textWidth(line, size)));
}

/**
 * True when the answer, as laid out for its blank, runs past the blank or off the page. With
 * `smallest`, a plain run is measured at the smallest size it may shrink to (what laying it out does
 * once typing ends), so a box being typed into is judged by where its text will end up.
 */
export function spills(field: Field, item: TextItem, pageWidth: number, smallest = false): boolean {
  if (!item.text.trim()) return false;
  const right = textRight(item, smallest && !item.spans?.length ? Math.min(item.fontSize, MIN_FIT_SIZE) : item.fontSize);
  return right > blankEnd(field) || right > pageWidth - PAGE_EDGE;
}

/**
 * An answer flagged as too long for its blank: on the page it is outlined, and the check before
 * Download, Print and Send lists it. One the person moved or sized by hand is their placement, never flagged.
 */
export function isLong(item: Item, field: Field | undefined, pageWidth: number, editing = false): boolean {
  return item.type === 'text' && !!field && item.placed !== 'user' && spills(field, item, pageWidth, editing);
}

/** The blanks whose answers are too long for them, in reading order, as the check before export lists them. */
export function longAnswers(fields: readonly Field[], items: readonly Item[], pageWidth: (page: number) => number): OpenBlank[] {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const out: OpenBlank[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const field = it.fieldId ? byId.get(it.fieldId) : undefined;
    if (!field || seen.has(field.id) || !isLong(it, field, pageWidth(field.page))) continue;
    seen.add(field.id);
    out.push({ id: field.id, page: field.page, rect: field.rect, label: blankLabel(field) });
  }
  return out.sort((a, b) => a.page - b.page || a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

const floor1 = (n: number) => Math.floor(n * 10) / 10;

/**
 * Text as it is shown and exported. An answer too long for its blank, which the person chose to keep
 * (flagged by isLong, listed in the check before export), is written smaller, on the same baseline,
 * until it ends where its blank ends: it never prints over the words after the blank, and it is never
 * cut. Any other text that would run off the page is shrunk the same way to end at the page's edge.
 * The stored answer keeps its size, so it is edited and shortened at the readable size.
 */
export function asPrinted(item: TextItem, field: Field | undefined, pageWidth: number): TextItem {
  let limit = pageWidth - PAGE_EDGE;
  if (isLong(item, field, pageWidth)) limit = Math.min(limit, field!.rect.x + field!.rect.w);
  if (!item.text.trim() || !(textRight(item) > limit)) return item;
  if (item.spans?.length) {
    // A part laid into a printed template keeps its place; only a part past the limit shrinks.
    const spans = item.spans.map((s) => {
      const size = s.fontSize ?? item.fontSize;
      const x = item.x + s.dx;
      const w = textWidth(s.text, size);
      if (x + w <= limit) return s;
      const fit = Math.max(0.1, floor1((size * (limit - x)) / w));
      return { ...s, dx: Math.min(s.dx, limit - item.x - textWidth(s.text, fit)), fontSize: fit };
    });
    return { ...item, spans };
  }
  const widest = Math.max(...item.text.split('\n').map((line) => textWidth(line, item.fontSize)));
  const size = Math.max(0.1, floor1((item.fontSize * (limit - item.x)) / widest));
  const x = Math.min(item.x, limit - (widest * size) / item.fontSize);
  return { ...item, x, fontSize: size, y: item.y + (item.fontSize - size) * baselineRatio() };
}

/** Every item as it is exported: text through asPrinted, with the blank each answer sits on. */
export function printedItems(items: readonly Item[], fields: readonly Field[], pageWidth: (page: number) => number): Item[] {
  const byId = new Map(fields.map((f) => [f.id, f]));
  return items.map((it) => (it.type === 'text' ? asPrinted(it, it.fieldId ? byId.get(it.fieldId) : undefined, pageWidth(it.page)) : it));
}

/**
 * The answer laid out for each blank, measured as it will be written (a state code, a date in the
 * document's pattern, template pieces), and how many of those blanks it is too long for even at the
 * readable floor. Those answers are written all the same, flagged (isLong) and listed in the check
 * before export, never dropped and never printed over the words after the blank (asPrinted).
 * Auto-fill, filling the blanks that repeat one, and the app's count of what Auto-fill would fill use it.
 */
export function laidTexts(fields: Field[], text: string, ctx: FormatContext, pageWidth: (page: number) => number): { items: TextItem[]; long: number } {
  let long = 0;
  const items = fields.flatMap((f) => {
    const laid = textsForField(f, text, ctx);
    if (laid.some((it) => spills(f, it, pageWidth(f.page)))) long++;
    return laid;
  });
  return { items, long };
}

/**
 * The answer laid out for each blank it fits, measured as it will be written; nothing for a blank it is
 * too long for, which laidTexts writes all the same, flagged.
 */
export function fittingTexts(fields: Field[], text: string, ctx: FormatContext, pageWidth: (page: number) => number): TextItem[] {
  return fields.flatMap((f) => {
    const items = textsForField(f, text, ctx);
    return items.some((it) => spills(f, it, pageWidth(f.page))) ? [] : items;
  });
}

/** Baselines closer than this are one printed line; the cells of a grid row share theirs exactly. */
const SAME_LINE = 2;

/**
 * Gives the answers on one printed line, or one grid row, one size: the largest at which every one of
 * them fits its blank, never below the readable floor. An answer too long for its blank even at the
 * floor stays at the floor on its own (it is flagged, see isLong) and does not pull the line down.
 * Each answer is laid out afresh, so a line grows back once the answer that held it down is shortened.
 * Only the size changes, never the wording. Answers moved or sized by hand, broken over lines, or laid
 * into comb boxes (sized by their boxes) keep their own size. Returns `items` itself when nothing changes.
 */
export function evenLines(items: Item[], fields: readonly Field[], pageWidth: (page: number) => number, ctx: FormatContext = {}): Item[] {
  const byId = new Map(fields.map((f) => [f.id, f]));
  let ratio: number | undefined;
  const entries: { index: number; item: TextItem; field: Field; natural: TextItem; long: boolean; base: number }[] = [];
  items.forEach((item, index) => {
    if (item.type !== 'text' || !item.fieldId || item.placed === 'user' || !item.text.trim() || item.text.includes('\n')) return;
    const field = byId.get(item.fieldId);
    if (!field || field.slots?.some((s) => s.boxes) || !onBlank(field, item)) return;
    const laid = textsForField(field, item.text.trim(), ctx);
    if (laid.length !== 1 || laid[0].text !== item.text) return;
    const natural = laid[0];
    ratio ??= baselineRatio();
    entries.push({ index, item, field, natural, long: spills(field, natural, pageWidth(field.page)), base: natural.y + natural.fontSize * ratio });
  });
  entries.sort((a, b) => a.field.page - b.field.page || a.base - b.base);
  const lines: (typeof entries)[] = [];
  for (const e of entries) {
    const line = lines[lines.length - 1];
    const last = line?.[line.length - 1];
    if (last && last.field.page === e.field.page && e.base - last.base <= SAME_LINE) line.push(e);
    else lines.push([e]);
  }
  let out = items;
  for (const line of lines) {
    const fitting = line.filter((e) => !e.long);
    const size = fitting.length ? Math.max(MIN_FIT_SIZE, Math.min(...fitting.map((e) => e.natural.fontSize))) : Infinity;
    for (const e of line) {
      const next = !e.long && e.natural.fontSize > size ? textsForField(e.field, e.item.text, ctx, size)[0] : e.natural;
      const same =
        next.fontSize === e.item.fontSize &&
        next.x === e.item.x &&
        next.y === e.item.y &&
        JSON.stringify(next.spans ?? null) === JSON.stringify(e.item.spans ?? null);
      if (same) continue;
      if (out === items) out = [...items];
      out[e.index] = { ...next, id: e.item.id, ...(e.item.color && { color: e.item.color }) };
    }
  }
  return out;
}
