/**
 * Sizes that can be read on a phone. A blank's caption shrinks with the page, so at fit width on an
 * iPhone it came out at 4 to 5 pixels on every blank; and an answer typed at the PDF's own size showed
 * at about 5 pixels while typing. Pure, so the rules are tested without a browser; useTypingZoom
 * (src/ui/useTypingZoom.ts) applies the typing ones to the page.
 */

/** Smallest caption that can be read, in CSS pixels. A blank whose caption would be smaller shows none: its tint and line still mark it, and its button keeps the label for screen readers. */
export const CAPTION_MIN_PX = 9;
/** Largest caption, in CSS pixels. */
export const CAPTION_MAX_PX = 10;
/** On a phone, the one caption size: what a phone's small labels are raised to (touch.css), and no caption is bigger. */
export const PHONE_CAPTION_PX = 13;
/** A caption takes this share of its blank's height… */
const CAPTION_SHARE = 0.7;
/** …up to this many points, so a tall blank's caption is no larger than a one-line blank's (any blank 10.6 points or taller gets this size). */
const CAPTION_PT = 7.4;

/**
 * The caption's size on screen for a blank `height` points tall at `zoom` (CSS pixels per point), or null when it
 * would be too small to read. On a `phone` the smallest and largest size are both PHONE_CAPTION_PX: a caption shows
 * at that size once its share of the blank reaches it (about 176% zoom for a one-line blank), and not before.
 */
export function captionPx(height: number, zoom: number, phone = false): number | null {
  const [min, max] = phone ? [PHONE_CAPTION_PX, PHONE_CAPTION_PX] : [CAPTION_MIN_PX, CAPTION_MAX_PX];
  const px = Math.min(max, zoom * Math.min(height * CAPTION_SHARE, CAPTION_PT));
  return px >= min ? px : null;
}

/** Size typed text shows at on a touch screen, in CSS pixels: what iOS itself zooms a text field to. */
export const TYPING_PX = 16;
/** Most the page zooms in for typing, in CSS pixels per point (a 6.4-point answer still reaches 16 pixels). */
export const MAX_TYPING_ZOOM = 2.5;

/**
 * The zoom at which text `fontSize` points tall shows at TYPING_PX, capped at `cap`; null when it already
 * shows that large (within half a pixel), and never a zoom out.
 */
export function typingZoom(fontSize: number, zoom: number, cap = MAX_TYPING_ZOOM): number | null {
  if (!(fontSize > 0) || fontSize * zoom >= TYPING_PX - 0.5) return null;
  const target = Math.min(TYPING_PX / fontSize, cap);
  return target > zoom + 0.001 ? target : null;
}

/** A box in client coordinates (CSS pixels from the top left of the layout viewport). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TypingView {
  /** The pages area (the scroller). */
  area: Box;
  /** Its padding, which clears the controls floating over it: the page navigator, and in the app its top controls and tool capsule. */
  padTop: number;
  padBottom: number;
  /** What is visible: the visual viewport, which shrinks (and on iOS may pan) when the keyboard is up. */
  view: Box;
  /** The tallest the visual viewport has been at this width; shorter by more than KEYBOARD_MIN means the keyboard is up. */
  tallest: number;
  /** Inside the app (src/native), whose tool capsule rides up on the keyboard. */
  native: boolean;
}

const GAP = 8;
/** A visual viewport this much shorter than its tallest has the keyboard up. */
const KEYBOARD_MIN = 120;
/** Room kept for a keyboard still on its way up: an iPhone's is 336 points with the bar above it. */
const KEYBOARD_GUESS = 380;
/** In the app, its tool capsule (72 points of clearance, DocumentScreen.swift) sits on the keyboard. */
const CAPSULE = 80;
/** Least room left for the box when controls and keyboard would cover everything, as on a phone on its side. */
const MIN_ROOM = 64;

/**
 * Where a box being typed into can sit without being covered: inside the pages area and the visible
 * area, below the controls at the top, above those at the bottom and above the keyboard. While the
 * keyboard is still coming up (the visible area has not shrunk yet), room is kept for it, so the box
 * does not move twice.
 */
export function typingRoom({ area, padTop, padBottom, view, tallest, native }: TypingView): Box {
  const height = view.bottom - view.top;
  const keyboardTop = height < tallest - KEYBOARD_MIN ? view.bottom : view.bottom - Math.min(KEYBOARD_GUESS, height * 0.45);
  const bottom = Math.min(area.bottom - padBottom + 2 * GAP, keyboardTop - (native ? CAPSULE : GAP));
  let top = Math.max(area.top, view.top) + Math.max(GAP, padTop - GAP);
  if (bottom - top < MIN_ROOM) top = Math.max(view.top, bottom - MIN_ROOM);
  return { left: Math.max(area.left, view.left) + GAP, top, right: Math.min(area.right, view.right) - GAP, bottom };
}

/**
 * Scroll offsets that bring `want` into `room`, moving as little as possible; when it is bigger than the
 * room, its top left shows (where typing starts). Kept within 0 and `max`.
 */
export function revealScroll(want: Box, room: Box, scroll: { left: number; top: number }, max: { left: number; top: number }): { left: number; top: number } {
  const shift = (lo: number, hi: number, from: number, to: number) => {
    if (hi - lo > to - from) return lo - from;
    if (lo < from) return lo - from;
    if (hi > to) return hi - to;
    return 0;
  };
  const clamp = (v: number, m: number) => Math.min(Math.max(0, m), Math.max(0, v));
  return {
    left: clamp(scroll.left + shift(want.left, want.right, room.left, room.right), max.left),
    top: clamp(scroll.top + shift(want.top, want.bottom, room.top, room.bottom), max.top),
  };
}
