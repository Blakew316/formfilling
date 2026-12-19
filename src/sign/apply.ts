/**
 * Lays the partner's entries onto a copy of the owner's content. Each value goes into the owner's
 * own record of its blank through the same code that fills blanks in the editor (src/ui/fill.ts),
 * so the result matches what the partner saw and the owner's items are never touched. A blank the
 * owner has filled, redacted or whited out since is left as the owner left it.
 *
 * The partner's page uses this too, with `preview`, to draw their entries: form-field values then
 * come back as items so they can be shown on the flattened pages.
 */
import { shortForm } from '../engine/autofill';
import { coverBoxes, covered, filledIds } from '../engine/blanks';
import type { CheckItem, Item } from '../engine/types';
import type { Content } from '../state/editor';
import { newId } from '../state/editor';
import { inkForField, textsForField } from '../ui/fill';
import { parseDate } from '../ui/format';
import { INK_COLORS } from '../ui/ink';
import type { Entry, SendBlank } from './package';

const BLUE = INK_COLORS.find((c) => c.id === 'blue')!.value;

export interface Applied {
  content: Content;
  applied: number;
  /** Entries whose blank was already filled. */
  skipped: number;
}

/** Same mark the editor puts in a found checkbox. */
function checkFor(blank: SendBlank): CheckItem {
  const r = blank.field.rect;
  const size = Math.max(r.w, r.h) * 1.1;
  return { id: newId(), type: 'check', page: blank.page, x: r.x - size * 0.05, y: r.y - size * 0.1, size, fieldId: blank.field.id };
}

export function applyEntries(
  content: Content,
  blanks: SendBlank[],
  entries: Entry[],
  opts: { signer?: string; preview?: boolean } = {},
): Applied {
  const byId = new Map(blanks.map((b) => [b.id, b]));
  const taken = filledIds(content.items);
  const boxes = coverBoxes(content.items);
  const items: Item[] = [];
  const formValues = { ...content.formValues };
  let applied = 0;
  let skipped = 0;
  for (const e of entries) {
    const blank = byId.get(e.blank);
    if (!blank) continue;
    const color = e.type !== 'image' && e.color === 'blue' ? { color: BLUE } : {};
    // What a PDF form field will hold: over its limit, the short form Auto-fill writes (a state code, a
    // date as digits); a value with no short form stays whole and the saved copy prints it whole. The preview shows the same.
    const text = e.type !== 'text' ? '' : !blank.widget ? e.text : shortForm(blank, e.text, blank.kind === 'date' ? (parseDate(e.text) ?? undefined) : undefined) || e.text;
    if (!opts.preview && covered(blank, boxes)) {
      skipped++;
      continue;
    }
    if (blank.widget && !opts.preview) {
      const current = formValues[blank.widget] ?? '';
      if (current.trim() && current !== 'Off') {
        skipped++;
        continue;
      }
      // A box's own on-value ticks that box, not its pair (src/engine/exportPdf.ts setCheckBox).
      if (e.type === 'check') formValues[blank.widget] = blank.exportValue ?? 'true';
      else if (e.type === 'text') formValues[blank.widget] = text;
      else continue;
      applied++;
      continue;
    }
    if (taken.has(blank.field.id)) {
      skipped++;
      continue;
    }
    if (e.type === 'check') items.push({ ...checkFor(blank), ...color });
    else if (e.type === 'text') items.push(...textsForField(blank.field, text).map((it) => ({ ...it, ...color })));
    else {
      const ink = inkForField(blank.field, { src: e.png, aspect: e.aspect }, e.role);
      items.push({ ...ink, placedAt: e.at, signer: opts.signer || undefined });
    }
    taken.add(blank.field.id);
    applied++;
  }
  // Everything else the owner set (the blanks they skipped) carries over to the signed copy.
  return { content: { ...content, items: [...content.items, ...items], formValues }, applied, skipped };
}
