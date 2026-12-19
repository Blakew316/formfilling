/**
 * Drawing with the markup tools. Strike, highlight and whiteout are dragged out on the
 * page (a plain click makes a default-sized one) and end up selected, ready to adjust.
 * The pen stays on until Done or Escape; strokes that start next to the previous drawing
 * join it, so a word or a set of initials moves and deletes as one.
 *
 * Every pointer sample counts (coalesced events), so fast strokes stay smooth. A stylus
 * records its pressure per point and the stroke swells and thins with it; mouse and finger
 * strokes keep one width. Once a pen has touched the document, fingers scroll instead of
 * drawing (src/ui/palm.ts) until it is opened again.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Item, PageInfo, PenItem } from '../engine/types';
import { isMarkupTool, newId } from '../state/editor';
import { useWorkspace } from './context';
import { inkHex } from './inkColor';
import { ItemFace, itemFrame } from './ItemView';
import { addStroke, boxFromDrag, continuesPen, lineFromDrag, PEN_WIDTH, penFromStrokes, strokeFromSamples } from './markup';
import { fingersPan, isStylusTouch, samplesOf, scrollWithPointer, usePalmGuard } from './palm';

export function useMarkupDraw(page: PageInfo, sheet: RefObject<HTMLElement | null>) {
  const { state, dispatch, zoom, saved } = useWorkspace();
  const [preview, setPreview] = useState<Item | null>(null);
  const live = useRef({ state, saved, zoom });
  live.current = { state, saved, zoom };
  /** The drawing the pen is currently adding to on this page. */
  const lastPen = useRef<string | null>(null);
  // One guard for the open document: the reducer's dispatch lives exactly as long as it.
  const { guard, fingersPan: pan } = usePalmGuard(dispatch);
  const drawing = isMarkupTool(state.tool);

  useEffect(() => {
    if (state.tool !== 'pen') lastPen.current = null;
  }, [state.tool]);

  // A stylus touch is cancelled so the pen draws even where fingers pan natively (is-pen-only in
  // CSS); seeing one is what allows fingers to pan. Safari only lets a touchstart stop a scroll.
  useEffect(() => {
    const el = sheet.current;
    if (!el || !drawing) return;
    /** The pointer that just went down, for the touchstart that follows it (used once). */
    let last: string | null = null;
    const onDown = (e: PointerEvent) => {
      last = e.pointerType;
    };
    const onTouch = (e: TouchEvent) => {
      const stylus = isStylusTouch(e, last);
      last = null;
      if (!stylus) return;
      guard.noteStylusTouch();
      if (e.cancelable) e.preventDefault();
    };
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('touchstart', onTouch, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('touchstart', onTouch);
    };
  }, [sheet, drawing, guard]);

  /** Starts a drag for the active markup tool. Returns false when no markup tool is on. */
  const begin = (e: ReactPointerEvent<HTMLElement>): boolean => {
    const tool = live.current.state.tool;
    if (!isMarkupTool(tool) || e.button > 0) return false;
    // A finger after a pen is a palm or a scroll: it neither draws nor places anything. It pans
    // natively where it can (fingersPan), and by hand elsewhere.
    if (!guard.press(e.pointerType)) {
      if (!fingersPan(guard)) scrollWithPointer(e.nativeEvent, e.currentTarget, guard);
      return true;
    }
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const z = live.current.zoom;
    const at = (ev: { clientX: number; clientY: number }): [number, number] => [
      Math.min(Math.max(0, (ev.clientX - box.left) / z), page.width),
      Math.min(Math.max(0, (ev.clientY - box.top) / z), page.height),
    ];
    const [x0, y0] = at(e);
    const trail = [x0, y0];
    // Pressure only from a stylus: a mouse reports a fixed 0.5 and fingers report nothing useful.
    const pressured = tool === 'pen' && e.pointerType === 'pen';
    const press = pressured ? [e.pressure] : [];
    let end: [number, number] = [x0, y0];
    const color = inkHex(live.current.saved.inkColor);
    const stroke = () => strokeFromSamples(trail, pressured ? press : undefined);
    const build = (id: string): Item => {
      if (tool === 'strike') return lineFromDrag(id, page.index, x0, y0, end[0], end[1], color);
      if (tool === 'pen') {
        const s = stroke();
        return penFromStrokes(id, page.index, [s.points], PEN_WIDTH, color, s.pressure && [s.pressure]);
      }
      return boxFromDrag(id, page.index, tool, x0, y0, end[0], end[1]);
    };
    const pointer = e.pointerId;
    // The preview redraws once per frame however many samples arrive.
    let raf = 0;
    const show = () => {
      raf = 0;
      setPreview(build('preview'));
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      for (const s of samplesOf(ev)) {
        end = at(s);
        trail.push(end[0], end[1]);
        if (pressured) press.push(s.pressure);
      }
      if (!raf) raf = requestAnimationFrame(show);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      cancelAnimationFrame(raf);
      release();
      setPreview(null);
    };
    // A finger stroke is dropped if a pen lands while it is under way: it was the palm.
    const release = guard.track(e.pointerType, stop);
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      stop();
      if (ev.type === 'pointercancel') return;
      if (tool === 'pen') {
        const s = stroke();
        const items = live.current.state.present.items;
        const previous = items.find((it): it is PenItem => it.id === lastPen.current && it.type === 'pen');
        // A stroke in a different colour starts a new drawing, since one drawing has one ink.
        if (previous && previous.color === color && continuesPen(previous, s.points)) {
          dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.map((it) => (it.id === previous.id && it.type === 'pen' ? addStroke(it, s.points, s.pressure) : it)) }) });
        } else {
          const item = penFromStrokes(newId(), page.index, [s.points], PEN_WIDTH, color, s.pressure && [s.pressure]);
          lastPen.current = item.id;
          dispatch({ type: 'edit', update: (c) => ({ ...c, items: [...c.items, item] }) });
        }
        return;
      }
      const item = build(newId());
      dispatch({ type: 'edit', update: (c) => ({ ...c, items: [...c.items, item] }) });
      // Selecting also puts the tool down, so the new mark can be adjusted straight away.
      dispatch({ type: 'select', id: item.id });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return true;
  };

  const frame = preview && itemFrame(preview);
  const previewNode =
    preview && frame ? (
      <div
        className={`item item-${preview.type} is-preview${preview.type === 'box' ? ` is-${preview.style}` : ''}`}
        style={{ left: frame.x * zoom, top: frame.y * zoom, width: frame.w * zoom, height: frame.h * zoom }}
        aria-hidden="true"
      >
        <ItemFace item={preview} frame={frame} />
      </div>
    ) : null;

  return { begin, preview: previewNode, fingersPan: pan };
}
