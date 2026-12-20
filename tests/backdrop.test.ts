/**
 * Closing a dialog, sheet or menu with a tap or click on the layer behind it (src/ui/useBackdrop.ts): only a
 * press that went down and came up on the layer itself closes, and only at its click.
 */
import { describe, expect, it } from 'vitest';
import { backdropPress } from '../src/ui/useBackdrop';

const MOUSE = 1;
const FINGER = 7;

describe('backdropPress', () => {
  it('closes on the click of a tap or click on the layer', () => {
    const p = backdropPress();
    p.down(FINGER, true, true);
    p.up(FINGER, true);
    expect(p.click(true)).toBe(true);
  });

  it('keeps a dialog open for a press that starts inside it and is let go on the layer', () => {
    // A signature stroke that runs off the pad, or text selected past the dialog's edge: the click lands on the layer.
    const p = backdropPress();
    p.down(MOUSE, true, false);
    p.up(MOUSE, true);
    expect(p.click(true)).toBe(false);
  });

  it('keeps it open for a press that starts on the layer and is let go inside', () => {
    const p = backdropPress();
    p.down(MOUSE, true, true);
    p.up(MOUSE, false);
    expect(p.click(true)).toBe(false);
  });

  it('leaves clicks inside the dialog alone', () => {
    const p = backdropPress();
    p.down(FINGER, true, false);
    p.up(FINGER, false);
    expect(p.click(false)).toBe(false);
  });

  it('needs a press: a click alone, from a key or a script, does not close', () => {
    expect(backdropPress().click(true)).toBe(false);
  });

  it('does not close for a press that became a scroll', () => {
    const p = backdropPress();
    p.down(FINGER, true, true);
    p.cancel(FINGER);
    expect(p.click(true)).toBe(false);
  });

  it('does not take a second finger for a tap on the layer', () => {
    const p = backdropPress();
    p.down(FINGER, true, true);
    p.down(FINGER + 1, false, true);
    p.up(FINGER, true);
    expect(p.click(true)).toBe(false);
  });

  it('counts only the end of the press that began on the layer', () => {
    const p = backdropPress();
    p.down(FINGER, true, true);
    p.up(FINGER + 1, true);
    expect(p.click(true)).toBe(false);
    // Another pointer's cancel leaves the press alone.
    p.down(FINGER, true, true);
    p.cancel(FINGER + 1);
    p.up(FINGER, true);
    expect(p.click(true)).toBe(true);
  });

  it('starts over after each click', () => {
    const p = backdropPress();
    p.down(MOUSE, true, true);
    p.up(MOUSE, true);
    expect(p.click(true)).toBe(true);
    expect(p.click(true)).toBe(false);
    p.down(MOUSE, true, false);
    p.up(MOUSE, false);
    expect(p.click(false)).toBe(false);
    p.down(MOUSE, true, true);
    p.up(MOUSE, true);
    expect(p.click(true)).toBe(true);
  });
});
