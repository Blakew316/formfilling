/**
 * Markup and signing tools: item geometry (frames, moving, resizing, drawing), pen
 * strokes, the signature cut-out from photos, pen colour, and that the new items pass
 * through reopening untouched and come out of the PDF export where they were drawn.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/engine/exportPdf';
import type { BoxItem, ImageItem, Item, LineItem, PenItem, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { cutout, prepare } from '../src/ui/cutout';
import { inkIdOf, tintPixels, withInk } from '../src/ui/inkColor';
import {
  addStroke,
  boxFromDrag,
  continuesPen,
  frameOf,
  handlesOf,
  HIT_PAD,
  lineFromDrag,
  moveItem,
  penFromStrokes,
  penStrokes,
  resizeItem,
  simplify,
  snapDirection,
  strokeFromTrail,
  strokePath,
} from '../src/ui/markup';
import { relayout } from '../src/ui/relayout';

const PAGE = { width: 612, height: 792 };
const textBox = (t: TextItem) => ({ w: t.text.length * t.fontSize * 0.5, h: t.fontSize * 1.2 * t.text.split('\n').length });
const box = (over: Partial<BoxItem> = {}): BoxItem => ({ id: 'b', type: 'box', page: 0, x: 100, y: 100, w: 80, h: 20, style: 'highlight', ...over });
const line = (over: Partial<LineItem> = {}): LineItem => ({ id: 'l', type: 'line', page: 0, x: 100, y: 200, dx: 150, dy: 0, width: 1.2, ...over });
const image = (over: Partial<ImageItem> = {}): ImageItem => ({ id: 'i', type: 'image', page: 0, x: 50, y: 50, w: 120, h: 40, src: 'data:', role: 'signature', ...over });

describe('item frames', () => {
  it('pads thin marks so they can be grabbed', () => {
    const f = frameOf(line({ dx: -40, dy: 30 }), textBox);
    const pad = 0.6 + HIT_PAD;
    expect(f).toEqual({ x: 60 - pad, y: 200 - pad, w: 40 + pad * 2, h: 30 + pad * 2 });
    const pen = penFromStrokes('p', 0, [[10, 10, 30, 20]], 2);
    expect(frameOf(pen, textBox)).toEqual({ x: 10 - 1 - HIT_PAD, y: 10 - 1 - HIT_PAD, w: 20 + 2 + HIT_PAD * 2, h: 10 + 2 + HIT_PAD * 2 });
  });

  it('measures multi-line text by its lines', () => {
    const t: TextItem = { id: 't', type: 'text', page: 0, x: 5, y: 6, fontSize: 10, text: 'ab\ncd\nef' };
    expect(frameOf(t, textBox).h).toBeCloseTo(36);
  });

  it('offers end handles on lines, one corner on text and two on boxes and ink', () => {
    expect(handlesOf(line())).toEqual(['start', 'end']);
    expect(handlesOf({ id: 't', type: 'text', page: 0, x: 0, y: 0, fontSize: 10, text: 'a' })).toEqual(['se']);
    expect(handlesOf(box())).toEqual(['nw', 'se']);
    expect(handlesOf(image())).toEqual(['nw', 'se']);
  });
});

describe('moving', () => {
  it('stops at the page edge, measured by the frame', () => {
    const b = box();
    expect(moveItem(b, -500, 10, frameOf(b, textBox), PAGE)).toMatchObject({ x: 0, y: 110 });
    expect(moveItem(b, 1000, 1000, frameOf(b, textBox), PAGE)).toMatchObject({ x: 612 - 80, y: 792 - 20 });
  });

  it('moves a line and a drawing as a whole', () => {
    const l = line({ dx: -50 });
    const moved = moveItem(l, 10, 5, frameOf(l, textBox), PAGE);
    expect(moved).toMatchObject({ x: 110, y: 205, dx: -50, dy: 0 });
    const pen = penFromStrokes('p', 0, [[100, 100, 120, 130]]);
    const shifted = moveItem(pen, -20, 0, frameOf(pen, textBox), PAGE);
    expect(penStrokes(shifted)[0]).toEqual([80, 100, 100, 130]);
  });
});

describe('resizing', () => {
  it('stretches boxes freely from either corner and keeps the opposite corner fixed', () => {
    const b = box();
    expect(resizeItem(b, 'se', 20, 10, frameOf(b, textBox), PAGE)).toMatchObject({ x: 100, y: 100, w: 100, h: 30 });
    expect(resizeItem(b, 'nw', -10, 5, frameOf(b, textBox), PAGE)).toMatchObject({ x: 90, y: 105, w: 90, h: 15 });
    // Never inside out.
    expect(resizeItem(b, 'nw', 500, 500, frameOf(b, textBox), PAGE)).toMatchObject({ w: 4, h: 4 });
  });

  it('keeps ink in proportion and anchors the opposite corner', () => {
    const i = image();
    const bigger = resizeItem(i, 'se', 60, 0, frameOf(i, textBox), PAGE);
    expect(bigger).toMatchObject({ x: 50, y: 50, w: 180, h: 60, placed: 'user' });
    const fromTop = resizeItem(i, 'nw', 60, 0, frameOf(i, textBox), PAGE);
    expect(fromTop.w).toBeCloseTo(60);
    expect(fromTop.h).toBeCloseTo(20);
    expect(fromTop.x + fromTop.w).toBeCloseTo(170);
    expect(fromTop.y + fromTop.h).toBeCloseTo(90);
  });

  it('scales a drawing uniformly', () => {
    const pen = penFromStrokes('p', 0, [[100, 100, 140, 120]]);
    const scaled = resizeItem(pen, 'se', 40, 0, frameOf(pen, textBox), PAGE);
    expect(scaled).toMatchObject({ x: 100, y: 100, w: 80, h: 40 });
    expect(penStrokes(scaled)[0]).toEqual([100, 100, 180, 140]);
  });

  it('moves one end of a line and straightens it when nearly level', () => {
    const l = line();
    expect(resizeItem(l, 'end', 20, 3, frameOf(l, textBox), PAGE)).toMatchObject({ x: 100, y: 200, dx: 170, dy: 0 });
    const start = resizeItem(l, 'start', -30, 40, frameOf(l, textBox), PAGE);
    expect(start.x + start.dx).toBeCloseTo(250);
    expect(start.y + start.dy).toBeCloseTo(200);
    expect(start).toMatchObject({ x: 70, y: 240 });
  });

  it('changes a text item’s size and remembers it was sized by hand', () => {
    const t: TextItem = { id: 't', type: 'text', page: 0, x: 0, y: 0, fontSize: 10, text: 'abcd' };
    const r = resizeItem(t, 'se', 20, 0, frameOf(t, textBox), PAGE);
    expect(r).toMatchObject({ fontSize: 20, placed: 'user' });
  });
});

describe('drawing marks', () => {
  it('snaps strike lines that are nearly level or upright', () => {
    expect(snapDirection(100, 6)).toEqual([100, 0]);
    expect(snapDirection(-4, 80)).toEqual([0, 80]);
    expect(snapDirection(50, 50)).toEqual([50, 50]);
  });

  it('makes a default mark from a plain click and the dragged shape otherwise', () => {
    expect(lineFromDrag('a', 0, 200, 300, 201, 300)).toMatchObject({ x: 150, y: 300, dx: 100, dy: 0 });
    expect(lineFromDrag('a', 0, 200, 300, 320, 304, '#12338f')).toMatchObject({ x: 200, y: 300, dx: 120, dy: 0, color: '#12338f' });
    expect(boxFromDrag('b', 0, 'whiteout', 100, 100, 101, 101)).toMatchObject({ x: 60, y: 93, w: 80, h: 14 });
    expect(boxFromDrag('b', 0, 'highlight', 300, 140, 100, 100)).toMatchObject({ x: 100, y: 100, w: 200, h: 40 });
  });

  it('thins a pointer trail and turns a tap into a dot', () => {
    const trail = Array.from({ length: 50 }, (_, i) => [i * 2, i]).flat();
    expect(strokeFromTrail(trail)).toEqual([0, 0, 98, 49]);
    const dot = strokeFromTrail([5, 5]);
    expect(dot).toHaveLength(4);
    expect(simplify([0, 0, 5, 3, 10, 0], 1)).toEqual([0, 0, 5, 3, 10, 0]);
  });

  it('joins a nearby stroke to the drawing and keeps far ones separate', () => {
    const pen = penFromStrokes('p', 0, [[100, 100, 120, 110]]);
    expect(continuesPen(pen, [125, 105, 130, 100])).toBe(true);
    expect(continuesPen(pen, [300, 300, 310, 300])).toBe(false);
    const joined = addStroke(pen, [90, 120, 95, 125]);
    expect(joined).toMatchObject({ id: 'p', x: 90, y: 100, w: 30, h: 25 });
    expect(penStrokes(joined)).toEqual([
      [100, 100, 120, 110],
      [90, 120, 95, 125],
    ]);
    expect(strokePath(penStrokes(joined))).toBe('M100 100L120 110M90 120L95 125');
  });
});

/** A photo-like test card: lighting falls off to the right, a dark desk shows on the left, a stroke and a speck sit on the paper. */
function photo(w: number, h: number) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let l = 250 - (x / w) * 90; // shadow across the sheet
      if (x < 30) l = 45; // desk
      if (y >= 98 && y <= 103 && x >= 80 && x <= 260) l = l * 0.35; // the signature stroke
      if (x === 60 && y === 30) l = 60; // a speck of dust
      const o = (y * w + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = l;
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

describe('signature cut-out', () => {
  it('keeps the stroke, clears shadowed paper, the desk and specks, and crops to the ink', () => {
    const w = 320;
    const h = 200;
    const cut = cutout(prepare(photo(w, h), w, h));
    const at = (x: number, y: number) => cut.alpha[y * w + x];
    expect(at(100, 100)).toBeGreaterThan(200);
    expect(at(250, 101)).toBeGreaterThan(200); // in the shadow, still ink
    expect(at(200, 50)).toBe(0); // bright paper
    expect(at(300, 150)).toBe(0); // shadowed paper
    expect(at(10, 100)).toBe(0); // desk
    expect(at(60, 30)).toBe(0); // speck
    expect(cut.box).not.toBeNull();
    expect(cut.box!.left).toBeGreaterThanOrEqual(78);
    expect(cut.box!.right).toBeLessThanOrEqual(262);
    expect(cut.box!.top).toBeGreaterThanOrEqual(96);
    expect(cut.box!.bottom).toBeLessThanOrEqual(105);
  });

  it('finds nothing on blank paper', () => {
    const w = 120;
    const h = 80;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(238);
    expect(cutout(prepare(rgba, w, h)).box).toBeNull();
  });

  it('keeps fainter ink when asked to', () => {
    const w = 200;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(245);
    for (let x = 40; x < 160; x++) for (let y = 48; y < 52; y++) rgba.fill(205, (y * w + x) * 4, (y * w + x) * 4 + 3);
    const prep = prepare(rgba, w, h);
    expect(cutout(prep, 0).alpha[50 * w + 100]).toBe(0);
    expect(cutout(prep, 1).alpha[50 * w + 100]).toBeGreaterThan(60);
  });
});

describe('pen colour', () => {
  it('repaints pixels but keeps their coverage', () => {
    const px = new Uint8ClampedArray([0, 0, 0, 200, 10, 10, 10, 0]);
    tintPixels(px, [18, 51, 143]);
    expect([...px]).toEqual([18, 51, 143, 200, 18, 51, 143, 0]);
  });

  it('colours new text and marks blue, leaves boxes and ink alone, and stores black as no colour', () => {
    const items: Item[] = [
      { id: 't', type: 'text', page: 0, x: 0, y: 0, fontSize: 10, text: 'a' },
      { id: 'c', type: 'check', page: 0, x: 0, y: 0, size: 10 },
      line(),
      box(),
      image(),
    ];
    const blue = withInk(items, 'blue');
    expect(blue.map((it) => ('color' in it ? it.color : undefined))).toEqual(['#12338f', '#12338f', '#12338f', undefined, undefined]);
    expect(withInk(items, undefined)).toBe(items);
    expect(withInk(items, 'black')).toBe(items);
    expect(inkIdOf('#12338F')).toBe('blue');
    expect(inkIdOf(undefined)).toBe('black');
  });
});

describe('reopening a saved document', () => {
  it('passes markup, hand-sized and multi-line text through untouched', () => {
    const field = { id: 'f1', page: 0, rect: { x: 100, y: 190, w: 200, h: 14 }, baseline: 202, fontSize: 10, kind: 'fullName' as const, label: 'Name', confidence: 'auto' as const, source: 'underscore' as const };
    const pen: PenItem = penFromStrokes('p', 0, [[10, 10, 20, 20]]);
    const items: Item[] = [
      box(),
      box({ id: 'w', style: 'whiteout' }),
      line(),
      pen,
      { id: 's', type: 'text', page: 0, x: 102, y: 192, fontSize: 18, text: 'Avery Stone', fieldId: 'f1', placed: 'user', color: '#12338f' },
      { id: 'm', type: 'text', page: 0, x: 400, y: 400, fontSize: 10, text: 'line one\nline two' },
      image({ fieldId: 'f1', placed: 'user', x: 102, y: 175 }),
    ];
    const content = { items, formValues: {} };
    expect(relayout(content, [field])).toBe(content);
  });
});

async function blankPdf(): Promise<Uint8Array> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return doc.save();
}

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return { ex: await extractDocument(pdfjs as never, doc as never, bytes), doc };
}

describe('exporting markup', () => {
  it('writes each line of multi-line text one line height apart, in its colour', async () => {
    const source = await blankPdf();
    const { ex } = await read(source);
    const items: Item[] = [{ id: 't', type: 'text', page: 0, x: 100, y: 300 - 12 * 0.9, fontSize: 12, text: 'First line\nSecond line', color: '#12338f' }];
    const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9, lineHeight: 1.2 });
    const { ex: back, doc } = await read(out);
    const first = back.texts[0].items.find((it) => it.str === 'First line')!;
    const second = back.texts[0].items.find((it) => it.str === 'Second line')!;
    expect(first.x).toBeCloseTo(100, 0);
    expect(first.y).toBeCloseTo(300, 0);
    expect(second.x).toBeCloseTo(100, 0);
    expect(second.y).toBeCloseTo(300 + 12 * 1.2, 0);
    const ops = await (await doc.getPage(1)).getOperatorList();
    const fills = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.setFillRGBColor ? [String(ops.argsArray[i])] : []));
    expect(fills.some((c) => c.toLowerCase().includes('12338f'))).toBe(true);
  });

  it('draws highlight with a multiply blend, whiteout opaque white, and strikes and pen strokes as paths', async () => {
    const source = await blankPdf();
    const { ex } = await read(source);
    const items: Item[] = [
      box(),
      box({ id: 'w', style: 'whiteout', y: 300 }),
      line({ color: '#12338f' }),
      penFromStrokes('p', 0, [[300, 300, 320, 310, 340, 300]], 1.4),
    ];
    const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 });
    const { PDFDocument, PDFName, PDFDict } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.load(out);
    const states = doc.getPage(0).node.Resources()!.lookup(PDFName.of('ExtGState'), PDFDict);
    const modes = states.keys().map((k) => String(states.lookup(k, PDFDict).get(PDFName.of('BM'))));
    expect(modes).toContain('/Multiply');
    const { doc: viewer } = await read(out);
    const ops = await (await viewer.getPage(1)).getOperatorList();
    const fills = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.setFillRGBColor ? [String(ops.argsArray[i]).toLowerCase()] : []));
    const strokes = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.setStrokeRGBColor ? [String(ops.argsArray[i]).toLowerCase()] : []));
    expect(fills.some((c) => c.includes('ffe240'))).toBe(true);
    expect(fills.some((c) => c.includes('ffffff'))).toBe(true);
    expect(strokes.some((c) => c.includes('12338f'))).toBe(true);
    expect(strokes.some((c) => c.includes('0d0d12'))).toBe(true);
  });

  it('draws a check mark as one stroke with a pointed corner, as on screen', async () => {
    const source = await blankPdf();
    const { ex } = await read(source);
    const out = await exportPdf({ bytes: source, pages: ex.pages, items: [{ id: 'c', type: 'check', page: 0, x: 100, y: 100, size: 20 }], formValues: {}, baselineRatio: 0.9 });
    const { doc } = await read(out);
    const ops = await (await doc.getPage(1)).getOperatorList();
    const paths = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.constructPath && ops.argsArray[i][0] === pdfjs.OPS.stroke ? [Array.from(ops.argsArray[i][1][0] as ArrayLike<number>)] : []));
    // Two separate segments leave a notch where they meet; the screen's SVG path has a mitred point.
    expect(paths).toHaveLength(1);
    const points: string[] = [];
    for (let k = 0; k < paths[0].length; k += 3) points.push(`${paths[0][k + 1].toFixed(1)},${paths[0][k + 2].toFixed(1)}`);
    expect([...new Set(points)]).toEqual(['102.8,681.0', '108.0,675.6', '117.6,688.0']);
    const joins = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.setLineJoin ? [ops.argsArray[i][0]] : []));
    expect(joins.every((j) => j === 0)).toBe(true);
    const caps = ops.fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.setLineCap ? [ops.argsArray[i][0]] : []));
    expect(caps.every((c) => c === 0)).toBe(true);
  });
});
