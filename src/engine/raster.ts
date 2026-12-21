/**
 * Reads the drawn structure of a scanned page from its pixels: ink versus paper, how far the
 * scan is turned, and the ruled lines and small squares a form is built from.
 *
 * A scan has no drawing commands, so this stands in for extractRules in src/pdf/extract.ts.
 * Pure functions over plain typed arrays, in pixel coordinates (y grows downward), so they run
 * the same in the browser and in tests. src/pdf/scan.ts renders the page and converts the
 * results to page units. Line finding lives in rasterStrokes.ts, boxes and cells in rasterBoxes.ts.
 */
import { blobs, gridCells, isBox } from './rasterBoxes';
import { dividers, strokes, transpose } from './rasterStrokes';

export { blobs, isBox };

/** A grayscale or ink image, one byte per pixel, row by row. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PixelLine {
  /** Centre of the stroke across its length, and its two ends along it. */
  at: number;
  from: number;
  to: number;
  /** Stroke thickness. */
  t: number;
}

/** A rectangle in pixels. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PixelRules {
  h: PixelLine[];
  v: PixelLine[];
  /** Checkbox squares: outlined blobs, and lone squares closed by lines. */
  boxes: PixelRect[];
  /** Other small rectangles closed by lines: comb cells, and squares in a row of them. */
  cells: PixelRect[];
}

/** Luminance of RGBA pixels. */
export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Raster {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return { width, height, data };
}

/**
 * Evens out lighting (shadows, a darker corner on a photo) by dividing each pixel by the local
 * paper brightness, then picks a single ink threshold for the whole page.
 * Returns the evened-out image (paper near 255) and the threshold below which a pixel is ink.
 */
export function flatten(gray: Raster): { image: Raster; threshold: number } {
  const { width: w, height: h, data } = gray;
  const B = 32;
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  const tile = new Uint8Array(bw * bh);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const trow = ((y / B) | 0) * bw;
    for (let x = 0; x < w; x++) {
      const v = data[row + x];
      const t = trow + ((x / B) | 0);
      if (v > tile[t]) tile[t] = v;
    }
  }
  // A tile filled by a large dark mark borrows the paper level of its neighbours.
  const paper = new Uint8Array(bw * bh);
  for (let ty = 0; ty < bh; ty++) {
    for (let tx = 0; tx < bw; tx++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = ty + dy;
        if (yy < 0 || yy >= bh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = tx + dx;
          if (xx >= 0 && xx < bw && tile[yy * bw + xx] > m) m = tile[yy * bw + xx];
        }
      }
      paper[ty * bw + tx] = Math.max(m, 64);
    }
  }
  const out = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) {
    // Bilinear blend between tile centres.
    const fy = Math.min(bh - 1, Math.max(0, (y - B / 2) / B));
    const y0 = Math.floor(fy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x - B / 2) / B));
      const x0 = Math.floor(fx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const wx = fx - x0;
      const top = paper[y0 * bw + x0] * (1 - wx) + paper[y0 * bw + x1] * wx;
      const bottom = paper[y1 * bw + x0] * (1 - wx) + paper[y1 * bw + x1] * wx;
      const p = top * (1 - wy) + bottom * wy;
      const v = Math.min(255, Math.round((data[y * w + x] * 255) / p));
      out[y * w + x] = v;
      hist[v]++;
    }
  }
  return { image: { width: w, height: h, data: out }, threshold: Math.min(200, Math.max(110, otsu(hist, w * h))) };
}

function otsu(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** A lighter cut than the ink threshold, which keeps hairlines that print pale on a scan. */
export function faintThreshold(threshold: number): number {
  return Math.round(threshold + (255 - threshold) * 0.5);
}

/** 1 where the evened-out image is darker than the threshold. */
export function inkOf(image: Raster, threshold: number): Raster {
  const data = new Uint8Array(image.data.length);
  for (let i = 0; i < data.length; i++) data[i] = image.data[i] < threshold ? 1 : 0;
  return { width: image.width, height: image.height, data };
}

/**
 * How far the page content is turned, in radians: horizontal lines of the page run along
 * y = y0 + x·tan(angle). Found by turning a projection of the ink until text rows and ruled
 * lines line up most sharply. Searches ±4 degrees.
 */
export function estimateSkew(ink: Raster): number {
  const score = (pts: Int32Array, n: number, rows: number, angle: number, buf: Uint32Array) => {
    buf.fill(0);
    const t = Math.tan(angle);
    const offset = rows;
    for (let i = 0; i < n; i += 2) {
      const r = Math.round(pts[i + 1] - pts[i] * t) + offset;
      if (r >= 0 && r < buf.length) buf[r]++;
    }
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return s;
  };
  const sample = (step: number) => {
    const { width: w, height: h, data } = ink;
    const sw = Math.ceil(w / step);
    const sh = Math.ceil(h / step);
    const seen = new Uint8Array(sw * sh);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const srow = ((y / step) | 0) * sw;
      for (let x = 0; x < w; x++) if (data[row + x]) seen[srow + ((x / step) | 0)] = 1;
    }
    let n = 0;
    for (let i = 0; i < seen.length; i++) n += seen[i];
    const pts = new Int32Array(n * 2);
    let k = 0;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (seen[y * sw + x]) (pts[k++] = x), (pts[k++] = y);
    return { pts, n: k, rows: sh, buf: new Uint32Array(sh * 3) };
  };
  const deg = Math.PI / 180;
  const coarse = sample(4);
  if (coarse.n < 200) return 0;
  let best = 0;
  let bestScore = -1;
  // Steps are counted from zero so a straight page scores exactly 0 rather than a rounding error.
  for (let k = -20; k <= 20; k++) {
    const s = score(coarse.pts, coarse.n, coarse.rows, k * 0.2 * deg, coarse.buf);
    if (s > bestScore) (bestScore = s), (best = k * 0.2);
  }
  const fine = sample(2);
  const centre = best;
  bestScore = -1;
  for (let k = -12; k <= 12; k++) {
    const a = centre + k * 0.02;
    const s = score(fine.pts, fine.n, fine.rows, a * deg, fine.buf);
    // Ties go to the smaller turn.
    if (s > bestScore || (s === bestScore && Math.abs(a) < Math.abs(best))) (bestScore = s), (best = a);
  }
  return Math.abs(best) < 1e-9 ? 0 : best * deg;
}

/**
 * Finds ruled lines, small squares and comb cells on a deskewed ink image, and erases the lines,
 * bars and squares (plus dust) from the image in place so text recognition sees only the words.
 * `scale` is pixels per point; thresholds are set in points so any render resolution works.
 * `faint` is the same page cut at a lighter threshold (see faintThreshold), used to confirm boxes.
 */
export function findRules(ink: Raster, scale: number, faint: Raster = ink): PixelRules {
  const maxThick = Math.max(2, Math.round(3 * scale));
  // Bars: the PDF reader makes no line of a filled rectangle 2.5-6pt tall, nor of one 2.5-14pt wide.
  const rows = strokes(ink, Math.round(18 * scale), maxThick, Math.round(6.75 * scale));
  const columns = strokes(transpose(ink), Math.round(12 * scale), maxThick, Math.round(14.5 * scale));
  const h = rows.lines;
  // Short upright strokes are usually letters; a rule is long or meets a horizontal line.
  const tol = 3 * scale;
  const v = columns.lines.filter(
    (c) =>
      c.to - c.from >= 30 * scale ||
      h.some((l) => c.at >= l.from - tol && c.at <= l.to + tol && l.at >= c.from - tol && l.at <= c.to + tol),
  );
  const short = dividers(ink, h, v, scale, maxThick);
  const { width: w, data } = ink;
  const erase = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, y0); y <= Math.min(ink.height - 1, y1); y++) data.fill(0, y * w + Math.max(0, x0), y * w + Math.min(w - 1, x1) + 1);
  };
  const eraseV = (l: PixelLine) => erase(Math.floor(l.at - l.t / 2) - 1, l.from, Math.ceil(l.at + l.t / 2) + 1, l.to);
  for (const l of h) erase(l.from, Math.floor(l.at - l.t / 2) - 1, l.to, Math.ceil(l.at + l.t / 2) + 1);
  for (const l of v) eraseV(l);
  for (const b of rows.bars) erase(b.x, b.y - 1, b.x + b.w - 1, b.y + b.h);
  for (const b of columns.bars) erase(b.y - 1, b.x, b.y + b.h, b.x + b.w - 1);

  // The short uprights stay on the page until the outlined squares are found: a check box set
  // between two rules has its sides taken for dividers, and erased they would leave no outline.
  const boxes: PixelRect[] = [];
  const lo = 4 * scale;
  const hi = 15 * scale;
  for (const b of blobs(ink)) {
    const bw = b.x1 - b.x0 + 1;
    const bh = b.y1 - b.y0 + 1;
    if (b.count <= 3 && bw <= 3 && bh <= 3) {
      for (let i = 0; i < b.runs.length; i += 3) data.fill(0, b.runs[i] * w + b.runs[i + 1], b.runs[i] * w + b.runs[i + 2] + 1);
      continue;
    }
    if (bw < lo || bh < lo || bw > hi || bh > hi || Math.abs(bw - bh) > Math.max(2.5 * scale, 0.2 * Math.max(bw, bh))) continue;
    if (!isBox(ink, faint, b)) continue;
    boxes.push({ x: b.x0, y: b.y0, w: bw, h: bh });
    erase(b.x0, b.y0, b.x1, b.y1);
  }
  // A divider that is a side of one of those squares belongs to it, as the PDF reader gives a drawn
  // box and no lines; the others are rules.
  const slack = Math.max(2, 1.5 * scale);
  const sideOf = (l: PixelLine, b: PixelRect) =>
    (Math.abs(l.at - b.x) <= slack || Math.abs(l.at - (b.x + b.w - 1)) <= slack) && l.from >= b.y - slack && l.to <= b.y + b.h - 1 + slack;
  for (const l of short) {
    if (boxes.some((b) => sideOf(l, b))) continue;
    v.push(l);
    eraseV(l);
  }
  v.sort((a, b) => a.at - b.at || a.from - b.from);
  // Rectangles the lines close. A lone square is a checkbox; squares side by side are a comb's cells,
  // like any other small rectangle, so they are not taken for a row of checkboxes.
  const cells: PixelRect[] = [];
  const closed = gridCells(h, v, scale);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, 1.5 * scale);
  for (const r of closed) {
    if (boxes.some((b) => overlapShare(b, r) >= 0.5)) continue;
    const square = r.w <= 14.5 * scale && r.h <= 14.5 * scale && Math.abs(r.w - r.h) < 2.5 * scale;
    const inRow = closed.some((o) => o !== r && near(o.y, r.y) && near(o.h, r.h) && (near(o.x, r.x + r.w) || near(o.x + o.w, r.x)));
    (square && !inRow ? boxes : cells).push(r);
  }
  return { h, v, boxes, cells };
}

/** Intersection over union of two rectangles. */
function overlapShare(a: PixelRect, b: PixelRect): number {
  const iw = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const ih = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const i = iw * ih;
  return i / (a.w * a.h + b.w * b.h - i);
}

/** Writes a grayscale image as binary PGM, a format the text recogniser reads without decoding cost. */
export function toPgm(image: Raster): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${image.width} ${image.height}\n255\n`);
  const out = new Uint8Array(header.length + image.data.length);
  out.set(header);
  out.set(image.data, header.length);
  return out;
}

/**
 * The picture handed to text recognition: evened-out gray on and right next to the ink that remains
 * after the lines were erased, plain white everywhere else. Keeping the soft edges of letters helps
 * recognition; whitening the rest drops paper texture and the ghosts of erased lines.
 */
export function textImage(flat: Raster, ink: Raster): Raster {
  const { width: w, height: h } = flat;
  const src = ink.data;
  const data = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const near = src[i] || (x > 0 && src[i - 1]) || (x < w - 1 && src[i + 1]) || (y > 0 && src[i - w]) || (y < h - 1 && src[i + w]);
      if (near) data[i] = flat.data[i];
    }
  }
  return { width: w, height: h, data };
}
