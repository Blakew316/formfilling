/**
 * Geometry for things placed on a page: the frame each item occupies, moving and
 * resizing by handle, drawing strike lines and boxes by dragging, and turning a
 * pointer trail into pen strokes. Pure functions on page units, so they are tested
 * without a browser; measuring text is passed in because it needs a canvas.
 */
import type { BoxItem, Item, LineItem, PenItem, Rect, TextItem } from '../engine/types';

/** Extra room around thin marks so a finger or mouse can still grab them. */
export const HIT_PAD = 5;
/** Default stroke widths in page units. */
export const STRIKE_WIDTH = 1.2;
export const PEN_WIDTH = 1.4;
/** Highlighter yellow, applied with a multiply blend on screen and in the PDF. */
export const HIGHLIGHT_RGB: [number, number, number] = [255, 226, 64];

/**
 * Resize handles. Corner handles scale (or, for boxes, stretch) the item with the
 * opposite corner fixed; line handles move one end with the other fixed.
 */
export type Handle = 'nw' | 'se' | 'start' | 'end';

export type TextBox = (item: TextItem) => { w: number; h: number };

/** The area an item covers on the page. Selection outlines, handles and dragging all use this frame. */
export function frameOf(item: Item, textBox: TextBox): Rect {
  switch (item.type) {
    case 'text': {
      const b = textBox(item);
      return { x: item.x, y: item.y, w: b.w, h: b.h };
    }
    case 'image':
    case 'box':
      return { x: item.x, y: item.y, w: item.w, h: item.h };
    case 'check':
      return { x: item.x, y: item.y, w: item.size, h: item.size };
    case 'line': {
      const pad = item.width / 2 + HIT_PAD;
      return { x: Math.min(item.x, item.x + item.dx) - pad, y: Math.min(item.y, item.y + item.dy) - pad, w: Math.abs(item.dx) + pad * 2, h: Math.abs(item.dy) + pad * 2 };
    }
    case 'pen': {
      const pad = item.width / 2 + HIT_PAD;
      return { x: item.x - pad, y: item.y - pad, w: item.w + pad * 2, h: item.h + pad * 2 };
    }
  }
}

/** Which handles an item offers. Text and check marks grow from their top-left; boxes, ink and drawings from either corner. */
export function handlesOf(item: Item): Handle[] {
  if (item.type === 'line') return ['start', 'end'];
  if (item.type === 'text' || item.type === 'check') return ['se'];
  return ['nw', 'se'];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/** A press that travels further than this (CSS pixels) is a scroll or a drag, not a tap. */
export const TAP_SLOP = 6;
/** A finger held longer than this (ms) is a long press, not a tap. */
export const TAP_MS = 400;

/** True when a press from `down` to `up` counts as a tap. Mouse clicks have no time limit. */
export function isTap(down: { x: number; y: number; t: number }, up: { x: number; y: number; t: number }, touch: boolean): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= TAP_SLOP && (!touch || up.t - down.t <= TAP_MS);
}

/** Marks text and ink the person moved or sized, so relayout on reopen leaves them where they are. */
export function placedByHand<T extends Item>(item: T): T {
  return item.type === 'text' || item.type === 'image' ? { ...item, placed: 'user' } : item;
}

/** Keeps a whole frame inside the page by shifting it, returning the shift. */
export function shiftInside(frame: Rect, page: { width: number; height: number }): [number, number] {
  const dx = frame.x < 0 ? -frame.x : Math.min(0, page.width - frame.x - frame.w);
  const dy = frame.y < 0 ? -frame.y : Math.min(0, page.height - frame.y - frame.h);
  return [frame.w > page.width ? -frame.x : dx, frame.h > page.height ? -frame.y : dy];
}

/** Moves an item by (dx, dy), stopping where its frame would leave the page. */
export function moveItem<T extends Item>(origin: T, dx: number, dy: number, frame: Rect, page: { width: number; height: number }): T {
  const mx = clamp(dx, Math.min(0, -frame.x), Math.max(0, page.width - frame.x - frame.w));
  const my = clamp(dy, Math.min(0, -frame.y), Math.max(0, page.height - frame.y - frame.h));
  return { ...origin, x: origin.x + mx, y: origin.y + my };
}

/** Snaps a direction to horizontal or vertical when it is within `degrees` of either, since strikes are meant to be straight. */
export function snapDirection(dx: number, dy: number, degrees = 5): [number, number] {
  const angle = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  if (angle <= degrees) return [dx, 0];
  if (angle >= 90 - degrees) return [0, dy];
  return [dx, dy];
}

const round = (v: number) => Math.round(v * 100) / 100;

function scalePen(item: PenItem, factor: number, anchor: 'nw' | 'se'): PenItem {
  const w = item.w * factor;
  const h = item.h * factor;
  return {
    ...item,
    x: anchor === 'nw' ? item.x : item.x + item.w - w,
    y: anchor === 'nw' ? item.y : item.y + item.h - h,
    w,
    h,
    strokes: item.strokes.map((s) => s.map((v) => round(v * factor))),
  };
}

/** How much a corner drag grows a proportional item, measured along its longer side. */
function growth(w: number, h: number, dx: number, dy: number, handle: Handle): number {
  const sign = handle === 'nw' ? -1 : 1;
  return w >= h ? (w + sign * dx) / Math.max(w, 1) : (h + sign * dy) / Math.max(h, 1);
}

/**
 * Resizes `origin` for a handle dragged by (dx, dy) page units.
 * Text changes font size, ink and drawings keep their proportions, boxes stretch freely,
 * and lines move the dragged end (straightened when nearly level).
 */
export function resizeItem<T extends Item>(origin: T, handle: Handle, dx: number, dy: number, frame: Rect, page: { width: number; height: number }): T {
  const item = origin as Item;
  switch (item.type) {
    case 'text': {
      const factor = clamp((frame.w + dx) / Math.max(frame.w, 1), 0.3, 6);
      return { ...item, fontSize: clamp(Math.round(item.fontSize * factor * 2) / 2, 6.5, 48), placed: 'user' } as T;
    }
    case 'check': {
      const factor = clamp((item.size + dx) / item.size, 0.3, 6);
      return { ...item, size: clamp(item.size * factor, 8, 48) } as T;
    }
    case 'image': {
      const factor = clamp(growth(item.w, item.h, dx, dy, handle), 0.2, 8);
      const w = Math.max(18, item.w * factor);
      const h = w * (item.h / item.w);
      return { ...item, w, h, x: handle === 'nw' ? item.x + item.w - w : item.x, y: handle === 'nw' ? item.y + item.h - h : item.y, placed: 'user' } as T;
    }
    case 'pen': {
      const longest = Math.max(item.w, item.h, 1);
      const factor = clamp(growth(item.w, item.h, dx, dy, handle), 6 / longest, 8);
      return scalePen(item, factor, handle === 'nw' ? 'se' : 'nw') as T;
    }
    case 'box': {
      const min = 4;
      if (handle === 'se') {
        return { ...item, w: clamp(item.w + dx, min, page.width - item.x), h: clamp(item.h + dy, min, page.height - item.y) } as T;
      }
      const right = item.x + item.w;
      const bottom = item.y + item.h;
      const x = clamp(item.x + dx, 0, right - min);
      const y = clamp(item.y + dy, 0, bottom - min);
      return { ...item, x, y, w: right - x, h: bottom - y } as T;
    }
    case 'line': {
      if (handle === 'end') {
        const [ex, ey] = snapDirection(item.dx + dx, item.dy + dy);
        return { ...item, dx: ex, dy: ey } as T;
      }
      // Moving the start keeps the end where it is.
      const endX = item.x + item.dx;
      const endY = item.y + item.dy;
      const [sx, sy] = snapDirection(endX - (item.x + dx), endY - (item.y + dy));
      return { ...item, x: endX - sx, y: endY - sy, dx: sx, dy: sy } as T;
    }
  }
}

/** A strike line drawn from one point to another; a click without a drag makes a short level line centred on it. */
export function lineFromDrag(id: string, page: number, x0: number, y0: number, x1: number, y1: number, color?: string): LineItem {
  if (Math.hypot(x1 - x0, y1 - y0) < 4) return { id, type: 'line', page, x: x0 - 50, y: y0, dx: 100, dy: 0, width: STRIKE_WIDTH, color };
  const [dx, dy] = snapDirection(x1 - x0, y1 - y0);
  return { id, type: 'line', page, x: x0, y: y0, dx, dy, width: STRIKE_WIDTH, color };
}

/** A highlight or whiteout spanning the dragged rectangle; a click makes a line-height band centred on it. */
export function boxFromDrag(id: string, page: number, style: BoxItem['style'], x0: number, y0: number, x1: number, y1: number): BoxItem {
  if (Math.abs(x1 - x0) < 4 && Math.abs(y1 - y0) < 4) {
    const w = style === 'highlight' ? 120 : 80;
    return { id, type: 'box', page, style, x: x0 - w / 2, y: y0 - 7, w, h: 14 };
  }
  const x = Math.min(x0, x1);
  const y = Math.min(y0, y1);
  return { id, type: 'box', page, style, x, y, w: Math.max(4, Math.abs(x1 - x0)), h: Math.max(4, Math.abs(y1 - y0)) };
}

/** Perpendicular distance from p to the segment a–b. */
function distance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len ? clamp(((px - ax) * vx + (py - ay) * vy) / len, 0, 1) : 0;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** Drops points that sit within `tolerance` of the line through their neighbours (Ramer–Douglas–Peucker). */
export function simplify(points: number[], tolerance: number): number[] {
  const n = points.length / 2;
  if (n <= 2) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distance(points[i * 2], points[i * 2 + 1], points[a * 2], points[a * 2 + 1], points[b * 2], points[b * 2 + 1]);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2], points[i * 2 + 1]);
  return out;
}

/** Evens out pointer jitter with a three-point average, then thins the trail. A single tap becomes a dot. */
export function strokeFromTrail(trail: number[]): number[] {
  const n = trail.length / 2;
  if (n === 0) return [];
  if (n === 1) return [trail[0], trail[1], trail[0] + 0.01, trail[1]];
  const smooth: number[] = [trail[0], trail[1]];
  for (let i = 1; i < n - 1; i++) {
    smooth.push((trail[i * 2 - 2] + trail[i * 2] + trail[i * 2 + 2]) / 3, (trail[i * 2 - 1] + trail[i * 2 + 1] + trail[i * 2 + 3]) / 3);
  }
  smooth.push(trail[n * 2 - 2], trail[n * 2 - 1]);
  return simplify(smooth, 0.25).map(round);
}

function extent(strokes: number[][]): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const s of strokes) {
    for (let i = 0; i < s.length; i += 2) {
      left = Math.min(left, s[i]);
      right = Math.max(right, s[i]);
      top = Math.min(top, s[i + 1]);
      bottom = Math.max(bottom, s[i + 1]);
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Builds a pen item from strokes in page coordinates, storing them relative to their top-left. */
export function penFromStrokes(id: string, page: number, strokes: number[][], width = PEN_WIDTH, color?: string): PenItem {
  const box = extent(strokes);
  return {
    id,
    type: 'pen',
    page,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    width,
    color,
    strokes: strokes.map((s) => s.map((v, i) => round(v - (i % 2 ? box.y : box.x)))),
  };
}

/** The item's strokes back in page coordinates. */
export function penStrokes(item: PenItem): number[][] {
  return item.strokes.map((s) => s.map((v, i) => v + (i % 2 ? item.y : item.x)));
}

/** Adds a stroke drawn in page coordinates to an existing drawing. */
export function addStroke(item: PenItem, stroke: number[]): PenItem {
  return { ...penFromStrokes(item.id, item.page, [...penStrokes(item), stroke], item.width, item.color) };
}

/** True when a new stroke starts close enough to a drawing to be part of the same word or mark. */
export function continuesPen(item: PenItem, stroke: number[], gap = 18): boolean {
  if (!stroke.length) return false;
  const [x, y] = stroke;
  return x >= item.x - gap && x <= item.x + item.w + gap && y >= item.y - gap && y <= item.y + item.h + gap;
}

/** SVG path data for strokes in page coordinates. */
export function strokePath(strokes: number[][]): string {
  return strokes
    .map((s) => {
      let d = `M${s[0]} ${s[1]}`;
      for (let i = 2; i < s.length; i += 2) d += `L${s[i]} ${s[i + 1]}`;
      return d;
    })
    .join('');
}

/** Number of lines in a text item; each line break starts a new one. */
export function lineCount(text: string): number {
  return text.split('\n').length;
}
