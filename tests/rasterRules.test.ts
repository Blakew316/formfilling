/**
 * The scanned-page line finder (src/engine/raster.ts with rasterStrokes.ts and rasterBoxes.ts) must
 * report what the PDF reader reports for the same drawing (src/pdf/extract.ts): a thin rule is a line,
 * a solid bar 3-6.75pt tall is nothing, a thicker band gives its two edges, the short uprights
 * between two rules close comb cells, and a lone closed square is a check box. Pages are drawn here
 * and put through a simulated scan (tests/fixtures/scanSim.ts).
 */
import { describe, expect, it } from 'vitest';
import { faintThreshold, findRules, flatten, inkOf, type Raster } from '../src/engine/raster';
import { rect, SCALE, scan, type Shape } from './fixtures/scanSim';

/** What the finder reads on a scanned page, in points. */
function rulesOn(gray: Raster) {
  const { image, threshold } = flatten(gray);
  const found = findRules(inkOf(image, threshold), SCALE, inkOf(image, faintThreshold(threshold)));
  const pt = (n: number) => n / SCALE;
  return {
    h: found.h.map((l) => ({ y: pt(l.at), x1: pt(l.from), x2: pt(l.to) })),
    v: found.v.map((l) => ({ x: pt(l.at), y1: pt(l.from), y2: pt(l.to) })),
    boxes: found.boxes.map((b) => ({ x: pt(b.x), y: pt(b.y), w: pt(b.w), h: pt(b.h) })),
    cells: found.cells.map((b) => ({ x: pt(b.x), y: pt(b.y), w: pt(b.w), h: pt(b.h) })),
  };
}

const page = (w: number, h: number, shapes: Shape[], seed = 1) => rulesOn(scan(w, h, shapes, { angle: 0, blur: 1, seed }));
/** A rule `t` points thick centred on y. */
const hRule = (x1: number, x2: number, y: number, t = 0.8) => rect(x1, y - t / 2, x2, y + t / 2);
const vRule = (x: number, y1: number, y2: number, t = 0.8) => rect(x - t / 2, y1, x + t / 2, y2);
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

describe('ruled lines and bars', () => {
  it('reads a thin rule as a line and a solid 4.5pt bar as nothing', () => {
    for (const seed of [1, 2]) {
      const { h } = page(260, 60, [hRule(20, 240, 12), rect(20, 30, 240, 34.5)], seed);
      expect(h.filter((l) => near(l.y, 12))).toHaveLength(1);
      expect(h.find((l) => near(l.y, 12))).toMatchObject({ x1: expect.closeTo(20, 0), x2: expect.closeTo(240, 0) });
      expect(h.filter((l) => l.y > 27 && l.y < 38), `seed ${seed}`).toEqual([]);
    }
  });

  it('reads a band thicker than a bar as its two long edges', () => {
    const { h } = page(260, 80, [rect(20, 30, 240, 50)]);
    expect(h.some((l) => near(l.y, 30, 1.2) && l.x2 - l.x1 > 200)).toBe(true);
    expect(h.some((l) => near(l.y, 50, 1.2) && l.x2 - l.x1 > 200)).toBe(true);
    expect(h.filter((l) => l.y > 32 && l.y < 48)).toEqual([]);
  });

  it('keeps a rule whole where it prints thick in stretches and thin between them', () => {
    // Drawn as ink, not scanned, as it came out of a scanned table border: six pixels thick at both
    // ends, one pixel across the middle. The thin row runs the whole length with the thick parts'
    // ink on both sides of it, yet the stroke as a whole has paper on both sides.
    const width = 1000;
    const height = 60;
    const data = new Uint8Array(width * height);
    const fill = (y0: number, y1: number, x0: number, x1: number) => {
      for (let y = y0; y <= y1; y++) data.fill(1, y * width + x0, y * width + x1 + 1);
    };
    fill(27, 32, 50, 300);
    fill(27, 32, 700, 950);
    fill(30, 30, 50, 950);
    const { h } = findRules({ width, height, data }, SCALE);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ at: expect.closeTo(30, 0), from: 50, to: 951 });
  });

  it('keeps a long rule whole where a dark label box stands on it', () => {
    // The label's band and the rule under it touch; the rule must not end where the label ends.
    const { h, v } = page(260, 80, [rect(20, 40, 80, 52), hRule(20, 240, 52.4)]);
    expect(h.some((l) => near(l.y, 52.4, 1.2) && l.x1 < 22 && l.x2 > 238)).toBe(true);
    expect(v.filter((l) => l.x > 22 && l.x < 78)).toEqual([]);
  });
});

describe('cells and boxes between rules', () => {
  it('closes a row of comb cells whose uprights are too short for the column pass', () => {
    // Two rules 9pt apart with an upright every 10pt: ten cells, each a comb cell, none a check box.
    const uprights = Array.from({ length: 11 }, (_, i) => vRule(40 + 10 * i, 20, 29));
    for (const seed of [1, 2]) {
      const { cells, boxes, v } = page(200, 50, [hRule(20, 180, 20), hRule(20, 180, 29), ...uprights], seed);
      expect(v.filter((l) => l.x > 38 && l.x < 142), `seed ${seed}`).toHaveLength(11);
      expect(cells, `seed ${seed}`).toHaveLength(10);
      for (let i = 0; i < 10; i++) expect(cells.some((c) => near(c.x, 40 + 10 * i) && near(c.y, 20) && near(c.w, 10) && near(c.h, 9))).toBe(true);
      expect(boxes).toEqual([]);
    }
  });

  it('takes one closed square on a ruled row for a check box, not a comb cell', () => {
    // Long rules above and below; uprights 11pt apart close one square, the others are far apart.
    const shapes = [hRule(20, 240, 20), hRule(20, 240, 31), vRule(20, 20, 31), vRule(100, 20, 31), vRule(111, 20, 31), vRule(240, 20, 31)];
    const { cells, boxes } = page(260, 50, shapes);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ x: expect.closeTo(100, 0), y: expect.closeTo(20, 0), w: expect.closeTo(11, 0), h: expect.closeTo(11, 0) });
    expect(cells).toEqual([]);
  });

  it('finds a check box set between two rules, beside a table column, as a box', () => {
    // As on a wage form's table: the box's top and bottom edges lie just inside the row's rules and its
    // sides are short uprights between them. Those sides belong to the box, not to a row of cells.
    const box = [rect(100, 20.6, 108.2, 21.3), rect(100, 28.2, 108.2, 28.9), rect(100, 20.6, 100.7, 28.9), rect(107.5, 20.6, 108.2, 28.9)];
    for (const seed of [1, 2]) {
      const { boxes, cells, v } = page(260, 90, [hRule(20, 240, 20), hRule(20, 240, 29.5), vRule(95, 20, 80), ...box], seed);
      expect(boxes, `seed ${seed}`).toHaveLength(1);
      expect(boxes[0]).toMatchObject({ x: expect.closeTo(100, 0), y: expect.closeTo(20.6, 0), w: expect.closeTo(8.2, 0) });
      expect(cells, `seed ${seed}`).toEqual([]);
      expect(v.filter((l) => l.x > 97 && l.x < 110), `seed ${seed}`).toEqual([]);
    }
  });

  it('finds no uprights in letters standing between two rules', () => {
    // An I and an l: full-height stems, but with the rest of their word beside them.
    const word = [rect(60, 21, 60.8, 28), rect(62, 23, 65, 28), rect(66, 21, 66.8, 28), rect(68, 23, 71, 28)];
    const { v, cells } = page(200, 50, [hRule(20, 180, 20), hRule(20, 180, 29), ...word]);
    expect(v.filter((l) => l.x > 55 && l.x < 75)).toEqual([]);
    expect(cells).toEqual([]);
  });
});
