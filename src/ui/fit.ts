/**
 * Whether a written answer stays inside its blank. Text that runs past the blank's end covers the
 * printed words after it, or leaves the page; Auto-fill, one-click filling and typing share this rule.
 */
import type { Field, TextItem } from '../engine/types';
import { MIN_FIT_SIZE, textWidth } from './textMetrics';

/** Slack past the blank's end, in points: the same allowance as textMetrics' overflows(). */
const SLACK = 4;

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
  return right > field.rect.x + field.rect.w + SLACK || right > pageWidth;
}
