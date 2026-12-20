/**
 * Whether a page prints its fields' captions under them ("__________" over "First Name"), as some rental and
 * employment forms do, rather than over them. Read from the fields whose own names are real descriptions: on
 * such a page the line under a field speaks of the same thing as its name, and the line over it does not (it
 * is the caption of the row above).
 */
import type { Word } from './pageWords';
import type { FormWidget, Rect } from './types';
import { describes, nameHint, sameSubject } from './widgetKinds';

/** The text of the nearest printed line that passes `near`, within the field's width (starting from its left edge). */
function lineNear(words: Word[], r: Rect, near: (x: Word) => boolean, up: boolean): string {
  const cands = words.filter((x) => near(x) && x.x1 > r.x + 1 && x.x0 >= r.x - 6 && x.x0 < r.x + r.w * 0.6);
  if (!cands.length) return '';
  const y = up ? Math.max(...cands.map((x) => x.baseline)) : Math.min(...cands.map((x) => x.baseline));
  return words
    .filter((x) => Math.abs(x.baseline - y) < 1.5 && x.x1 > r.x - 6 && x.x0 < r.x + r.w + 6)
    .sort((a, b) => a.x0 - b.x0)
    .map((x) => x.text)
    .join(' ');
}

/** True when most text fields with a descriptive name find it echoed in the line under them, not the line over them. */
export function captionsUnder(words: Word[], widgets: FormWidget[]): boolean {
  let under = 0;
  let over = 0;
  for (const w of widgets) {
    const hint = nameHint(w);
    if (w.type !== 'text' || !describes(hint)) continue;
    const r = w.rect;
    const bottom = r.y + r.h;
    const below = lineNear(words, r, (x) => x.baseline > bottom + 0.5 && x.baseline < bottom + 2.4 * x.fontSize, false);
    const above = lineNear(words, r, (x) => x.baseline < r.y + 0.45 * Math.min(r.h, 20) && x.baseline > r.y - 2.6 * x.fontSize - 2, true);
    const b = !!below && sameSubject(hint, below, true);
    const a = !!above && sameSubject(hint, above, true);
    if (b && !a) under++;
    else if (a && !b) over++;
  }
  return under >= 4 && under > 3 * over;
}
