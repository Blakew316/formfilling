/**
 * Step by step's sheet (src/ui/Guide.tsx) changes height between some steps: a question that takes three
 * lines, the too-long note, the finish. Without this its top edge would jump. Here the edge glides to its
 * new place and each part of the sheet starts from where it was, so what sits at the bottom (Back, Skip,
 * Next) stays under the thumb while the rest moves with the edge. A part that is new fades in as it rides.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The sheet's height and where each part sits from its top edge (the sheet is their offset parent). */
interface Measure {
  h: number;
  tops: Map<Element, number>;
}

/** A glide under way: the sheet's own animation, its parts', and for a card the heights it eases between. */
interface Glide {
  own: Animation;
  parts: Animation[];
  card: [number, number] | null;
}

const MOTION: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const FADE: KeyframeAnimationOptions = { duration: 200, easing: 'ease-out' };
/** Wider screens show a card in the middle instead of a sheet docked to the bottom (src/styles/guide.css). */
const CARD = '(min-width: 601px) and (min-height: 500px)';

function measure(el: HTMLElement): Measure {
  const tops = new Map<Element, number>();
  for (const child of el.children) {
    const part = child as HTMLElement;
    // A part not shown (display: none) has no offset parent and nothing to move.
    if (part.offsetParent) tops.set(part, part.offsetTop);
  }
  return { h: el.offsetHeight, tops };
}

const heights = ([from, to]: [number, number]): Keyframe[] => [{ height: `${from}px` }, { height: `${to}px` }];

/** `active`: the sheet is up and still; otherwise sizes are only noted. */
export function useSheetResize(sheet: RefObject<HTMLElement | null>, active: boolean): void {
  const last = useRef<Measure | null>(null);
  const glide = useRef<Glide | null>(null);

  // A size that changes without a render (the keyboard, turning the phone) is taken as it is, unanimated.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el) return;
    // During a glide the card resizes every frame; the glide's end is noted when it ends.
    const observer = new ResizeObserver(() => !glide.current && (last.current = measure(el)));
    observer.observe(el);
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
          el.classList.remove('is-resizing');
          last.current = measure(el);
        },
        () => undefined,
      );
    const g = glide.current;
    // A card's height animation would show in the measure: it comes off for it, and back on if nothing changed.
    let time: CSSNumberish | null = null;
    if (g?.card) {
      time = g.own.currentTime;
      g.own.cancel();
      el.classList.remove('is-resizing');
    }
    const was = last.current;
    const now = measure(el);
    last.current = now;
    const d = was ? now.h - was.h : 0;
    // Any other render (a key typed, a state settling) leaves a glide under way alone.
    if (Math.abs(d) < 1) {
      if (g?.card && time !== null) {
        el.classList.add('is-resizing');
        g.own = el.animate(heights(g.card), MOTION);
        g.own.currentTime = time;
        follow(g);
      }
      return;
    }
    if (g) {
      // A new change mid-glide starts from where the last one was going.
      g.own.cancel();
      for (const a of g.parts) a.cancel();
      el.classList.remove('is-resizing');
      glide.current = null;
    }
    if (!was || !active || el.classList.contains('is-dragging') || el.scrollHeight > el.clientHeight + 1) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const card: [number, number] | null = matchMedia(CARD).matches ? [was.h, now.h] : null;
    let own: Animation;
    if (card) {
      // A centred card: its height eases, so both edges glide; its parts keep their final sizes meanwhile.
      el.classList.add('is-resizing');
      own = el.animate(heights(card), MOTION);
    } else {
      // Docked to the bottom: the sheet starts where its top edge was (a fill below covers a lift, guide.css).
      own = el.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], MOTION);
    }
    const parts: Animation[] = [];
    for (const [part, top] of now.tops) {
      const before = was.tops.get(part);
      if (before === undefined) parts.push(part.animate([{ opacity: 0 }, { opacity: 1 }], FADE));
      else if (Math.abs(before - top) >= 1) parts.push(part.animate([{ translate: `0 ${before - top}px` }, { translate: '0 0' }], MOTION));
    }
    const next = { own, parts, card };
    glide.current = next;
    follow(next);
  });
}
