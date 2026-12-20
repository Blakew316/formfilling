/**
 * A tap or click outside a dialog, sheet or menu, on the layer behind it, closes it and presses nothing else.
 *
 * It closes on the click that ends the press, never at pointerdown. Closing at pointerdown took the layer
 * away mid-press, so the rest of the press (pointerup, mousedown, click) went to whatever lay under it: the
 * Next button behind the signature pad, or a blank on the page, which opened a text box. Kept up until the
 * click, the layer takes the whole press.
 *
 * Only a press that went down and came up on the layer itself closes. One that starts inside (selecting
 * text, a signature stroke that runs off the pad) or ends inside leaves it open, though a mouse's click
 * then still lands on a layer that holds the dialog, as the nearest element holding both ends of the press.
 */
import { useState, type MouseEvent, type PointerEvent } from 'react';

/** The press under way: which pointer, and whether it went down and came up on the layer. */
interface Press {
  id: number;
  down: boolean;
  up: boolean;
}

/**
 * The decisions, kept apart from the DOM so they can be tested: down, up and cancel follow each press,
 * and click says whether the click that ends it closes.
 */
export function backdropPress() {
  let press: Press | null = null;
  return {
    /** A press begins, on the layer or on what it holds. A second finger is not a tap on the layer. */
    down(id: number, primary: boolean, onLayer: boolean): void {
      press = primary ? { id, down: onLayer, up: false } : null;
    },
    /** A press ends; onLayer is whether the layer is what lies under the pointer where it was let go. */
    up(id: number, onLayer: boolean): void {
      if (press?.id === id) press.up = onLayer;
    },
    /** The press became a scroll or another gesture. */
    cancel(id: number): void {
      if (press?.id === id) press = null;
    },
    /** A click: true when it lands on the layer and ends a press that went down and came up there. */
    click(onLayer: boolean): boolean {
      const p = press;
      press = null;
      return onLayer && !!p && p.down && p.up;
    },
  };
}

/**
 * Handlers to spread on the layer behind a dialog, sheet or menu. `dismiss` runs on a tap or click that both
 * went down and came up on the layer itself, and keeps its own conditions (a dialog that is busy stays open).
 */
export function useBackdrop(dismiss: () => void) {
  const [press] = useState(backdropPress);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => press.down(e.pointerId, e.isPrimary, e.target === e.currentTarget),
    // Read where it was let go, not the event's target: a finger's pointerup goes to where it went down.
    onPointerUp: (e: PointerEvent<HTMLElement>) => press.up(e.pointerId, document.elementFromPoint(e.clientX, e.clientY) === e.currentTarget),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => press.cancel(e.pointerId),
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (press.click(e.target === e.currentTarget)) dismiss();
    },
  };
}
