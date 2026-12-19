/**
 * The small bar over a selected item: text size (A− / A+), stroke weight for lines and
 * drawings, and the pen colour. It keeps focus where it was, so text being typed stays
 * in edit mode while its size or colour changes.
 */
import type { Item } from '../engine/types';
import type { InkId } from '../state/storage';
import { useWorkspace } from './context';
import { INK_COLORS } from './ink';
import { inkIdOf, useInk } from './inkColor';

const MIN_FONT = 6;
const MAX_FONT = 48;

/** The next whole size up or down from the size the bar shows (one decimal), so each press changes what it shows. */
export function stepFont(size: number, dir: 1 | -1): number {
  const shown = Math.round(size * 10) / 10;
  const next = dir > 0 ? Math.floor(shown) + 1 : Math.ceil(shown) - 1;
  return Math.min(MAX_FONT, Math.max(MIN_FONT, next));
}

function stepWidth(width: number, dir: 1 | -1): number {
  return Math.round(Math.min(8, Math.max(0.5, dir > 0 ? width * 1.35 : width / 1.35)) * 100) / 100;
}

/** Which pen colour an item shows. Signature images carry their colour in their pixels, so neither swatch is marked for them. */
function colourOf(item: Item): InkId | null {
  if (item.type === 'box' || item.type === 'image') return null;
  return inkIdOf(item.color);
}

export function ItemBar({ item, below }: { item: Item; below: boolean }) {
  const { dispatch } = useWorkspace();
  const { setInk } = useInk();
  const colour = colourOf(item);
  if (item.type === 'box') return null;

  const update = (change: (it: Item) => Item, key: string) =>
    dispatch({ type: 'edit', coalesce: `${key}:${item.id}`, update: (c) => ({ ...c, items: c.items.map((it) => (it.id === item.id ? change(it) : it)) }) });

  const size = (dir: 1 | -1) => {
    if (item.type === 'text') update((it) => (it.type === 'text' ? { ...it, fontSize: stepFont(it.fontSize, dir), placed: 'user' } : it), 'size');
    else update((it) => (it.type === 'line' || it.type === 'pen' ? { ...it, width: stepWidth(it.width, dir) } : it), 'weight');
  };
  const sized = item.type === 'text' || item.type === 'line' || item.type === 'pen';
  const atMin = item.type === 'text' ? stepFont(item.fontSize, -1) === Math.round(item.fontSize * 10) / 10 : 'width' in item && item.width <= 0.5;
  const atMax = item.type === 'text' ? stepFont(item.fontSize, 1) === Math.round(item.fontSize * 10) / 10 : 'width' in item && item.width >= 8;

  return (
    <div
      className={`item-bar${below ? ' is-below' : ''}`}
      role="toolbar"
      aria-label="Item"
      // Keeps the text being edited focused, and stops the click from starting a drag.
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {sized && (
        <>
          <button className="item-bar-step" aria-label={item.type === 'text' ? 'Smaller text' : 'Thinner'} disabled={atMin} onClick={() => size(-1)}>
            {item.type === 'text' ? (
              <>
                A<small>−</small>
              </>
            ) : (
              <span className="item-bar-weight is-light" />
            )}
          </button>
          {item.type === 'text' && <span className="item-bar-value">{Math.round(item.fontSize * 10) / 10}</span>}
          <button className="item-bar-step" aria-label={item.type === 'text' ? 'Larger text' : 'Thicker'} disabled={atMax} onClick={() => size(1)}>
            {item.type === 'text' ? (
              <>
                A<small>+</small>
              </>
            ) : (
              <span className="item-bar-weight" />
            )}
          </button>
          <span className="item-bar-rule" />
        </>
      )}
      <div className="item-bar-inks" role="radiogroup" aria-label="Ink">
        {INK_COLORS.map((c) => (
          <button
            key={c.id}
            role="radio"
            aria-checked={colour === c.id}
            aria-label={c.label}
            className={colour === c.id ? 'is-on' : ''}
            style={{ background: c.value }}
            onClick={() => void setInk(c.id as InkId)}
          />
        ))}
      </div>
    </div>
  );
}
