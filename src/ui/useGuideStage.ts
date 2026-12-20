/**
 * The page under Step by step (src/ui/Guide.tsx). The document stays in view above the guide's sheet, in the
 * stage, and each step brings its blank there (where, src/ui/guideStage.ts). As the guide opens the view is
 * noted and, on a phone, the page zooms so its printed words can be read; the zoom then holds from step to
 * step. Each step glides the page to its blank with the app's motion curve (a blank pages away is reached
 * mostly at once, gliding only the last stretch), and the scroller gets room below the last page so a blank
 * at the very bottom can come up above the sheet too. The person can still scroll and pinch: a scroll stops
 * a glide under way, a pinch makes the zoom theirs, and the next step brings its blank back. Closing puts the
 * zoom and the scroll back as they were.
 *
 * The step shown comes from the guide's focus store (src/ui/guideFocus.ts), so a step change frames the page
 * without the workspace rendering. Call it after the workspace's zoom anchor and useTypingZoom, so its scroll
 * after a zoom wins over theirs.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { Field, PageInfo } from '../engine/types';
import type { GuideFocusStore } from './guideFocus';
import { guideZoom, MOTION, SCROLL_MS, stagePad, stageScroll, type Box } from './guideStage';

/** Wider screens show the guide as a card docked to the bottom instead of a sheet (src/styles/guide.css). */
const CARD = '(min-width: 601px) and (min-height: 500px)';
/** A change in the visible height at least this big is the keyboard coming or going, which moves the stage; smaller is a browser bar. */
const STAGE_CHANGE = 100;
/** A resize settles for this long before the page follows it, in milliseconds. */
const RESIZE_MS = 120;
/** A step further away than this many view heights is reached mostly at once… */
const FAR = 1.5;
/** …and glides only over this share of the stage's height. */
const LAST_STRETCH = 0.5;

interface Options {
  scroller: RefObject<HTMLDivElement | null>;
  /** The guide is up (or on its way up or down). */
  open: boolean;
  focus: GuideFocusStore;
  /** The guide's stage, its top and bottom in client coordinates (GuideHandle.stage); null when the guide is not there. */
  stage: () => { top: number; bottom: number } | null;
  fields: readonly Field[];
  pages: readonly PageInfo[];
  zoom: number;
  fit: number;
  factor: MutableRefObject<number>;
  setFactor: (factor: number) => void;
  /** The scroll the workspace keeps its zoom anchor from; updated with every scroll made here. */
  lastScroll: MutableRefObject<{ top: number; left: number }>;
}

export function useGuideStage({ scroller, open, focus, stage, fields, pages, zoom, fit, factor, setFactor, lastScroll }: Options): void {
  const now = useRef({ open, fields, pages, zoom, fit, stage });
  now.current = { open, fields, pages, zoom, fit, stage };
  /** The view before the guide opened, put back as it closes; null while it is closed. */
  const before = useRef<{ factor: number; left: number; top: number } | null>(null);
  /** The zoom the guide holds the page at; null once the person zooms it themselves. */
  const held = useRef<number | null>(null);
  /** The scroller's own bottom padding, which the room kept below the last page never goes under. */
  const basePad = useRef(0);
  const seen = useRef({ zoom, fit });
  const frameAfterZoom = useRef(false);
  const restoreAfterZoom = useRef<{ left: number; top: number } | null>(null);
  const glide = useRef(0);

  const scrollTo = useCallback(
    (to: { left: number; top: number }) => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTo(to.left, to.top);
      lastScroll.current = { top: el.scrollTop, left: el.scrollLeft };
    },
    [scroller, lastScroll],
  );
  const stop = useCallback(() => {
    cancelAnimationFrame(glide.current);
    glide.current = 0;
  }, []);

  /** The stage in the scroller's view: below the status bar, above the sheet, clear of the panels beside the pages. */
  const stageBox = useCallback((): Box | null => {
    const el = scroller.current;
    const s = now.current.stage();
    if (!el || !s) return null;
    const area = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const left = parseFloat(style.paddingLeft) || 0;
    const right = Math.max(left + 1, el.clientWidth - (parseFloat(style.paddingRight) || 0));
    const top = Math.max(0, s.top - area.top);
    return { left, right, top, bottom: Math.max(top + 1, s.bottom - area.top) };
  }, [scroller]);

  /** Room below the last page for the stage as it is now. */
  const pad = useCallback(
    (box: Box) => {
      const el = scroller.current;
      if (!el) return;
      const px = `${Math.max(basePad.current, stagePad(el.clientHeight, box))}px`;
      if (el.style.paddingBottom !== px) el.style.paddingBottom = px;
    },
    [scroller],
  );

  /** Where a card sits across (guide.css): over the pages, clear of the panels that float beside them on a wide screen. */
  const place = useCallback(() => {
    const el = scroller.current;
    const workspace = el?.closest<HTMLElement>('.workspace');
    if (!el || !workspace) return;
    const area = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    workspace.style.setProperty('--guide-l', `${Math.max(16, Math.round(area.left + (parseFloat(style.paddingLeft) || 0)))}px`);
    workspace.style.setProperty('--guide-r', `${Math.max(16, Math.round(window.innerWidth - area.right + (parseFloat(style.paddingRight) || 0)))}px`);
  }, [scroller]);

  /** Brings the step shown into the stage: at once, or gliding there with the app's motion curve. */
  const frame = useCallback(
    (how: 'jump' | 'glide') => {
      const el = scroller.current;
      const id = focus.get().id;
      const field = id ? now.current.fields.find((f) => f.id === id) : undefined;
      const info = field && now.current.pages[field.page];
      const box = stageBox();
      if (!el || !field || !info || !box) return;
      pad(box);
      const sheet = el.querySelector<HTMLElement>(`[data-page="${field.page}"]`);
      if (!sheet) return;
      const area = el.getBoundingClientRect();
      const r = sheet.getBoundingClientRect();
      const to = stageScroll({
        blank: field.rect,
        caption: field.captionRect,
        page: { left: el.scrollLeft + r.left - area.left - el.clientLeft, top: el.scrollTop + r.top - area.top - el.clientTop },
        // As the page is laid out now, which a zoom still settling may not have reached.
        zoom: r.width / info.width,
        stage: box,
        max: { left: el.scrollWidth - el.clientWidth, top: el.scrollHeight - el.clientHeight },
      });
      stop();
      const from = { left: el.scrollLeft, top: el.scrollTop };
      if (Math.abs(to.left - from.left) < 1 && Math.abs(to.top - from.top) < 1) return;
      if (how === 'jump' || matchMedia('(prefers-reduced-motion: reduce)').matches) return scrollTo(to);
      // A blank pages away: most of the way at once, and only the last stretch glides, in from the side it came
      // from. Gliding past page after page would draw each of them on the way, and stall.
      const far = el.clientHeight * FAR;
      if (Math.abs(to.top - from.top) > far) {
        scrollTo({ left: from.left, top: to.top - Math.sign(to.top - from.top) * (box.bottom - box.top) * LAST_STRETCH });
        from.top = el.scrollTop;
      }
      const start = performance.now();
      const step = (t: number) => {
        const k = MOTION(Math.min(1, Math.max(0, (t - start) / SCROLL_MS)));
        scrollTo({ left: from.left + (to.left - from.left) * k, top: from.top + (to.top - from.top) * k });
        glide.current = k < 1 ? requestAnimationFrame(step) : 0;
      };
      glide.current = requestAnimationFrame(step);
    },
    [scroller, focus, stageBox, pad, stop, scrollTo],
  );

  /** Zooms the page to where the guide holds it, then frames the step; framed at once when the zoom stays. */
  const hold = useCallback(() => {
    const { zoom: z, fit: f, fields: all } = now.current;
    const next = guideZoom({ sizes: all.map((x) => x.fontSize), zoom: z, fit: f, card: matchMedia(CARD).matches });
    held.current = next ?? z;
    if (next !== null && f > 0) {
      frameAfterZoom.current = true;
      setFactor(next / f);
    } else frame('jump');
  }, [frame, setFactor]);

  // Opening notes the view and takes the zoom; closing gives both back.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!open || !el) return;
    before.current = { factor: factor.current, left: el.scrollLeft, top: el.scrollTop };
    el.style.paddingBottom = '';
    basePad.current = parseFloat(getComputedStyle(el).paddingBottom) || 0;
    place();
    hold();
    // A finger or a wheel on the page takes over from a glide under way.
    el.addEventListener('touchstart', stop, { passive: true });
    el.addEventListener('wheel', stop, { passive: true });
    el.addEventListener('mousedown', stop);
    return () => {
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('mousedown', stop);
      stop();
      el.style.paddingBottom = '';
      const workspace = el.closest<HTMLElement>('.workspace');
      workspace?.style.removeProperty('--guide-l');
      workspace?.style.removeProperty('--guide-r');
      held.current = null;
      frameAfterZoom.current = false;
      const was = before.current;
      before.current = null;
      if (!was) return;
      if (Math.abs(factor.current - was.factor) > 1e-6) {
        restoreAfterZoom.current = { left: was.left, top: was.top };
        setFactor(was.factor);
      } else scrollTo(was);
    };
    // Opening and closing only; what they use is read when they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // After a zoom has laid out: the scroll from before the guide, the step framed at the guide's zoom, or the zoom left to the person.
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { zoom, fit };
    if (was.zoom === zoom && was.fit === fit) return;
    const back = restoreAfterZoom.current;
    if (back) {
      restoreAfterZoom.current = null;
      scrollTo(back);
      return;
    }
    if (!now.current.open || held.current === null) return;
    // The room for the pages changed (measured at last as the document opened, or the phone turned): the guide's zoom is worked out again.
    if (was.fit !== fit) return hold();
    if (Math.abs(zoom - held.current) > 0.005) {
      // Pinched, or the zoom buttons: the zoom is the person's until the guide closes.
      held.current = null;
      frameAfterZoom.current = false;
      return;
    }
    if (frameAfterZoom.current) {
      frameAfterZoom.current = false;
      frame('jump');
    }
  }, [zoom, fit, scrollTo, hold, frame]);

  // Each new step glides the page to its blank. The guide sets its step while it commits, so this runs with the step's sheet laid out.
  useLayoutEffect(() => {
    let last = focus.get().id;
    return focus.subscribe(() => {
      const id = focus.get().id;
      if (id === last) return;
      last = id;
      if (id && before.current && !frameAfterZoom.current) frame('glide');
    });
  }, [focus, frame]);

  // The keyboard coming or going, or the phone turning, moves the stage: the blank follows it.
  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    const size = () => ({ w: vv?.width ?? window.innerWidth, h: vv?.height ?? window.innerHeight });
    let was = size();
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const is = size();
        place();
        if (Math.abs(is.h - was.h) < STAGE_CHANGE && Math.abs(is.w - was.w) < 1) return;
        was = is;
        if (before.current && !frameAfterZoom.current) frame('glide');
      }, RESIZE_MS);
    };
    vv?.addEventListener('resize', onResize);
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      vv?.removeEventListener('resize', onResize);
      window.removeEventListener('resize', onResize);
    };
  }, [open, frame, place]);
}
