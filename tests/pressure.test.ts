/**
 * Pressure-sensitive pen ink: the width model, stylus strokes in the item model, drawings saved
 * before pressure existed loading and exporting exactly as before, edits (move, resize, page
 * turns, undo) keeping pressure in step with the points, the filled outline matching the swept
 * round pen, the PDF export drawing that outline where the screen does, and palm rejection.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/engine/exportPdf';
import { applyMatrix } from '../src/engine/geometry';
import { planFor, remapItems, itemBox } from '../src/engine/pages';
import {
  hasPressure,
  inkOutline,
  outlinePath,
  PAGE_ROUND,
  penOutline,
  penReach,
  plainStrokes,
  PRESS_MAX,
  PRESS_MIN,
  pressFactor,
  smoothStroke,
  strokePressure,
  strokeRadii,
  type InkShape,
} from '../src/engine/penInk';
import type { Item, PageInfo, PenItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { editorReducer, initialEditor } from '../src/state/editor';
import { addStroke, frameOf, HIT_PAD, moveItem, penFromStrokes, penStrokes, resizeItem, strokeFromSamples, strokeFromTrail } from '../src/ui/markup';
import { createPalmGuard, fingersPan, isStylusTouch, palmGuardFor } from '../src/ui/palm';

const PAGE = { width: 612, height: 792 };
const textBox = () => ({ w: 0, h: 0 });

describe('pressure model', () => {
  it('maps pressure to a width factor between the bounds, rising with pressure', () => {
    expect(pressFactor(0)).toBeCloseTo(PRESS_MIN);
    expect(pressFactor(1)).toBeCloseTo(PRESS_MAX);
    const steps = Array.from({ length: 21 }, (_, i) => pressFactor(i / 20));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    // Ordinary handwriting pressure draws close to the base width.
    expect(pressFactor(0.25)).toBeGreaterThan(0.85);
    expect(pressFactor(0.25)).toBeLessThan(1.05);
  });

  it('clamps out-of-range and missing readings', () => {
    expect(pressFactor(-1)).toBeCloseTo(PRESS_MIN);
    expect(pressFactor(3)).toBeCloseTo(PRESS_MAX);
    expect(pressFactor(Number.NaN)).toBeCloseTo(pressFactor(0.5));
  });

  it('gives constant half-widths without pressure and scaled ones with it', () => {
    expect(strokeRadii(2, 3, null)).toEqual([1, 1, 1]);
    const r = strokeRadii(2, 3, [0, 0.5, 1]);
    expect(r[0]).toBeCloseTo(PRESS_MIN);
    expect(r[2]).toBeCloseTo(PRESS_MAX);
    expect(r[1]).toBeCloseTo(pressFactor(0.5));
  });
});

describe('stylus strokes', () => {
  const line = Array.from({ length: 41 }, (_, i) => [100 + i, 200]).flat();

  it('builds a mouse or finger stroke exactly as before', () => {
    const trail = Array.from({ length: 50 }, (_, i) => [i * 2, i]).flat();
    expect(strokeFromSamples(trail)).toEqual({ points: strokeFromTrail(trail) });
    expect(strokeFromSamples(trail).pressure).toBeUndefined();
  });

  it('keeps one rounded pressure per kept point', () => {
    const pressure = line.filter((_, i) => i % 2 === 0).map((_, i) => 0.123456 + i * 0.01);
    const s = strokeFromSamples(line, pressure);
    expect(s.pressure).toHaveLength(s.points.length / 2);
    for (const p of s.pressure!) expect(Math.round(p * 100) / 100).toBe(p);
    expect(strokeFromSamples([5, 5], [1.7]).pressure).toEqual([1, 1]);
  });

  it('keeps the points where the pressure swells, even on a straight line', () => {
    const swell = line.filter((_, i) => i % 2 === 0).map((_, i) => (i === 20 ? 0.9 : i > 15 && i < 25 ? 0.6 : 0.2));
    expect(strokeFromSamples(line).points).toHaveLength(4);
    const s = strokeFromSamples(line, swell);
    expect(s.points.length).toBeGreaterThan(4);
    expect(Math.max(...s.pressure!)).toBeGreaterThan(0.55);
    // Ignored when it does not line up with the points.
    expect(strokeFromSamples(line, [0.5, 0.5]).pressure).toBeUndefined();
  });

  it('stores pressure on a drawing only when a stroke has it, one list per stroke', () => {
    expect(penFromStrokes('p', 0, [[0, 0, 10, 10]], 1.4)).not.toHaveProperty('pressure');
    expect(penFromStrokes('p', 0, [[0, 0, 10, 10]], 1.4, undefined, [[]])).not.toHaveProperty('pressure');
    const pen = penFromStrokes('p', 0, [[0, 0, 10, 10], [20, 20, 30, 30, 40, 40]], 1.4, undefined, [[0.2, 0.4], [0.1]]);
    // The second list does not line up with its points, so that stroke is plain.
    expect(pen.pressure).toEqual([[0.2, 0.4], []]);
    expect(strokePressure(pen, 0)).toEqual([0.2, 0.4]);
    expect(strokePressure(pen, 1)).toBeNull();
  });

  it('joins plain and stylus strokes into one drawing with pressure in step', () => {
    const plain = penFromStrokes('p', 0, [[100, 100, 120, 110]]);
    const joined = addStroke(plain, [118, 104, 126, 100, 130, 106], [0.3, 0.5, 0.4]);
    expect(joined.pressure).toEqual([[], [0.3, 0.5, 0.4]]);
    const again = addStroke(joined, [131, 108, 135, 110]);
    expect(again.pressure).toEqual([[], [0.3, 0.5, 0.4], []]);
    expect(penStrokes(again)[1]).toEqual([118, 104, 126, 100, 130, 106]);
    expect(addStroke(plain, [121, 111, 125, 115])).not.toHaveProperty('pressure');
  });
});

describe('drawings saved before pressure', () => {
  // A pen item exactly as the library stored it before pressure was recorded.
  const old: PenItem = JSON.parse('{"id":"i1","type":"pen","page":0,"x":100,"y":200,"w":40,"h":20,"strokes":[[0,0,20,20,40,0]],"width":1.4,"color":"#12338f"}');

  it('reads as plain strokes with the same frame as before', () => {
    expect(hasPressure(old)).toBe(false);
    expect(penOutline(old)).toEqual([]);
    expect(plainStrokes(old)).toEqual(penStrokes(old));
    expect(penReach(old)).toBe(0.7);
    expect(frameOf(old, textBox)).toEqual({ x: 100 - 0.7 - HIT_PAD, y: 200 - 0.7 - HIT_PAD, w: 40 + 1.4 + HIT_PAD * 2, h: 20 + 1.4 + HIT_PAD * 2 });
  });

  it('treats pressure that does not line up with the points as plain', () => {
    const broken: PenItem = { ...old, pressure: [[0.5]] };
    expect(hasPressure(broken)).toBe(false);
    expect(penOutline(broken)).toEqual([]);
  });

  it('survives a save and load with pressure intact', () => {
    const pen = penFromStrokes('p', 0, [[10, 10, 20, 15, 30, 10]], 1.4, undefined, [[0.2, 0.7, 0.3]]);
    expect(JSON.parse(JSON.stringify(pen))).toEqual(pen);
    expect(structuredClone(pen)).toEqual(pen);
  });
});

describe('editing keeps pressure in step with the points', () => {
  const pen = penFromStrokes('p', 0, [[100, 100, 140, 120, 160, 100]], 1.4, undefined, [[0.1, 0.8, 0.3]]);

  it('moves and resizes without touching pressure', () => {
    const moved = moveItem(pen, 10, 5, frameOf(pen, textBox), PAGE);
    expect(moved.pressure).toEqual(pen.pressure);
    const scaled = resizeItem(pen, 'se', 60, 0, frameOf(pen, textBox), PAGE);
    expect(scaled.pressure).toEqual(pen.pressure);
    expect(scaled.strokes[0]).toHaveLength(pen.strokes[0].length);
    expect(scaled.width).toBe(pen.width);
  });

  it('turns with the page point by point, and turns back', () => {
    const box = (it: Item) => itemBox(it, () => 0);
    const [turned] = remapItems([pen], planFor({ type: 'rotate', page: 0, by: 90 }, 1), [PAGE], box) as PenItem[];
    expect(turned.pressure).toEqual(pen.pressure);
    // A point at (x, y) on the upright page lands at (h - y, x) on the page turned clockwise.
    expect(penStrokes(turned)[0].slice(0, 2)).toEqual([792 - 100, 100]);
    expect(penStrokes(turned)[0].slice(2, 4)).toEqual([792 - 120, 140]);
    const [back] = remapItems([turned], planFor({ type: 'rotate', page: 0, by: -90 }, 1), [{ width: 792, height: 612 }], box) as PenItem[];
    expect(back.pressure).toEqual(pen.pressure);
    penStrokes(back)[0].forEach((v, i) => expect(v).toBeCloseTo(penStrokes(pen)[0][i], 6));
    // The ink outline turns with it: same shape, just rotated.
    expect(penOutline(turned).length).toBe(penOutline(pen).length);
  });

  it('undoes and redoes a stylus stroke whole', () => {
    const drawn = editorReducer(initialEditor, { type: 'edit', update: (c) => ({ ...c, items: [pen] }) });
    const undone = editorReducer(drawn, { type: 'undo' });
    expect(undone.present.items).toEqual([]);
    const redone = editorReducer(undone, { type: 'redo' });
    expect(redone.present.items[0]).toEqual(pen);
    expect((redone.present.items[0] as PenItem).pressure).toEqual([[0.1, 0.8, 0.3]]);
  });
});

/** True when (x, y) lies in a quad (convex) or a disc of the outline: the union a nonzero fill paints. */
function inside(shapes: InkShape[], x: number, y: number): boolean {
  return shapes.some((s) => {
    if (s.type === 'disc') return Math.hypot(x - s.x, y - s.y) <= s.r;
    const p = s.pts;
    for (let i = 0; i < 4; i++) {
      const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[((i + 1) % 4) * 2], by = p[((i + 1) % 4) * 2 + 1];
      if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) return false;
    }
    return true;
  });
}

/** Signed area by the shoelace formula; positive is the winding every piece must share. */
function area(p: number[]): number {
  let a = 0;
  for (let i = 0; i < p.length / 2; i++) {
    const j = (i + 1) % (p.length / 2);
    a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  }
  return a / 2;
}

/** How far (x, y) sits inside the swept pen: positive inside, negative outside. Dense discs along each piece. */
function depth(points: number[], radii: number[], x: number, y: number): number {
  let best = -Infinity;
  for (let i = 0; i < points.length / 2 - 1; i++) {
    for (let k = 0; k <= 50; k++) {
      const t = k / 50;
      const cx = points[i * 2] + (points[i * 2 + 2] - points[i * 2]) * t;
      const cy = points[i * 2 + 1] + (points[i * 2 + 3] - points[i * 2 + 1]) * t;
      const r = radii[i] + (radii[i + 1] - radii[i]) * t;
      best = Math.max(best, r - Math.hypot(x - cx, y - cy));
    }
  }
  return best;
}

describe('ink outline', () => {
  it('winds every piece the same way and caps both ends with a disc', () => {
    const points = [0, 0, 10, 2, 20, 0, 22, 8, 18, 14];
    const shapes = inkOutline(points, strokeRadii(2, 5, [0.1, 0.5, 0.9, 0.4, 0.2]), 0.75);
    for (const s of shapes) if (s.type === 'quad') expect(area(s.pts)).toBeGreaterThan(0);
    const discs = shapes.filter((s) => s.type === 'disc');
    expect(discs[0]).toMatchObject({ x: 0, y: 0 });
    expect(discs.at(-1)).toMatchObject({ x: 18, y: 14 });
  });

  it.each([0.75, PAGE_ROUND])('covers exactly the round pen swept along the stroke (corners rounded %s)', (round) => {
    const points = [0, 0, 6, 1, 12, 5, 15, 12, 12, 18, 5, 17, 3, 12, 8, 8, 20, 9];
    const radii = strokeRadii(3, 9, [0.05, 0.3, 0.6, 1, 0.7, 0.4, 0.2, 0.5, 0.15]);
    const shapes = inkOutline(points, radii, round);
    const smooth = smoothStroke(points, radii, round);
    let checked = 0;
    for (let y = -4; y <= 22; y += 0.37) {
      for (let x = -4; x <= 25; x += 0.41) {
        const d = depth(smooth.points, smooth.radii, x, y);
        // Points right on the edge are left out: a gentle joint may miss an arc sliver under 1% of the radius.
        if (Math.abs(d) < 0.03) continue;
        expect(inside(shapes, x, y), `(${x.toFixed(2)}, ${y.toFixed(2)}) depth ${d.toFixed(3)}`).toBe(d > 0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4000);
  });

  it('swells smoothly without beads where the pressure rises', () => {
    // A straight stroke whose half-width grows from 0.5 to 2 over 40 units.
    const points = Array.from({ length: 21 }, (_, i) => [i * 2, 0]).flat();
    const radii = Array.from({ length: 21 }, (_, i) => 0.5 + (1.5 * i) / 20);
    const shapes = inkOutline(points, radii, 0.75);
    let last = 0;
    for (let x = 1; x <= 39; x += 0.25) {
      // Upper edge at x, found by bisection.
      let lo = 0, hi = 3;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (inside(shapes, x, -mid)) lo = mid;
        else hi = mid;
      }
      expect(lo).toBeGreaterThanOrEqual(last - 1e-6);
      expect(lo).toBeCloseTo(0.5 + (1.5 * x) / 40, 1);
      last = lo;
    }
    // Discs only at the ends: the joints along a straight line need none.
    expect(shapes.filter((s) => s.type === 'disc')).toHaveLength(2);
  });

  it('keeps a straight run in one piece and rounds a corner only near its point', () => {
    const { points: straight } = smoothStroke([0, 0, 10, 0, 20, 0, 30, 0], [1, 1, 1, 1], PAGE_ROUND);
    // Collinear points add nothing between them: the run stays a handful of points.
    expect(straight.length / 2).toBeLessThanOrEqual(8);
    const { points: corner } = smoothStroke([0, 0, 10, 0, 10, 10], [1, 1, 1], PAGE_ROUND);
    let nearest = Infinity;
    for (let i = 0; i < corner.length; i += 2) {
      const [x, y] = [corner[i], corner[i + 1]];
      const off = Math.hypot(x - 10, y);
      // Off the drawn lines only within PAGE_ROUND of the corner.
      if (y > 1e-9 && x < 10 - 1e-9) expect(off).toBeLessThanOrEqual(PAGE_ROUND + 1e-9);
      nearest = Math.min(nearest, off);
    }
    // The bend still passes within half of PAGE_ROUND of the drawn corner.
    expect(nearest).toBeLessThanOrEqual(PAGE_ROUND / 2);
    // The bend turns 90 degrees in pieces of at most PIECE_TURN (0.1 rad).
    expect(corner.length / 2).toBeGreaterThanOrEqual(Math.ceil(Math.PI / 2 / 0.1) + 1);
  });

  it('draws a constant width as a capsule, and lets a big disc swallow a short step', () => {
    const shapes = inkOutline([10, 10, 30, 10], [1, 1]);
    expect(inside(shapes, 9.1, 10)).toBe(true);
    expect(inside(shapes, 8.9, 10)).toBe(false);
    expect(inside(shapes, 20, 10.99)).toBe(true);
    expect(inside(shapes, 20, 11.01)).toBe(false);
    const swallowed = inkOutline([0, 0, 0.5, 0], [2, 1]);
    expect(swallowed.filter((s) => s.type === 'quad')).toHaveLength(0);
    expect(inside(swallowed, -1.9, 0)).toBe(true);
  });

  it('keeps the ends where they were drawn', () => {
    const points = [0, 0, 5, 5, 10, 0, 15, 5];
    const { points: out } = smoothStroke(points, [1, 1, 1, 1], 0.5);
    expect(out.slice(0, 2)).toEqual([0, 0]);
    expect(out.slice(-2)).toEqual([15, 5]);
    // Never outside the corners of the drawn polyline.
    for (let i = 0; i < out.length; i += 2) {
      expect(out[i + 1]).toBeGreaterThanOrEqual(0);
      expect(out[i + 1]).toBeLessThanOrEqual(5);
    }
  });

  it('writes SVG path data with one closed piece per shape', () => {
    const shapes = inkOutline([0, 0, 10, 0], [1, 2]);
    const d = outlinePath(shapes);
    expect(d.match(/M/g)).toHaveLength(shapes.length);
    expect(d.match(/Z/g)).toHaveLength(shapes.length);
    expect(d).toContain('A');
  });
});

async function blankPdf(rotate = 0): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).setRotation(degrees(rotate));
  return doc.save();
}

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return { ex: await extractDocument(pdfjs as never, doc as never, bytes), doc };
}

/** Filled and stroked paths on page 1 with their colour and bounds in PDF user space. */
async function paths(bytes: Uint8Array) {
  const { doc } = await read(bytes);
  const ops = await (await doc.getPage(1)).getOperatorList();
  let fill = '';
  let strokeColor = '';
  let lineWidth = 0;
  const out: { paint: 'fill' | 'stroke'; color: string; width: number; box: number[] }[] = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === pdfjs.OPS.setFillRGBColor) fill = String(args[0]).toLowerCase();
    if (fn === pdfjs.OPS.setStrokeRGBColor) strokeColor = String(args[0]).toLowerCase();
    if (fn === pdfjs.OPS.setLineWidth) lineWidth = args[0];
    if (fn === pdfjs.OPS.constructPath) {
      const paint = args[0] === pdfjs.OPS.fill ? 'fill' : args[0] === pdfjs.OPS.stroke ? 'stroke' : null;
      if (paint) out.push({ paint, color: paint === 'fill' ? fill : strokeColor, width: lineWidth, box: Array.from(args[2] as ArrayLike<number>) });
    }
  });
  return out;
}

/** Bounds of an outline in page units. */
function bounds(shapes: InkShape[]): number[] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const s of shapes) {
    if (s.type === 'disc') xs.push(s.x - s.r, s.x + s.r), ys.push(s.y - s.r, s.y + s.r);
    else for (let i = 0; i < 8; i += 2) xs.push(s.pts[i]), ys.push(s.pts[i + 1]);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Maps a user-space box to page units through the page's view transform. */
function toPage(info: PageInfo, box: number[]): number[] {
  const corners = [applyMatrix(info.viewTransform, box[0], box[1]), applyMatrix(info.viewTransform, box[2], box[3])];
  return [Math.min(corners[0][0], corners[1][0]), Math.min(corners[0][1], corners[1][1]), Math.max(corners[0][0], corners[1][0]), Math.max(corners[0][1], corners[1][1])];
}

describe('exporting pressure ink', () => {
  const stylus = penFromStrokes('p', 0, [[300, 300, 320, 310, 340, 300, 360, 318]], 1.4, '#12338f', [[0.1, 0.9, 0.4, 0.2]]);

  it('fills the stylus outline in its ink exactly where the screen draws it', async () => {
    const source = await blankPdf();
    const { ex } = await read(source);
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [stylus], formValues: {}, baselineRatio: 0.9 });
    const drawn = await paths(out);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ paint: 'fill', color: '#12338f' });
    const want = bounds(penOutline(stylus));
    toPage(ex.pages[0], drawn[0].box).forEach((v, i) => expect(v).toBeCloseTo(want[i], 2));
    // Wider than the base width where the pen pressed hard, narrower where it barely touched.
    const shapes = penOutline(stylus);
    expect(inside(shapes, 320, 307.5 + 0.95)).toBe(true);
    expect(inside(shapes, 300, 300 + 0.6)).toBe(false);
  });

  it('lands in the same place on a page shown turned', async () => {
    const source = await blankPdf(90);
    const { ex } = await read(source);
    expect(ex.pages[0].width).toBe(792);
    const turned = { ...stylus, x: 500, y: 200 };
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [turned], formValues: {}, baselineRatio: 0.9 });
    const [drawn] = await paths(out);
    const want = bounds(penOutline(turned));
    toPage(ex.pages[0], drawn.box).forEach((v, i) => expect(v).toBeCloseTo(want[i], 2));
  });

  it('strokes a drawing saved before pressure exactly as before, and mixes both in one drawing', async () => {
    const source = await blankPdf();
    const { ex } = await read(source);
    const old = penFromStrokes('o', 0, [[100, 100, 120, 110, 140, 100]], 2);
    const before = await paths(await exportPdf({ bytes: source, pages: ex.pages, items: [old], formValues: {}, baselineRatio: 0.9 }));
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ paint: 'stroke', color: '#0d0d12', width: 2 });
    expect(before[0].box.map((v) => Math.round(v))).toEqual([100, 792 - 110, 140, 792 - 100]);
    const mixed = addStroke(old, [141, 101, 150, 96, 160, 104], [0.2, 0.8, 0.3]);
    const both = await paths(await exportPdf({ bytes: source, pages: ex.pages, items: [mixed], formValues: {}, baselineRatio: 0.9 }));
    expect(both.map((p) => p.paint)).toEqual(['stroke', 'fill']);
  });
});

describe('palm rejection', () => {
  it('lets fingers draw until a pen has touched, then only the pen and the mouse', () => {
    const guard = createPalmGuard();
    expect(guard.press('touch')).toBe(true);
    expect(guard.penSeen).toBe(false);
    expect(guard.press('pen')).toBe(true);
    expect(guard.penSeen).toBe(true);
    expect(guard.press('touch')).toBe(false);
    expect(guard.press('mouse')).toBe(true);
    expect(guard.press('pen')).toBe(true);
    // Reopening starts a fresh guard.
    expect(createPalmGuard().press('touch')).toBe(true);
  });

  it('drops a finger stroke under way when the first pen lands, and tells listeners once', () => {
    const guard = createPalmGuard();
    const palm = vi.fn();
    const mouse = vi.fn();
    const seen = vi.fn();
    guard.subscribe(seen);
    guard.track('touch', palm);
    const release = guard.track('mouse', mouse);
    guard.press('pen');
    guard.press('pen');
    expect(palm).toHaveBeenCalledTimes(1);
    expect(mouse).not.toHaveBeenCalled();
    expect(seen).toHaveBeenCalledTimes(1);
    release();
  });

  it('keeps one guard per open document', () => {
    const doc = {};
    expect(palmGuardFor(doc)).toBe(palmGuardFor(doc));
    expect(palmGuardFor({})).not.toBe(palmGuardFor(doc));
  });

  it('recognises a stylus touch by its touch type, or else by the pen press before it', () => {
    const touch = (touchType?: string) => ({ changedTouches: [touchType ? { touchType } : {}] }) as unknown as TouchEvent;
    expect(isStylusTouch(touch('stylus'), null)).toBe(true);
    expect(isStylusTouch(touch('direct'), 'touch')).toBe(false);
    // A reported touch type wins over a stale pen press.
    expect(isStylusTouch(touch('direct'), 'pen')).toBe(false);
    expect(isStylusTouch(touch(), 'pen')).toBe(true);
    expect(isStylusTouch(touch(), 'touch')).toBe(false);
  });

  it('lets fingers pan natively only once the pen has been seen sending touches', () => {
    const guard = createPalmGuard();
    const changed = vi.fn();
    guard.subscribe(changed);
    guard.press('pen');
    expect(fingersPan(guard)).toBe(false);
    guard.noteStylusTouch();
    guard.noteStylusTouch();
    expect(fingersPan(guard)).toBe(true);
    // Once when the pen is first seen, once when its touches are.
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('knows when a pen stroke is under way, so hand scrolling can pause for a resting palm', () => {
    const guard = createPalmGuard();
    expect(guard.penDown).toBe(false);
    const release = guard.track('pen', () => {});
    expect(guard.penDown).toBe(true);
    release();
    expect(guard.penDown).toBe(false);
  });
});
