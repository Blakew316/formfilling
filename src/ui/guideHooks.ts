/**
 * The pieces of Step by step (src/ui/Guide.tsx) that deal with the screen and the phone rather than the
 * steps: riding above the keyboard, reading the printed words round a blank, waiting for the page to be
 * drawn, the app's haptics, and the drag down that closes the sheet.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Field } from '../engine/types';
import { isNative, post } from '../native/bridge';
import { useWorkspace } from './context';
import { pageLines, printedName, questionFor, type PrintedName, type TextLine } from './guideQuestion';

/**
 * The sheet sits in what is visible: above a phone's keyboard, which only shrinks the visual viewport. The
 * dock is sized to the visible height and lifted by the keyboard's height (eased, so the sheet rides up
 * with the keyboard instead of jumping once it is up).
 */
export function useVisibleArea(root: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const vv = window.visualViewport;
    let width = 0;
    let tallest = 0;
    const apply = () => {
      const layout = document.documentElement.clientHeight || window.innerHeight;
      const height = vv ? vv.height : window.innerHeight;
      const bottom = vv ? vv.offsetTop + vv.height : height;
      const w = Math.round(vv ? vv.width : window.innerWidth);
      if (w !== width) {
        width = w;
        tallest = 0;
      }
      tallest = Math.max(tallest, height);
      el.style.setProperty('--guide-vh', `${Math.round(height)}px`);
      el.style.setProperty('--guide-kb', `${Math.max(0, Math.round(layout - bottom))}px`);
      // The same test the typing zoom uses (src/ui/readable.ts): much shorter than it has been means the keyboard is up.
      el.classList.toggle('is-keyboard', height < tallest - 120);
    };
    apply();
    vv?.addEventListener('resize', apply);
    vv?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    return () => {
      vv?.removeEventListener('resize', apply);
      vv?.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
    };
  }, [root]);
}

/** What a blank's printed words say (src/ui/guideQuestion.ts): a checkbox's question, the name of a blank nothing else names. */
export interface Printed {
  question: string;
  name: PrintedName | null;
}

const NOTHING: Printed = { question: '', name: null };

/** A blank detection found no name for, which would be titled "Blank". */
const unnamed = (f: Field) => f.kind === 'unknown' && !f.label.trim() && !f.caption?.trim();

/** The printed words round the blank of the step shown, read from each page's words once. */
export function usePrinted(field: Field | null): Printed {
  const { doc } = useWorkspace();
  const pages = useRef(new Map<number, Promise<TextLine[]>>());
  const [found, setFound] = useState<{ id: string; printed: Printed } | null>(null);
  useEffect(() => {
    pages.current.clear();
  }, [doc.proxy]);
  useEffect(() => {
    if (!field || (field.kind !== 'check' && !unnamed(field))) return;
    let live = true;
    let lines = pages.current.get(field.page);
    if (!lines) {
      lines = pageLines(doc.proxy, field.page).catch(() => []);
      pages.current.set(field.page, lines);
    }
    void lines.then((l) => {
      if (!live) return;
      const printed = field.kind === 'check' ? { question: questionFor(field.rect, l), name: null } : { question: '', name: printedName(field, l) };
      setFound({ id: field.id, printed });
    });
    return () => {
      live = false;
    };
  }, [doc.proxy, field]);
  return field && found?.id === field.id ? found.printed : NOTHING;
}

/** Every page at least partly in view is drawn (src/ui/PageView.tsx marks one that is not yet). */
function pagesInViewDrawn(): boolean {
  const view = document.querySelector('.pages')?.getBoundingClientRect();
  if (!view) return true;
  for (const page of document.querySelectorAll<HTMLElement>('.pages .page.is-blank')) {
    const r = page.getBoundingClientRect();
    if (r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right) return false;
  }
  return true;
}

/** Frames this close together mean the main thread is free: 120 Hz is 8 ms, 60 Hz 17, Low Power Mode's 30 Hz 33. */
const CALM_FRAME_MS = 40;
/** Calm frames in a row before something may start moving. */
const CALM_FRAMES = 3;

/**
 * Resolves once the pages in view are drawn and a few frames in a row come on time, or after `wait` ms
 * regardless. pdf.js paints on the main thread; a rise started while it still paints would stutter.
 */
export function pageDrawn(wait: number): Promise<void> {
  const until = performance.now() + wait;
  return new Promise((done) => {
    let last = 0;
    let calm = 0;
    const look = (t: number) => {
      // The first frame has nothing to be measured against.
      calm = last && t - last <= CALM_FRAME_MS && pagesInViewDrawn() ? calm + 1 : 0;
      last = t;
      if (calm >= CALM_FRAMES || t > until) done();
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

/** A light tap from the phone as each step is answered, and a firmer one at the end (the app's own haptics). */
export function haptic(style: 'select' | 'success'): void {
  if (isNative()) post('haptic', { style });
}

/** How far the sheet is dragged down before letting go closes it, in CSS pixels. */
const DRAG_CLOSE = 90;

/**
 * A drag down on the sheet's top edge pulls it down; let go far enough, or flick it, and it closes. Returns
 * the edge's pointer handlers. The sheet follows the finger through --guide-drag, without a render.
 */
export function useDragToClose(sheet: RefObject<HTMLElement | null>, close: () => void) {
  const drag = useRef<{ id: number; y: number; t: number; dy: number } | null>(null);
  const end = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const fast = d.dy / Math.max(1, performance.now() - d.t) > 0.6;
    sheet.current?.classList.remove('is-dragging');
    sheet.current?.style.setProperty('--guide-drag', '0px');
    if (d.dy > DRAG_CLOSE || (fast && d.dy > 24)) close();
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if ((e.target as Element).closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      drag.current = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
      sheet.current?.classList.add('is-dragging');
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      d.dy = Math.max(0, e.clientY - d.y);
      sheet.current?.style.setProperty('--guide-drag', `${d.dy}px`);
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}
