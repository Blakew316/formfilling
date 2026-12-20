/**
 * Presses for buttons that must not take focus from the box being typed into (Step by step's buttons, the text
 * bar, Undo and Redo), so a phone keeps its keyboard up through the press.
 *
 * Cancelling pointerdown, the usual way to keep focus, kills these buttons on an iPhone or iPad: WebKit takes a
 * cancelled pointerdown as a cancelled touchstart and then sends no click at all. So instead, spread on the
 * button or on a toolbar round several buttons: a mouse press is cancelled at mousedown, which keeps focus while
 * the click still comes; a touch presses at touchend, cancelled so that neither a focus change nor a late click
 * follows, and only when the finger lifts near where it went down, on the button it went down on.
 */
import type { MouseEvent, TouchEvent } from 'react';

/** How far a finger may travel during a press and still press, in CSS pixels; further is a scroll or a slip. */
const SLOP = 12;

let start: { x: number; y: number } | null = null;

function buttonOf(e: { target: EventTarget | null; currentTarget: Element }): HTMLButtonElement | null {
  const button = e.target instanceof Element ? e.target.closest('button') : null;
  return button && e.currentTarget.contains(button) ? button : null;
}

function onMouseDown(e: MouseEvent<Element>): void {
  if (buttonOf(e)) e.preventDefault();
}

function onMouseDownAll(e: MouseEvent<Element>): void {
  e.preventDefault();
}

function onTouchStart(e: TouchEvent<Element>): void {
  const t = e.touches.length === 1 ? e.touches[0] : null;
  start = t && buttonOf(e) ? { x: t.clientX, y: t.clientY } : null;
}

function onTouchEnd(e: TouchEvent<Element>): void {
  const button = buttonOf(e);
  const from = start;
  start = null;
  // Not cancelable: the touch became a scroll, which presses nothing (and its click never comes either).
  if (!button || !e.cancelable) return;
  e.preventDefault();
  press(button, e, from);
}

function onTouchEndAll(e: TouchEvent<Element>): void {
  const button = buttonOf(e);
  const from = start;
  start = null;
  if (!e.cancelable) return;
  e.preventDefault();
  if (button) press(button, e, from);
}

function press(button: HTMLButtonElement, e: TouchEvent<Element>, from: { x: number; y: number } | null): void {
  const t = e.changedTouches[0];
  if (!t || !from || button.disabled || Math.hypot(t.clientX - from.x, t.clientY - from.y) > SLOP) return;
  const r = button.getBoundingClientRect();
  const near = t.clientX >= r.left - SLOP && t.clientX <= r.right + SLOP && t.clientY >= r.top - SLOP && t.clientY <= r.bottom + SLOP;
  // Lifted on the button's invisible touch margin (touch.css), which can reach further than SLOP, counts as on it.
  if (!near && !button.contains(document.elementFromPoint(t.clientX, t.clientY))) return;
  // The button's own click handler runs, inside the touch, so focus given there still raises a phone's keyboard.
  button.click();
}

function onTouchCancel(): void {
  start = null;
}

/** Spread on a button, or on an element round buttons, whose presses leave focus where it is. */
export const keepFocus = { onMouseDown, onTouchStart, onTouchEnd, onTouchCancel } as const;

/** keepFocus for a toolbar that holds nothing to focus: a press anywhere on it, between its buttons too, leaves focus. */
export const keepFocusAll = { onMouseDown: onMouseDownAll, onTouchStart, onTouchEnd: onTouchEndAll, onTouchCancel } as const;
