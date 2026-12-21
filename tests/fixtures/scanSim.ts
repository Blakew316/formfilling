/**
 * A simulated scanner for tests of the scanned-page reader: shapes drawn in points (rectangles, rings,
 * unions of them) printed on a page and scanned in gray, turned, blurred and grainy, as a real scan
 * comes out. Used by tests/raster.test.ts, tests/rasterRules.test.ts and tests/orient.test.ts.
 */
import type { Raster } from '../../src/engine/raster';

/** Pixels per point: the resolution the reader renders scanned pages at. */
export const SCALE = 300 / 72;

/** A shape drawn in points: its bounds, and how dark the ink is at a point (0 paper, 1 black). */
export interface Shape {
  bounds: [number, number, number, number];
  dark: (x: number, y: number) => number;
}
export const union = (parts: Shape[]): Shape => ({
  bounds: [
    Math.min(...parts.map((p) => p.bounds[0])),
    Math.min(...parts.map((p) => p.bounds[1])),
    Math.max(...parts.map((p) => p.bounds[2])),
    Math.max(...parts.map((p) => p.bounds[3])),
  ],
  dark: (x, y) => parts.reduce((m, p) => (x >= p.bounds[0] && x < p.bounds[2] && y >= p.bounds[1] && y < p.bounds[3] ? Math.max(m, p.dark(x, y)) : m), 0),
});
export const rect = (x0: number, y0: number, x1: number, y1: number, dark = 1): Shape => ({ bounds: [x0, y0, x1, y1], dark: () => dark });
/** A ring of `stroke` weight, outer radius `r`, cut to the half right of `from` when given. */
export const ring = (cx: number, cy: number, r: number, stroke: number, from = -Infinity): Shape => ({
  bounds: [Math.max(cx - r, from), cy - r, cx + r, cy + r],
  dark: (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    return d <= r && d >= r - stroke ? 1 : 0;
  },
});
/** Small seeded generator, so every run scans the same pixels. */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Prints the shapes on a page `w` by `h` points and scans it in gray at `scale` (default SCALE): turned `angle`
 * degrees about the page centre, blurred (Gaussian, `blur` pixels), with `noise` levels of grain.
 */
export function scan(w: number, h: number, shapes: Shape[], o: { angle: number; blur: number; noise?: number; seed?: number; scale?: number }): Raster {
  const { angle, blur, noise = 10, seed = 1, scale = SCALE } = o;
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const cos = Math.cos((-angle * Math.PI) / 180);
  const sin = Math.sin((-angle * Math.PI) / 180);
  const page = union(shapes);
  const n = 3; // samples per pixel side
  const dark = new Float32Array(W * H);
  for (let py = 0; py < H; py++)
    for (let px = 0; px < W; px++) {
      let sum = 0;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const X = (px + (i + 0.5) / n) / scale - w / 2;
          const Y = (py + (j + 0.5) / n) / scale - h / 2;
          const x = w / 2 + X * cos - Y * sin;
          const y = h / 2 + X * sin + Y * cos;
          if (x >= page.bounds[0] && x < page.bounds[2] && y >= page.bounds[1] && y < page.bounds[3]) sum += page.dark(x, y);
        }
      dark[py * W + px] = sum / (n * n);
    }
  const r = Math.ceil(blur * 3);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * blur * blur)));
  const total = kernel.reduce((a, b) => a + b, 0);
  const pass = (src: Float32Array, step: number, limit: number, at: (i: number) => number) => {
    const out = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[i + step * (Math.min(limit - 1, Math.max(0, at(i) + k)) - at(i))] * kernel[k + r];
      out[i] = s / total;
    }
    return out;
  };
  const blurred = pass(
    pass(dark, 1, W, (i) => i % W),
    W,
    H,
    (i) => Math.floor(i / W),
  );
  const next = random(seed);
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) {
    const grain = Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next());
    data[i] = Math.max(0, Math.min(255, Math.round(250 - 235 * blurred[i] + noise * grain)));
  }
  return { width: W, height: H, data };
}

