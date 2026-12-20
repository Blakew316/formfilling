/**
 * The arithmetic of Step by step's sheet glide (src/ui/useSheetResize.ts), apart from the page so it can be
 * tested: whether a new layout of the sheet glides, and where the glide starts from.
 *
 * The sheet is docked at its bottom (the phone's sheet at the screen's bottom edge, the card at the dock's), so
 * when its height changes only its top edge moves: positions here are taken from the sheet's bottom edge. A
 * glide starts from what is drawn at that moment, which during a glide is where that glide has the edge and
 * each part (worked out from its own timing, so every part starts from the same moment). Parts that sit at
 * the bottom (Back, Skip, Next) keep their place; parts above ride with the edge; a new part fades in, riding
 * with the edge, or where it will stay when it comes in at the bottom (Back, Skip and Next after the finish).
 */

/** A part of the sheet as laid out: its top from the sheet's top edge (unscrolled) and its used height, in CSS pixels. */
export interface PartBox {
  top: number;
  size: number;
}

/** The sheet as laid out. */
export interface SheetLayout<K> {
  /** Its height. */
  h: number;
  /** Its width. A new width (the phone turned, the window resized) relays every line: taken as it is. */
  w: number;
  /** Laid out as the card of wider screens rather than the phone's sheet. */
  card: boolean;
  /** How far its content is scrolled (it scrolls when taller than the room it has). */
  scroll: number;
  parts: Map<K, PartBox>;
}

/** What a running glide has drawn at this moment. */
export interface Drawn<K> {
  /** The height the sheet's look is drawn at: its top edge, from its bottom edge. */
  edge: number;
  /** Each moving part's offset from its place. */
  shifts: Map<K, number>;
  /** Each part still fading in: its opacity. */
  fades: Map<K, number>;
}

/** A glide: the look's height from and to (null when the edge stays), each part's offset at the start, each fade's opacity at the start. */
export interface GlidePlan<K> {
  edge: [number, number] | null;
  shifts: Map<K, number>;
  fades: Map<K, number>;
}

/** Less than this, in CSS pixels, has not moved. */
export const STILL = 0.5;

/** A part this small was not there to be seen (an empty title): when it grows it comes in as a new part. */
const EMPTY = 1;

/**
 * How a new layout is taken: `same`, nothing moved (a key typed, a state settling: a glide under way runs on);
 * `take`, as it is (the first layout, a new width, or the other layout of the sheet); `glide`.
 */
export function layoutChange<K>(was: SheetLayout<K> | null, now: SheetLayout<K>): 'same' | 'take' | 'glide' {
  if (!was || was.card !== now.card || Math.abs(was.w - now.w) >= STILL) return 'take';
  if (Math.abs(was.h - now.h) >= STILL) return 'glide';
  for (const [k, box] of now.parts) {
    const prev = was.parts.get(k);
    if (!prev || Math.abs(prev.top - box.top) >= STILL || Math.abs(prev.size - box.size) >= STILL) return 'glide';
  }
  for (const k of was.parts.keys()) if (!now.parts.has(k)) return 'glide';
  return 'same';
}

/** A part not there to be seen before: missing, or empty then (an empty title). */
const isNew = (prev: PartBox | undefined, box: PartBox): boolean => !prev || (prev.size < EMPTY && box.size >= EMPTY);

/**
 * The new parts at the bottom of `now` (every part below them new as well) that fit under the drawn edge for the
 * whole glide, whose lowest point is `low`: they appear where they will stay. Coming back from the finish, Back,
 * Skip and Next show up at once under the thumb that pressed Back there.
 */
function settledAtBottom<K>(was: SheetLayout<K>, now: SheetLayout<K>, low: number): Set<K> {
  const settled = new Set<K>();
  const keys = [...now.parts.keys()];
  for (let i = keys.length - 1; i >= 0; i--) {
    const box = now.parts.get(keys[i])!;
    if (!isNew(was.parts.get(keys[i]), box) || now.h - (box.top - now.scroll) > low + STILL) break;
    settled.add(keys[i]);
  }
  return settled;
}

/**
 * The glide from what is drawn (`drawn`, or `was` as it rests) to the layout `now`. `entering(k)`: the part
 * brings its own way in (a CSS animation), so it is not faded here.
 */
export function planGlide<K>(was: SheetLayout<K>, now: SheetLayout<K>, drawn: Drawn<K> | null, entering: (k: K) => boolean): GlidePlan<K> {
  const from = drawn ? drawn.edge : was.h;
  const edge: [number, number] | null = Math.abs(now.h - from) >= STILL ? [from, now.h] : null;
  // A part riding with the edge is drawn this far from its new place when the glide starts.
  const ride = now.h - from;
  const settled = settledAtBottom(was, now, Math.min(from, now.h));
  const shifts = new Map<K, number>();
  const fades = new Map<K, number>();
  for (const [k, box] of now.parts) {
    const prev = was.parts.get(k);
    let shift: number;
    if (!prev || isNew(prev, box)) {
      shift = settled.has(k) ? 0 : ride;
      if (!entering(k)) fades.set(k, 0);
    } else {
      // From the sheet's bottom edge: where the part was drawn, less where it now sits. A part whose height
      // changed keeps its bottom (the sheet grows upward, and a title's lines sit at the bottom of its box).
      const resized = Math.abs(prev.size - box.size) >= STILL;
      const before = prev.top - was.scroll + (resized ? prev.size : 0) - was.h;
      const after = box.top - now.scroll + (resized ? box.size : 0) - now.h;
      shift = before - after + (drawn?.shifts.get(k) ?? 0);
      const fading = drawn?.fades.get(k);
      if (fading !== undefined) fades.set(k, fading);
    }
    if (Math.abs(shift) >= STILL) shifts.set(k, shift);
  }
  return { edge, shifts, fades };
}

/** A plan that draws nothing other than the layout (everything already where it goes). */
export const isStill = <K>(g: GlidePlan<K>): boolean => !g.edge && !g.shifts.size && !g.fades.size;

/**
 * How the sheet's box shows its parts while its look glides from height `from` to `to` (src/styles/guide.css):
 * `clip`, a taller sheet hides what still rides below its bottom edge; `show`, a shorter one shows what still
 * rides above its new edge; `cover`, a shorter phone sheet that still scrolls (the keyboard up on a small phone)
 * shows that too and lays its own colour, which runs on below it anyway, over what rides below its bottom edge;
 * `scroll`, a taller sheet that still scrolls stays as laid out, its scrollbar with it. Null: the glide cannot be
 * drawn and the layout is taken as it is: the content is scrolled (the look is drawn from the box's top), or a
 * shorter card still scrolls (below it the page shows, which nothing can be laid over) or a scrollbar takes room
 * (it would go while the box shows what rides outside it, and every line would wrap again).
 */
export function glideBox(
  [from, to]: [number, number],
  box: { fits: boolean; card: boolean; scroll: number; scrollbar: number },
): 'clip' | 'show' | 'cover' | 'scroll' | null {
  if (box.scroll > STILL) return null;
  if (to >= from) return box.fits ? 'clip' : 'scroll';
  if (box.fits) return 'show';
  return box.card || box.scrollbar > 2 ? null : 'cover';
}

/**
 * What glide `g` has drawn at eased progress `p` (0 at its start, 1 at its end); `fade(k)` is the eased
 * progress of part k's fade, `rest` the sheet's height when the glide leaves its edge alone.
 */
export function drawnAt<K>(g: GlidePlan<K>, rest: number, p: number, fade: (k: K) => number): Drawn<K> {
  const shifts = new Map<K, number>();
  for (const [k, s] of g.shifts) shifts.set(k, s * (1 - p));
  const fades = new Map<K, number>();
  for (const [k, o] of g.fades) {
    const q = fade(k);
    if (q < 1) fades.set(k, o + (1 - o) * q);
  }
  return { edge: g.edge ? g.edge[0] + (g.edge[1] - g.edge[0]) * p : rest, shifts, fades };
}

/**
 * The keyframes for the sheet's look as its top edge goes from height `from` to `to`, drawn on a layer the
 * size of the new layout. The phone's sheet slides (its bottom runs on below the screen, filled in its own
 * colour); the card keeps its bottom edge, so it scales from there instead (transform-origin at the bottom).
 */
export function lookKeyframes([from, to]: [number, number], card: boolean): Keyframe[] {
  return card ? [{ scale: `1 ${from / to}` }, { scale: '1 1' }] : [{ translate: `0 ${to - from}px` }, { translate: '0 0' }];
}

/**
 * The card's corners while its look scales (lookKeyframes): as much rounder across as the scale squeezes them,
 * so they are drawn as at rest, `radius` round, all the way. Keyframes on the same eased progress as the scale.
 */
export function cornerKeyframes([from, to]: [number, number], radius: number, steps = 4): Keyframe[] {
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const scale = (from + ((to - from) * i) / steps) / to;
    frames.push({ offset: i / steps, borderRadius: `${radius}px / ${+(radius / scale).toFixed(3)}px` });
  }
  return frames;
}
