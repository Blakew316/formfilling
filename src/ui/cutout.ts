/**
 * Turns a photo or scan of a handwritten signature into transparent ink.
 *
 * Phone photos are unevenly lit, so a single brightness threshold either eats faint
 * strokes or keeps the shadows. Instead the paper's own brightness is estimated at
 * every point (a morphological closing on a reduced copy, which removes strokes but
 * keeps lighting and paper edges), and a pixel counts as ink by how much darker it
 * is than the paper around it. Specks, and the edges of the paper or the desk at the
 * border of the photo, are then dropped, and the result is cropped to the ink.
 *
 * The pixel work is pure so it can be tested without a browser; only reading the
 * file and writing the PNG touch the DOM.
 */
import type { SavedInk } from '../state/storage';
import { hexToRgb } from './inkColor';

export interface Prepared {
  width: number;
  height: number;
  /** Luminance 0–255; transparent pixels count as white paper. */
  lum: Float32Array;
  /** Estimated paper brightness at each pixel. */
  paper: Float32Array;
}

export interface Cutout {
  width: number;
  height: number;
  /** Ink coverage per pixel, 0–255. */
  alpha: Uint8ClampedArray;
  /** Bounds of the ink in pixels (inclusive), or null when nothing was found. */
  box: { left: number; top: number; right: number; bottom: number } | null;
}

/** Largest side, in pixels, that an upload is reduced to before processing. Plenty for print at signature size. */
export const MAX_SIDE = 1400;

/** Running max (or min) over a window of 2r+1 along rows, then along columns. */
function squareFilter(src: Float32Array, w: number, h: number, r: number, pick: (a: number, b: number) => number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = src[y * w + x];
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, src[y * w + k]);
      tmp[y * w + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = tmp[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, tmp[k * w + x]);
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Paper brightness at every pixel: strokes are closed over on a reduced copy, then scaled back up smoothly. */
function paperLevel(lum: Float32Array, w: number, h: number): Float32Array {
  const step = Math.max(1, Math.ceil(Math.max(w, h) / 360));
  const sw = Math.ceil(w / step);
  const sh = Math.ceil(h / step);
  const small = new Float32Array(sw * sh);
  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      let sum = 0;
      let count = 0;
      for (let y = sy * step; y < Math.min(h, (sy + 1) * step); y++) {
        for (let x = sx * step; x < Math.min(w, (sx + 1) * step); x++) {
          sum += lum[y * w + x];
          count++;
        }
      }
      small[sy * sw + sx] = sum / count;
    }
  }
  const r = Math.max(2, Math.round(Math.max(sw, sh) * 0.02));
  const closed = squareFilter(squareFilter(small, sw, sh, r, Math.max), sw, sh, r, Math.min);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / step - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / step - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const top = closed[y0 * sw + x0] * (1 - tx) + closed[y0 * sw + x1] * tx;
      const bottom = closed[y1 * sw + x0] * (1 - tx) + closed[y1 * sw + x1] * tx;
      // Never darker than the pixel itself: paper cannot be darker than what is printed on it.
      out[y * w + x] = Math.max(lum[y * w + x], top * (1 - ty) + bottom * ty);
    }
  }
  return out;
}

/** The slow part, done once per image: luminance and the paper estimate. */
export function prepare(rgba: Uint8ClampedArray, width: number, height: number): Prepared {
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const l = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    lum[i] = l * a + 255 * (1 - a);
  }
  return { width, height, lum, paper: paperLevel(lum, width, height) };
}

/**
 * Ink coverage for a prepared image. `strength` (0–1) moves the cut-off: higher keeps
 * fainter strokes (pencil, light ballpoint) at the risk of keeping paper texture.
 */
export function cutout(prep: Prepared, strength = 0.5): Cutout {
  const { width: w, height: h, lum, paper } = prep;
  const n = w * h;
  const hi = 0.8 + 0.14 * strength;
  const lo = hi - 0.3;
  const alpha = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const bg = Math.max(paper[i], 1);
    const ratio = (hi - lum[i] / bg) / (hi - lo);
    // Also require real contrast, so noise in dark corners of a photo is not read as ink.
    const contrast = (bg - lum[i] - 12) / 24;
    const t = Math.min(ratio, contrast, 1);
    if (t > 0) alpha[i] = Math.round(255 * Math.pow(t, 0.8));
  }

  // Group inked pixels into connected marks (8-neighbour) and decide which to keep.
  const label = new Int32Array(n);
  const queue = new Int32Array(n);
  const keep: boolean[] = [false];
  const minArea = Math.max(6, n * 0.000015);
  for (let start = 0; start < n; start++) {
    if (!alpha[start] || label[start]) continue;
    const id = keep.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    let count = 0, left = w, right = 0, top = h, bottom = 0;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      count++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (alpha[q] && !label[q]) {
            label[q] = id;
            queue[tail++] = q;
          }
        }
      }
    }
    const spanX = (right - left + 1) / w;
    const spanY = (bottom - top + 1) / h;
    const onBorder = left === 0 || top === 0 || right === w - 1 || bottom === h - 1;
    // A long mark running into the photo's edge is the paper's edge or the desk; one spanning nearly the whole frame is the sheet's outline.
    const edge = onBorder && (spanX > 0.5 || spanY > 0.5);
    const outline = spanX > 0.75 && spanY > 0.75;
    keep.push(count >= minArea && !edge && !outline);
  }

  let left = w, right = -1, top = h, bottom = -1;
  for (let i = 0; i < n; i++) {
    if (!alpha[i]) continue;
    if (!keep[label[i]]) {
      alpha[i] = 0;
      continue;
    }
    if (alpha[i] < 24) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return { width: w, height: h, alpha, box: right < 0 ? null : { left, top, right, bottom } };
}

/** Reads an image file into pixels, reduced so its longer side is at most MAX_SIDE. */
export async function readImage(file: Blob): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Couldn’t read that image.');
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { data: c.getImageData(0, 0, width, height).data, width, height };
}

/** Paints the kept ink in one colour onto a transparent PNG cropped to the ink with a small margin. */
export function inkFromCutout(cut: Cutout, hex: string): SavedInk | null {
  if (!cut.box) return null;
  const pad = 6;
  const left = Math.max(0, cut.box.left - pad);
  const top = Math.max(0, cut.box.top - pad);
  const right = Math.min(cut.width - 1, cut.box.right + pad);
  const bottom = Math.min(cut.height - 1, cut.box.bottom + pad);
  const w = right - left + 1;
  const h = bottom - top + 1;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  const out = c.createImageData(w, h);
  const [r, g, b] = hexToRgb(hex);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out.data[o] = r;
      out.data[o + 1] = g;
      out.data[o + 2] = b;
      out.data[o + 3] = cut.alpha[(top + y) * cut.width + left + x];
    }
  }
  c.putImageData(out, 0, 0);
  return { src: canvas.toDataURL('image/png'), aspect: w / h };
}
