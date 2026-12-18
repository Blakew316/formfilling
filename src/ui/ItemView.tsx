/**
 * One thing placed on a page (text, signature, initials, check mark, highlight,
 * whiteout, strike line or pen drawing) with its select, move, resize, edit and
 * delete behaviour. Positions are stored in page units and multiplied by the zoom
 * only here. What is drawn here must match what src/engine/exportPdf.ts writes.
 */
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { Item, PageInfo, Rect, TextItem } from '../engine/types';
import { useWorkspace } from './context';
import { Icon } from './Icons';
import { ItemBar } from './ItemBar';
import { frameOf, handlesOf, HIGHLIGHT_RGB, HIT_PAD, moveItem, penStrokes, resizeItem, strokePath, type Handle } from './markup';
import { DOC_FONT, DOC_LINE_HEIGHT, textWidth } from './textMetrics';

/** Size of a text item's box: its widest line by the number of lines. */
export function textBox(item: Pick<TextItem, 'text' | 'fontSize'>): { w: number; h: number } {
  const lines = (item.text || 'Text').split('\n');
  return { w: Math.max(...lines.map((l) => textWidth(l, item.fontSize)), 12), h: item.fontSize * DOC_LINE_HEIGHT * lines.length };
}

export function itemFrame(item: Item): Rect {
  return frameOf(item, textBox);
}

const HIGHLIGHT = `rgb(${HIGHLIGHT_RGB.join(' ')})`;

/** The visible mark for an item inside its frame; also used for the live preview while drawing. */
export function ItemFace({ item, frame }: { item: Item; frame: Rect }) {
  const viewBox = `${frame.x} ${frame.y} ${frame.w} ${frame.h}`;
  switch (item.type) {
    case 'image':
      return <img src={item.src} alt={item.role === 'signature' ? 'Your signature' : 'Your initials'} draggable={false} />;
    case 'check':
      return (
        <svg viewBox="0 0 100 100" aria-label="Check mark" style={{ color: item.color }}>
          <path d="M14 55 40 82 88 20" fill="none" stroke="currentColor" strokeWidth="12" />
        </svg>
      );
    case 'box':
      return <span className={`item-fill is-${item.style}`} style={item.style === 'highlight' ? { background: HIGHLIGHT } : undefined} />;
    case 'line':
      return (
        <svg viewBox={viewBox} preserveAspectRatio="none" aria-label="Strike line">
          <line x1={item.x} y1={item.y} x2={item.x + item.dx} y2={item.y + item.dy} stroke={item.color ?? 'currentColor'} strokeWidth={item.width} strokeLinecap="round" />
          <line className="item-hit" x1={item.x} y1={item.y} x2={item.x + item.dx} y2={item.y + item.dy} stroke="transparent" strokeWidth={item.width + HIT_PAD * 2} strokeLinecap="round" />
        </svg>
      );
    case 'pen': {
      const d = strokePath(penStrokes(item));
      return (
        <svg viewBox={viewBox} preserveAspectRatio="none" aria-label="Drawing">
          <path d={d} fill="none" stroke={item.color ?? 'currentColor'} strokeWidth={item.width} strokeLinecap="round" strokeLinejoin="round" />
          <path className="item-hit" d={d} fill="none" stroke="transparent" strokeWidth={item.width + HIT_PAD * 2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    }
    case 'text':
      return null;
  }
}

function handleStyle(handle: Handle, item: Item, frame: Rect, zoom: number) {
  if (item.type !== 'line' || (handle !== 'start' && handle !== 'end')) return undefined;
  const x = handle === 'start' ? item.x : item.x + item.dx;
  const y = handle === 'start' ? item.y : item.y + item.dy;
  return { left: (x - frame.x) * zoom - 7, top: (y - frame.y) * zoom - 7 };
}

export function ItemView({ item, page }: { item: Item; page: PageInfo }) {
  const { state, dispatch, zoom, commitText } = useWorkspace();
  const selected = state.selectedId === item.id;
  const editing = state.editingId === item.id && item.type === 'text';
  const editor = useRef<HTMLTextAreaElement>(null);

  // The text area owns its text while focused; state only seeds it, so the caret never jumps.
  useLayoutEffect(() => {
    if (!editing || !editor.current || item.type !== 'text') return;
    const el = editor.current;
    el.value = item.text;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const patch = (update: (it: Item) => Item, key: string) =>
    dispatch({
      type: 'edit',
      coalesce: key,
      update: (c) => ({ ...c, items: c.items.map((it) => (it.id === item.id ? update(it) : it)) }),
    });

  const startDrag = (e: ReactPointerEvent, mode: 'move' | Handle) => {
    if (editing && mode === 'move') return;
    e.stopPropagation();
    e.preventDefault();
    const wasSelected = selected;
    if (!selected) dispatch({ type: 'select', id: item.id });
    const start = { x: e.clientX, y: e.clientY };
    const origin = item;
    const frame = itemFrame(origin);
    const key = `${mode}:${item.id}:${Date.now()}`;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / zoom;
      const dy = (ev.clientY - start.y) / zoom;
      if (!moved && Math.hypot(dx, dy) * zoom < 3) return;
      moved = true;
      patch(() => (mode === 'move' ? moveItem(origin, dx, dy, frame, page) : resizeItem(origin, mode, dx, dy, frame, page)), key);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      // A click on text that was already selected means "edit this".
      if (!moved && mode === 'move' && wasSelected && item.type === 'text') dispatch({ type: 'select', id: item.id, editing: true });
      // A tick placed in a form checkbox comes off with a second click, like unticking on paper.
      if (!moved && mode === 'move' && item.type === 'check' && item.fieldId)
        dispatch({ type: 'edit', select: null, update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== item.id) }) });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const remove = () =>
    dispatch({ type: 'edit', select: null, editing: null, update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== item.id) }) });

  const frame = itemFrame(item);
  const thin = item.type === 'line' || item.type === 'pen';
  const style = {
    left: frame.x * zoom,
    top: frame.y * zoom,
    width: item.type === 'text' ? undefined : frame.w * zoom,
    height: frame.h * zoom,
    color: item.type === 'text' ? item.color : undefined,
  };
  const font = item.type === 'text' ? `${item.fontSize * zoom}px/${DOC_LINE_HEIGHT} ${DOC_FONT}` : undefined;

  return (
    <div
      className={`item item-${item.type}${item.type === 'box' ? ` is-${item.style}` : ''}${thin ? ' is-thin' : ''}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}`}
      style={style}
      data-item={item.id}
      onPointerDown={(e) => startDrag(e, 'move')}
      onDoubleClick={() => item.type === 'text' && dispatch({ type: 'select', id: item.id, editing: true })}
    >
      {item.type === 'text' &&
        (editing ? (
          <textarea
            ref={editor}
            className="item-text item-input"
            wrap="off"
            rows={1}
            spellCheck={false}
            aria-label="Text on document"
            style={{ font, width: frame.w * zoom + 8, height: frame.h * zoom + 1 }}
            onPointerDown={(e) => e.stopPropagation()}
            onInput={(e) => {
              const text = e.currentTarget.value.replace(/\r/g, '');
              patch((it) => (it.type === 'text' ? { ...it, text } : it), `text:${item.id}`);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              // Enter finishes; Shift+Enter starts a new line.
              if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            onBlur={() => commitText(item.id)}
          />
        ) : (
          <div className={`item-text${item.text ? '' : ' is-empty'}`} style={{ font }}>
            {item.text || 'Text'}
          </div>
        ))}
      <ItemFace item={item} frame={frame} />
      {selected && <ItemBar item={item} below={frame.y * zoom < 48} />}
      {selected && !editing && (
        <>
          <button className="item-remove" aria-label="Remove" onPointerDown={(e) => e.stopPropagation()} onClick={remove}>
            <Icon name="close" size={12} />
          </button>
          {handlesOf(item).map((h) => (
            <span
              key={h}
              className={`item-resize is-${h}`}
              style={handleStyle(h, item, frame, zoom)}
              aria-hidden="true"
              onPointerDown={(e) => startDrag(e, h)}
            />
          ))}
        </>
      )}
    </div>
  );
}
