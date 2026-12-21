/**
 * Saved fill-ins as they come back when a document is reopened or exported from the library.
 *
 * Given the pages, items on a page the view now shows turned another way (a sideways page now shown upright,
 * src/pdf/orient.ts) move with it first, so they stay on the spot of the sheet they were placed on
 * (alignSaved). Every saved answer is then bound to the blank it sits on now (src/ui/rebind.ts): an update
 * to detection can give a blank's id to another blank, or find its box a point or two off. On pages shown
 * as they were, the items themselves come back exactly as they were stored, so no update moves, resizes or
 * rewords a finished document: its export stays the same. (The editor lays an answer out by its blank again
 * when the document is next edited, src/ui/fit.ts evenLines.) Only shapes no editor writes any more are mended:
 *
 * - Empty text boxes (left by an edit that never finished) are removed, so their blanks show again.
 * - In content stored before blanks' places were kept (src/state/places.ts), a phone's area code saved
 *   as a separate loose piece joins its number, and answers on one printed line saved at different
 *   sizes take one size (src/ui/fit.ts evenLines), as written since.
 *
 * Text typed loose over an empty blank (with the Text or Date tool, or before the blank was found) counts as
 * that blank's answer from here on, where it is, when it ends inside the blank (looseAnswers). Longer text
 * stays loose, so it is written at the size it was typed: an answer too long for its blank is made smaller.
 *
 * Anything the person moved, sized or nudged by hand (`placed: 'user'`) or broke over several lines is
 * left exactly as it is, and so is markup (highlights, whiteouts, strike lines, pen drawings).
 */
import { filledIds } from '../engine/blanks';
import { alignContent, itemBox } from '../engine/pages';
import type { Field, Item, PageInfo, TextItem } from '../engine/types';
import type { Content } from '../state/editor';
import { blankEnd, formatContext, textsForField } from './fill';
import { evenLines, textRight } from './fit';
import { hasPlaces, stampOf } from '../state/places';
import { rebind } from './rebind';
import { splitPhone } from './template';
import { baselineRatio, MIN_FIT_SIZE, textWidth } from './textMetrics';

/**
 * Stored content on the pages as the view shows them now (alignContent, measuring text as it is drawn). Used
 * wherever stored content meets an opened file: reopening, the library's download, Fill again, Batch, and a
 * copy taken in from another window. An item on a page turned since loses its blank's id on the way, and the
 * places stored for that page, told on it as it was shown, are then not read; those of the other pages still
 * stand for what the content names (src/state/places.ts stampOf).
 */
export function alignSaved(content: Content, pages: readonly Pick<PageInfo, 'width' | 'height' | 'turn'>[]): Content {
  const aligned = alignContent(content, pages, (it) => itemBox(it, textWidth));
  return aligned === content || !hasPlaces(content) ? aligned : { ...aligned, placesFor: stampOf(aligned) };
}

/** The area a field's answer can occupy, a little wider than its box to allow for hand placement. */
function cellOf(field: Field) {
  const left = Math.min(field.rect.x, field.slots?.[0]?.x ?? Infinity) - 6;
  return { left, right: field.rect.x + field.rect.w + 2, top: field.rect.y - 4, bottom: field.baseline + 4 };
}

function baselineOf(item: TextItem): number {
  return item.y + item.fontSize * baselineRatio();
}

/** The text starts over the blank's width, where an answer written into it may start. */
function startsOver(item: TextItem, field: Field): boolean {
  const c = cellOf(field);
  return item.page === field.page && item.x >= c.left && item.x <= c.right - 6;
}

function textInCell(item: TextItem, field: Field): boolean {
  const c = cellOf(field);
  const base = baselineOf(item);
  return startsOver(item, field) && base >= c.top + 4 && base <= c.bottom;
}

/** An answer the app laid out and may lay out again: on one line, not moved or sized by hand. */
const laidOut = (it: Item): it is TextItem => it.type === 'text' && !!it.text.trim() && it.placed !== 'user' && !it.text.includes('\n');

/**
 * Stored content as the editor, the library's download and Batch take it, given the blanks detected now.
 * `pages`: the opened file's pages, for stored content (alignSaved); left out for content made on them just now.
 */
export function relayout(stored: Content, fields: Field[], pages?: readonly Pick<PageInfo, 'width' | 'height' | 'turn'>[]): Content {
  // On the pages as shown now first, where the blanks are told.
  const saved = pages ? alignSaved(stored, pages) : stored;
  const content = rebind(saved, fields, baselineRatio);
  const items = content.items.filter((it) => it.type !== 'text' || it.text.trim());
  const kept = items.length === content.items.length ? content : { ...content, items };
  // Stored with places: written by an editor that writes neither shape mended here.
  return looseAnswers(hasPlaces(saved) ? kept : oneSizeLines(joinedPhones(kept, fields), fields), fields);
}

/** A lone area code typed into a phone blank's printed brackets: a piece of an answer, not the answer (joinedPhones). */
function areaCodeIn(it: TextItem, f: Field): boolean {
  if (!/^\d{3}$/.test(it.text.trim()) || Math.abs(baselineOf(it) - f.baseline) >= 6) return false;
  return !!f.slots?.some((s) => !s.open && !s.boxes && it.x >= s.x - 4 && it.x <= s.x + s.w);
}

/**
 * Text typed loose over an empty blank, taken as that blank's answer: one line, not placed by hand, starting
 * in the blank (textInCell) and ending in it. Typed with the Text or Date tool, or where no blank was found at
 * the time, it names no blank, so Step by step and the check before export would ask for a blank the page shows
 * filled, and Auto-fill and Batch would write over it. It stays exactly where it is and only takes the blank's
 * id, and each blank takes one. It is the answer of the blank whose line it is on: of the blanks it starts over,
 * the one whose line is nearest its baseline. Where lines stand close, the box of the line under it reaches up to
 * text typed on a line; that text is not the lower blank's, and stays loose where its own line does not take it.
 * The blank is no longer left empty on purpose. Text that runs on past the blank's end stays loose: tied, it would
 * count as an answer too long for its blank and be written smaller (src/ui/fit.ts asPrinted). Returns `content`
 * itself when there is none.
 */
function looseAnswers(content: Content, fields: Field[]): Content {
  const filled = filledIds(content.items);
  const lines = fields.filter((f) => f.kind !== 'check');
  const fits: { index: number; field: Field; off: number }[] = [];
  content.items.forEach((it, index) => {
    if (it.fieldId || !laidOut(it)) return;
    const base = baselineOf(it);
    let field: Field | null = null;
    let off = Infinity;
    for (const f of lines) {
      if (!startsOver(it, f)) continue;
      // The nearest line; of two at one height, the blank that starts nearer the text.
      const d = Math.abs(base - (f.baseline - 1)) + Math.abs(it.x - (f.rect.x + 2)) / 1000;
      if (d < off) [field, off] = [f, d];
    }
    if (!field || filled.has(field.id) || !textInCell(it, field) || areaCodeIn(it, field) || textRight(it) > blankEnd(field)) return;
    fits.push({ index, field, off });
  });
  if (!fits.length) return content;
  fits.sort((a, b) => a.off - b.off || a.index - b.index);
  const tied = new Map<number, string>();
  const taken = new Set<string>();
  for (const { index, field } of fits) {
    if (tied.has(index) || taken.has(field.id)) continue;
    tied.set(index, field.id);
    taken.add(field.id);
  }
  const items = content.items.map((it, index) => (tied.has(index) ? ({ ...it, fieldId: tied.get(index)! } as Item) : it));
  const skipped = content.skipped?.some((id) => taken.has(id)) ? content.skipped.filter((id) => !taken.has(id)) : content.skipped;
  return { ...content, items, ...(skipped && { skipped }) };
}

/**
 * Documents saved before an answer became one item kept a phone's area code as a separate loose piece
 * inside the printed brackets. It joins its number when together they make one phone number, and the
 * answer is laid out again whole; beside a number that already has its own area code it is a leftover
 * and goes. Otherwise it stays exactly where it is. Returns `content` itself when there is none.
 */
function joinedPhones(content: Content, fields: Field[]): Content {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const pieces = new Map<string, TextItem>();
  const gone = new Set<string>();
  for (const it of content.items) {
    if (it.type !== 'text' || it.fieldId || !/^\d{3}$/.test(it.text.trim())) continue;
    const inSlot = (f: Field) => f.slots?.some((s) => !s.open && !s.boxes && it.x >= s.x - 4 && it.x <= s.x + s.w);
    const f = fields.find((f) => f.page === it.page && Math.abs(baselineOf(it) - f.baseline) < 6 && inSlot(f));
    const answer = f && content.items.find((a): a is TextItem => laidOut(a) && a.fieldId === f.id && textInCell(a, f));
    if (!f || !answer) continue;
    if (!pieces.has(f.id) && splitPhone(`${it.text} ${answer.text}`)) {
      pieces.set(f.id, it);
      gone.add(it.id);
    } else if (splitPhone(answer.text)) gone.add(it.id);
  }
  if (!gone.size) return content;
  const ctx = formatContext(content.items, fields);
  const joined = new Set<string>();
  const items = content.items.flatMap((it): Item[] => {
    if (gone.has(it.id)) return [];
    const field = it.fieldId && !joined.has(it.fieldId) && pieces.has(it.fieldId) ? byId.get(it.fieldId) : undefined;
    if (!field || !laidOut(it) || !textInCell(it, field)) return [it];
    joined.add(field.id);
    const parts = textsForField(field, `${pieces.get(field.id)!.text.trim()} ${it.text.trim()}`, ctx).map((p) => (it.color ? { ...p, color: it.color } : p));
    parts[parts.length - 1].id = it.id;
    return parts;
  });
  return { ...content, items };
}

/** Baselines closer than this are one printed line, as src/ui/fit.ts evenLines groups them. */
const SAME_LINE = 2;

/**
 * Answers on one printed line saved at different sizes, as documents filled before a line kept one size
 * were, given one size the way evenLines gives it. A line written since has one size already, apart from
 * an answer too long for its blank left at the smallest size: such a line, like every other, is left as
 * it is, even where the blanks under it are found a little elsewhere now. Returns `content` itself when
 * every line has one size.
 */
function oneSizeLines(content: Content, fields: Field[]): Content {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const entries: { index: number; item: TextItem; base: number }[] = [];
  content.items.forEach((item, index) => {
    if (!laidOut(item) || !item.fieldId) return;
    const field = byId.get(item.fieldId);
    // Answers laid into comb boxes are sized by their boxes, never with the line.
    if (field && !field.slots?.some((s) => s.boxes)) entries.push({ index, item, base: baselineOf(item) });
  });
  entries.sort((a, b) => a.item.page - b.item.page || a.base - b.base);
  const lines: (typeof entries)[] = [];
  for (const e of entries) {
    const line = lines[lines.length - 1];
    const last = line?.[line.length - 1];
    if (last && last.item.page === e.item.page && e.base - last.base <= SAME_LINE) line.push(e);
    else lines.push([e]);
  }
  const uneven = lines.filter((line) => new Set(line.flatMap((e) => (e.item.fontSize > MIN_FIT_SIZE ? [e.item.fontSize] : []))).size > 1).flat();
  if (!uneven.length) return content;
  uneven.sort((a, b) => a.index - b.index);
  const picked = uneven.map((e) => e.item);
  const even = evenLines(picked, fields, () => Infinity, formatContext(content.items, fields));
  if (even === picked) return content;
  const items = [...content.items];
  uneven.forEach((e, i) => (items[e.index] = even[i]));
  return { ...content, items };
}
