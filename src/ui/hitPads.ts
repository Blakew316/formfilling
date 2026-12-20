/**
 * Touch targets for blanks. A check box or initials box shrinks to a few pixels on a phone; each
 * blank gets an invisible margin that brings it up to `target` pixels, but never more than half the
 * gap to a neighbouring blank, so a tap always lands on the blank nearest to it. The same rule sizes
 * the margin of a selected item's Remove button among the blanks and items round it.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Pads {
  t: number;
  r: number;
  b: number;
  l: number;
}

const NONE: Pads = { t: 0, r: 0, b: 0, l: 0 };

/** Margins for each rect, in the same units as the rects. */
export function hitPads(rects: Rect[], target: number): Pads[] {
  return rects.map((_, i) => padsOf(rects, i, target));
}

/** Margins for one control among `others` that take taps too; they keep their own targets. */
export function padsAmong(box: Rect, others: Rect[], target: number): Pads {
  return padsOf([box, ...others], 0, target);
}

function padsOf(rects: Rect[], i: number, target: number): Pads {
  const a = rects[i];
  const ex = Math.max(0, (target - a.w) / 2);
  const ey = Math.max(0, (target - a.h) / 2);
  if (!ex && !ey) return NONE;
  let { t, r, b, l } = { t: ey, r: ex, b: ey, l: ex };
  rects.forEach((o, j) => {
    if (j === i) return;
    // Overlapping by a hair (detected rects on neighbouring lines often do): no margin toward it on the
    // side where they meet, or the later blank's margin covers the first and takes its taps.
    const px = Math.min(a.x + a.w, o.x + o.w) - Math.max(a.x, o.x);
    const py = Math.min(a.y + a.h, o.y + o.h) - Math.max(a.y, o.y);
    if (px > 0 && py > 0) {
      if (py <= px) {
        if (o.y + o.h / 2 > a.y + a.h / 2) b = 0;
        else t = 0;
      } else if (o.x + o.w / 2 > a.x + a.w / 2) r = 0;
      else l = 0;
      return;
    }
    // Side by side: the neighbour shares rows with the grown box.
    if (o.y < a.y + a.h + ey && o.y + o.h > a.y - ey) {
      if (o.x >= a.x + a.w) r = Math.min(r, (o.x - a.x - a.w) / 2);
      else if (o.x + o.w <= a.x) l = Math.min(l, (a.x - o.x - o.w) / 2);
    }
    // Stacked: the neighbour shares columns with the grown box.
    if (o.x < a.x + a.w + ex && o.x + o.w > a.x - ex) {
      if (o.y >= a.y + a.h) b = Math.min(b, (o.y - a.y - a.h) / 2);
      else if (o.y + o.h <= a.y) t = Math.min(t, (a.y - o.y - o.h) / 2);
    }
  });
  return { t, r, b, l };
}
