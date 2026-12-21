/**
 * Builds the items that sit on the page: text sized to its blank, and signatures resting on their line.
 * Shared by one-click filling, Auto-fill and free placement so all three look the same.
 */
import { formatDate, type Profile } from '../engine/profile';
import type { CheckItem, Field, ImageItem, Item, TextItem } from '../engine/types';
import { newId, type Tool } from '../state/editor';
import type { SavedInk } from '../state/storage';
import { conform, datePatternOf, parseDate, type FormatContext } from './format';
import { templateParts } from './template';
import { baselineRatio, fitFontSize, MIN_FIT_SIZE, textWidth } from './textMetrics';

const SIGNATURE_HEIGHT = 34;
const INITIALS_HEIGHT = 22;

/** Where answer text starts as one run: under the caption, or just past a template printed in the cell such as "(   )". */
function textStart(field: Field): number {
  const last = field.slots?.[field.slots.length - 1];
  return last?.open ? last.x : field.rect.x + 2;
}

/** Slack past the end of an underline or caption blank, in points: the same allowance as textMetrics' overflows(). */
const SLACK = 4;

/** Closest written text comes to the page's right edge, in points. */
export const PAGE_EDGE = 4;

/**
 * Where an answer must end (spills, src/ui/fit.ts). A grid cell's box already stops 3 points short of its
 * ruled line (src/engine/grid.ts), so an answer in a cell gets no slack: it stays clear of the line.
 */
export function blankEnd(field: Field): number {
  return field.rect.x + field.rect.w + (field.source === 'cell' ? 0 : SLACK);
}

/**
 * The size an answer starts from: the blank's printed size, kept between 8 and 12 points. `cap`
 * lowers it, so an answer can match the others on its printed line (evenLines, src/ui/fit.ts).
 */
function startSize(field: Field, cap = Infinity): number {
  return Math.min(cap, 12, Math.max(8, field.fontSize));
}

export function textForField(field: Field, text: string, cap?: number): TextItem {
  const preferred = startSize(field, cap);
  const x = textStart(field);
  const fontSize = text ? fitFontSize(text, field.rect.x + field.rect.w - 2 - x, preferred) : preferred;
  return {
    id: newId(),
    type: 'text',
    page: field.page,
    x,
    // One point of lift keeps descenders clear of the printed line.
    y: field.baseline - 1 - fontSize * baselineRatio(),
    fontSize,
    text,
    fieldId: field.id,
  };
}

/** Smallest size for a character in a comb box; the box, not legibility of prose, sets the limit. */
const MIN_BOX_SIZE = 6;

/**
 * The answer laid into the template printed in its blank, as one item whose spans are the parts:
 * each part centred in its space, one character centred in each comb box, and the part after the
 * last printed mark starting just past it. Null when there is no template or the answer does not
 * have its shape.
 */
function templated(field: Field, text: string, ctx: FormatContext, cap?: number): TextItem | null {
  const t = templateParts(field, text, ctx);
  if (!t) return null;
  const slots = field.slots!;
  const preferred = startSize(field, cap);
  // The part after the template is sized like a plain answer; parts in closed spaces shrink only if they must.
  const tail = slots.findIndex((s) => s.open);
  const ref = tail >= 0 && t.parts[tail] ? fitFontSize(t.parts[tail], field.rect.x + field.rect.w - 2 - slots[tail].x, preferred) : preferred;
  // Every comb character takes one size: the largest at which each fits its box.
  let boxSize = preferred;
  slots.forEach((slot, i) =>
    [...(slot.boxes ? t.parts[i] : '')].forEach((ch, j) => {
      const w = textWidth(ch, 1);
      if (w > 0) boxSize = Math.min(boxSize, (slot.boxes![j].w - 1) / w);
    }),
  );
  boxSize = Math.max(MIN_BOX_SIZE, Math.floor(boxSize * 10) / 10);

  // Written pieces share one size: the largest at which each fits its printed space, so an area
  // code in small brackets does not come out smaller than the number after it.
  let written = ref;
  slots.forEach((slot, i) => {
    if (!slot.boxes && !slot.open && t.parts[i]) written = Math.min(written, fitFontSize(t.parts[i], slot.w - 2, ref));
  });

  const pieces: { x: number; text: string; size: number }[] = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const part = t.parts[i];
    if (!part) continue;
    if (slot.boxes) {
      [...part].forEach((ch, j) => {
        const box = slot.boxes![j];
        if (ch !== ' ') pieces.push({ x: box.x + (box.w - textWidth(ch, boxSize)) / 2, text: ch, size: boxSize });
      });
    } else if (slot.open) pieces.push({ x: slot.x, text: part, size: written });
    else {
      const w = textWidth(part, written);
      if (w > slot.w + 2) return null;
      pieces.push({ x: slot.x + (slot.w - w) / 2, text: part, size: written });
    }
  }
  if (!pieces.length) return null;
  const size = Math.max(...pieces.map((p) => p.size));
  const x = Math.min(...pieces.map((p) => p.x));
  return {
    id: newId(),
    type: 'text',
    page: field.page,
    x,
    y: field.baseline - 1 - size * baselineRatio(),
    fontSize: size,
    text: t.text,
    fieldId: field.id,
    spans: pieces.map((p) => ({ dx: p.x - x, text: p.text, ...(p.size !== size ? { fontSize: p.size } : {}) })),
  };
}

/** Whether text written from where a blank's answer starts ends inside the blank and the page once shrunk to the smallest size (spills, src/ui/fit.ts). */
function fitsSmallestOn(field: Field, text: string, pageWidth = Infinity): boolean {
  return textStart(field) + textWidth(text, MIN_FIT_SIZE) <= Math.min(blankEnd(field), pageWidth - PAGE_EDGE);
}

/**
 * What wording a document's answers take beyond their own blank: the date style the person used
 * (datePatternOf) and the page widths. Dates on blanks too short for a date written out are left out
 * of the style: this app writes those as numbers for want of room (conform), so they say nothing of the
 * person's style, and counted they would turn the document's other dates into numbers, depending on
 * the order things were filled in.
 */
export function formatContext(items: readonly Item[], fields: readonly Field[], pageWidth?: (page: number) => number): FormatContext {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const cramped = (it: Item) => {
    const field = it.type === 'text' && it.fieldId ? byId.get(it.fieldId) : undefined;
    if (!field || field.kind !== 'date' || field.dateHint || field.slots?.length) return false;
    const date = parseDate((it as TextItem).text);
    return !!date && !fitsSmallestOn(field, formatDate(date, 'long'), pageWidth?.(field.page));
  };
  return { datePattern: datePatternOf(items.filter((it) => !cramped(it))), ...(pageWidth && { pageWidth }) };
}

/**
 * Text for a blank, as the item to place. When the blank prints a template ("(   )   -", "/   /",
 * "-   -", comb boxes) the answer is laid into it part by part; a value without the template's
 * shape is written as one run after the template.
 */
export function textsForField(field: Field, raw: string, ctx: FormatContext = {}, cap?: number): TextItem[] {
  // The wording does not depend on `cap`: a line's shared size never turns "Texas" into "TX".
  const preferred = startSize(field);
  const x = textStart(field);
  const room = field.rect.x + field.rect.w - 2 - x;
  // Whether a wording fits at the blank's own size, and at the smallest size: past that it is too long (spills).
  const fits = (s: string) => textWidth(s, preferred) <= room;
  const fitsSmallest = (s: string) => fitsSmallestOn(field, s, ctx.pageWidth?.(field.page));
  const text = raw ? conform(field, raw, ctx, fits, fitsSmallest) : raw;
  return [(text && templated(field, text, ctx, cap)) || textForField(field, text, cap)];
}

/**
 * True when an answer still sits where its blank put it, rather than where it was dragged: on the blank's own
 * line, and a typed run at its start. An answer a stored document ties to a blank a line up or down (one stored
 * before blanks' places were kept, src/ui/rebind.ts) is not laid out again onto that line.
 */
export function onBlank(field: Field, item: TextItem): boolean {
  const base = item.y + item.fontSize * baselineRatio() + 1;
  if (Math.abs(base - field.baseline) >= 4) return false;
  if (!item.spans) return Math.abs(item.x - textStart(field)) < 4;
  const left = Math.min(field.rect.x, field.slots?.[0]?.x ?? Infinity) - 6;
  return item.x >= left && item.x <= field.rect.x + field.rect.w;
}

/** A tick on a checkbox blank, a little larger than the printed square so it reads as written in. */
export function checkForField(field: Field): CheckItem {
  const size = Math.max(field.rect.w, field.rect.h) * 1.1;
  return { id: newId(), type: 'check', page: field.page, x: field.rect.x - size * 0.05, y: field.rect.y - size * 0.1, size, fieldId: field.id };
}

/**
 * What an edited answer becomes: laid out again (into the template, if any) while it sits on its
 * blank, or only reworded when it was moved by hand. Null when nothing needs to change.
 */
export function relaidText(field: Field, item: TextItem, ctx: FormatContext = {}): TextItem[] | null {
  const [next] = textsForField(field, item.text.trim(), ctx);
  // Moved or sized by hand: the person's placement stands and only the wording changes. Otherwise a
  // typed run is also sized to its blank, which typing alone never does.
  if (item.placed !== 'user' && onBlank(field, item)) {
    const same = next.text === item.text && !next.spans && !item.spans && next.fontSize === item.fontSize && next.x === item.x && next.y === item.y;
    return same ? null : [{ ...next, id: item.id, ...(item.color && { color: item.color }) }];
  }
  return next.text === item.text && !item.spans ? null : [{ ...item, text: next.text, spans: undefined }];
}

export function inkForField(field: Field, ink: SavedInk, role: ImageItem['role']): ImageItem {
  let h = role === 'signature' ? SIGNATURE_HEIGHT : INITIALS_HEIGHT;
  // A line drawn under printed text has a measured band; the ink stays inside it instead of covering the text.
  if (field.source === 'line' || field.source === 'cell') h = Math.min(h, Math.max(16, (field.baseline - field.rect.y + 2) / 0.8));
  let w = h * ink.aspect;
  const room = Math.max(field.rect.w * 1.1, 60);
  if (w > room) {
    w = room;
    h = w / ink.aspect;
  }
  return {
    id: newId(),
    type: 'image',
    page: field.page,
    x: field.rect.x + 2,
    // The lower fifth dips under the line, the way a pen signature crosses it.
    y: field.baseline + h * 0.2 - h,
    w,
    h,
    src: ink.src,
    role,
    fieldId: field.id,
    placedAt: Date.now(),
    signer: ink.signer || undefined,
  };
}

/** Creates the item for a placement tool, centred on the clicked point. Returns null when the tool needs ink that is not saved yet. */
export function itemForTool(
  tool: Tool,
  page: number,
  x: number,
  y: number,
  profile: Profile,
  ink: { signature: SavedInk | null; initials: SavedInk | null },
): Item | null {
  if (tool === 'check') return { id: newId(), type: 'check', page, x: x - 7, y: y - 7, size: 14 };
  if (tool === 'text' || tool === 'date') {
    const text = tool === 'date' ? formatDate(new Date(), profile.dateFormat) : '';
    const fontSize = 11;
    return { id: newId(), type: 'text', page, x: tool === 'date' ? x - textWidth(text, fontSize) / 2 : x, y: y - fontSize * 0.6, fontSize, text };
  }
  // Markup tools draw by dragging (src/ui/Draw.tsx) and never place with a click.
  if (tool !== 'signature' && tool !== 'initials') return null;
  const saved = ink[tool];
  if (!saved) return null;
  const h = tool === 'signature' ? SIGNATURE_HEIGHT : INITIALS_HEIGHT;
  const w = h * saved.aspect;
  return { id: newId(), type: 'image', page, x: x - w / 2, y: y - h / 2, w, h, src: saved.src, role: tool, placedAt: Date.now(), signer: saved.signer || undefined };
}

/** Keeps an item's box inside its page. */
export function clampToPage<T extends { x: number; y: number }>(item: T, w: number, h: number, pageW: number, pageH: number): T {
  return { ...item, x: Math.min(Math.max(0, item.x), Math.max(0, pageW - w)), y: Math.min(Math.max(0, item.y), Math.max(0, pageH - h)) };
}
