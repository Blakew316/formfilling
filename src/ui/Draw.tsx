/**
 * Drawing with the markup tools. Strike, highlight and whiteout are dragged out on the
 * page (a plain click makes a default-sized one) and end up selected, ready to adjust.
 * The pen stays on until Done or Escape; strokes that start next to the previous drawing
 * join it, so a word or a set of initials moves and deletes as one.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Item, PageInfo, PenItem } from '../engine/types';
import { isMarkupTool, newId } from '../state/editor';
import { useWorkspace } from './context';
import { inkHex } from './inkColor';
import { ItemFace, itemFrame } from './ItemView';
import { addStroke, boxFromDrag, continuesPen, lineFromDrag, PEN_WIDTH, penFromStrokes, strokeFromTrail } from './markup';

export function useMarkupDraw(page: PageInfo) {
  const { state, dispatch, zoom, saved } = useWorkspace();
  const [preview, setPreview] = useState<Item | null>(null);
  const live = useRef({ state, saved, zoom });
  live.current = { state, saved, zoom };
  /** The drawing the pen is currently adding to on this page. */
  const lastPen = useRef<string | null>(null);

  useEffect(() => {
    if (state.tool !== 'pen') lastPen.current = null;
  }, [state.tool]);

  /** Starts a drag for the active markup tool. Returns false when no markup tool is on. */
  const begin = (e: ReactPointerEvent<HTMLElement>): boolean => {
    const tool = live.current.state.tool;
    if (!isMarkupTool(tool) || e.button > 0) return false;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const z = live.current.zoom;
    const at = (ev: { clientX: number; clientY: number }): [number, number] => [
      Math.min(Math.max(0, (ev.clientX - box.left) / z), page.width),
      Math.min(Math.max(0, (ev.clientY - box.top) / z), page.height),
    ];
    const [x0, y0] = at(e);
    const trail = [x0, y0];
    let end: [number, number] = [x0, y0];
    const color = inkHex(live.current.saved.inkColor);
    const build = (id: string): Item => {
      if (tool === 'strike') return lineFromDrag(id, page.index, x0, y0, end[0], end[1], color);
      if (tool === 'pen') return penFromStrokes(id, page.index, [strokeFromTrail(trail)], PEN_WIDTH, color);
      return boxFromDrag(id, page.index, tool, x0, y0, end[0], end[1]);
    };
    const pointer = e.pointerId;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      end = at(ev);
      trail.push(end[0], end[1]);
      setPreview(build('preview'));
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setPreview(null);
      if (ev.type === 'pointercancel') return;
      if (tool === 'pen') {
        const stroke = strokeFromTrail(trail);
        const items = live.current.state.present.items;
        const previous = items.find((it): it is PenItem => it.id === lastPen.current && it.type === 'pen');
        // A stroke in a different colour starts a new drawing, since one drawing has one ink.
        if (previous && previous.color === color && continuesPen(previous, stroke)) {
          dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.map((it) => (it.id === previous.id && it.type === 'pen' ? addStroke(it, stroke) : it)) }) });
        } else {
          const item = penFromStrokes(newId(), page.index, [stroke], PEN_WIDTH, color);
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

  return { begin, preview: previewNode };
}
