/**
 * Pointer input for drawing: every sample of a move, and palm rejection.
 *
 * Palm rejection: once a pen (Apple Pencil, any stylus) has touched a drawing
 * surface, fingers stop drawing on it until it is opened again: a resting palm or a stray
 * finger then scrolls instead of leaving a mark. A finger stroke already under way when the
 * first pen lands is dropped, since that is usually the palm that arrived just before it.
 *
 * Scrolling with fingers while the pen draws: where the pen also sends touch events (Safari's
 * Apple Pencil, Android), the page lets fingers pan natively and cancels the pen's touches so it
 * still draws. Elsewhere a pen could start a pan that nothing can cancel, so the page keeps
 * touch-action off and fingers scroll it by hand (scrollWithPointer).
 *
 * One guard serves one surface: an open document (all its pages) or one signature pad.
 */
import { useSyncExternalStore } from 'react';

export interface PalmGuard {
  /** A pen has touched this surface since it opened. */
  readonly penSeen: boolean;
  /** The pen sends touch events too, so its scrolling can be cancelled (see isStylusTouch). */
  readonly stylusTouches: boolean;
  /** A pen stroke is under way. */
  readonly penDown: boolean;
  /** Records a press. Returns false when it must not draw (a finger after a pen). */
  press(pointerType: string): boolean;
  /** Records that a pen's touch event was seen. */
  noteStylusTouch(): void;
  /** Registers a stroke in progress, so a pen landing can drop a palm's stroke. Returns the release. */
  track(pointerType: string, abort: () => void): () => void;
  subscribe(listener: () => void): () => void;
}

export function createPalmGuard(): PalmGuard {
  let penSeen = false;
  let stylusTouches = false;
  const listeners = new Set<() => void>();
  const live = new Set<{ type: string; abort: () => void }>();
  return {
    get penSeen() {
      return penSeen;
    },
    get stylusTouches() {
      return stylusTouches;
    },
    get penDown() {
      return [...live].some((s) => s.type === 'pen');
    },
    noteStylusTouch() {
      if (stylusTouches) return;
      stylusTouches = true;
      listeners.forEach((l) => l());
    },
    press(pointerType) {
      if (pointerType === 'pen') {
        for (const stroke of [...live]) {
          if (stroke.type === 'touch') {
            live.delete(stroke);
            stroke.abort();
          }
        }
        if (!penSeen) {
          penSeen = true;
          listeners.forEach((l) => l());
        }
        return true;
      }
      return !(penSeen && pointerType === 'touch');
    },
    track(type, abort) {
      const entry = { type, abort };
      live.add(entry);
      return () => live.delete(entry);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const guards = new WeakMap<object, PalmGuard>();

/** The guard for a surface identified by `key` (any object that lives exactly as long as the surface). */
export function palmGuardFor(key: object): PalmGuard {
  let guard = guards.get(key);
  if (!guard) {
    guard = createPalmGuard();
    guards.set(key, guard);
  }
  return guard;
}

/** Fingers pan natively: a pen has drawn and its touches can be cancelled so it keeps drawing. */
export function fingersPan(guard: PalmGuard): boolean {
  return guard.penSeen && guard.stylusTouches;
}

/** The guard for `key`, re-rendering when fingers switch from drawing to panning. */
export function usePalmGuard(key: object): { guard: PalmGuard; fingersPan: boolean } {
  const guard = palmGuardFor(key);
  const pan = useSyncExternalStore(guard.subscribe, () => fingersPan(guard), () => false);
  return { guard, fingersPan: pan };
}

/** The nearest ancestor of `from` that scrolls, or the document's scroller. */
function scrollerOf(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY + style.overflowX)) return el;
  }
  return document.scrollingElement as HTMLElement | null;
}

/**
 * Scrolls what holds `from` as the finger that pressed `start` drags, for pages where
 * touch-action has to stay off. Pauses while a pen draws, so a resting palm cannot move the page.
 */
export function scrollWithPointer(start: PointerEvent, from: HTMLElement, guard: PalmGuard): void {
  const box = scrollerOf(from);
  if (!box) return;
  const id = start.pointerId;
  let x = start.clientX;
  let y = start.clientY;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    if (!guard.penDown) box.scrollBy({ left: x - e.clientX, top: y - e.clientY, behavior: 'instant' });
    x = e.clientX;
    y = e.clientY;
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/** Every sample a move event stands for: high-rate pens and touch screens report several per frame. */
export function samplesOf(ev: PointerEvent): PointerEvent[] {
  const coalesced = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
  return coalesced.length ? coalesced : [ev];
}

/**
 * True for a touch event made with a stylus. Where the browser reports `touchType` (Safari) that
 * decides; elsewhere it is the touch that follows a pen's pointerdown.
 */
export function isStylusTouch(e: TouchEvent, lastPointerType: string | null): boolean {
  const touches = Array.from(e.changedTouches) as (Touch & { touchType?: string })[];
  if (touches.some((t) => typeof t.touchType === 'string')) return touches.some((t) => t.touchType === 'stylus');
  return lastPointerType === 'pen';
}
