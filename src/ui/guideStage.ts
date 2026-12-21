/**
 * Where the page sits while Step by step is open. The document stays in view above the guide's sheet, in what
 * is called the stage here, and each step scrolls the page so its blank and the caption printed with it sit in
 * the stage, the blank about 40% of the way down: the page itself says what a blank is for and where its answer
 * goes. On a phone the page also zooms so its printed words read at about 14 pixels; the zoom is picked once,
 * as the guide opens, and kept from step to step. As the guide closes the page glides back to the person's own
 * zoom, turning about the blank so they keep their place (releaseView, viewBetween). src/ui/useGuideStage.ts
 * applies all this to the page; the rules are pure, so they are tested without a browser.
 */
import type { Field, Rect } from '../engine/types';

/** How far down the stage a blank sits, as a share of the stage's height. */
export const STAGE_DOWN = 0.4;
/** With no caption known, the share of the stage's width shown left of a blank: captions are printed before the line. */
export const STAGE_LEFT = 0.4;
/** Room kept between what is framed and the stage's edges, in CSS pixels. */
const MARGIN = 12;
/**
 * A caption printed well left of its blank shows whole as long as the blank still starts within this share of
 * the stage's width, leaving the rest to show where the answer goes; further away, the caption's start gives way.
 */
export const BLANK_START = 0.8;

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
 * left edge when they are wider than the stage, as long as the blank starts within BLANK_START of the stage;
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
    else left = within(c.left - MARGIN - stage.left, b.left - stage.left - width * BLANK_START, b.left - stage.left - MARGIN);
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

/** The box round two boxes. */
export function rectAround(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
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

/** A view of the pages: the zoom, in CSS pixels per point, and the scroll. */
export interface View {
  zoom: number;
  left: number;
  top: number;
}

/** How the pages sit in the scroller as laid out now, to work out where a point on a page shows at another zoom. */
export interface PageLayout {
  /** Each page's size in points. */
  pages: readonly { width: number; height: number }[];
  /** Each page's top left corner in the scroller's content at `zoom`, in CSS pixels. */
  at: readonly { left: number; top: number }[];
  zoom: number;
  /** The width the pages are centred in: the scroller's, inside its padding. */
  room: number;
}

/** A point on a page, in points. */
export interface PagePoint {
  page: number;
  x: number;
  y: number;
}

/** A point on a page and the place in the scroller's view where it stays while the zoom changes. */
export interface Pivot {
  p: PagePoint;
  q: { x: number; y: number };
}

/**
 * Where page `i`'s top left corner sits at zoom `z`. Only the pages scale, not the padding or the gaps between
 * them, so a page's top moves by what the pages above it grow; across, a page narrower than the room is centred.
 */
export function pageCorner(l: PageLayout, i: number, z: number): { left: number; top: number } {
  let above = 0;
  for (let j = 0; j < i; j++) above += l.pages[j].height;
  const centred = (at: number) => Math.max(0, (l.room - l.pages[i].width * at) / 2);
  return { left: l.at[i].left + centred(z) - centred(l.zoom), top: l.at[i].top + (z - l.zoom) * above };
}

/** The page point at a place in the scroller's content, at the layout's zoom: on the last page that starts above it. */
export function pointAt(l: PageLayout, left: number, top: number): PagePoint {
  let page = 0;
  while (page < l.at.length - 1 && l.at[page + 1].top <= top) page++;
  return { page, x: (left - l.at[page].left) / l.zoom, y: (top - l.at[page].top) / l.zoom };
}

/** The scroll at zoom `z` that shows the pivot's page point at its place in the view. */
export function scrollAbout(l: PageLayout, { p, q }: Pivot, z: number): { left: number; top: number } {
  const c = pageCorner(l, p.page, z);
  return { left: c.left + p.x * z - q.x, top: c.top + p.y * z - q.y };
}

/**
 * The page point that shows at the same place in two views, and that place: zooming about it carries the one
 * view into the other. Null when the two views have the same zoom.
 */
export function sharedPoint(l: PageLayout, from: View, to: View): Pivot | null {
  const dz = from.zoom - to.zoom;
  if (Math.abs(dz) < 1e-6) return null;
  // Down, the padding and the gaps cancel out: it is one distance into the pages, put on the page it falls on.
  const down = (from.top - to.top) / dz;
  let page = 0;
  let above = 0;
  while (page < l.pages.length - 1 && above + l.pages[page].height <= down) above += l.pages[page++].height;
  const c0 = pageCorner(l, page, from.zoom);
  const c1 = pageCorner(l, page, to.zoom);
  const p = { page, x: (from.left - to.left + c1.left - c0.left) / dz, y: down - above };
  return { p, q: { x: c0.left + p.x * from.zoom - from.left, y: c0.top + p.y * from.zoom - from.top } };
}

/**
 * The view part way (`k`, 0 to 1) through a glide from one view to another, as the guide closes and the page
 * goes back to the person's own zoom: the zoom changes by equal ratios with the pages turning about `pivot` (by
 * default the point the two views share), and the scroll makes up whatever that leaves between it and either
 * end evenly along the way, so the glide starts and ends exactly on the two views. With the zoom unchanged the
 * scroll simply moves across.
 */
export function viewBetween(l: PageLayout, from: View, to: View, k: number, pivot: Pivot | null = sharedPoint(l, from, to)): View {
  const zoom = k >= 1 ? to.zoom : k <= 0 ? from.zoom : from.zoom * Math.pow(to.zoom / from.zoom, k);
  if (!pivot) return { zoom, left: from.left + (to.left - from.left) * k, top: from.top + (to.top - from.top) * k };
  const at = scrollAbout(l, pivot, zoom);
  const start = scrollAbout(l, pivot, from.zoom);
  const end = scrollAbout(l, pivot, to.zoom);
  return {
    zoom,
    left: at.left + (from.left - start.left) * (1 - k) + (to.left - end.left) * k,
    top: at.top + (from.top - start.top) * (1 - k) + (to.top - end.top) * k,
  };
}

export interface ReleaseInput {
  /** The pages as laid out now, at the zoom of `from`. */
  layout: PageLayout;
  /** The view as the guide starts to close. */
  from: View;
  /** The view from before the guide opened. */
  before: View;
  /** The blank the guide is on, its page and its box in points; null when there is none. */
  blank: { page: number; rect: Rect } | null;
  /** Where the person sees the page now (the stage above the sheet), in the scroller's view, from its top left corner. */
  seen: Box;
  /** The scroller's visible size. */
  view: { width: number; height: number };
  /** The furthest the scroller will scroll at the zoom of `before`, once the room kept below the last page has gone. */
  max: { left: number; top: number };
  /** The person has gone from step to step, or typed an answer, since the guide opened. */
  moved: boolean;
}

/**
 * Where the page goes as the guide closes, and the point it turns about on the way there (for viewBetween).
 * Back to the view from before the guide opened when the person did nothing in the guide, or when the blank
 * the guide is on shows whole there, as it does after a step or two near where they were. Otherwise the zoom
 * goes back to the person's and the page stays where it is: the blank keeps its place on the screen while the
 * page zooms about it (with the blank scrolled out of sight, the point at the same place in sight does), so
 * the person keeps their place in the document instead of landing back where they started.
 */
export function releaseView({ layout, from, before, blank, seen, view, max, moved }: ReleaseInput): { to: View; pivot: Pivot | null } {
  const z = before.zoom;
  if (!moved) return { to: before, pivot: sharedPoint(layout, from, before) };
  if (blank) {
    const c = pageCorner(layout, blank.page, z);
    const left = c.left + blank.rect.x * z;
    const top = c.top + blank.rect.y * z;
    const whole = left >= before.left && top >= before.top && left + blank.rect.w * z <= before.left + view.width && top + blank.rect.h * z <= before.top + view.height;
    if (whole) return { to: before, pivot: sharedPoint(layout, from, before) };
  }
  let q = { x: (seen.left + seen.right) / 2, y: (seen.top + seen.bottom) / 2 };
  if (blank) {
    const c = pageCorner(layout, blank.page, from.zoom);
    q = { x: c.left + (blank.rect.x + blank.rect.w / 2) * from.zoom - from.left, y: c.top + (blank.rect.y + blank.rect.h / 2) * from.zoom - from.top };
  }
  q = { x: clamp(q.x, seen.left, seen.right), y: clamp(q.y, seen.top, seen.bottom) };
  const pivot = { p: pointAt(layout, from.left + q.x, from.top + q.y), q };
  const at = scrollAbout(layout, pivot, z);
  return { to: { zoom: z, left: clamp(at.left, 0, max.left), top: clamp(at.top, 0, max.top) }, pivot };
}
