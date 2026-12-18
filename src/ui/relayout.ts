/**
 * Brings saved fill-ins up to the current layout rules when a document is reopened or exported
 * from the library, so improvements to placement reach documents filled before them.
 *
 * - Text still sitting in its field is placed again (alignment, phone area codes, font fit).
 * - Loose text typed inside an empty field's cell is attached to that field and placed the same way.
 * - Signatures and initials still on their line are resized and placed again.
 * - Empty text boxes (left by an edit that never finished) are removed, so their blanks show again.
 * Anything the person moved, sized or nudged by hand (`placed: 'user'`) or broke over several lines
 * is left exactly as it is, and so is markup (highlights, whiteouts, strike lines, pen drawings).
 */
import type { Field, ImageItem, Item, TextItem } from '../engine/types';
import type { Content } from '../state/editor';
import { inkForField, textsForField } from './fill';
import { datePatternOf } from './format';
import { baselineRatio } from './textMetrics';

/** The area a field's answer can occupy, a little wider than its box to allow for hand placement. */
function cellOf(field: Field) {
  const left = Math.min(field.rect.x, field.areaCode?.x ?? Infinity) - 6;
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

export function relayout(content: Content, fields: Field[]): Content {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const used = new Set<string>();
  const out: Item[] = [];
  let changed = false;

  // Loose area-code fragments are merged back into their phone number below.
  const fragments = new Map<string, TextItem>();
  for (const it of content.items) {
    if (it.type !== 'text' || it.fieldId || !/^\d{3}$/.test(it.text.trim())) continue;
    const f = fields.find((f) => f.areaCode && f.page === it.page && Math.abs(baselineOf(it) - f.baseline) < 6 && it.x >= f.areaCode.x - 4 && it.x <= f.areaCode.x + f.areaCode.w);
    if (f) fragments.set(f.id, it);
  }
  const dropped = new Set([...fragments.values()].map((it) => it.id));
  const ctx = { datePattern: datePatternOf(content.items) };
  const filled = new Set(content.items.flatMap((it) => (it.fieldId && (it.type !== 'text' || it.text.trim()) ? [it.fieldId] : [])));

  for (const it of content.items) {
    if (dropped.has(it.id) || (it.type === 'text' && !it.text.trim())) {
      changed = true;
      continue;
    }
    if (it.type === 'text' && it.text.trim() && it.placed !== 'user' && !it.text.includes('\n')) {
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
        out.push({ ...placed, id: it.id });
        changed = true;
        continue;
      }
    }
    out.push(it);
  }
  return changed ? { ...content, items: out } : content;
}
