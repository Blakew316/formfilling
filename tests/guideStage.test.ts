/**
 * The page under Step by step (src/ui/guideStage.ts): the zoom it reads at, the scroll that brings a blank and
 * its caption into the stage above the sheet, the room kept below the last page, the blank under a tap, the
 * motion curve that scrolls between steps, and the glide back to the person's zoom as the guide closes.
 */
import { describe, expect, it } from 'vitest';
import type { Field, Rect } from '../src/engine/types';
import {
  BLANK_START,
  CARD_MIN_PX,
  CARD_TEXT_PX,
  GUIDE_TEXT_PX,
  MAX_GUIDE_ZOOM,
  MOTION,
  STAGE_DOWN,
  STAGE_LEFT,
  cubicBezier,
  fieldAt,
  guideZoom,
  pageCorner,
  pointAt,
  rectAround,
  releaseView,
  scrollAbout,
  sharedPoint,
  stagePad,
  stageScroll,
  viewBetween,
  type Box,
  type PageLayout,
  type View,
} from '../src/ui/guideStage';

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

  it('starts at the caption when the two are wider than the stage, keeping the blank in its first 80%', () => {
    const caption = { x: 100, y: 400, w: 90, h: 12 };
    const blank = { x: 200, y: 400, w: 330, h: 14 };
    const near = stageScroll({ blank, caption, page, zoom, stage, max });
    expect(shown(caption, near).left).toBeCloseTo(stage.left + 12);
    // A caption ending in a colon well left of its blank ("If for Reseller:" 112 points before it) still shows whole.
    const colon = { x: 108, y: 400, w: 68, h: 12 };
    const reseller = { x: 288, y: 400, w: 250, h: 14 };
    const whole = stageScroll({ blank: reseller, caption: colon, page, zoom, stage, max });
    expect(shown(colon, whole).left).toBeCloseTo(stage.left + 12);
    expect(shown(reseller, whole).left).toBeLessThanOrEqual(stage.left + width * BLANK_START + 1e-6);
    // Further still: the blank's start gives the limit, and the caption shows as far as it can.
    const far = { x: 20, y: 400, w: 40, h: 12 };
    const at = stageScroll({ blank: reseller, caption: far, page, zoom, stage, max });
    expect(shown(reseller, at).left).toBeCloseTo(stage.left + width * BLANK_START);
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

describe('the glide back as the guide closes', () => {
  // Two US letter pages on a phone at 1.5 pixels a point, wider than the 374 pixels of room: they start at the
  // scroller's padding, 8 in and 60 down, with 24 between them.
  const sizes = [
    { width: 612, height: 792 },
    { width: 612, height: 792 },
  ];
  const layout: PageLayout = { pages: sizes, at: [{ left: 8, top: 60 }, { left: 8, top: 60 + 792 * 1.5 + 24 }], zoom: 1.5, room: 374 };
  const fit = 374 / 612;
  /** Where a point on a page shows in the scroller's view in a view. */
  const onScreen = (p: { page: number; x: number; y: number }, v: View) => {
    const c = pageCorner(layout, p.page, v.zoom);
    return { x: c.left + p.x * v.zoom - v.left, y: c.top + p.y * v.zoom - v.top };
  };

  it('works out where a page sits at another zoom: the pages above it grow, the gaps do not, a narrower page is centred', () => {
    expect(pageCorner(layout, 1, 1)).toEqual({ left: 8, top: 60 + 792 + 24 });
    expect(pageCorner(layout, 0, 0.5)).toEqual({ left: 8 + (374 - 306) / 2, top: 60 });
    expect(pageCorner(layout, 1, 1.5)).toEqual(layout.at[1]);
  });

  it('finds the page point under a place, and the scroll that shows a point at a place', () => {
    const p = pointAt(layout, 8 + 150, 60 + 792 * 1.5 + 24 + 300);
    expect(p).toEqual({ page: 1, x: 100, y: 200 });
    const at = scrollAbout(layout, { p, q: { x: 50, y: 100 } }, 1);
    expect(onScreen(p, { zoom: 1, ...at })).toEqual({ x: 50, y: 100 });
  });

  it('finds the point two views share, which zooming about carries the one into the other', () => {
    const from = { zoom: 1.5, left: 200, top: 900 };
    const to = { zoom: fit, left: 0, top: 300 };
    const pivot = sharedPoint(layout, from, to)!;
    expect(onScreen(pivot.p, from).x).toBeCloseTo(pivot.q.x);
    expect(onScreen(pivot.p, from).y).toBeCloseTo(pivot.q.y);
    expect(onScreen(pivot.p, to).x).toBeCloseTo(pivot.q.x);
    expect(onScreen(pivot.p, to).y).toBeCloseTo(pivot.q.y);
    expect(sharedPoint(layout, from, { ...to, zoom: 1.5 })).toBeNull();
  });

  it('starts and ends exactly on the two views, the zoom changing by equal ratios and never back', () => {
    const from = { zoom: 1.5, left: 200, top: 900 };
    const to = { zoom: fit, left: 0, top: 250 };
    expect(viewBetween(layout, from, to, 0)).toEqual(from);
    const end = viewBetween(layout, from, to, 1);
    expect(end.zoom).toBe(to.zoom);
    expect(end.left).toBeCloseTo(to.left);
    expect(end.top).toBeCloseTo(to.top);
    expect(viewBetween(layout, from, to, 0.5).zoom).toBeCloseTo(Math.sqrt(1.5 * fit));
    let last = Infinity;
    for (let i = 0; i <= 20; i++) {
      const z = viewBetween(layout, from, to, MOTION(i / 20)).zoom;
      expect(z).toBeLessThanOrEqual(last + 1e-12);
      last = z;
    }
    // The same zoom at both ends: the scroll just moves across.
    expect(viewBetween(layout, from, { ...to, zoom: 1.5 }, 0.25)).toEqual({ zoom: 1.5, left: 150, top: 900 - 650 / 4 });
  });

  // The guide low on the second page, its blank 40% down the stage over the sheet; before it opened, the top of
  // page 1 at fit width, which shows the first page and the top of the second.
  const seen: Box = { left: 8, right: 382, top: 47, bottom: 420 };
  const view = { width: 390, height: 780 };
  const max = { left: 0, top: 2 * 792 * fit + 24 + 60 + 96 - 780 };
  const blank = { page: 1, rect: { x: 300, y: 600, w: 150, h: 14 } };
  const centre = { page: 1, x: 375, y: 607 };
  const from = { zoom: 1.5, left: 8 + 375 * 1.5 - 195, top: 60 + 792 * 1.5 + 24 + 607 * 1.5 - 196 };

  it("keeps the person's place: back at their zoom, the blank where it was on the screen", () => {
    const before = { zoom: fit, left: 0, top: 0 };
    // More pages follow, so nothing stops the page short.
    const { to, pivot } = releaseView({ layout, from, before, blank, seen, view, max: { left: 0, top: 5000 }, moved: true });
    expect(to.zoom).toBe(fit);
    // All the way through, the blank stays put on the screen.
    for (const k of [0, 0.3, 0.7, 1]) {
      const at = onScreen(centre, viewBetween(layout, from, to, k, pivot));
      expect(at.y).toBeCloseTo(196);
    }
    // Across, the page fits at fit width, so it can only sit at the left edge, and gets there evenly.
    expect(to.left).toBe(0);
  });

  it('goes back to the view from before when the blank shows whole there', () => {
    const before = { zoom: fit, left: 0, top: 792 * fit + 24 + 60 + 450 * fit };
    const { to, pivot } = releaseView({ layout, from, before, blank, seen, view, max, moved: true });
    expect(to).toEqual(before);
    expect(pivot).toEqual(sharedPoint(layout, from, before));
    // Opened and closed with nothing done in it: back where it was, wherever the blank is.
    const top = { zoom: fit, left: 0, top: 0 };
    expect(releaseView({ layout, from, before: top, blank, seen, view, max, moved: false }).to).toEqual(top);
  });

  it('keeps within what the scroller will scroll once the room below the last page has gone', () => {
    const low = { page: 1, rect: { x: 300, y: 770, w: 150, h: 14 } };
    const at = { zoom: 1.5, left: 400, top: 60 + 792 * 1.5 + 24 + 777 * 1.5 - 196 };
    const { to, pivot } = releaseView({ layout, from: at, before: { zoom: fit, left: 0, top: 0 }, blank: low, seen, view, max, moved: true });
    expect(to.top).toBe(max.top);
    expect(to.left).toBe(0);
    // Still starting exactly where the page was, and ending on the end kept within range.
    expect(viewBetween(layout, at, to, 0, pivot)).toEqual(at);
    const end = viewBetween(layout, at, to, 1, pivot);
    expect(end.top).toBeCloseTo(max.top);
    expect(end.left).toBeCloseTo(0);
  });

  it('turns about the middle of the stage when the blank is out of sight, or there is none', () => {
    const before = { zoom: fit, left: 0, top: 0 };
    const away = { ...from, top: from.top - 600 };
    const { pivot } = releaseView({ layout, from: away, before, blank, seen, view, max, moved: true });
    // The blank is under the sheet: the point at the stage's bottom edge, straight over it, stays put instead.
    expect(pivot!.q).toEqual({ x: 195, y: 420 });
    const none = releaseView({ layout, from, before, blank: null, seen, view, max, moved: true });
    expect(none.pivot!.q).toEqual({ x: (8 + 382) / 2, y: (47 + 420) / 2 });
  });

  it('frames a Yes / No pair as one box', () => {
    expect(rectAround({ x: 100, y: 50, w: 10, h: 10 }, { x: 160, y: 52, w: 10, h: 10 })).toEqual({ x: 100, y: 50, w: 70, h: 12 });
  });
});
