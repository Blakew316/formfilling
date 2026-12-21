/**
 * Scanned pages are read from a copy turned upright and straightened (src/pdf/scan.ts), so their text
 * and rules sit in that copy's frame. Detection runs in that frame (uprightPage), and the blanks it
 * finds are then put back where they sit on the page as shown (unskew, toShownPage): the frame the
 * page is drawn in, typed answers are placed in and export writes to.
 */
import type { PageText } from './detect';
import { turnPoint, type Turn } from './pages';
import type { Field, Rect } from './types';

/** The parts of a page's text (src/engine/detect.ts PageText) that say how a scan was read. */
interface ScanFrame {
  width: number;
  height: number;
  widgets?: Rect[];
  images?: Rect[];
  inks?: Rect[];
  skew?: number;
  turn?: Turn;
}

/** A rectangle on a page `w` by `h`, after the page is turned clockwise by `turn`. */
function turnRect(r: Rect, w: number, h: number, turn: Turn): Rect {
  const [ax, ay] = turnPoint(r.x, r.y, w, h, turn);
  const [bx, by] = turnPoint(r.x + r.w, r.y + r.h, w, h, turn);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/**
 * The page as detection sees it. For a scan read turned upright: the upright copy's size (a quarter
 * turn swaps width and height) and the page's pictures, ink and form fields moved into that copy's frame.
 */
export function uprightPage<P extends ScanFrame>(page: P): P {
  const turn = page.turn ?? 0;
  if (!turn) return page;
  const back = ((360 - turn) % 360) as Turn;
  const turnAll = (rects?: Rect[]) => rects?.map((r) => turnRect(r, page.width, page.height, back));
  const quarter = turn % 180 !== 0;
  return {
    ...page,
    width: quarter ? page.height : page.width,
    height: quarter ? page.width : page.height,
    ...(page.widgets && { widgets: turnAll(page.widgets) }),
    ...(page.images && { images: turnAll(page.images) }),
    ...(page.inks && { inks: turnAll(page.inks) }),
  };
}

/** Moves blanks found on a straightened scan back to where they sit on the scan before straightening. `page` is the upright view. */
export function unskew(fields: Field[], page: ScanFrame): void {
  const angle = page.skew;
  if (!angle) return;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = page.width / 2;
  const cy = page.height / 2;
  for (const f of fields) {
    // Anchor on the start of the writing line, where placed text begins.
    const x = f.rect.x - cx;
    const y = f.baseline - cy;
    const dx = cx + x * cos - y * sin - f.rect.x;
    const dy = cy + x * sin + y * cos - f.baseline;
    f.rect = { ...f.rect, x: f.rect.x + dx, y: f.rect.y + dy };
    f.baseline += dy;
    if (f.slots) f.slots = f.slots.map((s) => ({ ...s, x: s.x + dx, ...(s.boxes && { boxes: s.boxes.map((b) => ({ ...b, x: b.x + dx })) }) }));
  }
}

/**
 * Puts blanks found on the upright copy of a page whose content is shown turned back onto the page as
 * shown. Typed answers stay level on the page as shown, so each blank keeps its writing line's
 * distance from the bottom of its box and drops the parts of a printed template it was split into
 * (slots), whose order no longer runs left to right. `page` is the page as shown.
 */
export function toShownPage(fields: Field[], page: ScanFrame): void {
  const turn = page.turn ?? 0;
  if (!turn) return;
  const { width, height } = uprightPage(page);
  for (const f of fields) {
    const drop = Math.max(0, f.rect.y + f.rect.h - f.baseline);
    f.rect = turnRect(f.rect, width, height, turn);
    f.baseline = f.rect.y + f.rect.h - Math.min(drop, f.rect.h);
    if (f.captionRect) f.captionRect = turnRect(f.captionRect, width, height, turn);
    delete f.slots;
  }
}

/** What reading a scanned page gave (src/pdf/scan.ts ScanPage): text and rules in its upright copy's frame. */
type Reading = Pick<PageText, 'items' | 'rules' | 'skew' | 'turn'>;

/**
 * A page's text with what reading its scan gave. A page whose content stays turned a quarter on the
 * page as shown (a file that could not be rewritten upright: protected, signed or already saved) is
 * left unread, as a picture: its blanks would stand across the lines as shown, and answers, written
 * level on the page, could not run along them.
 */
export function withReading(text: PageText, reading: Reading): PageText {
  if (reading.turn && reading.turn % 180 !== 0) return text;
  return { ...text, items: reading.items, rules: reading.rules, skew: reading.skew, turn: reading.turn };
}
