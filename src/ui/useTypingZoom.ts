/**
 * Typing on a touch screen at a size that can be read. iOS's own zoom into a focused field is off
 * (index.html), because it left the page zoomed; answers are typed at the PDF's size, about 5 pixels on
 * an iPhone at fit width. When a text box starts taking typing on a touch screen and its text would show
 * under 16 pixels, the page zooms in until it shows at about 16 (src/ui/readable.ts), and scrolls so the
 * box, its toolbar and the printed label just above or left of it sit clear of the controls and the
 * keyboard. When typing ends and no other box takes over, the zoom and scroll go back to where they
 * were, so filling blank after blank (Next, or a tap on the next blank) stays zoomed in.
 *
 * The box is a text item being edited (`editingId`) or one of the PDF's own text fields. Desktop and
 * mouse use are left alone. Call it after the workspace's zoom-anchoring layout effect, so its scroll
 * wins over the anchor's. It stands aside (`off`) while Step by step is open: the guide sets a zoom to
 * read at and brings each blank into view itself (src/ui/useGuideStage.ts), and two hands on the zoom
 * would fight.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { isNative } from '../native/bridge';
import { revealScroll, typingRoom, typingZoom, TYPING_PX, type Box } from './readable';

/** Typing ended, and no other box took over within this long (a tap on the next blank): the view goes back. */
const RESTORE_MS = 350;
/** The PDF's own fields that take typed text. */
const FIELD = 'input.widget[type="text"], textarea.widget';

export function coarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

interface Options {
  scroller: RefObject<HTMLDivElement | null>;
  /** The text item being typed into, if any, and its size in points. */
  editingId: string | null;
  fontSizeOf: (id: string) => number | undefined;
  zoom: number;
  fit: number;
  factor: MutableRefObject<number>;
  setFactor: (factor: number) => void;
  /** The scroll the workspace keeps its zoom anchor from; updated with every scroll made here. */
  lastScroll: MutableRefObject<{ top: number; left: number }>;
  /** True while something else owns the zoom (Step by step): typing neither zooms nor puts a view back. */
  off?: boolean;
}

export function useTypingZoom({ scroller, editingId, fontSizeOf, zoom, fit, factor, setFactor, lastScroll, off = false }: Options): void {
  const offNow = useRef(off);
  offNow.current = off;
  const now = useRef({ zoom, fit });
  now.current = { zoom, fit };
  /** The view before typing began, put back once it ends. Null outside a run of typing. */
  const before = useRef<{ factor: number; left: number; top: number } | null>(null);
  /** The box taking typing now. */
  const target = useRef<(() => HTMLElement | null) | null>(null);
  const revealAfterZoom = useRef(false);
  const scrollAfterZoom = useRef<{ left: number; top: number } | null>(null);
  const timer = useRef(0);
  /** Tallest visible height seen at the current width: the visible area shorter than this has the keyboard up. */
  const tallest = useRef({ width: 0, height: 0 });
  /** The visible area (the visual viewport) in client coordinates, noting the tallest it has been. */
  const viewNow = useCallback((): Box => {
    const vv = window.visualViewport;
    const view: Box = vv
      ? { left: vv.offsetLeft, top: vv.offsetTop, right: vv.offsetLeft + vv.width, bottom: vv.offsetTop + vv.height }
      : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const width = Math.round(view.right - view.left);
    if (tallest.current.width !== width) tallest.current = { width, height: 0 };
    tallest.current.height = Math.max(tallest.current.height, view.bottom - view.top);
    return view;
  }, []);

  const scrollTo = useCallback(
    (to: { left: number; top: number }) => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTo(to);
      lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
    },
    [scroller, lastScroll],
  );

  /** Scrolls the box being typed into clear of the controls and the keyboard, with room for its toolbar and printed label. */
  const reveal = useCallback(() => {
    const el = scroller.current;
    const box = target.current?.();
    if (!el || !box) return;
    const view = viewNow();
    const style = getComputedStyle(el);
    const area = el.getBoundingClientRect();
    const room = typingRoom({
      area,
      padTop: parseFloat(style.paddingTop) || 0,
      padBottom: parseFloat(style.paddingBottom) || 0,
      view,
      tallest: tallest.current.height,
      native: isNative(),
    });
    const r = box.getBoundingClientRect();
    // The box with the printed label just above it, and its toolbar (Next, Done) whole.
    const want: Box = { left: r.left, top: r.top - TYPING_PX * 1.5, right: r.right + 8, bottom: r.bottom + 8 };
    const bar = box.closest('.item')?.querySelector('.item-bar')?.getBoundingClientRect();
    if (bar) {
      want.left = Math.min(want.left, bar.left - 4);
      want.top = Math.min(want.top, bar.top - 4);
      want.right = Math.max(want.right, bar.right + 4);
      want.bottom = Math.max(want.bottom, bar.bottom + 4);
    }
    // A label left of the blank: as much room for it as is left over, up to a quarter of the width.
    const width = room.right - room.left;
    want.left = Math.min(want.left, r.left - Math.max(0, Math.min(96, width / 4, width - (want.right - want.left))));
    const next = revealScroll(want, room, { left: el.scrollLeft, top: el.scrollTop }, { left: el.scrollWidth - el.clientWidth, top: el.scrollHeight - el.clientHeight });
    if (Math.abs(next.left - el.scrollLeft) >= 1 || Math.abs(next.top - el.scrollTop) >= 1) scrollTo(next);
  }, [scroller, scrollTo, viewNow]);

  /** A box starts taking typing: zoom in if its text is too small to read, then bring it into view. */
  const begin = useCallback(
    (box: () => HTMLElement | null, fontSize: number) => {
      const el = scroller.current;
      if (!el || offNow.current || !coarsePointer()) return;
      window.clearTimeout(timer.current);
      before.current ??= { factor: factor.current, left: el.scrollLeft, top: el.scrollTop };
      target.current = box;
      const { zoom: z, fit: f } = now.current;
      const next = typingZoom(fontSize, z);
      if (next && f > 0) {
        revealAfterZoom.current = true;
        setFactor(next / f);
      } else reveal();
    },
    [scroller, factor, setFactor, reveal],
  );

  /** Typing ended. Unless another box takes over (or focus moves on to the next blank with Tab), put the view back. */
  const end = useCallback(() => {
    target.current = null;
    if (!before.current) return;
    window.clearTimeout(timer.current);
    const settle = () => {
      if (target.current || !before.current) return;
      // A blank reached with Tab on a keyboard: still going through the form, so wait until focus leaves the blanks.
      // (A blank a finger pressed can hold focus too, but is not :focus-visible.)
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches('.slot:focus-visible') && scroller.current?.contains(active)) {
        timer.current = window.setTimeout(settle, RESTORE_MS);
        return;
      }
      const was = before.current;
      before.current = null;
      if (Math.abs(factor.current - was.factor) > 1e-6) {
        scrollAfterZoom.current = { left: was.left, top: was.top };
        setFactor(was.factor);
      } else scrollTo(was);
    };
    timer.current = window.setTimeout(settle, RESTORE_MS);
  }, [scroller, factor, setFactor, scrollTo]);

  // A text item on the page starts or stops taking typing. Its font size is read when editing begins;
  // A− / A+ while typing change the text, not the zoom.
  useLayoutEffect(() => {
    if (!editingId) {
      if (target.current && !document.activeElement?.matches(FIELD)) end();
      return;
    }
    const size = fontSizeOf(editingId);
    if (size === undefined) return;
    const id = CSS.escape(editingId);
    begin(() => scroller.current?.querySelector<HTMLElement>(`[data-item="${id}"] .item-input`) ?? null, size);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  // After a zoom made here has laid out: restore the scroll it came from, or bring the box into view.
  useLayoutEffect(() => {
    const back = scrollAfterZoom.current;
    scrollAfterZoom.current = null;
    if (back) scrollTo(back);
    if (revealAfterZoom.current) {
      revealAfterZoom.current = false;
      reveal();
    }
  }, [zoom, scrollTo, reveal]);

  // The PDF's own text fields: focus starts typing, focus leaving ends it.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onIn = (e: FocusEvent) => {
      const field = e.target;
      if (!(field instanceof HTMLElement) || !field.matches(FIELD)) return;
      const size = parseFloat(getComputedStyle(field).fontSize) / now.current.zoom;
      begin(() => (field.isConnected ? field : null), size);
    };
    const onOut = (e: FocusEvent) => {
      const field = e.target;
      if (!(field instanceof HTMLElement) || !field.matches(FIELD)) return;
      const to = e.relatedTarget;
      if (to instanceof HTMLElement && (to.matches(FIELD) || to.matches('.item-input'))) return;
      end();
    };
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', onOut);
    return () => {
      el.removeEventListener('focusin', onIn);
      el.removeEventListener('focusout', onOut);
    };
  }, [scroller, begin, end]);

  // The keyboard coming up shrinks the visible area (on iOS the web view keeps its size and only the visual
  // viewport shrinks, and may pan): keep the box clear of it.
  useEffect(() => {
    const vv = window.visualViewport;
    let frame = 0;
    viewNow();
    const onChange = () => {
      viewNow();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (target.current) reveal();
      });
    };
    vv?.addEventListener('resize', onChange);
    vv?.addEventListener('scroll', onChange);
    window.addEventListener('resize', onChange);
    return () => {
      cancelAnimationFrame(frame);
      vv?.removeEventListener('resize', onChange);
      vv?.removeEventListener('scroll', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, [reveal, viewNow]);

  // Standing aside drops any run of typing without putting its view back: the guide saves the view
  // as it opens and puts that back as it closes.
  useLayoutEffect(() => {
    if (!off) return;
    window.clearTimeout(timer.current);
    target.current = null;
    before.current = null;
    revealAfterZoom.current = false;
    scrollAfterZoom.current = null;
  }, [off]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
}
