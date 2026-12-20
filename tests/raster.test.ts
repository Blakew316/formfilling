/**
 * The scanned-page box finder (src/engine/raster.ts): check boxes must survive a poor scan, and
 * letters shaped close to a box must not pass for one. Two sources: blobs as they came out of real
 * degraded scans (fixtures/scanBlobs.ts), and boxes and letters drawn here and put through a
 * simulated scan (turned, blurred, noisy) on the same path the reader takes.
 */
import { describe, expect, it } from 'vitest';
import { blobs, faintThreshold, findRules, flatten, inkOf, isBox, type Raster } from '../src/engine/raster';
import { boldD, boldG, boldO, noBottom, noTop, yesBottom, yesTop } from './fixtures/scanBlobs';
import { rect, ring, SCALE, scan, union, type Shape } from './fixtures/scanSim';

/** A fixture blob as ink and faint images padded with paper, and the blob's bounding box. */
function fromRows(rows: string[], pad = 20) {
  const width = rows[0].length + 2 * pad;
  const height = rows.length + 2 * pad;
  const ink = new Uint8Array(width * height);
  const faint = new Uint8Array(width * height);
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      const i = (y + pad) * width + x + pad;
      ink[i] = c === '#' ? 1 : 0;
      faint[i] = c === '.' ? 0 : 1;
    }),
  );
  const box = { x0: pad + 1, y0: pad + 1, x1: pad + rows[0].length - 2, y1: pad + rows.length - 2 };
  return { ink: { width, height, data: ink }, faint: { width, height, data: faint }, box };
}

/**
 * Drawn by hand, not scanned: a D in a square face. Its round side stops short of the corners, so
 * that side reads as missing, like a box's lost hairline, but it is heavy across the middle.
 */
const squaredD = [
  '......................',
  '.##################...',
  '.##################...',
  '.##################...',
  '.###............##....',
  '.###............##....',
  '.###............##....',
  ...Array<string>(10).fill('.###............#####.'),
  '.###............##....',
  '.###............##....',
  '.###............##....',
  '.##################...',
  '.##################...',
  '.##################...',
  '......................',
];

describe('single blobs', () => {
  const cases: [string, string[], boolean][] = [
    ['a box whose left hairline was lost, notched at the top right', yesTop, true],
    ['a box whose left hairline was lost, with three heavy walls', noTop, true],
    ['a four-sided box notched at two corners', yesBottom, true],
    ['another four-sided box notched at two corners', noBottom, true],
    ['a bold G', boldG, false],
    ['a bold O with two corners filled by blur', boldO, false],
    ['a bold D, round side short of the corners', boldD, false],
    ['a squared D, heavy across the middle of its open side', squaredD, false],
  ];
  it.each(cases)('%s', (_, rows, expected) => {
    const { ink, faint, box } = fromRows(rows);
    expect(isBox(ink, faint, box)).toBe(expected);
    const found = findRules(ink, SCALE, faint).boxes;
    expect(found).toEqual(expected ? [{ x: box.x0, y: box.y0, w: box.x1 - box.x0 + 1, h: box.y1 - box.y0 + 1 }] : []);
  });
});

/**
 * A check box with a drop shadow (❑), as form fonts draw it: a square outline `size` across with
 * `line`-weight sides, and a shadow `shadow` deep along the right and bottom. `left` and `top` are
 * how dark those hairlines print (1 black).
 */
function shadowBox(x: number, y: number, o: { size?: number; line?: number; shadow?: number; left?: number; top?: number } = {}): Shape {
  const { size: s = 4.8, line: t = 0.4, shadow: d = 0.8, left = 1, top = 1 } = o;
  return union([
    rect(x, y, x + s, y + t, top),
    rect(x, y, x + t, y + s, left),
    rect(x + s - t, y, x + s, y + s),
    rect(x, y + s - t, x + s, y + s),
    rect(x + s, y + d, x + s + d, y + s + d),
    rect(x + d, y + s, x + s + d, y + s + d),
  ]);
}

/** Runs the reader's box finding on a scanned page: the boxes it found, in points, and how many blobs it weighed. */
function read(gray: Raster) {
  const { image, threshold } = flatten(gray);
  const ink = inkOf(image, threshold);
  const faint = inkOf(image, faintThreshold(threshold));
  const weighed = blobs(ink).filter((b) => {
    const bw = b.x1 - b.x0 + 1;
    const bh = b.y1 - b.y0 + 1;
    return bw >= 4 * SCALE && bh >= 4 * SCALE && bw <= 15 * SCALE && bh <= 15 * SCALE;
  }).length;
  const boxes = findRules(ink, SCALE, faint).boxes.map((b) => ({ x: b.x / SCALE, y: b.y / SCALE }));
  return { boxes, weighed };
}

describe('boxes through a simulated scan', () => {
  const at = [10, 30, 50];
  const seeds = [1, 2, 3];
  const found: [string, { left?: number; shadow?: number }, { angle: number; blur: number }][] = [
    ['left hairline too pale to survive', { left: 0.15 }, { angle: 0.6, blur: 1.2 }],
    ['heavy shadow, heavily blurred', { shadow: 1.1 }, { angle: 0.4, blur: 1.5 }],
    ['hairline lost, turned the other way and blurred', { left: 0.15 }, { angle: -0.8, blur: 1.5 }],
  ];
  it.each(found)('finds every box: %s', (_, box, conditions) => {
    for (const seed of seeds) {
      const { boxes } = read(scan(70, 25, at.map((x) => shadowBox(x, 10, box)), { ...conditions, seed }));
      expect(boxes).toHaveLength(at.length);
      for (const x of at) expect(boxes.some((b) => Math.abs(b.x - x) < 1 && Math.abs(b.y - 10) < 1), `box at ${x}, seed ${seed}`).toBe(true);
    }
  });

  // Each near miss is about box size, so the box test weighs it; none may pass.
  const misses: [string, (x: number) => Shape][] = [
    ['a bold O', (x) => ring(x + 2.8, 12.8, 2.8, 0.9)],
    ['a bold D', (x) => union([rect(x, 10, x + 0.9, 15.6), rect(x, 10, x + 2.4, 10.9), rect(x, 14.7, x + 2.4, 15.6), ring(x + 2.4, 12.8, 2.8, 0.9, x + 2.4)])],
    ['an E', (x) => union([rect(x, 10, x + 0.6, 15.6), rect(x, 10, x + 4.6, 10.6), rect(x, 12.5, x + 4.2, 13.1), rect(x, 15, x + 4.6, 15.6)])],
    ['a U', (x) => union([rect(x, 10, x + 0.6, 15.6), rect(x + 5, 10, x + 5.6, 15.6), rect(x, 15, x + 5.6, 15.6)])],
    ['a filled square', (x) => rect(x, 10, x + 5.4, 15.4)],
    ['a square frame with heavy walls all round', (x) => union([rect(x, 10, x + 5.6, 11.2), rect(x, 14.4, x + 5.6, 15.6), rect(x, 10, x + 1.2, 15.6), rect(x + 4.4, 10, x + 5.6, 15.6)])],
    ['a shadowed box with two hairlines lost', (x) => shadowBox(x, 10, { left: 0.1, top: 0.1 })],
  ];
  it.each(misses)('passes over %s', (_, shape) => {
    for (const conditions of [{ angle: 0.6, blur: 1.2 }, { angle: -0.4, blur: 1.5 }])
      for (const seed of seeds) {
        const { boxes, weighed } = read(scan(70, 25, at.map(shape), { ...conditions, seed }));
        expect(weighed, `seed ${seed}`).toBeGreaterThan(0);
        expect(boxes, `seed ${seed}, blur ${conditions.blur}`).toEqual([]);
      }
  });
});
