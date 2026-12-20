/**
 * Printed blanks on a PDF that has its own form fields: where a form field is the place to write, the
 * printed blank under it is dropped, and where one covers only part of a printed line, the rest of the line
 * is still a blank. Called by detect.ts for every page that has form fields.
 */
import type { Field, Rect } from './types';

/**
 * The part of a blank left to write on beside the PDF's own form fields, or undefined when they are the
 * place to write it. A printed line or underscores is theirs when they cover over half of it as printed, on
 * its row, or leave less than a short answer's room; one over only part of it (a date field at the end of a
 * signature line) leaves the rest, which the blank shrinks to. The room after a label, a cell or a box is a
 * form field's when one sits in it or right against it.
 */
export function leftToWrite(f: Pick<Field, 'rect' | 'source'>, widgets: Rect[], minRoom: number): Rect | undefined {
  const r = f.rect;
  if (f.source !== 'line' && f.source !== 'underscore') {
    const taken = widgets.some((w) => Math.min(r.y + r.h, w.y + w.h) > Math.max(r.y, w.y) && Math.min(r.x + r.w, w.x + w.w) - Math.max(r.x, w.x) > 0.4 * Math.min(r.w, w.w));
    return taken ? undefined : r;
  }
  const spans = widgets
    .filter((w) => Math.min(r.y + r.h, w.y + w.h) - Math.max(r.y, w.y) > 0.3 * Math.min(r.h, w.h))
    .map((w) => [Math.max(r.x, w.x), Math.min(r.x + r.w, w.x + w.w)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  if (!spans.length) return r;
  let covered = 0;
  let reach = r.x;
  let gap = [r.x, r.x];
  for (const [a, b] of spans) {
    if (a - reach > gap[1] - gap[0]) gap = [reach, a];
    if (b > reach) {
      covered += b - Math.max(a, reach);
      reach = b;
    }
  }
  if (r.x + r.w - reach > gap[1] - gap[0]) gap = [reach, r.x + r.w];
  if (covered > 0.5 * r.w || gap[1] - gap[0] < minRoom) return undefined;
  const x1 = gap[0] > r.x ? gap[0] + 4 : r.x;
  const x2 = gap[1] < r.x + r.w ? gap[1] - 4 : r.x + r.w;
  return { ...r, x: x1, w: x2 - x1 };
}
