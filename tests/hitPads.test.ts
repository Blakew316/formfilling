import { describe, expect, it } from 'vitest';
import { hitPads } from '../src/ui/hitPads';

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
});
