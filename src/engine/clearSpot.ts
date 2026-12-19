/**
 * Finds empty space on a page for something placed automatically, such as initials on every page
 * of an agreement, so it never covers printed text, rules, pictures, blanks or earlier fill-ins.
 *
 * A page is reduced to a coarse occupancy grid. The browser marks it from a low-resolution render
 * of the page (src/ui/initialEvery.ts), which catches text, lines and scanned ink alike; blanks and
 * placed items are marked as rectangles. Spots are tried from the bottom-right margin outward, and
 * across a document one shared spot is preferred so the initials line up page after page.
 */
import type { Field, Item, Rect } from './types';

/** Grey levels at or below this count as ink. Paper white is 255; anti-aliased hairlines stay well under it. */
const INK_LEVEL = 238;

export class Occupancy {
  readonly cols: number;
  readonly rows: number;
  private readonly grid: Uint8Array;
  private sums: Int32Array | null = null;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly cell = 2,
  ) {
    this.cols = Math.max(1, Math.ceil(width / cell));
    this.rows = Math.max(1, Math.ceil(height / cell));
    this.grid = new Uint8Array(this.cols * this.rows);
  }

  private mark(c0: number, r0: number, c1: number, r1: number): void {
    const a = Math.max(0, c0), b = Math.min(this.cols - 1, c1);
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) this.grid.fill(1, r * this.cols + a, r * this.cols + b + 1);
    this.sums = null;
  }

  /** Marks a rectangle in page units, grown by `pad` on every side. */
  markRect(r: Rect, pad = 0): void {
    if (!(r.w > 0 && r.h > 0)) return;
    this.mark(Math.floor((r.x - pad) / this.cell), Math.floor((r.y - pad) / this.cell), Math.floor((r.x + r.w + pad) / this.cell), Math.floor((r.y + r.h + pad) / this.cell));
  }

  /** Marks every non-white pixel of a render of the page; `scale` is pixels per page unit. */
  markInk(image: { data: ArrayLike<number>; width: number; height: number }, scale: number): void {
    const { data, width, height } = image;
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / scale / this.cell);
      if (row >= this.rows) break;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 32) continue;
        if (Math.min(data[i], data[i + 1], data[i + 2]) > INK_LEVEL) continue;
        const col = Math.floor(x / scale / this.cell);
        if (col < this.cols) this.grid[row * this.cols + col] = 1;
      }
    }
    this.sums = null;
  }

  private integral(): Int32Array {
    if (this.sums) return this.sums;
    const w = this.cols + 1;
    const sums = new Int32Array(w * (this.rows + 1));
    for (let r = 0; r < this.rows; r++) {
      let line = 0;
      for (let c = 0; c < this.cols; c++) {
        line += this.grid[r * this.cols + c];
        sums[(r + 1) * w + c + 1] = sums[r * w + c + 1] + line;
      }
    }
    this.sums = sums;
    return sums;
  }

  /** True when no marked cell touches the rectangle, and the rectangle lies on the page. */
  isClear(r: Rect): boolean {
    if (r.x < 0 || r.y < 0 || r.x + r.w > this.width || r.y + r.h > this.height) return false;
    const s = this.integral();
    const w = this.cols + 1;
    const c0 = Math.floor(r.x / this.cell), r0 = Math.floor(r.y / this.cell);
    const c1 = Math.min(this.cols, Math.ceil((r.x + r.w) / this.cell)), r1 = Math.min(this.rows, Math.ceil((r.y + r.h) / this.cell));
    return s[r1 * w + c1] - s[r0 * w + c1] - s[r1 * w + c0] + s[r0 * w + c0] === 0;
  }
}

export interface Spot {
  x: number;
  y: number;
  /** Lower is better: how far the spot sits from the preferred corner, plus a penalty outside the bottom margin. */
  cost: number;
}

/**
 * Distance kept from the paper edge, and from anything printed. The clearance is wide enough that
 * initials never read as part of a page number or logo beside them, and stays under 14 so the
 * right-margin candidates still fit on the page.
 */
export const EDGE = { right: 36, bottom: 26, top: 18, clearance: 12 };

/**
 * Candidate top-left corners for a `w` by `h` box, best first: the bottom margin near the
 * right corner, then the top margin, then the right margin.
 */
export function candidates(pageW: number, pageH: number, w: number, h: number): Spot[] {
  const out: Spot[] = [];
  const xStart = pageW - EDGE.right - w;
  const yStart = pageH - EDGE.bottom - h;
  const add = (x: number, y: number, penalty: number) => out.push({ x, y, cost: penalty + Math.abs(yStart - y) + 0.5 * Math.abs(xStart - x) });
  for (let y = yStart; y >= pageH * 0.78; y -= 3) for (let x = xStart; x >= pageW * 0.45; x -= 6) add(x, y, 0);
  for (let y = EDGE.top; y + h <= pageH * 0.12; y += 3) for (let x = xStart; x >= pageW * 0.45; x -= 6) add(x, y, 400);
  for (let y = pageH * 0.78; y >= pageH * 0.12; y -= 3) for (let x = pageW - 14 - w; x >= xStart - 30; x -= 4) add(x, y, 800);
  return out.sort((a, b) => a.cost - b.cost);
}

export interface PlacedSpot {
  x: number;
  y: number;
  /** True when no clear space was found and the spot falls back to the corner over existing content. */
  covered: boolean;
}

/**
 * Picks a spot on each page. Pages of the same size share one spot where it is clear,
 * chosen to fit as many pages as possible while staying near the corner; the others get their own best spot.
 */
export function chooseSpots(pages: Occupancy[], w: number, h: number): PlacedSpot[] {
  const result: PlacedSpot[] = new Array(pages.length);
  const groups = new Map<string, number[]>();
  pages.forEach((p, i) => {
    const key = `${Math.round(p.width)}x${Math.round(p.height)}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const pad = EDGE.clearance;
  for (const members of groups.values()) {
    const { width, height } = pages[members[0]];
    const list = candidates(width, height, w, h);
    const clear = members.map((i) => list.map((c) => pages[i].isClear({ x: c.x - pad, y: c.y - pad, w: w + pad * 2, h: h + pad * 2 })));
    let shared = -1;
    let best = -Infinity;
    list.forEach((c, k) => {
      const count = clear.reduce((n, row) => n + (row[k] ? 1 : 0), 0);
      // One more page sharing the spot is worth moving it about 40 points from the corner.
      const value = count * 10 - c.cost * 0.25;
      if (count && value > best) {
        best = value;
        shared = k;
      }
    });
    members.forEach((i, m) => {
      const k = shared >= 0 && clear[m][shared] ? shared : clear[m].indexOf(true);
      const spot = k >= 0 ? list[k] : list[0];
      result[i] = { x: spot.x, y: spot.y, covered: k < 0 };
    });
  }
  return result;
}

/** Initials box for saved ink of the given width-to-height ratio: the usual initials height, narrowed if the ink is very wide. */
export function initialsSize(aspect: number, height = 22, maxWidth = 76): { w: number; h: number } {
  const w = height * aspect;
  return w > maxWidth ? { w: maxWidth, h: maxWidth / aspect } : { w, h: height };
}

export interface InitialsTarget {
  page: number;
  /** Initials blanks on the page to fill; empty means the page needs a clear spot instead. */
  fields: Field[];
}

/**
 * The pages "Initial every page" should act on: every page with no initials yet. A page with its own
 * unfilled initials blanks gets those filled (except blanks belonging to the other party and blanks
 * already initialed in the PDF itself); any other
 * page gets initials in its margin.
 */
export function initialsTargets(pageCount: number, fields: Field[], items: Item[], isOthers: (f: Field) => boolean): InitialsTarget[] {
  const initialed = new Set(items.filter((it) => it.type === 'image' && it.role === 'initials').map((it) => it.page));
  const taken = new Set(items.map((it) => it.fieldId).filter(Boolean));
  const out: InitialsTarget[] = [];
  for (let page = 0; page < pageCount; page++) {
    if (initialed.has(page)) continue;
    out.push({ page, fields: fields.filter((f) => f.page === page && f.kind === 'initials' && !f.filled && !taken.has(f.id) && !isOthers(f)) });
  }
  return out;
}
