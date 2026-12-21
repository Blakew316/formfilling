/**
 * Writing lines named by words printed above them, rather than on their row or under them.
 *
 * A ruled form often prints each box's caption at the top of the box: "3a Your name (first name, initial,
 * and last name)" just under one rule, room to write under it, and the next rule closing the box. The
 * lower rule is the box's writing line and the caption at the top names it; the same words are no
 * signature line's caption under the rule above, which is only the box's top edge. Rows are read this way
 * only where they are plainly boxes: captions numbered as items (as tax forms number them), walls drawn
 * from rule to rule between a row's boxes, or a top rule with words on it (no writing line itself).
 *
 * A caption ending in ":" or "▶" printed higher than a rule's row, just left of where the rule starts
 * ("If yes, please describe:" a line above the rule), names the open room beside it down to the rule.
 *
 * Pure helpers for ruleBlanks.ts, which uses them before and after it reads the words under lone rules.
 */
import { firstSentence } from './classify';
import { tidyCaption, type Piece } from './rowText';
import type { HLine, Span } from './ruleSpans';
import { onRow, rectOf, type Mark } from './ruleWords';
import type { Rect, Rules } from './types';

type VLine = Rules['v'][number];

/** An item number opening a caption: "3a", "12", "4.", "(2)", "B.". */
export const ITEM = /^(?:\(?\d{1,2}[a-z]?[.)]?|[A-Z][.)])(?=\s|$)/;

/** A stretch of a writing line, the words that name it and where its room starts above the line. */
export interface Named {
  a: number;
  b: number;
  caption: string;
  captionRect: Rect;
  /** The top of the room to write in: just under the caption, or level with a caption beside it. */
  top: number;
}

/** A box-top caption as a title: no item number, and only its first sentence ("See instructions." goes). */
export function boxCaption(text: string): string {
  return tidyCaption(firstSentence(text.replace(ITEM, '').trim())).text;
}

/** The smallest rectangle around some printed pieces. */
function around(ps: Piece[]): Rect {
  const rs = ps.map(rectOf);
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}

/**
 * The boxes a lone rule closes, each named by the caption at its top, or undefined when the rule closes no
 * captioned boxes. `used` collects the caption pieces, which then name nothing under the rule above.
 */
export function boxesClosed(s: Span, lines: HLine[], vs: VLine[], pieces: Piece[], marks: Mark[], used: Set<Piece>): Named[] | undefined {
  const y = s.line.y;
  const top = lines.filter((l) => l !== s.line && l.y < y - 12 && l.y > y - 60 && l.x1 < s.b - 4 && l.x2 > s.a + 4).sort((p, q) => q.y - p.y)[0];
  if (!top) return undefined;
  const lo = Math.max(s.a, top.x1);
  const hi = Math.min(s.b, top.x2);
  if (hi - lo < 14) return undefined;
  const spans = vs.filter((v) => v.x > lo + 4 && v.x < hi - 4 && v.y1 <= top.y + 3 && v.y2 >= y - 3);
  const walls = [...new Set(spans.map((v) => Math.round(v.x)))].sort((p, q) => p - q);
  const inside = pieces.filter((p) => p.baseline > top.y + 1 && p.baseline < y - 1 && p.x1 > lo + 1 && p.x0 < hi - 1);
  if (!inside.length) return undefined;
  const numbered = inside.some((p) => ITEM.test(p.text) && p.baseline - top.y <= p.fontSize * 1.6 + 2);
  // Walls drawn row by row (not one frame down a whole block) make each row a row of boxes.
  const rowWalls = spans.some((v) => Math.abs(v.y1 - top.y) <= 3 || Math.abs(v.y2 - y) <= 3);
  const worded = pieces.some((p) => onRow(p.baseline, p.fontSize, top.y) && p.x1 > lo && p.x0 < hi);
  if (!numbered && !rowWalls && !worded) return undefined;
  const cuts = [lo, ...walls, hi];
  const out: Named[] = [];
  const taken: Piece[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [x0, x1] = [cuts[i], cuts[i + 1]];
    const mine = inside.filter((p) => p.x0 >= x0 - 2 && p.x0 < x1 - 2).sort((p, q) => p.baseline - q.baseline || p.x0 - q.x0);
    if (!mine.length) continue;
    const first = mine[0];
    const last = Math.max(...mine.map((p) => p.baseline));
    const fs = first.fontSize;
    // The caption hugs the box's top, takes at most about three lines, and leaves room to write under it.
    if (first.baseline - top.y > fs * 1.6 + 2 || last - first.baseline > fs * 2.6 || y - last < Math.max(8, fs * 1.1)) continue;
    // A checkbox in the box makes it a question to tick, not a box to write in.
    if (marks.some((m) => m.baseline > top.y && m.baseline < y + 1 && m.x1 > x0 && m.x0 < x1)) continue;
    // Without a wall between them, captions set far apart on the box's top line each head a box of their own.
    // An item number starts a box too, and the words after it are its caption ("4b   Spouse’s SSN").
    const heads: { x0: number; x1: number }[] = [];
    for (const p of mine.filter((q) => Math.abs(q.baseline - first.baseline) < 2)) {
      const prev = heads[heads.length - 1];
      if (!prev || p.x0 - prev.x1 > fs * 3 || ITEM.test(p.text)) heads.push({ x0: p.x0, x1: p.x1 });
      else prev.x1 = p.x1;
    }
    // Inside the box's walls, clear of the box beside it.
    const starts = heads.map((h, k) => (k === 0 ? x0 + 1 : h.x0 - 5));
    heads.forEach((_, k) => {
      const a = starts[k];
      const b = k + 1 < heads.length ? starts[k + 1] - 1 : x1 - 1;
      const words = mine.filter((p) => p.x0 >= a - 2 && p.x0 < b);
      const text = boxCaption(words.map((p) => p.text).join(' '));
      if (!/\p{L}/u.test(text)) return;
      const bottom = Math.max(...words.map((p) => p.baseline + p.fontSize * 0.3));
      out.push({ a, b, caption: text, captionRect: around(words), top: Math.min(bottom, y - 8) });
      taken.push(...words);
    });
  }
  if (!out.length) return undefined;
  for (const p of taken) used.add(p);
  return out;
}

/**
 * The open room beside a caption that ends in ":" or "▶" and stands higher than a lone rule's row, just
 * left of where the rule starts ("If yes, please describe:" a line above), down to the rule; undefined when
 * no such caption stands there or anything is printed or ruled in the room.
 */
export function roomBeside(s: Span, lines: HLine[], pieces: Piece[]): Named | undefined {
  const y = s.line.y;
  const cap = pieces
    .filter((p) => p.x1 <= s.a + 2 && s.a - p.x1 <= 24 && /(?::|[▶►])\s*$/.test(p.text) && !onRow(p.baseline, p.fontSize, y) && p.baseline < y && y - p.baseline <= p.fontSize * 3.2)
    .sort((p, q) => q.baseline - p.baseline)[0];
  if (!cap) return undefined;
  const top = cap.baseline - cap.fontSize;
  if (pieces.some((p) => p !== cap && p.baseline > top && p.baseline < y + 1 && p.x1 > s.a + 2 && p.x0 < s.b - 2)) return undefined;
  if (lines.some((l) => l !== s.line && l.y > top && l.y < y - 2 && l.x1 < s.b - 4 && l.x2 > s.a + 4)) return undefined;
  const text = tidyCaption(cap.text).text;
  return /\p{L}/u.test(text) ? { a: s.a, b: s.b, caption: text, captionRect: rectOf(cap), top } : undefined;
}
