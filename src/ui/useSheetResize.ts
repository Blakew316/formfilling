/**
 * Step by step's sheet (src/ui/Guide.tsx) changes height between some steps (a question that takes three lines,
 * the too-long note, the finish) and when the keyboard comes or goes. Without this its top edge would jump. Here
 * the edge glides to its new place and each part of the sheet starts from where it was drawn, so what sits at the
 * bottom (Back, Skip, Next) stays under the thumb while the rest moves with the edge; a part that is new fades in.
 *
 * The same glide serves the phone's sheet and the card of wider screens, and nothing in it is laid out again
 * frame by frame: the sheet takes its new size at once, its look is drawn by a layer that slides or scales from
 * the bottom edge (::before, src/styles/guide.css), and its parts move by `translate`, all on the compositor and
 * on one clock. Any change of the layout, a step or the note, the keyboard, a window or phone that changes
 * height, starts the next glide from what is drawn at that moment, worked out from the running glide's own
 * timing. A new width (the phone turned, the card switched for the sheet) relays every line and is taken as it
 * is, as is a shorter card that still scrolls (glideBox says why). The arithmetic is in src/ui/sheetGlide.ts.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { cornerKeyframes, drawnAt, glideBox, isStill, layoutChange, lookKeyframes, planGlide, type Drawn, type GlidePlan, type PartBox, type SheetLayout } from './sheetGlide';

type Layout = SheetLayout<Element>;

/** A glide under way: its plan, the sheet's height it ends at, and its animations, all started together. */
interface Glide {
  plan: GlidePlan<Element>;
  rest: number;
  /** The look's and the parts' moves: one duration and easing, started in one task, so they share one clock. */
  moves: Animation[];
  fades: Map<Element, Animation>;
}

const MOTION: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const FADE: KeyframeAnimationOptions = { duration: 200, easing: 'ease-out' };
/** Wider screens show a card instead of a sheet docked to the bottom (src/styles/guide.css). */
const CARD = '(min-width: 601px) and (min-height: 500px)';
/**
 * is-gliding: the look is drawn by ::before. Then, by how the box shows its parts (glideBox): is-growing clips
 * what rides below the bottom edge, is-shrinking shows what rides above it, is-covering lays the sheet's colour
 * over what rides below it.
 */
const BOX: Record<NonNullable<ReturnType<typeof glideBox>>, string[]> = {
  clip: ['is-growing'],
  show: ['is-shrinking'],
  cover: ['is-shrinking', 'is-covering'],
  scroll: [],
};
const CLASSES = ['is-gliding', 'is-growing', 'is-shrinking', 'is-covering'];

/**
 * The sheet as laid out: its size, and where each part shown sits, unrounded. While a glide runs, its offsets are
 * kept out of the reading by an important inline `translate`, which outranks an animation.
 */
function measure(el: HTMLElement, gliding: boolean): Layout {
  const cs = getComputedStyle(el);
  const h = parseFloat(cs.height) || el.offsetHeight;
  // A part not shown (display: none) has no offset parent and nothing to move.
  const shown = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetParent !== null);
  if (gliding) for (const part of shown) part.style.setProperty('translate', 'none', 'important');
  const box = el.getBoundingClientRect();
  // The card is scaled a little while it comes in or goes.
  const scale = box.height / h || 1;
  const parts = new Map<Element, PartBox>();
  for (const part of shown) {
    const r = part.getBoundingClientRect();
    const top = (r.top - box.top) / scale + el.scrollTop;
    // WebKit reads a part whose transform animates on the compositor as drawn, whatever the important translate
    // says; then the layout's own offset, whole pixels, is the nearer reading.
    const laid = part.offsetParent === el ? part.offsetTop + el.clientTop : top;
    parts.set(part, { top: Math.abs(top - laid) > 1 ? laid : top, size: parseFloat(getComputedStyle(part).height) || r.height / scale });
  }
  if (gliding) for (const part of shown) part.style.removeProperty('translate');
  return { h, w: parseFloat(cs.width) || el.offsetWidth, card: matchMedia(CARD).matches, scroll: el.scrollTop, parts };
}

/** An animation's eased progress: 0 before it has started, 1 once it is over. */
function progress(a: Animation | undefined): number {
  if (!a) return 1;
  const p = a.effect?.getComputedTiming().progress;
  return p ?? (a.playState === 'running' || a.playState === 'paused' ? 0 : 1);
}

/** What a glide has drawn at this moment, from its own timing (WebKit reports a composited translate ahead of the frame drawn). */
const drawnNow = (g: Glide): Drawn<Element> => drawnAt(g.plan, g.rest, progress(g.moves[0]), (k) => progress(g.fades.get(k)));

/** A part that brings its own way in (the step's slide), which is not faded over. */
const entering = (part: Element): boolean => part.getAnimations().some((a) => a instanceof CSSAnimation);

/**
 * Starts a glide: the look's edge, shown by the box as `box` says, the parts' offsets and fades. `takeover`: it
 * takes over from a glide under way, from what that one drew in this frame.
 */
function start(el: HTMLElement, plan: GlidePlan<Element>, now: Layout, box: keyof typeof BOX, takeover: boolean): Glide {
  const moves: Animation[] = [];
  if (plan.edge) {
    el.classList.add('is-gliding', ...BOX[box]);
    moves.push(el.animate(lookKeyframes(plan.edge, now.card), { ...MOTION, pseudoElement: '::before' }));
    // The corners on the main thread, apart from the scale, which then stays on the compositor.
    const radius = parseFloat(getComputedStyle(el).borderBottomLeftRadius);
    if (now.card && radius > 0) moves.push(el.animate(cornerKeyframes(plan.edge, radius), { ...MOTION, pseudoElement: '::before' }));
  }
  for (const [part, shift] of plan.shifts) moves.push(part.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], MOTION));
  const fades = new Map<Element, Animation>();
  for (const [part, opacity] of plan.fades) fades.set(part, part.animate([{ opacity }, { opacity: 1 }], FADE));
  // A glide that takes over is timed from this frame, the one whose drawing it starts from. Left to start in the
  // next frame, as a glide from rest does, it would hold the edge for that frame, and would read as not yet begun
  // (drawnNow) for as long as the compositor takes to start it.
  const clock = takeover ? document.timeline.currentTime : null;
  if (clock !== null) for (const a of [...moves, ...fades.values()]) a.startTime = clock;
  return { plan, rest: now.h, moves, fades };
}

/** `active`: the sheet is up and still; otherwise each layout is taken as it is. */
export function useSheetResize(sheet: RefObject<HTMLElement | null>, active: boolean): void {
  const live = useRef(active);
  const run = useRef<() => void>(() => undefined);

  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    let last: Layout | null = null;
    let glide: Glide | null = null;

    const stop = () => {
      if (!glide) return;
      for (const a of [...glide.moves, ...glide.fades.values()]) a.cancel();
      el.classList.remove(...CLASSES);
      glide = null;
    };
    /** Lets the sheet draw itself again once every animation of the glide is over, unless another took its place. */
    const follow = (g: Glide) =>
      void Promise.all([...g.moves, ...g.fades.values()].map((a) => a.finished)).then(
        () => {
          if (glide !== g) return;
          glide = null;
          el.classList.remove(...CLASSES);
        },
        () => undefined,
      );

    /** Takes the sheet's layout as it is now and glides to it from what is drawn, if anything moved. */
    const update = () => {
      const was = last;
      const now = measure(el, !!glide);
      last = now;
      if (!live.current || el.classList.contains('is-dragging') || matchMedia('(prefers-reduced-motion: reduce)').matches) return stop();
      const change = layoutChange(was, now);
      // Nothing moved (a key typed, a state settling): a glide under way runs on.
      if (change === 'same') return;
      const drawn = glide ? drawnNow(glide) : null;
      stop();
      if (change === 'take' || !was) return;
      const plan = planGlide(was, now, drawn, entering);
      if (isStill(plan)) return;
      // Parts alone move inside the box as it is, scrolled or not.
      const box = plan.edge
        ? glideBox(plan.edge, { fits: el.scrollHeight <= el.clientHeight + 1, card: now.card, scroll: now.scroll, scrollbar: el.offsetWidth - el.clientWidth })
        : 'scroll';
      if (!box) return;
      const g = start(el, plan, now, box, !!drawn);
      glide = g;
      follow(g);
    };

    run.current = update;
    // A size that changes without a render: the keyboard (it changes the sheet's padding), the window, the phone turned.
    const observer = new ResizeObserver(update);
    observer.observe(el, { box: 'border-box' });
    const scrolled = () => {
      if (last) last.scroll = el.scrollTop;
    };
    el.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', scrolled);
      stop();
      run.current = () => undefined;
    };
  }, [sheet]);

  // Every render: a new step, the note, the finish.
  useLayoutEffect(() => {
    live.current = active;
    run.current();
  });
}
