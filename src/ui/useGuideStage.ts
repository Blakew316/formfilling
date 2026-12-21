/**
 * The page under Step by step (src/ui/Guide.tsx). The document stays in view above the guide's sheet, in the
 * stage, and each step brings its blank there with the words printed for it (where, src/ui/guideStage.ts; the
 * words, read from the page once, src/ui/printedLines.ts). As the guide opens the view is noted and, on a phone,
 * the page zooms so its printed words can be read; the zoom then holds from step to step. Each step glides the
 * page to its blank with the app's motion curve (a blank pages away is reached mostly at once, gliding only the
 * last stretch), and the scroller gets room below the last page so a blank at the very bottom can come up above
 * the sheet too. The person can still scroll and pinch: a scroll stops a glide under way, a pinch makes the zoom
 * theirs, and the next step brings its blank back. Closing glides the page back to the person's zoom while the
 * sheet goes down (release, which the guide calls as it starts to go): to the view from before the guide when
 * the blank shows whole there, else turning about the blank, so the person keeps their place.
 *
 * The step shown comes from the guide's focus store (src/ui/guideFocus.ts), so a step change frames the page
 * without the workspace rendering. Call it after the workspace's zoom anchor and useTypingZoom, so its scroll
 * after a zoom wins over theirs.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Field, PageInfo } from '../engine/types';
import type { GuideFocusStore } from './guideFocus';
import { printedCaption } from './guideQuestion';
import { guideZoom, MOTION, pageCorner, rectAround, releaseView, SCROLL_MS, stagePad, stageScroll, viewBetween, type Box, type PageLayout } from './guideStage';
import { yesNoPartner } from './guideSteps';
import { linesNow, loadLines, onLines } from './printedLines';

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
  /** The open PDF, whose printed words say where each blank's caption is. */
  proxy: PDFDocumentProxy;
  zoom: number;
  fit: number;
  factor: MutableRefObject<number>;
  setFactor: (factor: number) => void;
  /** The scroll the workspace keeps its zoom anchor from; updated with every scroll made here. */
  lastScroll: MutableRefObject<{ top: number; left: number }>;
}

/** The view put back as the guide closes: the zoom factor and the scroll. */
interface Kept {
  factor: number;
  left: number;
  top: number;
}

/** The pages as laid out in the scroller now, to work out where they go at another zoom; null while one is missing. */
function measure(el: HTMLDivElement, sizes: readonly PageInfo[]): PageLayout | null {
  const area = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const sheets = new Map<number, HTMLElement>();
  el.querySelectorAll<HTMLElement>('[data-page]').forEach((s) => sheets.set(Number(s.dataset.page), s));
  const at: { left: number; top: number }[] = [];
  let zoom = 0;
  for (let i = 0; i < sizes.length; i++) {
    const r = sheets.get(i)?.getBoundingClientRect();
    if (!r) return null;
    if (!zoom && sizes[i].width > 0) zoom = r.width / sizes[i].width;
    at.push({ left: el.scrollLeft + r.left - area.left - el.clientLeft, top: el.scrollTop + r.top - area.top - el.clientTop });
  }
  if (!zoom) return null;
  return { pages: sizes, at, zoom, room: el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0) };
}

export function useGuideStage({ scroller, open, focus, stage, fields, pages, proxy, zoom, fit, factor, setFactor, lastScroll }: Options): { release: () => void } {
  const now = useRef({ open, fields, pages, proxy, zoom, fit, stage });
  now.current = { open, fields, pages, proxy, zoom, fit, stage };
  /** The view before the guide opened, put back as it closes; null while it is closed or closing. */
  const before = useRef<Kept | null>(null);
  /** The zoom the guide holds the page at; null once the person zooms it themselves. */
  const held = useRef<number | null>(null);
  /** The scroller's own bottom padding, which the room kept below the last page never goes under. */
  const basePad = useRef(0);
  const seen = useRef({ zoom, fit });
  const frameAfterZoom = useRef(false);
  const restoreAfterZoom = useRef<{ left: number; top: number } | null>(null);
  const glide = useRef(0);
  /** The last step framed: which, where the scroll was sent, and whether the words printed on its page were known then. */
  const framed = useRef<{ id: string; to: { left: number; top: number }; read: boolean } | null>(null);
  /** The glide back as the guide closes, and the view it ends on, which a guide opened again before then starts from. */
  const leaving = useRef<{ raf: number; end: Kept } | null>(null);
  /** The scroll that goes with the zoom the glide back has just set, put on once that zoom has laid out. */
  const leavingScroll = useRef<{ left: number; top: number; last: boolean } | null>(null);
  /** The person has gone from step to step, or typed an answer, since the guide opened: closing keeps their place. */
  const moved = useRef(false);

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

  /** Brings the step shown into the stage with the words printed for it: at once, or gliding there with the app's motion curve. */
  const frame = useCallback(
    (how: 'jump' | 'glide') => {
      const el = scroller.current;
      const id = focus.get().id;
      const { fields: all, pages: sizes, proxy: pdf } = now.current;
      const field = id ? all.find((f) => f.id === id) : undefined;
      const info = field && sizes[field.page];
      const box = stageBox();
      if (!el || !id || !field || !info || !box) return;
      pad(box);
      const sheet = el.querySelector<HTMLElement>(`[data-page="${field.page}"]`);
      if (!sheet) return;
      const area = el.getBoundingClientRect();
      const r = sheet.getBoundingClientRect();
      // Both boxes of a printed Yes / No question, and the words printed for the blank as the page has them.
      const partner = field.kind === 'check' ? yesNoPartner(field, all) : null;
      const lines = linesNow(pdf, field.page);
      const to = stageScroll({
        blank: partner ? rectAround(field.rect, partner.rect) : field.rect,
        caption: field.captionRect ?? (lines && printedCaption(field, lines)) ?? undefined,
        page: { left: el.scrollLeft + r.left - area.left - el.clientLeft, top: el.scrollTop + r.top - area.top - el.clientTop },
        // As the page is laid out now, which a zoom still settling may not have reached.
        zoom: r.width / info.width,
        stage: box,
        max: { left: el.scrollWidth - el.clientWidth, top: el.scrollHeight - el.clientHeight },
      });
      framed.current = { id, to, read: !!lines || !!field.captionRect };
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

  /** The end of the glide back: the room kept below the last page goes, now that no step needs it. */
  const settle = useCallback(() => {
    const el = scroller.current;
    const going = leaving.current;
    leaving.current = null;
    leavingScroll.current = null;
    if (!el || !going) return;
    el.style.paddingBottom = '';
    scrollTo(going.end);
  }, [scroller, scrollTo]);

  /**
   * The page back to the person's own zoom as the guide closes, gliding over the time the sheet takes to go
   * down: each frame sets a zoom part way there and, once that zoom has laid out, the scroll that keeps the
   * point the page turns about in place (releaseView, viewBetween). The room below the last page goes at the end,
   * the end clear of it, so nothing jumps. Started by the guide as it starts to go, or as it goes otherwise.
   */
  const release = useCallback(() => {
    const el = scroller.current;
    const was = before.current;
    if (!el || !was || leaving.current) return;
    before.current = null;
    held.current = null;
    frameAfterZoom.current = false;
    restoreAfterZoom.current = null;
    stop();
    const { fit: f, zoom: set, fields: all, pages: sizes } = now.current;
    const measured = measure(el, sizes);
    if (!measured || f <= 0) {
      // Nothing to work the glide out from: the view goes back at once.
      el.style.paddingBottom = '';
      if (Math.abs(factor.current - was.factor) > 1e-6) {
        restoreAfterZoom.current = { left: was.left, top: was.top };
        setFactor(was.factor);
      } else scrollTo(was);
      return;
    }
    // The zoom as set, which the pages show to within their layout's rounding: going back to the same zoom then
    // changes none on the way, where the rounded one would set a slightly different zoom every frame.
    const layout = Math.abs(measured.zoom - set) <= set * 1e-3 ? { ...measured, zoom: set } : measured;
    const z = was.factor * f;
    const from = { zoom: layout.zoom, left: el.scrollLeft, top: el.scrollTop };
    // How far the scroller will scroll at the person's zoom, without the room kept below the last page.
    const grown = (z - layout.zoom) * sizes.reduce((sum, p) => sum + p.height, 0);
    // Across, the widest page and the padding to its right, which keeps the pages clear of the panels beside them.
    const style = getComputedStyle(el);
    const right = sizes.reduce((edge, p, i) => Math.max(edge, pageCorner(layout, i, z).left + p.width * z), 0) + (parseFloat(style.paddingRight) || 0);
    const room = el.scrollHeight - (parseFloat(style.paddingBottom) || 0) + basePad.current + grown;
    const id = focus.get().id;
    const field = id ? all.find((x) => x.id === id) : undefined;
    const { to, pivot } = releaseView({
      layout,
      from,
      before: { zoom: z, left: was.left, top: was.top },
      blank: field ? { page: field.page, rect: field.rect } : null,
      seen: stageBox() ?? { left: 0, top: 0, right: el.clientWidth, bottom: el.clientHeight },
      view: { width: el.clientWidth, height: el.clientHeight },
      max: { left: Math.max(0, right - el.clientWidth), top: Math.max(0, room - el.clientHeight) },
      moved: moved.current,
    });
    const going = { raf: 0, end: { factor: was.factor, left: to.left, top: to.top } };
    leaving.current = going;
    const quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    const step = (t: number) => {
      if (leaving.current !== going) return;
      // The zoom set last frame has not laid out yet (its scroll goes on with it): this frame waits.
      if (leavingScroll.current) {
        going.raf = requestAnimationFrame(step);
        return;
      }
      const k = quick ? 1 : MOTION(Math.min(1, Math.max(0, (t - start) / SCROLL_MS)));
      const last = k >= 1;
      const v = last ? to : viewBetween(layout, from, to, k, pivot);
      const next = last ? was.factor : v.zoom / f;
      // A zoom within rounding of the one set may lay out as it is, and its scroll would wait for a layout that
      // never comes: the scroll goes on at once instead (the last frame still sets the person's factor exactly).
      if (Math.abs(next - factor.current) > 1e-9) {
        leavingScroll.current = { left: v.left, top: v.top, last };
        setFactor(next);
      } else {
        if (last && next !== factor.current) setFactor(next);
        scrollTo(v);
        if (last) return settle();
      }
      if (!last) going.raf = requestAnimationFrame(step);
    };
    going.raf = requestAnimationFrame(step);
  }, [scroller, focus, factor, setFactor, stageBox, stop, scrollTo, settle]);

  // Opening notes the view and takes the zoom; closing gives both back, gliding (release).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!open || !el) return;
    // Opened again while the page is still gliding back: what it was going back to is the view to put back.
    const going = leaving.current;
    if (going) cancelAnimationFrame(going.raf);
    leaving.current = null;
    leavingScroll.current = null;
    before.current = going?.end ?? { factor: factor.current, left: el.scrollLeft, top: el.scrollTop };
    framed.current = null;
    moved.current = false;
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
      const workspace = el.closest<HTMLElement>('.workspace');
      workspace?.style.removeProperty('--guide-l');
      workspace?.style.removeProperty('--guide-r');
      held.current = null;
      frameAfterZoom.current = false;
      // Gone without starting the glide back as it went (a markup tool picked, say): the page goes back from here.
      release();
      if (!leaving.current) el.style.paddingBottom = '';
    };
    // Opening and closing only; what they use is read when they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Gone with the workspace: a glide back under way stops there.
  useLayoutEffect(
    () => () => {
      if (leaving.current) cancelAnimationFrame(leaving.current.raf);
      leaving.current = null;
      leavingScroll.current = null;
    },
    [],
  );

  // After a zoom has laid out: the scroll of the glide back, the scroll from before the guide, the step framed at the guide's zoom, or the zoom left to the person.
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { zoom, fit };
    if (was.zoom === zoom && was.fit === fit) return;
    const going = leavingScroll.current;
    if (going) {
      leavingScroll.current = null;
      scrollTo(going);
      if (going.last) settle();
      return;
    }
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
  }, [zoom, fit, scrollTo, hold, frame, settle]);

  // Each new step glides the page to its blank. The guide sets its step while it commits, so this runs with the step's sheet laid out.
  useLayoutEffect(() => {
    let last = focus.get().id;
    return focus.subscribe(() => {
      const { id, preview } = focus.get();
      // The guide's first step comes before the view is noted; a step after it, or an answer typed, is the person's doing.
      if (before.current && (preview || (id !== last && last !== null))) moved.current = true;
      if (id === last) return;
      last = id;
      if (id && before.current && !frameAfterZoom.current) frame('glide');
    });
  }, [focus, frame]);

  // The words printed on the step's page read only after it was framed: framed again on its caption, unless the person has moved the page since.
  useEffect(() => {
    if (!open) return;
    return onLines(proxy, () => {
      const el = scroller.current;
      const last = framed.current;
      const id = focus.get().id;
      if (!el || !last || last.read || last.id !== id || !before.current || frameAfterZoom.current) return;
      const field = now.current.fields.find((f) => f.id === id);
      if (!field || !linesNow(proxy, field.page)) return;
      if (!glide.current && (Math.abs(el.scrollLeft - last.to.left) > 2 || Math.abs(el.scrollTop - last.to.top) > 2)) return;
      frame('glide');
    });
  }, [open, proxy, scroller, focus, frame]);

  // The first page with a blank is read as the document opens, so the guide's first step frames on its caption from the start.
  useEffect(() => {
    const first = Math.min(...now.current.fields.map((f) => f.page));
    if (Number.isFinite(first)) void loadLines(proxy, first, now.current.pages[first]?.turn);
  }, [proxy]);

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

  return { release };
}
