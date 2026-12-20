/**
 * Step by step's sheet (src/ui/Guide.tsx) changes height between some steps: a question that takes three
 * lines, the too-long note, the finish. Without this its top edge would jump. Here the edge glides to its
 * new place and each part of the sheet starts from where it was, so what sits at the bottom (Back, Skip,
 * Next) stays under the thumb while the rest moves with the edge. A part that is new fades in as it rides.
 * A change that comes mid-glide starts from where things are drawn at that moment, so nothing jumps.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The sheet's height and where each part sits from its top edge (the sheet is their offset parent). */
interface Measure {
  h: number;
  tops: Map<Element, number>;
  /** Each part's height, which a card's parts keep while its height eases. */
  sizes: Map<HTMLElement, number>;
}

/** A glide under way: the sheet's own animation, its parts', and for a card the heights it eases between. */
interface Glide {
  own: Animation;
  parts: Animation[];
  card: [number, number] | null;
  /** A card's parts, held at their final heights while it eases (flex-basis set inline). */
  held: HTMLElement[];
}

const MOTION: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const FADE: KeyframeAnimationOptions = { duration: 200, easing: 'ease-out' };
/** Wider screens show a card in the middle instead of a sheet docked to the bottom (src/styles/guide.css). */
const CARD = '(min-width: 601px) and (min-height: 500px)';

function measure(el: HTMLElement): Measure {
  const tops = new Map<Element, number>();
  const sizes = new Map<HTMLElement, number>();
  for (const child of el.children) {
    const part = child as HTMLElement;
    // A part not shown (display: none) has no offset parent and nothing to move.
    if (!part.offsetParent) continue;
    tops.set(part, part.offsetTop);
    // Used heights, unrounded: a part held at a rounded height would settle by a fraction of a pixel when let go.
    sizes.set(part, parseFloat(getComputedStyle(part).height) || part.offsetHeight);
  }
  return { h: parseFloat(getComputedStyle(el).height) || el.offsetHeight, tops, sizes };
}

/** How far a running glide has an element drawn below its place, in pixels: its `translate`, which only glides set. */
function drift(el: Element): number {
  const t = getComputedStyle(el).translate;
  if (!t || t === 'none') return 0;
  return parseFloat(t.split(' ')[1] ?? '0') || 0;
}

const heights = ([from, to]: [number, number]): Keyframe[] => [{ height: `${from}px` }, { height: `${to}px` }];

/** Lets a card's parts take their own sizes again and the sheet its own overflow. */
function release(el: HTMLElement, g: Glide): void {
  el.classList.remove('is-resizing', 'is-gliding');
  for (const part of g.held) part.style.flexBasis = '';
}

/** Holds a card's parts at their final heights while its height eases, which is-resizing keeps from shrinking. */
function hold(el: HTMLElement, g: Glide, sizes: Map<HTMLElement, number>): void {
  el.classList.add('is-resizing');
  g.held = [...sizes.keys()];
  for (const [part, h] of sizes) part.style.flexBasis = `${h}px`;
}

/** `active`: the sheet is up and still; otherwise sizes are only noted. */
export function useSheetResize(sheet: RefObject<HTMLElement | null>, active: boolean): void {
  const last = useRef<Measure | null>(null);
  const glide = useRef<Glide | null>(null);

  // A size that changes without a render (the keyboard, turning the phone) is taken as it is, unanimated. The
  // border box is watched: the keyboard changes only the sheet's bottom padding.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    // During a glide the card resizes every frame; the glide's end is noted when it ends.
    const observer = new ResizeObserver(() => !glide.current && (last.current = measure(el)));
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  }, [sheet]);

  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    /** Notes the glide's end, unless another took its place. */
    const follow = (g: Glide) =>
      void g.own.finished.then(
        () => {
          if (glide.current !== g) return;
          glide.current = null;
          release(el, g);
          last.current = measure(el);
        },
        () => undefined,
      );
    const g = glide.current;
    // Where a glide under way has things drawn right now: the sheet's and each part's offset, a part's fade,
    // and a card's height. Read before anything is cancelled; a new glide starts from there.
    const offsets = new Map<Element, number>();
    const faded = new Map<Element, number>();
    let lift = 0;
    let drawnHeight = 0;
    if (g) {
      for (const a of g.parts) {
        const part = (a.effect as KeyframeEffect | null)?.target;
        if (!part || offsets.has(part)) continue;
        offsets.set(part, drift(part));
        const opacity = parseFloat(getComputedStyle(part).opacity);
        if (opacity < 0.99) faded.set(part, opacity);
      }
      if (g.card) {
        // A card's height animation would show in the measure. An important inline height outranks it, so the
        // card is measured as laid out while the animation runs on untouched, in step with its parts.
        drawnHeight = parseFloat(getComputedStyle(el).height);
        release(el, g);
        el.style.setProperty('height', 'auto', 'important');
      } else lift = drift(el);
    }
    const was = last.current;
    const now = measure(el);
    if (g?.card) el.style.removeProperty('height');
    last.current = now;
    const d = was ? now.h - was.h : 0;
    // Any other render (a key typed, a state settling) leaves a glide under way alone.
    if (Math.abs(d) < 1) {
      if (g?.card) hold(el, g, now.sizes);
      return;
    }
    if (g) {
      g.own.cancel();
      for (const a of g.parts) a.cancel();
      release(el, g);
      glide.current = null;
    }
    if (!was || !active || el.classList.contains('is-dragging') || el.scrollHeight > el.clientHeight + 1) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const card: [number, number] | null = matchMedia(CARD).matches ? [g?.card ? drawnHeight : was.h, now.h] : null;
    // Docked to the bottom, the sheet starts where its top edge is drawn (a fill below covers a lift, guide.css).
    const from = d + lift;
    const moves: [Element, number][] = [];
    const fades: [Element, number][] = [];
    for (const [part, top] of now.tops) {
      const before = was.tops.get(part);
      if (before === undefined) fades.push([part, 0]);
      else {
        const offset = before - top + (offsets.get(part) ?? 0);
        if (Math.abs(offset) >= 0.5) moves.push([part, offset]);
        const opacity = faded.get(part);
        if (opacity !== undefined) fades.push([part, opacity]);
      }
    }
    // Already drawn where the new layout puts everything (two changes that cancel out before a frame was shown).
    if (!card && Math.abs(from) < 0.5 && !moves.length && !fades.length) return;
    if (card && Math.abs(card[0] - card[1]) < 0.5 && !moves.length && !fades.length) return;

    const next: Glide = { own: undefined as unknown as Animation, parts: [], card, held: [] };
    if (card) {
      // A centred card: its height eases, so both edges glide; its parts keep their final sizes meanwhile.
      hold(el, next, now.sizes);
      next.own = el.animate(heights(card), MOTION);
    } else {
      // Its parts may ride past its bottom edge as it moves: it shows them rather than clipping (guide.css).
      el.classList.add('is-gliding');
      next.own = el.animate([{ translate: `0 ${from}px` }, { translate: '0 0' }], MOTION);
    }
    for (const [part, offset] of moves) next.parts.push(part.animate([{ translate: `0 ${offset}px` }, { translate: '0 0' }], MOTION));
    for (const [part, opacity] of fades) next.parts.push(part.animate([{ opacity }, { opacity: 1 }], FADE));
    glide.current = next;
    follow(next);
  });
}
