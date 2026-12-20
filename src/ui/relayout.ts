/**
 * Brings saved fill-ins up to the current layout rules when a document is reopened or exported
 * from the library, so improvements to placement reach documents filled before them.
 *
 * - Text still sitting in its field is placed again (alignment, printed templates such as phone
 *   brackets and comb boxes, font fit).
 * - Loose text typed inside an empty field's cell is attached to that field and placed the same way.
 * - Signatures and initials still on their line are resized and placed again.
 * - Empty text boxes (left by an edit that never finished) are removed, so their blanks show again.
 * Anything the person moved, sized or nudged by hand (`placed: 'user'`) or broke over several lines
 * is left exactly as it is, and so is markup (highlights, whiteouts, strike lines, pen drawings).
 * - Given the pages, items on a page the view now shows turned another way (a sideways page now shown upright,
 *   src/pdf/orient.ts) move with it first, so they stay on the spot of the sheet they were placed on.
 */
import { alignContent, itemBox } from '../engine/pages';
import type { Field, ImageItem, Item, PageInfo, TextItem } from '../engine/types';
import type { Content } from '../state/editor';
import { formatContext, inkForField, textsForField } from './fill';
import { evenLines } from './fit';
import { splitPhone } from './template';
import { baselineRatio, textWidth } from './textMetrics';

/**
 * Stored content on the pages as the view shows them now (alignContent, measuring text as it is drawn). Used
 * wherever stored content meets an opened file: reopening, the library's download, Fill again, Batch, and a
 * copy taken in from another window.
 */
export function alignSaved(content: Content, pages: readonly Pick<PageInfo, 'width' | 'height' | 'turn'>[]): Content {
  return alignContent(content, pages, (it) => itemBox(it, textWidth));
}

/** The area a field's answer can occupy, a little wider than its box to allow for hand placement. */
function cellOf(field: Field) {
  const left = Math.min(field.rect.x, field.slots?.[0]?.x ?? Infinity) - 6;
  return { left, right: field.rect.x + field.rect.w + 2, top: field.rect.y - 4, bottom: field.baseline + 4 };
}

function baselineOf(item: TextItem): number {
  return item.y + item.fontSize * baselineRatio();
}

function textInCell(item: TextItem, field: Field): boolean {
  const c = cellOf(field);
  const base = baselineOf(item);
  return item.page === field.page && item.x >= c.left && item.x <= c.right - 6 && base >= c.top + 4 && base <= c.bottom;
}

function inkOnLine(item: ImageItem, field: Field): boolean {
  const bottom = item.y + item.h;
  return item.page === field.page && Math.abs(item.x - (field.rect.x + 2)) < 12 && bottom > field.baseline - 6 && bottom < field.baseline + 14;
}

/** True when a saved item sits on this blank, judged by where it is rather than by the id it carries. */
function sitsIn(it: Item, field: Field): boolean {
  if (it.page !== field.page) return false;
  if (it.type === 'text') return textInCell(it, field);
  if (it.type === 'image') return inkOnLine(it, field);
  if (it.type === 'check') {
    const cx = it.x + it.size / 2;
    const cy = it.y + it.size / 2;
    const r = field.rect;
    return cx >= r.x - 2 && cx <= r.x + r.w + 2 && cy >= r.y - 2 && cy <= r.y + r.h + 2;
  }
  return false;
}

/**
 * Blank ids number blanks in reading order, so a change in how blanks are read (a template now read
 * as one blank, say) renumbers the blanks after it. An answer saved under an id that now names
 * another blank, or none, is tied to the blank it sits in; one off every blank keeps its id.
 */
function retag(items: Item[], fields: Field[], byId: Map<string, Field>): Item[] {
  let changed = false;
  const out = items.map((it) => {
    if (!it.fieldId) return it;
    const own = byId.get(it.fieldId);
    // Moved or sized by hand, it may sit anywhere: its id is trusted while it still names a blank.
    if (own && (('placed' in it && it.placed === 'user') || sitsIn(it, own))) return it;
    const there = fields.find((f) => f !== own && sitsIn(it, f));
    if (!there) return it;
    changed = true;
    return { ...it, fieldId: there.id };
  });
  return changed ? out : items;
}

/** `pages`: the opened file's pages, for stored content (alignSaved); left out for content made on them just now. */
export function relayout(stored: Content, fields: Field[], pages?: readonly Pick<PageInfo, 'width' | 'height' | 'turn'>[]): Content {
  const saved = pages ? alignSaved(stored, pages) : stored;
  const byId = new Map(fields.map((f) => [f.id, f]));
  const retagged = retag(saved.items, fields, byId);
  const content = retagged === saved.items ? saved : { ...saved, items: retagged };
  const used = new Set<string>();
  const out: Item[] = [];
  let changed = content !== saved;

  // Documents saved before an answer became one item kept a phone's area code as a separate loose
  // piece inside the printed brackets. It joins its number when together they make one phone number;
  // beside a number that already has its own area code it is a leftover and goes. Otherwise it stays
  // exactly where it is. Answers placed now are one item, so none of this applies to them.
  const fragments = new Map<string, TextItem>();
  const dropped = new Set<string>();
  const untouched = new Set<string>();
  for (const it of content.items) {
    if (it.type !== 'text' || it.fieldId || !/^\d{3}$/.test(it.text.trim())) continue;
    const inSlot = (f: Field) => f.slots?.some((s) => !s.open && !s.boxes && it.x >= s.x - 4 && it.x <= s.x + s.w);
    const f = fields.find((f) => f.page === it.page && Math.abs(baselineOf(it) - f.baseline) < 6 && inSlot(f));
    if (!f) continue;
    const answer = content.items.find((a): a is TextItem => a.type === 'text' && a.fieldId === f.id && textInCell(a, f));
    if (answer && !fragments.has(f.id) && splitPhone(`${it.text} ${answer.text}`)) {
      fragments.set(f.id, it);
      dropped.add(it.id);
    } else if (answer && splitPhone(answer.text)) dropped.add(it.id);
    else untouched.add(it.id);
  }
  const ctx = formatContext(content.items, fields);
  const filled = new Set(content.items.flatMap((it) => (it.fieldId && (it.type !== 'text' || it.text.trim()) ? [it.fieldId] : [])));

  for (const it of content.items) {
    if (dropped.has(it.id) || (it.type === 'text' && !it.text.trim())) {
      changed = true;
      continue;
    }
    if (it.type === 'text' && it.text.trim() && !untouched.has(it.id) && it.placed !== 'user' && !it.text.includes('\n')) {
      let field = it.fieldId ? byId.get(it.fieldId) : undefined;
      // Loose text typed into an empty cell belongs to that cell's field.
      if (!it.fieldId) field = fields.find((f) => f.kind !== 'check' && !filled.has(f.id) && !used.has(f.id) && textInCell(it, f));
      if (field && !used.has(field.id) && textInCell(it, field)) {
        used.add(field.id);
        const fragment = fragments.get(field.id);
        const text = fragment ? `${fragment.text.trim()} ${it.text.trim()}` : it.text.trim();
        const parts = textsForField(field, text, ctx).map((p) => (it.color ? { ...p, color: it.color } : p));
        parts[parts.length - 1].id = it.id;
        out.push(...parts);
        changed = true;
        continue;
      }
    }
    if (it.type === 'image' && it.fieldId && it.placed !== 'user') {
      const field = byId.get(it.fieldId);
      if (field && inkOnLine(it, field)) {
        const placed = inkForField(field, { src: it.src, aspect: it.w / it.h }, it.role);
        // Moving ink to the current layout is not signing again: keep when and by whom it was placed.
        out.push({ ...placed, id: it.id, placedAt: it.placedAt, signer: it.signer });
        changed = true;
        continue;
      }
    }
    out.push(it);
  }
  // Answers on one printed line keep one size (src/ui/fit.ts), as they were written.
  return changed ? { ...content, items: evenLines(out, fields, () => Infinity, ctx) } : content;
}
