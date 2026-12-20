import { describe, expect, it } from 'vitest';
import { CAPTION_MAX_PX, CAPTION_MIN_PX, captionPx, MAX_TYPING_ZOOM, PHONE_CAPTION_PX, revealScroll, TYPING_PX, typingRoom, typingZoom } from '../src/ui/readable';

// Rental application page 1: 576 points wide, one-line blanks 10.7 points tall, the "List names" rows 18.4.
const PHONE = 374 / 576; // fit width on a 390-point iPhone (8-point gutters)
const DESK = 1.25; // fit on a desktop window: the widest fit the editor allows

describe('captionPx', () => {
  it('shows no caption on a phone at fit width, where it would be about 5px', () => {
    expect(captionPx(10.7, PHONE)).toBeNull();
    expect(captionPx(15, 374 / 612)).toBeNull();
  });

  it('keeps the captions on a desktop at its usual zoom, at a readable size', () => {
    expect(captionPx(10.7, DESK)).toBeGreaterThanOrEqual(CAPTION_MIN_PX);
    expect(captionPx(15, DESK)).toBeGreaterThanOrEqual(CAPTION_MIN_PX);
  });

  it('brings the captions back once the page is zoomed in far enough, capped at the largest size', () => {
    expect(captionPx(10.7, 2)).toBe(CAPTION_MAX_PX);
    expect(captionPx(40, 3)).toBe(CAPTION_MAX_PX);
  });

  it('never draws a caption below the readable size or above the largest', () => {
    for (const h of [5, 8, 10.7, 13.2, 15, 18.4, 30, 60]) {
      for (let z = 0.3; z <= 3; z += 0.05) {
        const px = captionPx(h, z);
        if (px !== null) {
          expect(px).toBeGreaterThanOrEqual(CAPTION_MIN_PX);
          expect(px).toBeLessThanOrEqual(CAPTION_MAX_PX);
        }
      }
    }
  });

  it('gives a tall blank a caption no larger than a one-line blank has', () => {
    for (let z = 0.3; z <= 3; z += 0.05) {
      const tall = captionPx(18.4, z);
      const line = captionPx(10.7, z);
      if (tall === null) expect(line).toBeNull();
      else expect(tall).toBeLessThanOrEqual((line ?? 0) + 0.02);
    }
    // At fit width on a phone both are hidden: the tall rows no longer shout over the rest of the form.
    expect(captionPx(18.4, PHONE)).toBeNull();
  });

  it('on a phone draws a caption at 13px or not at all', () => {
    for (const h of [5, 8, 10.7, 13.2, 15, 18.4, 30, 60]) {
      for (let z = 0.3; z <= 3; z += 0.05) {
        const px = captionPx(h, z, true);
        if (px !== null) expect(px).toBe(PHONE_CAPTION_PX);
      }
    }
    expect(captionPx(10.7, PHONE, true)).toBeNull();
    // Zoomed in to type an 8.8-point answer (183%), a one-line blank's caption shows; the desktop's 9 to 10px never does.
    expect(captionPx(10.7, 1.83, true)).toBe(PHONE_CAPTION_PX);
    expect(captionPx(10.7, 1.6, true)).toBeNull();
    expect(captionPx(10.7, 1.6)).toBe(CAPTION_MAX_PX);
  });

  it('keeps a phone caption within its share of the blank, as on a desktop', () => {
    for (const h of [5, 8, 10.7, 13.2, 18.4]) {
      for (let z = 0.3; z <= 3; z += 0.05) {
        const px = captionPx(h, z, true);
        if (px !== null) expect(px).toBeLessThanOrEqual(h * z * 0.7 + 1e-9);
      }
    }
  });
});

describe('typingZoom', () => {
  it('zooms an 8-point answer on a phone to show at 16px', () => {
    expect(typingZoom(8, PHONE)).toBeCloseTo(TYPING_PX / 8, 5);
  });

  it('caps the zoom for tiny text', () => {
    expect(typingZoom(6, PHONE)).toBe(MAX_TYPING_ZOOM);
    expect(typingZoom(8, PHONE, 1.5)).toBe(1.5);
  });

  it('leaves the zoom alone when the text already shows at about 16px or larger', () => {
    expect(typingZoom(12, 1.4)).toBeNull();
    expect(typingZoom(10, 1.58)).toBeNull();
  });

  it('never zooms out', () => {
    expect(typingZoom(10, 1.2)).toBeCloseTo(1.6, 5);
    expect(typingZoom(6, 2.6)).toBeNull();
    expect(typingZoom(8, 1.6, 1.5)).toBeNull();
  });

  it('ignores a size it cannot use', () => {
    expect(typingZoom(0, PHONE)).toBeNull();
    expect(typingZoom(Number.NaN, PHONE)).toBeNull();
  });
});

describe('typingRoom', () => {
  const phone = { left: 0, top: 0, right: 390, bottom: 844 };

  it('keeps room for the keyboard before it is up, below the page navigator', () => {
    const room = typingRoom({ area: phone, padTop: 60, padBottom: 96, view: phone, tallest: 844, native: false });
    expect(room.top).toBe(52);
    // Clear of an iPhone keyboard (336 points) before it arrives.
    expect(room.bottom).toBeLessThanOrEqual(844 - 336 - 8);
    expect(room.left).toBe(8);
    expect(room.right).toBe(382);
  });

  it('uses the visible height once the keyboard is up', () => {
    const room = typingRoom({ area: phone, padTop: 60, padBottom: 96, view: { ...phone, bottom: 508 }, tallest: 844, native: false });
    expect(room.bottom).toBe(500);
  });

  it('in the app, stays under its top controls and above its tool capsule riding on the keyboard', () => {
    const room = typingRoom({ area: phone, padTop: 115 + 60, padBottom: 106 + 24, view: { ...phone, bottom: 508 }, tallest: 844, native: true });
    expect(room.top).toBe(167);
    expect(room.bottom).toBe(508 - 80);
    // No keyboard yet: above where it will be, and above the capsule at rest.
    const before = typingRoom({ area: phone, padTop: 175, padBottom: 130, view: phone, tallest: 844, native: true });
    expect(before.bottom).toBeLessThanOrEqual(508 - 72);
  });

  it('follows a visual viewport that iOS has panned down', () => {
    const room = typingRoom({ area: phone, padTop: 175, padBottom: 130, view: { ...phone, top: 120, bottom: 628 }, tallest: 844, native: true });
    expect(room.top).toBe(120 + 167);
    expect(room.bottom).toBe(628 - 80);
  });

  it('leaves some room when the controls and keyboard would cover everything (a phone on its side)', () => {
    const side = { left: 0, top: 0, right: 844, bottom: 390 };
    const room = typingRoom({ area: side, padTop: 116, padBottom: 130, view: { ...side, bottom: 190 }, tallest: 390, native: true });
    expect(room.bottom - room.top).toBeGreaterThanOrEqual(64);
    expect(room.top).toBeGreaterThanOrEqual(0);
  });
});

describe('revealScroll', () => {
  const room = { left: 8, top: 52, right: 382, bottom: 456 };
  const scroll = { left: 100, top: 400 };
  const max = { left: 800, top: 3000 };

  it('does not move what is already in view', () => {
    expect(revealScroll({ left: 50, top: 100, right: 300, bottom: 180 }, room, scroll, max)).toEqual(scroll);
  });

  it('scrolls just far enough to bring a box up from under the keyboard', () => {
    expect(revealScroll({ left: 50, top: 600, right: 300, bottom: 680 }, room, scroll, max)).toEqual({ left: 100, top: 400 + 680 - 456 });
  });

  it('scrolls down to a box above the room', () => {
    expect(revealScroll({ left: 50, top: 10, right: 300, bottom: 90 }, room, scroll, max)).toEqual({ left: 100, top: 400 - 42 });
  });

  it('shows the start of a box too big for the room', () => {
    expect(revealScroll({ left: 200, top: 300, right: 900, bottom: 900 }, room, scroll, max)).toEqual({ left: 100 + 192, top: 400 + 248 });
  });

  it('stays within what can be scrolled', () => {
    expect(revealScroll({ left: -500, top: -900, right: -300, bottom: -850 }, room, scroll, max)).toEqual({ left: 0, top: 0 });
    expect(revealScroll({ left: 5000, top: 9000, right: 5100, bottom: 9050 }, room, scroll, max)).toEqual(max);
  });
});
