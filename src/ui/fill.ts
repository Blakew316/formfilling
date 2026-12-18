/**
 * Builds the items that sit on the page: text sized to its blank, and signatures resting on their line.
 * Shared by one-click filling, Auto-fill and free placement so all three look the same.
 */
import { formatDate, type Profile } from '../engine/profile';
import type { Field, ImageItem, Item, TextItem } from '../engine/types';
import { newId, type Tool } from '../state/editor';
import type { SavedInk } from '../state/storage';
import { conform, type FormatContext } from './format';
import { baselineRatio, fitFontSize, textWidth } from './textMetrics';

const SIGNATURE_HEIGHT = 34;
const INITIALS_HEIGHT = 22;

/** Where answer text starts: under the caption, or just past a printed "(   )" in a phone box. */
function textStart(field: Field): number {
  return field.areaCode ? field.areaCode.x + field.areaCode.w + 6.5 : field.rect.x + 2;
}

export function textForField(field: Field, text: string): TextItem {
  const preferred = Math.min(12, Math.max(8, field.fontSize));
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

/** A US phone number split into area code and the rest, however it was typed. */
export function splitPhone(text: string): [string, string] | null {
  const digits = text.replace(/\D/g, '');
  const local = digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
  if (local.length !== 10 || /[a-z]/i.test(text)) return null;
  return [local.slice(0, 3), `${local.slice(3, 6)}-${local.slice(6)}`];
}

/**
 * Text for a blank as one or more items. A phone number in a box with printed "(   )" puts its
 * area code centred inside the brackets and the rest after them; everything else is a single item.
 */
export function textsForField(field: Field, raw: string, ctx: FormatContext = {}): TextItem[] {
  const preferred = Math.min(12, Math.max(8, field.fontSize));
  const room = field.rect.x + field.rect.w - 2 - textStart(field);
  const text = raw ? conform(field, raw, ctx, (s) => textWidth(s, preferred) <= room) : raw;
  const phone = field.areaCode ? splitPhone(text) : null;
  if (!phone || !field.areaCode) return [textForField(field, text)];
  const rest = textForField(field, phone[1]);
  const area = textForField(field, phone[0]);
  area.fontSize = Math.min(rest.fontSize, fitFontSize(phone[0], field.areaCode.w - 2, rest.fontSize));
  area.y = rest.y + (rest.fontSize - area.fontSize) * baselineRatio();
  area.x = field.areaCode.x + (field.areaCode.w - textWidth(phone[0], area.fontSize)) / 2;
  area.fieldId = undefined;
  return [area, rest];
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
  return { id: newId(), type: 'image', page, x: x - w / 2, y: y - h / 2, w, h, src: saved.src, role: tool };
}

/** Keeps an item's box inside its page. */
export function clampToPage<T extends { x: number; y: number }>(item: T, w: number, h: number, pageW: number, pageH: number): T {
  return { ...item, x: Math.min(Math.max(0, item.x), Math.max(0, pageW - w)), y: Math.min(Math.max(0, item.y), Math.max(0, pageH - h)) };
}
