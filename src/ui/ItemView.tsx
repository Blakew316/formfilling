/**
 * One thing placed on a page (text, signature, initials, check mark, highlight,
 * whiteout, strike line or pen drawing) with its select, move, resize, edit and
 * delete behaviour. Positions are stored in page units and multiplied by the zoom
 * only here. What is drawn here must match what src/engine/exportPdf.ts writes.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { outlinePath, penOutline, penReach, plainStrokes } from '../engine/penInk';
import type { Item, PageInfo, PenItem, Rect, TextItem } from '../engine/types';
import type { EditorState } from '../state/editor';
import { useWorkspace, type OpenDocument } from './context';
import { Icon } from './Icons';
import { ItemBar } from './ItemBar';
import { asPrinted, isLong } from './fit';
import { padsAmong, type Pads } from './hitPads';
import { frameOf, handlesOf, HIGHLIGHT_RGB, HIT_PAD, moveItem, penStrokes, placedByHand, resizeItem, strokePath, type Handle } from './markup';
import { baselineRatio, DOC_FONT, DOC_LINE_HEIGHT, textWidth } from './textMetrics';
import { coarsePointer } from './useTypingZoom';

/** Size of a text item's box: its widest line by the number of lines, or the template its parts are laid into. */
export function textBox(item: Pick<TextItem, 'text' | 'fontSize' | 'spans'>): { w: number; h: number } {
  if (item.spans?.length) {
    return { w: Math.max(...item.spans.map((s) => s.dx + textWidth(s.text, s.fontSize ?? item.fontSize))), h: item.fontSize * DOC_LINE_HEIGHT };
  }
  const lines = (item.text || 'Text').split('\n');
  return { w: Math.max(...lines.map((l) => textWidth(l, item.fontSize)), 12), h: item.fontSize * DOC_LINE_HEIGHT * lines.length };
}

export function itemFrame(item: Item): Rect {
  return frameOf(item, textBox);
}

const HIGHLIGHT = `rgb(${HIGHLIGHT_RGB.join(' ')})`;

/** Path data for a drawing, kept per item: items are replaced, never changed, when edited. */
const penPaths = new WeakMap<PenItem, { plain: string; filled: string; all: string }>();

function pathsOf(item: PenItem) {
  let paths = penPaths.get(item);
  if (!paths) {
    paths = { plain: strokePath(plainStrokes(item)), filled: outlinePath(penOutline(item)), all: strokePath(penStrokes(item)) };
    penPaths.set(item, paths);
  }
  return paths;
}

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
      // Plain strokes are one width; stylus strokes are filled outlines that follow the pressure (src/engine/penInk.ts).
      const { plain, filled, all } = pathsOf(item);
      const ink = item.color ?? 'currentColor';
      return (
        <svg viewBox={viewBox} preserveAspectRatio="none" aria-label="Drawing">
          {plain && <path d={plain} fill="none" stroke={ink} strokeWidth={item.width} strokeLinecap="round" strokeLinejoin="round" />}
          {filled && <path d={filled} fill={ink} fillRule="nonzero" />}
          <path className="item-hit" d={all} fill="none" stroke="transparent" strokeWidth={penReach(item) * 2 + HIT_PAD * 2} strokeLinecap="round" strokeLinejoin="round" />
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

/** A Remove button's touch target on a touch screen, in CSS pixels; it is drawn at 22 (app.css). */
const REMOVE_TARGET = 44;

/** Where app.css puts the Remove button, in page pixels: over the item's top right corner, or 36 pixels right of a line's middle. */
function removeBox(item: Item, box: Rect): Rect {
  const right = box.x + box.w;
  return item.type === 'line' ? { x: right + 14, y: box.y + box.h / 2 - 11, w: 22, h: 22 } : { x: right - 7, y: box.y - 15, w: 22, h: 22 };
}

/** The resize handles app.css and handleStyle draw, 14 pixels square, in page pixels. */
function handleBoxes(item: Item, frame: Rect, zoom: number, box: Rect): Rect[] {
  return handlesOf(item).map((h) => {
    const at = handleStyle(h, item, frame, zoom);
    if (at) return { x: box.x + at.left, y: box.y + at.top, w: 14, h: 14 };
    return h === 'nw' ? { x: box.x - 10, y: box.y - 10, w: 14, h: 14 } : { x: box.x + box.w - 4, y: box.y + box.h - 4, w: 14, h: 14 };
  });
}

/** What else on the item's page takes taps, as PageView draws it, in page points: blanks not yet answered (none while a tool is in hand), form fields and the other items. */
function tapTargets(item: Item, doc: OpenDocument, state: EditorState): Rect[] {
  const taken = new Set(state.present.items.map((it) => it.fieldId));
  return [
    ...(state.tool ? [] : doc.fields.filter((f) => f.page === item.page && !taken.has(f.id)).map((f) => f.rect)),
    ...doc.widgets.filter((w) => w.page === item.page).map((w) => w.rect),
    ...state.present.items.filter((it) => it.page === item.page && it.id !== item.id).map(itemFrame),
  ];
}

/**
 * Margins that take the Remove button's touch target out toward REMOVE_TARGET, stopping halfway to anything else on
 * the page that takes taps: blanks, form fields, other items and this item's handles. The item's bar needs no room
 * kept: it floats above the button and wins where they meet. Over a corner the margins never cover the item itself
 * (touch.css lays them out round it), where a press moves the item or edits it; beside a line they keep clear of it.
 */
function removePads(item: Item, frame: Rect, zoom: number, around: Rect[]): Pads {
  const box = { x: frame.x * zoom, y: frame.y * zoom, w: frame.w * zoom, h: frame.h * zoom };
  const others = [...around.map((r) => ({ x: r.x * zoom, y: r.y * zoom, w: r.w * zoom, h: r.h * zoom })), ...handleBoxes(item, frame, zoom, box)];
  return padsAmong(removeBox(item, box), item.type === 'line' ? [...others, box] : others, REMOVE_TARGET);
}

/** `hidden`: kept out of sight while Step by step shows another answer for its blank (src/ui/GuideSpot.tsx). */
export function ItemView({ item, page, hidden = false }: { item: Item; page: PageInfo; hidden?: boolean }) {
  const { doc, state, dispatch, zoom, tabFrom } = useWorkspace();
  const selected = state.selectedId === item.id;
  const editing = state.editingId === item.id && item.type === 'text';
  const editor = useRef<HTMLTextAreaElement>(null);
  // The toolbar shows for what the person placed or picked up themselves (or is typing in), not
  // for an answer just filled into a blank, where it would sit over the next blank to click.
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (!selected) setPicked(false);
  }, [selected]);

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
    setPicked(true);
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
      // Moved or sized by hand: reopening the document leaves it exactly here.
      patch(() => placedByHand(mode === 'move' ? moveItem(origin, dx, dy, frame, page) : resizeItem(origin, mode, dx, dy, frame, page)), key);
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

  const pageWidth = doc.pages[item.page]?.width ?? Infinity;
  const field = item.type === 'text' && item.fieldId ? doc.fields.find((f) => f.id === item.fieldId) : undefined;
  // Shown as it is exported (src/ui/fit.ts): an answer too long for its blank ends where the blank ends,
  // and nothing runs off the page. While typing, the whole answer shows at the size it is stored.
  const shown = item.type === 'text' && !editing ? asPrinted(item, field, pageWidth) : item;
  const frame = itemFrame(shown);
  const thin = item.type === 'line' || item.type === 'pen';
  const style = {
    left: frame.x * zoom,
    top: frame.y * zoom,
    width: item.type === 'text' ? undefined : frame.w * zoom,
    height: frame.h * zoom,
    color: item.type === 'text' ? item.color : undefined,
  };
  const font = shown.type === 'text' ? `${shown.fontSize * zoom}px/${DOC_LINE_HEIGHT} ${DOC_FONT}` : undefined;
  // The typed run, which can outgrow the template it will be laid into.
  const typed = item.type === 'text' ? textBox({ text: item.text, fontSize: item.fontSize }) : frame;
  // An answer on its blank that runs past it (over the printed words) or off the page, even once shrunk.
  const long = isLong(item, field, pageWidth, editing);
  const pads = selected && !editing && coarsePointer() ? removePads(item, frame, zoom, tapTargets(item, doc, state)) : null;

  return (
    <div
      className={`item item-${item.type}${item.type === 'box' ? ` is-${item.style}` : ''}${thin ? ' is-thin' : ''}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${long ? ' is-long' : ''}${hidden ? ' is-hidden' : ''}`}
      title={long ? 'Too long to fit' : undefined}
      style={style}
      data-item={item.id}
      onPointerDown={(e) => startDrag(e, 'move')}
      onDoubleClick={() => item.type === 'text' && dispatch({ type: 'select', id: item.id, editing: true })}
    >
      {item.type === 'text' &&
        (editing ? (
          // Keys keep the editor, the template parts and plain text on separate DOM nodes.
          <textarea
            key="edit"
            ref={editor}
            className="item-text item-input"
            wrap="off"
            rows={1}
            spellCheck={false}
            enterKeyHint="done"
            aria-label="Text on document"
            // An answer laid into a template is edited as one run across the whole template, so a click anywhere on it stays in the editor.
            style={{ font, width: Math.max(frame.w, typed.w) * zoom + 8, height: Math.max(frame.h, typed.h) * zoom + 1 }}
            onPointerDown={(e) => e.stopPropagation()}
            onInput={(e) => {
              // Pasted tabs become spaces: the PDF font has no tab, and the screen should match it.
              const text = e.currentTarget.value.replace(/\r/g, '').replace(/\t/g, ' ');
              patch((it) => (it.type === 'text' ? { ...it, text } : it), `text:${item.id}`);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              // Enter finishes; Shift+Enter starts a new line. Workspace settles the text once editing ends. On a touch
              // screen Enter is the keyboard's Done, so it lets go of the box too, as the bar's Done does.
              if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
                e.preventDefault();
                dispatch(e.key === 'Enter' && coarsePointer() ? { type: 'select', id: null } : { type: 'finish', id: item.id });
              } else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                // Tab goes on to the next blank, Shift+Tab back to the one before, as in a form.
                e.preventDefault();
                tabFrom(item.id, e.shiftKey);
              }
            }}
            // Focus moving elsewhere in the app finishes too; switching to another window does not.
            onBlur={() => document.hasFocus() && dispatch({ type: 'finish', id: item.id })}
          />
        ) : shown.type === 'text' && shown.spans?.length ? (
          // Parts laid into a printed template: each at its own offset, all on one baseline.
          <div key="parts" className="item-text" style={{ font, position: 'relative', width: frame.w * zoom, height: frame.h * zoom }}>
            {shown.spans.map((s, i) => {
              const size = s.fontSize ?? shown.fontSize;
              const top = (shown.fontSize - size) * baselineRatio() * zoom;
              return (
                <span key={i} style={{ position: 'absolute', left: s.dx * zoom, top, fontSize: size * zoom }}>
                  {s.text}
                </span>
              );
            })}
          </div>
        ) : (
          <div key="text" className={`item-text${item.text ? '' : ' is-empty'}`} style={{ font }}>
            {item.text || 'Text'}
          </div>
        ))}
      <ItemFace item={item} frame={frame} />
      {selected && (editing || picked || !item.fieldId) && <ItemBar item={item} below={frame.y * zoom < 48} typing={editing && coarsePointer()} />}
      {selected && !editing && (
        <>
          <button
            className="item-remove"
            aria-label="Remove"
            style={pads ? ({ '--hit-t': `${pads.t}px`, '--hit-r': `${pads.r}px`, '--hit-b': `${pads.b}px`, '--hit-l': `${pads.l}px` } as CSSProperties) : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={remove}
          >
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
