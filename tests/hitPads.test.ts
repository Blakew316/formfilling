import { describe, expect, it } from 'vitest';
import { hitPads, padsAmong } from '../src/ui/hitPads';

describe('hitPads', () => {
  it('grows a lone small box to the target size', () => {
    expect(hitPads([{ x: 100, y: 100, w: 6, h: 6 }], 36)).toEqual([{ t: 15, r: 15, b: 15, l: 15 }]);
  });

  it('leaves a box that is already big enough alone', () => {
    expect(hitPads([{ x: 0, y: 0, w: 120, h: 40 }], 36)).toEqual([{ t: 0, r: 0, b: 0, l: 0 }]);
  });

  it('only grows the short side of a wide blank', () => {
    const [p] = hitPads([{ x: 0, y: 50, w: 200, h: 10 }], 36);
    expect(p).toEqual({ t: 13, r: 0, b: 13, l: 0 });
  });

  it('stops halfway to a neighbour, so neighbouring targets never overlap', () => {
    const rects = [
      { x: 100, y: 100, w: 6, h: 6 },
      { x: 116, y: 100, w: 6, h: 6 },
    ];
    const [a, b] = hitPads(rects, 36);
    expect(a.r).toBe(5);
    expect(b.l).toBe(5);
    expect(rects[0].x + rects[0].w + a.r).toBeLessThanOrEqual(rects[1].x - b.l);
    // Free sides still grow in full.
    expect(a.l).toBe(15);
    expect(a.t).toBe(15);
  });

  it('respects a neighbour above or below', () => {
    const [a] = hitPads(
      [
        { x: 0, y: 0, w: 6, h: 6 },
        { x: 0, y: 10, w: 6, h: 6 },
      ],
      36,
    );
    expect(a.b).toBe(2);
  });

  it('ignores a neighbour far off to the side when limiting vertical growth', () => {
    const [a] = hitPads(
      [
        { x: 0, y: 0, w: 6, h: 6 },
        { x: 300, y: 10, w: 6, h: 6 },
      ],
      36,
    );
    expect(a.b).toBe(15);
  });

  it('gives no margin toward a neighbour that touches or overlaps it, so a tap on one never opens the other', () => {
    // Two lines of a contract on a phone: the upper blank's bottom sits a hair below the lower one's top.
    const [company, name] = hitPads(
      [
        { x: 94, y: 140, w: 112, h: 9.2 },
        { x: 89, y: 149.1, w: 68, h: 9 },
      ],
      36,
    );
    expect(company.b).toBe(0);
    expect(name.t).toBe(0);
    // Free sides still grow.
    expect(company.t).toBeGreaterThan(10);
    expect(name.b).toBeGreaterThan(10);
  });

  it('gives no margin toward an overlapping neighbour on the same line', () => {
    const [a, b] = hitPads(
      [
        { x: 0, y: 0, w: 6, h: 6 },
        { x: 5, y: 0, w: 6, h: 6 },
      ],
      36,
    );
    expect(a.r).toBe(0);
    expect(b.l).toBe(0);
  });

  it('sizes one control among others by the same rule, without moving theirs', () => {
    // A selected item's 22-pixel Remove button with a blank 6 pixels to its right and one 30 pixels below.
    const others = [
      { x: 128, y: 100, w: 60, h: 10 },
      { x: 90, y: 152, w: 60, h: 10 },
    ];
    expect(padsAmong({ x: 100, y: 100, w: 22, h: 22 }, others, 44)).toEqual({ t: 11, r: 3, b: 11, l: 11 });
    expect(padsAmong({ x: 100, y: 100, w: 22, h: 22 }, [], 44)).toEqual({ t: 11, r: 11, b: 11, l: 11 });
    expect(padsAmong({ x: 100, y: 100, w: 22, h: 22 }, others, 44)).toEqual(hitPads([{ x: 100, y: 100, w: 22, h: 22 }, ...others], 44)[0]);
  });
});
