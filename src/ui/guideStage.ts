/**
 * Where the page sits while Step by step is open. The document stays in view above the guide's sheet, in what
 * is called the stage here, and each step scrolls the page so its blank and the caption printed with it sit in
 * the stage, the blank about 40% of the way down: the page itself says what a blank is for and where its answer
 * goes. On a phone the page also zooms so its printed words read at about 14 pixels; the zoom is picked once,
 * as the guide opens, and kept from step to step. src/ui/useGuideStage.ts applies all this to the page; the
 * rules are pure, so they are tested without a browser.
 */
import type { Field, Rect } from '../engine/types';

/** How far down the stage a blank sits, as a share of the stage's height. */
export const STAGE_DOWN = 0.4;
/** With no caption known, the share of the stage's width shown left of a blank: captions are printed before the line. */
export const STAGE_LEFT = 0.4;
/** Room kept between what is framed and the stage's edges, in CSS pixels. */
const MARGIN = 12;

/** Printed words read at this size on a phone while the guide is open, in CSS pixels… */
export const GUIDE_TEXT_PX = 14;
/** …and a zoom already within this range is kept. */
const GUIDE_TEXT_RANGE: [number, number] = [13, 15];
/** On a wider screen (the card) the zoom stays unless printed words would read smaller than this… */
export const CARD_MIN_PX = 11;
/** …and then it rises to this, which still leaves the page about as wide as the room for it. */
export const CARD_TEXT_PX = 12;
/** Most the guide zooms in, in CSS pixels per point: what typing on a phone allows (src/ui/readable.ts). */
export const MAX_GUIDE_ZOOM = 2.5;
/** The page's zoom is fit width times a factor kept within these, as pinching and the zoom buttons keep it (src/ui/Workspace.tsx). */
const FACTOR_RANGE: [number, number] = [0.5, 3];
/** The size printed words are taken to be when a document gives none, in points. */
const DEFAULT_PT = 10;

/** A box in CSS pixels. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The middle value of a list (the lower middle for an even count); 0 for none. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[(sorted.length - 1) >> 1] : 0;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * The zoom the page takes while the guide is open, in CSS pixels per point, or null to keep the zoom it has.
 * `sizes` are the printed sizes round the document's blanks (Field.fontSize); the middle one stands for the
 * document. On a phone (`card` false) the page zooms until that size reads at GUIDE_TEXT_PX, unless it already
 * reads between 13 and 15; on a wider screen the zoom stays unless it reads under CARD_MIN_PX. Never past
 * MAX_GUIDE_ZOOM, nor outside what pinching allows from fit width `fit`.
 */
export function guideZoom({ sizes, zoom, fit, card }: { sizes: readonly number[]; zoom: number; fit: number; card: boolean }): number | null {
  const size = median(sizes.filter((s) => s > 0)) || DEFAULT_PT;
  const px = size * zoom;
  let target: number;
  if (card) {
    if (px >= CARD_MIN_PX) return null;
    target = CARD_TEXT_PX / size;
  } else {
    if (px >= GUIDE_TEXT_RANGE[0] && px <= GUIDE_TEXT_RANGE[1]) return null;
    target = GUIDE_TEXT_PX / size;
  }
  const next = clamp(target, fit * FACTOR_RANGE[0], Math.min(fit * FACTOR_RANGE[1], MAX_GUIDE_ZOOM));
  return Math.abs(next - zoom) < 0.005 ? null : next;
}

export interface StageInput {
  /** The blank, in page points. */
  blank: Rect;
  /** Where its printed caption sits, in page points, when detection knows it (Field.captionRect). */
  caption?: Rect;
  /** The page's top left corner in the scroller's content, in CSS pixels. */
  page: { left: number; top: number };
  /** CSS pixels per point. */
  zoom: number;
  /** The stage: the part of the scroller's view not covered by the guide, from the view's top left corner, in CSS pixels. */
  stage: Box;
  /** The furthest the scroller scrolls. */
  max: { left: number; top: number };
}

/** Keeps `v` within [lo, hi]; with no room between them, `hi`: the start of what is framed shows first. */
const within = (v: number, lo: number, hi: number) => (lo > hi ? hi : Math.min(Math.max(v, lo), hi));

/**
 * The scroll that frames a step in the stage. Down: the blank's middle at STAGE_DOWN of the stage, moved so
 * its caption shows too when the caption sits above or below it (a caption too far away to show with the
 * blank gives way to the blank). Across: the caption and the blank together, centred, or from the caption's
 * left edge when they are wider than the stage, as long as the blank starts within the stage's first 60%;
 * with no caption known, STAGE_LEFT of the stage's width shows left of the blank, where captions are printed.
 * Kept within the scroller's range, so a blank near the page's edge sits as close to that place as it can.
 */
export function stageScroll({ blank, caption, page, zoom, stage, max }: StageInput): { left: number; top: number } {
  const px = (r: Rect): Box => ({ left: page.left + r.x * zoom, top: page.top + r.y * zoom, right: page.left + (r.x + r.w) * zoom, bottom: page.top + (r.y + r.h) * zoom });
  const b = px(blank);
  const c = caption ? px(caption) : null;
  const width = stage.right - stage.left;
  const height = stage.bottom - stage.top;

  let left: number;
  if (!c) left = b.left - width * STAGE_LEFT - stage.left;
  else {
    const lo = Math.min(c.left, b.left);
    const hi = Math.max(c.right, b.right);
    if (hi - lo + 2 * MARGIN <= width) left = (lo + hi) / 2 - (stage.left + width / 2);
    else left = within(c.left - MARGIN - stage.left, b.left - stage.left - width * 0.6, b.left - stage.left - MARGIN);
  }

  // The scrolls at which content from `lo` down to `hi` just shows: its top at the stage's top, its bottom at the stage's bottom.
  const topAt = (lo: number) => lo - stage.top - MARGIN;
  const bottomAt = (hi: number) => hi - stage.bottom + MARGIN;
  const middle = (b.top + b.bottom) / 2 - (stage.top + height * STAGE_DOWN);
  const lo = c ? Math.min(c.top, b.top) : b.top;
  const hi = c ? Math.max(c.bottom, b.bottom) : b.bottom;
  const top = bottomAt(hi) <= topAt(lo) ? within(middle, bottomAt(hi), topAt(lo)) : within(middle, bottomAt(b.bottom), topAt(b.top));

  return { left: Math.min(Math.max(left, 0), max.left), top: Math.min(Math.max(top, 0), max.top) };
}

/**
 * The room the scroller needs below the last page while the guide is open, in CSS pixels: enough for a blank at
 * the very bottom of the document to come up to STAGE_DOWN of the stage instead of staying under the sheet.
 * `view` is the scroller's visible height; `stage` is in its view's coordinates.
 */
export function stagePad(view: number, stage: Pick<Box, 'top' | 'bottom'>): number {
  return Math.max(0, Math.ceil(view - (stage.top + (stage.bottom - stage.top) * STAGE_DOWN)));
}

/**
 * The blank under a tap at (x, y) in page points on `page`: the smallest whose box, grown by `slack` points,
 * holds the point. Null when the tap is on none.
 */
export function fieldAt(fields: readonly Field[], page: number, x: number, y: number, slack = 3): Field | null {
  let best: Field | null = null;
  let area = Infinity;
  for (const f of fields) {
    const r = f.rect;
    if (f.page !== page || x < r.x - slack || x > r.x + r.w + slack || y < r.y - slack || y > r.y + r.h + slack) continue;
    if (r.w * r.h < area) [best, area] = [f, r.w * r.h];
  }
  return best;
}

/**
 * An easing curve as CSS writes it, cubic-bezier(x1, y1, x2, y2): progress in time (0 to 1) to progress along
 * the way. Used to scroll the page between steps with the app's own motion curve.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const slope = (a: number, b: number, s: number) => 3 * a * (1 - s) ** 2 + 6 * (b - a) * s * (1 - s) + 3 * (1 - b) * s * s;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // The curve's parameter for this time: Newton's method, with halving as the fallback where the slope is flat.
    let s = t;
    for (let i = 0; i < 8; i++) {
      const d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-6) break;
      const next = s - (at(x1, x2, s) - t) / d;
      if (next < 0 || next > 1) break;
      s = next;
    }
    if (Math.abs(at(x1, x2, s) - t) > 1e-5) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        s = (lo + hi) / 2;
        if (at(x1, x2, s) < t) lo = s;
        else hi = s;
      }
    }
    return at(y1, y2, s);
  };
}

/** The app's motion curve (glides, the sheet's rise), for scrolling between steps. */
export const MOTION = cubicBezier(0.32, 0.72, 0, 1);
/** How long a scroll between steps takes, in milliseconds. */
export const SCROLL_MS = 300;
