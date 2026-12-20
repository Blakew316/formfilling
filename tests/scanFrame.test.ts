/**
 * Scans read turned upright (src/pdf/scan.ts) are searched for blanks in the upright frame, and the
 * blanks put back on the page as shown (src/engine/scanFrame.ts), where they are drawn, typed into
 * and exported. A blank found on a page shown turned must land where the same blank on the upright
 * page lands once that page is turned.
 */
import { describe, expect, it } from 'vitest';
import { detectFields } from '../src/engine/detect';
import { turnPoint, type Turn } from '../src/engine/pages';
import { toShownPage, uprightPage, withReading } from '../src/engine/scanFrame';
import type { Field, Rect } from '../src/engine/types';
import { pageOf, word } from './fixtures/pageText';

/** A rectangle on a page `w` by `h` after the page is turned clockwise by `turn`. */
function turned(r: Rect, w: number, h: number, turn: Turn): Rect {
  const [ax, ay] = turnPoint(r.x, r.y, w, h, turn);
  const [bx, by] = turnPoint(r.x + r.w, r.y + r.h, w, h, turn);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

const close = (r: Rect) => ({ x: expect.closeTo(r.x, 3), y: expect.closeTo(r.y, 3), w: expect.closeTo(r.w, 3), h: expect.closeTo(r.h, 3) });

describe('the upright frame', () => {
  it('swaps width and height for a quarter turn and moves pictures and form fields into it', () => {
    const shown = { width: 792, height: 612, turn: 90 as Turn, widgets: [{ x: 700, y: 50, w: 40, h: 100 }], images: [{ x: 0, y: 0, w: 10, h: 20 }] };
    const up = uprightPage(shown);
    expect(up).toMatchObject({ width: 612, height: 792 });
    // Content turned clockwise: its top is at the right of the page as shown.
    expect(up.widgets).toEqual([close({ x: 50, y: 52, w: 100, h: 40 })]);
    expect(up.images).toEqual([close({ x: 0, y: 782, w: 20, h: 10 })]);
  });

  it('leaves an upright page as it is', () => {
    const page = { width: 612, height: 792, widgets: [{ x: 1, y: 2, w: 3, h: 4 }] };
    expect(uprightPage(page)).toBe(page);
  });

  it('puts blanks back on the page as shown, with the writing line inside the box', () => {
    for (const turn of [90, 180, 270] as Turn[]) {
      const shown = { width: turn === 180 ? 612 : 792, height: turn === 180 ? 792 : 612, turn };
      const field = { rect: { x: 72, y: 90, w: 200, h: 14 }, baseline: 102, captionRect: { x: 40, y: 92, w: 30, h: 10 }, slots: [{ x: 80, w: 40 }] } as Field;
      toShownPage([field], shown);
      expect(field.rect).toEqual(close(turned({ x: 72, y: 90, w: 200, h: 14 }, 612, 792, turn)));
      expect(field.captionRect).toEqual(close(turned({ x: 40, y: 92, w: 30, h: 10 }, 612, 792, turn)));
      expect(field.baseline).toBeGreaterThanOrEqual(field.rect.y);
      expect(field.baseline).toBeLessThanOrEqual(field.rect.y + field.rect.h);
      expect(field.slots).toBeUndefined();
    }
  });
});

describe('detection on a page shown turned', () => {
  // A blank as the upright copy of a scan reads: a label and a run of underscores.
  const items = [word('Name:', 72, 100), word('____________________', 104, 100), word('Date:', 72, 140), word('__________', 104, 140)];
  const upright = detectFields([pageOf(items)]).fields;

  it('finds the blanks of the upright copy', () => {
    expect(upright.map((f) => f.label)).toEqual(['Name', 'Date']);
  });

  it.each([90, 180, 270] as Turn[])('puts each blank where the upright one lands once turned %i degrees', (turn) => {
    const quarter = turn !== 180;
    const page = { ...pageOf(items), width: quarter ? 792 : 612, height: quarter ? 612 : 792, turn };
    const found = detectFields([page]).fields;
    expect(found.map((f) => [f.label, f.kind])).toEqual(upright.map((f) => [f.label, f.kind]));
    found.forEach((f, i) => expect(f.rect).toEqual(close(turned(upright[i].rect, 612, 792, turn))));
  });

  it('leaves a blank under one of the page own form fields to that field', () => {
    const turn: Turn = 90;
    const widget = turned(upright[0].rect, 612, 792, turn);
    const found = detectFields([{ ...pageOf(items), width: 792, height: 612, turn, widgets: [widget] }]).fields;
    expect(found.map((f) => f.label)).toEqual(['Date']);
  });
});

describe('what a page gets from reading its scan', () => {
  const picture = { width: 792, height: 612, items: [], rules: { h: [], v: [], boxes: [] } };
  const reading = { items: pageOf([word('Name', 72, 100)]).items, rules: { h: [{ y: 100, x1: 110, x2: 300 }], v: [], boxes: [] }, skew: 0.01 };

  it('takes the words and lines read, with the turn they were read at', () => {
    expect(withReading(picture, reading)).toMatchObject({ items: reading.items, rules: reading.rules, skew: 0.01 });
    expect(withReading(picture, { ...reading, turn: 180 })).toMatchObject({ items: reading.items, turn: 180 });
  });

  it.each([90, 270] as Turn[])('leaves a page whose content stays turned %i degrees unread', (turn) => {
    // Blanks there would stand across the lines as shown, and level answers could not run along them.
    expect(withReading(picture, { ...reading, turn })).toBe(picture);
  });
});
