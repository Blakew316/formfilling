/**
 * One page of the document: the rendered sheet, the blanks that can be filled,
 * the PDF's own form fields, and everything placed so far. While Step by step is open
 * the page shows the blank it is on (src/ui/GuideSpot.tsx), and a tap on a blank makes
 * that blank the guide's step instead of filling it or typing on the page.
 *
 * A page draws its canvas only when it comes within a screen of the visible area,
 * and frees it once it is more than two screens away, so a long contract at high
 * zoom holds a few canvases rather than one per page (iOS blanks pages past its
 * canvas memory limit).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { ownerOf } from '../engine/autofill';
import { fitCells } from '../engine/template';
import { joinChoice, splitChoice } from '../engine/choice';
import type { FormWidget, PageInfo } from '../engine/types';
import { viewportOf } from '../pdf/orient';
import { pdfjs } from '../pdf/pdfjs';
import { isMarkupTool } from '../state/editor';
import { useWorkspace } from './context';
import { useMarkupDraw } from './Draw';
import { useGuideFocus } from './guideFocus';
import { fieldAt } from './guideStage';
import { GuideSpot } from './GuideSpot';
import { yesNoPartner } from './guideSteps';
import { isTap } from './markup';
import { hitPads } from './hitPads';
import { ItemView } from './ItemView';
import { keepFocus } from './press';
import { captionPx } from './readable';
import { useNarrow } from './useNarrow';
import { boxChecked, boxValue, widgetFontSize, widgetLook } from './widgetLook';

/** Touch screens get larger targets on small blanks. Read once: a device rarely changes how it points. */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Upper bound on canvas pixels; beyond this phones run out of memory. */
const MAX_PIXELS = 9_000_000;
/** Pages within this distance of the visible area render, in heights of the scroller. */
const RENDER_MARGIN = '100% 0px';
/** Pages beyond this distance free their canvas. Wider than RENDER_MARGIN so small scrolls do not redraw. */
const KEEP_MARGIN = '200% 0px';
/** Blanks that take typed text; ticks, signatures and initials are placed by pressing the blank. */
const TYPED = /^(?!check$|signature$|initials$)/;

/** The canvas on screen and what it was drawn for. */
interface Drawn {
  canvas: HTMLCanvasElement;
  page: PDFPageProxy;
  proxy: PDFDocumentProxy;
  index: number;
  zoom: number;
  forms: boolean;
}

/** Frees a canvas: iOS counts canvas memory until collection, and a zero-size canvas gives it back now. */
function discard(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
  canvas.remove();
}

function release(drawn: MutableRefObject<Drawn | null>): void {
  const d = drawn.current;
  if (!d) return;
  drawn.current = null;
  discard(d.canvas);
  try {
    // Drops the page's decoded data too; it keeps it while another render is running.
    d.page.cleanup();
  } catch {
    // The document may already be closed, which freed everything anyway.
  }
}

/** A touch tap's click comes this long after its pointerup, at most. */
const CLICK_AFTER_TAP_MS = 500;

/**
 * Runs `action` when the press that began with `e` ends as a tap. A swipe to scroll the page on a
 * phone ends in pointercancel or travels too far, so it never places anything or opens the keyboard.
 */
function onTap(e: ReactPointerEvent, action: () => void) {
  const id = e.pointerId;
  const down = { x: e.clientX, y: e.clientY, t: performance.now() };
  const touch = e.pointerType !== 'mouse';
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (ev.type !== 'pointerup' || !isTap(down, { x: ev.clientX, y: ev.clientY, t: performance.now() }, touch)) return;
    action();
    // The tap is done. Its click still follows, at the same spot; when the action zoomed the page in for typing
    // (src/ui/useTypingZoom.ts), another blank now sits there and would take it.
    if (touch) {
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), CLICK_AFTER_TAP_MS);
    }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function Widget({ widget }: { widget: FormWidget }) {
  const { doc, state, dispatch, zoom } = useWorkspace();
  const value = state.present.formValues[widget.name] ?? widget.value;
  const set = (next: string) =>
    dispatch({
      type: 'edit',
      coalesce: `form:${widget.name}`,
      update: (c) => ({ ...c, formValues: { ...c.formValues, [widget.name]: next } }),
    });
  const look = widgetLook(widget);
  // pdf.js draws a read-only text field's own picture on the page; the box on top only names it.
  const locked = !!widget.readOnly && widget.type === 'text';
  const style: CSSProperties = {
    left: widget.rect.x * zoom,
    top: widget.rect.y * zoom,
    width: widget.rect.w * zoom,
    height: widget.rect.h * zoom,
    fontSize: widgetFontSize(widget) * zoom,
    color: locked ? 'transparent' : look.color,
    ...(!locked && { backgroundColor: look.background, border: look.borderWidth ? `${look.borderWidth * zoom}px solid ${look.borderColor}` : undefined }),
  };
  const common = { id: `widget-${widget.id}`, className: `widget widget-${widget.type}${locked ? ' is-locked' : ''}`, style, 'aria-label': widget.label || widget.name, disabled: widget.readOnly };

  if (widget.type === 'checkbox') {
    return <input type="checkbox" {...common} checked={boxChecked(widget, value, doc.widgets)} onChange={(e) => set(boxValue(widget, e.target.checked))} />;
  }
  if (widget.type === 'radio') {
    return <input type="radio" {...common} name={widget.name} checked={value === widget.exportValue} onChange={() => set(widget.exportValue ?? '')} />;
  }
  if (widget.type === 'select' && widget.multiple) {
    return (
      <select
        {...common}
        multiple
        value={splitChoice(value)}
        onChange={(e) => set(joinChoice(Array.from(e.target.selectedOptions, (o) => o.value)))}
      >
        {widget.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (widget.type === 'select') {
    return (
      <select {...common} value={value} onChange={(e) => set(e.target.value)}>
        <option value="" />
        {/* A typed-in value from an editable dropdown, which is not one of the options. */}
        {value && !widget.options?.some((o) => o.value === value) && <option value={value}>{value}</option>}
        {widget.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (widget.multiline) return <textarea {...common} value={value} maxLength={widget.maxLength} onChange={(e) => set(e.target.value)} />;
  if (widget.comb && widget.maxLength) {
    // One character per printed cell: each digit is spaced to the centre of its cell, and a pasted
    // value with separators ("123-45-6789") is fitted to the cells.
    const cell = (widget.rect.w * zoom) / widget.maxLength;
    const comb = { ...style, padding: 0, paddingLeft: `calc((${cell}px - 1ch) / 2)`, letterSpacing: `calc(${cell}px - 1ch)` };
    return <input type="text" {...common} style={comb} value={value} onChange={(e) => set(fitCells(e.target.value, widget.maxLength!))} />;
  }
  return <input type="text" {...common} value={value} maxLength={widget.maxLength} onChange={(e) => set(e.target.value)} />;
}

export function PageView({ page }: { page: PageInfo }) {
  const { doc, state, dispatch, saved, zoom, pulseId, fillField, placeAt, typeAt, typeInto, guide } = useWorkspace();
  // The blank Step by step is on (and the other box of a printed Yes / No question it asks), and its answer on
  // the page while the guide's box holds another.
  const current = useGuideFocus(guide?.focus, (f) => f.id);
  const replaced = useGuideFocus(guide?.focus, (f) => (f.replacing ? f.id : null));
  const pair = useMemo(() => {
    const f = current ? doc.fields.find((x) => x.id === current) : undefined;
    return f?.kind === 'check' ? (yesNoPartner(f, doc.fields)?.id ?? null) : null;
  }, [current, doc.fields]);
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(page.index < 2);
  const [far, setFar] = useState(false);
  /** No picture of the page yet: its blanks stay hidden until it draws, then come in with it. */
  const [blank, setBlank] = useState(true);
  const drawn = useRef<Drawn | null>(null);
  const widgets = doc.widgets.filter((w) => w.page === page.index);
  const hasWidgets = widgets.length > 0;
  const draw = useMarkupDraw(page, frame);
  // Captions follow a phone's type sizes (src/ui/readable.ts).
  const phone = useNarrow();

  useEffect(() => {
    const el = frame.current!;
    // Margins only reach past the scroller's edge when the scroller is the root.
    const root = el.closest<HTMLElement>('.pages');
    const render = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root, rootMargin: RENDER_MARGIN });
    const keep = new IntersectionObserver(([entry]) => setFar(!entry.isIntersecting), { root, rootMargin: KEEP_MARGIN });
    render.observe(el);
    keep.observe(el);
    return () => {
      render.disconnect();
      keep.disconnect();
      release(drawn);
    };
  }, []);

  useEffect(() => {
    if (!far) return;
    release(drawn);
    setBlank(true);
  }, [far]);

  useEffect(() => {
    const d = drawn.current;
    const current = !!d && d.proxy === doc.proxy && d.index === page.index;
    // After a page edit an off-screen sheet may show another page; never let it scroll into view.
    if (!near) {
      if (d && !current) {
        release(drawn);
        setBlank(true);
      }
      return;
    }
    if (current && d.zoom === zoom && d.forms === hasWidgets) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let canvas: HTMLCanvasElement | null = null;
    // Zoom changes arrive in bursts; only the last one is worth rendering. The first picture goes at once.
    const timer = setTimeout(async () => {
      const proxy = await doc.proxy.getPage(page.index + 1);
      if (cancelled) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const scale = Math.min(zoom * ratio, Math.sqrt(MAX_PIXELS / (page.width * page.height)));
      const viewport = viewportOf(proxy, scale, page.turn);
      canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      task = proxy.render({
        canvas,
        viewport,
        annotationMode: hasWidgets ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE,
      });
      try {
        await task.promise;
        if (cancelled || !sheet.current) return;
        // The old sheet stays up while the new one draws, so zooming never flashes blank.
        const old = drawn.current;
        // The first picture fades in over the white page; a redraw at a new zoom just replaces the last.
        if (!old) canvas.className = 'is-new';
        sheet.current.replaceChildren(canvas);
        if (old && old.canvas !== canvas) discard(old.canvas);
        drawn.current = { canvas, page: proxy, proxy: doc.proxy, index: page.index, zoom, forms: hasWidgets };
        canvas = null;
        setBlank(false);
      } catch {
        // A cancelled render is expected when the zoom changes mid-draw. A page that fails to draw still shows its blanks.
        if (!cancelled) setBlank(false);
      }
    }, drawn.current ? 60 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
      if (canvas) discard(canvas);
    };
  }, [near, zoom, doc.proxy, page.index, page.width, page.height, hasWidgets]);

  const items = state.present.items.filter((it) => it.page === page.index);
  const taken = new Set(state.present.items.map((it) => it.fieldId));
  const fields = doc.fields.filter((f) => f.page === page.index && !taken.has(f.id));
  const skipped = new Set(state.present.skipped);
  // On touch screens a small blank gets an invisible margin that makes it easy to hit (src/ui/hitPads.ts).
  const pads = TOUCH ? hitPads(fields.map((f) => ({ x: f.rect.x * zoom, y: f.rect.y * zoom, w: f.rect.w * zoom, h: f.rect.h * zoom })), 36) : null;

  return (
    <div
      ref={frame}
      className={`page${blank ? ' is-blank' : ''}${state.tool ? ' is-placing' : ''}${isMarkupTool(state.tool) ? ` is-drawing is-${state.tool}${draw.fingersPan ? ' is-pen-only' : ''}` : ''}`}
      style={{ width: page.width * zoom, height: page.height * zoom }}
      data-page={page.index}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget && !(e.target as HTMLElement).closest('.page-sheet')) return;
        const box = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - box.left) / zoom;
        const y = (e.clientY - box.top) / zoom;
        // Step by step is open: a tap on a blank (an answered one, under its answer, too) makes it the step shown;
        // anywhere else does nothing, and focus stays in the guide's box either way.
        if (guide) {
          e.preventDefault();
          onTap(e, () => {
            const field = fieldAt(doc.fields, page.index, x, y, 8 / zoom);
            if (field) guide.go(field.id);
          });
        }
        // Markup tools draw by dragging; the others place with a tap, so scrolling past never places anything.
        else if (state.tool) {
          if (draw.begin(e)) return;
          // As with typing below: focus must stay in the new text box rather than move to the page.
          e.preventDefault();
          onTap(e, () => placeAt(page.index, x, y));
        } else if (state.selectedId) onTap(e, () => dispatch({ type: 'select', id: null }));
        // Anywhere else on the page: start typing there, like writing on paper.
        else {
          // Keep focus from moving to the page, which would blur and drop the new empty text box.
          e.preventDefault();
          onTap(e, () => typeAt(page.index, x, y));
        }
      }}
    >
      <div ref={sheet} className="page-sheet" />
      {!state.tool &&
        fields.map((field, i) => {
          const owner = ownerOf(field, doc.blocks, saved.profile);
          const label = field.label || 'Fill';
          // A blank with a printed template ("(   )   -", "/   /") shows its caption in the template's widest space,
          // clear of the printed marks, and no wider than that space unless nothing closes it on the right.
          const space = field.slots?.reduce((a, s) => (s.w > a.w ? s : a));
          // Too small to read at this zoom (a phone at fit width): no caption, only the tinted blank and its line.
          const caption = field.kind !== 'check' && !field.filled ? captionPx(field.rect.h, zoom, phone) : null;
          return (
            <button
              key={field.id}
              id={`slot-${field.id}`}
              className={`slot slot-${owner}${field.kind === 'check' ? ' slot-check' : ''}${pulseId === field.id ? ' is-pulsing' : ''}${skipped.has(field.id) ? ' is-skipped' : ''}${field.filled ? ' is-filled' : ''}${current === field.id || pair === field.id ? ' is-current' : ''}`}
              style={{
                left: field.rect.x * zoom,
                top: field.rect.y * zoom,
                width: field.rect.w * zoom,
                height: field.rect.h * zoom,
                fontSize: caption ?? undefined,
                ...(space && { paddingLeft: Math.max(4, (space.x - field.rect.x) * zoom) }),
                ...(pads && { '--hit-t': `${pads[i].t}px`, '--hit-r': `${pads[i].r}px`, '--hit-b': `${pads[i].b}px`, '--hit-l': `${pads[i].l}px` }),
              }}
              title={field.filled ? 'Already filled' : owner === 'other' ? 'Other party' : field.label || 'Fill'}
              // The name for screen readers, also when the caption is too small to draw.
              aria-label={field.filled ? `${label}, already filled` : label}
              // With the guide open a press on a blank leaves focus in the guide's box, so a phone keeps its keyboard up.
              {...(guide ? keepFocus : {})}
              onClick={() => (guide ? guide.go(field.id) : fillField(field))}
              onKeyDown={(e) => {
                // A blank reached with Tab takes typing straight away, as a form field does; Space and Enter still press it.
                if (guide || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing || !TYPED.test(field.kind)) return;
                e.preventDefault();
                typeInto(field, e.key);
              }}
            >
              {caption !== null && <span style={space && !space.open ? { maxWidth: space.w * zoom, overflow: 'hidden' } : undefined}>{label}</span>}
            </button>
          );
        })}
      {widgets.map((w) => (
        <Widget key={w.id} widget={w} />
      ))}
      {items.map((it) => (
        <ItemView key={it.id} item={it} page={page} hidden={!!replaced && it.fieldId === replaced} />
      ))}
      {guide && <GuideSpot page={page.index} />}
      {draw.preview}
    </div>
  );
}
