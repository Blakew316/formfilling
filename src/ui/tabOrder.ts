/**
 * The order Tab takes through the blanks while typing: page by page, line by line, left to right.
 * Detection lists a page's blanks in the order it found them (grid cells last), so the order of the
 * slots on screen is not reading order. Pure, so the order is tested without a browser.
 */
import type { Rect } from '../engine/types';

export interface Spot {
  id: string;
  page: number;
  rect: Rect;
}

/** Earlier pages first, then top to bottom; spots whose middles are within half a line share the line and go left to right. */
export function readingOrder(a: Spot, b: Spot): number {
  if (a.page !== b.page) return a.page - b.page;
  const dy = a.rect.y + a.rect.h / 2 - (b.rect.y + b.rect.h / 2);
  if (Math.abs(dy) < Math.min(a.rect.h, b.rect.h) / 2) return a.rect.x - b.rect.x;
  return dy;
}

/** The spots after `from` in reading order, nearest first; with `back`, the ones before it, nearest first. `from` itself is left out. */
export function spotsFrom(spots: readonly Spot[], from: Spot, back: boolean): Spot[] {
  const sorted = spots.filter((s) => s.id !== from.id).sort(readingOrder);
  const split = sorted.findIndex((s) => readingOrder(s, from) > 0);
  const at = split < 0 ? sorted.length : split;
  return back ? sorted.slice(0, at).reverse() : sorted.slice(at);
}
