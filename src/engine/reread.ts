/**
 * A second look at a scanned page. Page-level text recognition sometimes skips a whole block
 * (a few labels between ruled lines can look like a picture to it) or garbles one word on a noisy
 * scan. This finds the ink it did not account for, groups it into line-sized regions, and merges
 * what a line-by-line re-read of those regions finds back into the page's words.
 * All coordinates are pixels of the deskewed render.
 */
import type { OcrWord } from './ocrLayout';
import { blobs, type Raster } from './raster';

export interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A first-pass word this sure is taken as read; anything less is looked at again. */
const SURE = 50;
/** A re-read word must be at least this sure to be used; regions of noise read as low-confidence junk. */
const REREAD_SURE = 40;
/** Upper bound on regions re-read per page, largest first, so a page of noise cannot stall. */
const MAX_REGIONS = 40;

/**
 * Line-sized regions of ink not covered by a confidently read word. `scale` is pixels per point.
 * Each region is padded so the recogniser sees some white around the letters.
 */
export function missedRegions(ink: Raster, words: OcrWord[], scale: number): PixelBox[] {
  const { width: w, height: h } = ink;
  const rest: Raster = { width: w, height: h, data: ink.data.slice() };
  const pad = Math.round(scale);
  for (const word of words) {
    if (word.conf < SURE || !word.text.trim()) continue;
    const x0 = Math.max(0, word.x0 - pad);
    const x1 = Math.min(w - 1, word.x1 + pad);
    for (let y = Math.max(0, word.y0 - pad); y <= Math.min(h - 1, word.y1 + pad); y++) rest.data.fill(0, y * w + x0, y * w + x1 + 1);
  }

  const tallest = 30 * scale;
  const marks = blobs(rest)
    .map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, count: b.count }))
    .filter((b) => Math.max(b.x1 - b.x0, b.y1 - b.y0) >= 1.5 * scale && b.y1 - b.y0 <= tallest && b.x1 - b.x0 <= 6 * tallest)
    .sort((a, b) => a.x0 - b.x0);

  // Join marks that sit on the same row with at most a word gap between them.
  const parent = marks.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i];
    const ah = a.y1 - a.y0 + 1;
    for (let j = i + 1; j < marks.length && marks[j].x0 <= a.x1 + 2 * tallest; j++) {
      const b = marks[j];
      const bh = b.y1 - b.y0 + 1;
      const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
      if (overlap < 0.4 * Math.min(ah, bh)) continue;
      if (b.x0 - a.x1 > 1.2 * Math.max(ah, bh)) continue;
      parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, { x0: number; y0: number; x1: number; y1: number; count: number }>();
  marks.forEach((m, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (!g) groups.set(r, { ...m });
    else {
      g.x0 = Math.min(g.x0, m.x0);
      g.y0 = Math.min(g.y0, m.y0);
      g.x1 = Math.max(g.x1, m.x1);
      g.y1 = Math.max(g.y1, m.y1);
      g.count += m.count;
    }
  });

  return [...groups.values()]
    .filter((g) => g.y1 - g.y0 + 1 >= 2.5 * scale && g.y1 - g.y0 + 1 <= tallest && g.x1 - g.x0 + 1 >= 3 * scale)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_REGIONS)
    .map((g) => {
      const m = Math.max(6, Math.round(0.4 * (g.y1 - g.y0 + 1)));
      const x = Math.max(0, g.x0 - m);
      const y = Math.max(0, g.y0 - m);
      return { x, y, w: Math.min(w - 1, g.x1 + m) - x + 1, h: Math.min(h - 1, g.y1 + m) - y + 1 };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Copies one region out of a picture. */
export function crop(image: Raster, box: PixelBox): Raster {
  const data = new Uint8Array(box.w * box.h);
  for (let y = 0; y < box.h; y++) {
    const from = (box.y + y) * image.width + box.x;
    data.set(image.data.subarray(from, from + box.w), y * box.w);
  }
  return { width: box.w, height: box.h, data };
}

/** Moves words read in a region back into page pixels, on line numbers that do not clash with the page's. */
export function placeWords(words: OcrWord[], box: PixelBox, lineBase: number): OcrWord[] {
  return words.map((w) => ({
    ...w,
    x0: w.x0 + box.x,
    x1: w.x1 + box.x,
    y0: w.y0 + box.y,
    y1: w.y1 + box.y,
    baseline: w.baseline + box.y,
    line: w.line + lineBase,
  }));
}

function overlapShare(a: OcrWord, b: OcrWord): number {
  const iw = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const ih = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (iw <= 0 || ih <= 0) return 0;
  const area = (r: OcrWord) => Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  return (iw * ih) / Math.min(area(a), area(b));
}

/**
 * Joins first-pass words with re-read ones. A re-read word replaces the unsure first-pass words it
 * covers when it is surer, and is dropped where a sure first-pass word already sits.
 */
export function mergeReread(words: OcrWord[], reread: OcrWord[]): OcrWord[] {
  const extra = reread.filter((e) => e.conf >= REREAD_SURE && e.text.trim());
  const kept = words.filter((w) => w.conf >= SURE || !extra.some((e) => e.conf > w.conf && overlapShare(w, e) > 0.5));
  const added = extra.filter((e) => !kept.some((k) => k.conf >= SURE && overlapShare(k, e) > 0.5));
  return [...kept, ...added];
}
