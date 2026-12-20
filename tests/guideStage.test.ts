/**
 * The page under Step by step (src/ui/guideStage.ts): the zoom it reads at, the scroll that brings a blank and
 * its caption into the stage above the sheet, the room kept below the last page, the blank under a tap, and the
 * motion curve that scrolls between steps.
 */
import { describe, expect, it } from 'vitest';
import type { Field, Rect } from '../src/engine/types';
import { CARD_MIN_PX, CARD_TEXT_PX, GUIDE_TEXT_PX, MAX_GUIDE_ZOOM, MOTION, STAGE_DOWN, STAGE_LEFT, cubicBezier, fieldAt, guideZoom, stagePad, stageScroll, type Box } from '../src/ui/guideStage';

describe('guideZoom', () => {
  // An iPhone 13 at fit width: a US letter page across 374 pixels.
  const fit = 374 / 612;

  it('zooms a phone in until the printed words read at about 14 pixels', () => {
    const z = guideZoom({ sizes: [11, 11, 10, 12, 11], zoom: fit, fit, card: false });
    expect(z).not.toBeNull();
    expect(z! * 11).toBeCloseTo(GUIDE_TEXT_PX);
  });

  it('keeps a phone zoom that already reads between 13 and 15 pixels', () => {
    expect(guideZoom({ sizes: [11], zoom: 13.5 / 11, fit, card: false })).toBeNull();
    expect(guideZoom({ sizes: [11], zoom: 15 / 11, fit, card: false })).toBeNull();
    // Zoomed in past that by hand: brought back to 14.
    expect(guideZoom({ sizes: [11], zoom: 20 / 11, fit, card: false })! * 11).toBeCloseTo(GUIDE_TEXT_PX);
  });

  it('leaves a wider screen alone unless the words would read under 11 pixels', () => {
    expect(guideZoom({ sizes: [11], zoom: 1.1, fit: 1.1, card: true })).toBeNull();
    expect(guideZoom({ sizes: [11], zoom: CARD_MIN_PX / 11, fit: 1, card: true })).toBeNull();
    expect(guideZoom({ sizes: [11], zoom: 0.8, fit: 0.8, card: true })! * 11).toBeCloseTo(CARD_TEXT_PX);
  });

  it('never zooms past what typing allows or what pinching allows from fit width', () => {
    expect(guideZoom({ sizes: [4], zoom: fit, fit, card: false })).toBeCloseTo(Math.min(MAX_GUIDE_ZOOM, fit * 3));
    expect(guideZoom({ sizes: [3], zoom: 1, fit: 1, card: false })).toBeCloseTo(MAX_GUIDE_ZOOM);
    // Huge print on a narrow fit: no further out than half of fit width.
    expect(guideZoom({ sizes: [40], zoom: 1, fit: 1, card: false })).toBeCloseTo(0.5);
  });

  it('goes by the middle size, takes 10 points when none is known, and gives null for no change', () => {
    expect(guideZoom({ sizes: [6, 11, 30], zoom: fit, fit, card: false })! * 11).toBeCloseTo(GUIDE_TEXT_PX);
    expect(guideZoom({ sizes: [], zoom: fit, fit, card: false })! * 10).toBeCloseTo(GUIDE_TEXT_PX);
    expect(guideZoom({ sizes: [0, 0], zoom: 1.4, fit, card: false })).toBeNull();
  });
});

describe('stageScroll', () => {
  // A phone: the page 8 pixels in and 60 down in the scroller, the stage from under the status bar to the sheet's top.
  const page = { left: 8, top: 60 };
  const stage: Box = { left: 8, right: 382, top: 47, bottom: 420 };
  const max = { left: 5000, top: 50000 };
  const zoom = 1.5;
  const width = stage.right - stage.left;
  const height = stage.bottom - stage.top;
  /** Where a box in page points shows in the scroller's view at a scroll. */
  const shown = (r: Rect, at: { left: number; top: number }) => ({
    left: page.left + r.x * zoom - at.left,
    right: page.left + (r.x + r.w) * zoom - at.left,
    top: page.top + r.y * zoom - at.top,
    bottom: page.top + (r.y + r.h) * zoom - at.top,
  });
  const inStage = (b: Box) => b.left >= stage.left - 1e-6 && b.right <= stage.right + 1e-6 && b.top >= stage.top - 1e-6 && b.bottom <= stage.bottom + 1e-6;

  it('puts a blank 40% of the way down the stage, with 40% of its width left of it for the caption printed there', () => {
    const blank = { x: 300, y: 400, w: 120, h: 14 };
    const at = stageScroll({ blank, page, zoom, stage, max });
    const b = shown(blank, at);
    expect((b.top + b.bottom) / 2).toBeCloseTo(stage.top + height * STAGE_DOWN);
    expect(b.left).toBeCloseTo(stage.left + width * STAGE_LEFT);
  });

  it('centres a caption and its blank when both fit', () => {
    const caption = { x: 100, y: 400, w: 60, h: 12 };
    const blank = { x: 170, y: 400, w: 110, h: 14 };
    const at = stageScroll({ blank, caption, page, zoom, stage, max });
    const c = shown(caption, at);
    const b = shown(blank, at);
    expect(inStage(c) && inStage(b)).toBe(true);
    expect((c.left + b.right) / 2).toBeCloseTo((stage.left + stage.right) / 2);
  });

  it('starts at the caption when the two are wider than the stage, keeping the blank in its first 60%', () => {
    const caption = { x: 100, y: 400, w: 90, h: 12 };
    const blank = { x: 200, y: 400, w: 330, h: 14 };
    const near = stageScroll({ blank, caption, page, zoom, stage, max });
    expect(shown(caption, near).left).toBeCloseTo(stage.left + 12);
    // A caption far to the left: the blank's start gives the limit, and the caption shows as far as it can.
    const far = { x: 20, y: 400, w: 40, h: 12 };
    const at = stageScroll({ blank, caption: far, page, zoom, stage, max });
    expect(shown(blank, at).left).toBeCloseTo(stage.left + width * 0.6);
  });

  it('shows a caption printed above its blank with it, and lets one too far away give way to the blank', () => {
    const blank = { x: 200, y: 500, w: 150, h: 14 };
    const above = { x: 200, y: 470, w: 80, h: 10 };
    const at = stageScroll({ blank, caption: above, page, zoom, stage, max });
    expect(inStage(shown(above, at))).toBe(true);
    expect(inStage(shown(blank, at))).toBe(true);
    const far = { x: 200, y: 100, w: 80, h: 10 };
    const b = shown(blank, stageScroll({ blank, caption: far, page, zoom, stage, max }));
    expect(b.top).toBeGreaterThanOrEqual(stage.top);
    expect(b.bottom).toBeLessThanOrEqual(stage.bottom);
  });

  it('stays within what the scroller can scroll', () => {
    const corner = stageScroll({ blank: { x: 10, y: 5, w: 60, h: 12 }, page, zoom, stage, max });
    expect(corner).toEqual({ left: 0, top: 0 });
    const end = stageScroll({ blank: { x: 500, y: 770, w: 100, h: 12 }, page, zoom, stage, max: { left: 200, top: 900 } });
    expect(end).toEqual({ left: 200, top: 900 });
  });
});

describe('stagePad', () => {
  it('leaves room below the last page for its last blank to come up to 40% of the stage', () => {
    expect(stagePad(844, { top: 47, bottom: 500 })).toBe(Math.ceil(844 - (47 + 453 * STAGE_DOWN)));
    expect(stagePad(100, { top: 300, bottom: 900 })).toBe(0);
  });
});

describe('fieldAt', () => {
  const blank = (id: string, page: number, rect: Rect): Field => ({ id, page, rect, baseline: rect.y + rect.h, fontSize: 10, kind: 'unknown', label: '', confidence: 'auto', source: 'underscore' });
  const fields = [blank('row', 0, { x: 50, y: 100, w: 400, h: 20 }), blank('box', 0, { x: 300, y: 104, w: 12, h: 12 }), blank('next', 1, { x: 50, y: 100, w: 400, h: 20 })];

  it('finds the smallest blank under a tap on its page', () => {
    expect(fieldAt(fields, 0, 305, 110)?.id).toBe('box');
    expect(fieldAt(fields, 0, 100, 110)?.id).toBe('row');
    expect(fieldAt(fields, 1, 305, 110)?.id).toBe('next');
  });

  it('takes a tap just off a blank, within the slack, and nothing further', () => {
    expect(fieldAt(fields, 0, 48, 98)?.id).toBe('row');
    expect(fieldAt(fields, 0, 40, 110)).toBeNull();
    expect(fieldAt(fields, 0, 40, 110, 12)?.id).toBe('row');
    expect(fieldAt(fields, 2, 100, 110)).toBeNull();
  });
});

describe('cubicBezier', () => {
  /** The curve worked out the slow way: its point found by sampling the parameter finely. */
  const slow = (x1: number, y1: number, x2: number, y2: number, t: number) => {
    const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
    let best = 0;
    for (let i = 0; i <= 20000; i++) {
      const s = i / 20000;
      if (Math.abs(at(x1, x2, s) - t) < Math.abs(at(x1, x2, best) - t)) best = s;
    }
    return at(y1, y2, best);
  };

  it('starts at 0, ends at 1, and is the line for linear', () => {
    const linear = cubicBezier(0, 0, 1, 1);
    for (const t of [0, 0.1, 0.25, 0.5, 0.9, 1]) expect(linear(t)).toBeCloseTo(t, 5);
    expect(MOTION(0)).toBe(0);
    expect(MOTION(1)).toBe(1);
    expect(MOTION(-1)).toBe(0);
    expect(MOTION(2)).toBe(1);
  });

  it('follows the curve CSS draws for the app motion and for ease', () => {
    for (const t of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
      expect(MOTION(t)).toBeCloseTo(slow(0.32, 0.72, 0, 1, t), 3);
      expect(cubicBezier(0.25, 0.1, 0.25, 1)(t)).toBeCloseTo(slow(0.25, 0.1, 0.25, 1, t), 3);
    }
  });

  it('only moves forward, so a scroll between steps never steps back', () => {
    let last = 0;
    for (let i = 1; i <= 300; i++) {
      const k = MOTION(i / 300);
      expect(k).toBeGreaterThanOrEqual(last - 1e-9);
      last = k;
    }
  });
});
