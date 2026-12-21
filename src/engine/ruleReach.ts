/**
 * A caption that points at its writing line from across the row. Forms often set their captions in a
 * column and start every row's rule at one place ("Individual Employed:   ________", "Address:
 * ________"), so a short caption ends far from its rule. ruleBlanks.ts names a rule from the words just
 * before it; a caption ending in ":" or "▶" still names one further off along its row when nothing stands
 * between them and nothing printed over or under the rule names it instead. A whole "Label:" close to its
 * rule is left to detect.ts, which reads it with the room after it. Also tells which words under a rule
 * caption it: a row of short captions does, labels heading the cells under them do not.
 *
 * Pure helpers for ruleBlanks.ts.
 */
import { cellBottom, LABEL_ONLY } from './labelRoom';
import { CONNECTOR, type Glyph, type Piece } from './rowText';
import type { HLine, Span } from './ruleSpans';
import { ITEM } from './ruleBands';
import { onRow } from './ruleWords';
import type { Rect } from './types';

/** How far, in points, a pointing caption reaches along its row to the rule it names. */
const REACH = 200;

/** Words that point at what follows them on the row: a colon or an arrow. */
const POINTING = /[:▶►]\s*$/;

/**
 * True when a piece names something of its own: it points along its own row ("Job Title:"), opens a
 * numbered item ("2. Are you…"), or sits on a rule of its row. Such words under or over a rule are no
 * caption of that rule.
 */
function ownRow(p: Piece, lines: HLine[]): boolean {
  return POINTING.test(p.text) || ITEM.test(p.text) || lines.some((l) => onRow(p.baseline, p.fontSize, l.y) && l.x1 <= p.x1 && l.x2 >= p.x0);
}

/**
 * True when a whole "Label:" on its own makes the blank of a rule starting soon after it, as detect.ts
 * reads one with the room after it: the label path names it with the label's own kind and confidence.
 */
function labelsOwn(p: Piece, y: number, a: number): boolean {
  const seg = p.seg;
  return p.start === 0 && p.text === seg.text.trim() && LABEL_ONLY.test(seg.text) && y >= seg.baseline - 1 && y <= seg.baseline + seg.fontSize * 0.6 && a <= seg.right + 80;
}

/**
 * The caption that names a rule from across its row: the nearest words left of the stretch, ending in ":"
 * or "▶", at most REACH points away, with no other blank, checkbox or glyph between them, no words right
 * after the stretch, and no free words printed just over or under it (a signature line under "Landlord:" is
 * named by its own words, a tick line by the choice after it). A whole "Label:" close enough to read with
 * the room after it is left to detect.ts.
 */
export function farCaption(s: Span, spans: Span[], pieces: Piece[], lines: HLine[], glyphs: Glyph[], boxes: Rect[]): Piece | undefined {
  const y = s.line.y;
  const p = pieces.filter((q) => onRow(q.baseline, q.fontSize, y) && q.x1 <= s.a + 2).sort((q, r) => r.x1 - q.x1)[0];
  if (!p || !POINTING.test(p.text) || s.a - p.x1 > REACH || labelsOwn(p, y, s.a)) return undefined;
  if (spans.some((o) => o !== s && Math.abs(o.line.y - y) < 1 && o.b <= s.a + 1 && o.b > p.x1 - 2)) return undefined;
  if (glyphs.some((g) => onRow(g.baseline, g.fontSize, y) && g.x >= p.x1 - 1 && g.x + g.w <= s.a + 1)) return undefined;
  if (boxes.some((b) => b.w <= 14 && b.h <= 14 && Math.abs(b.y + b.h - y) < 4 && b.x >= p.x1 - 1 && b.x + b.w <= s.a + 1)) return undefined;
  // Words right after the rule name it ("____ Full-time"), unless they point on to a blank of their own.
  const after = pieces.find((q) => onRow(q.baseline, q.fontSize, y) && q.x0 >= s.b - 2 && q.x0 - s.b <= Math.max(14, s.fontSize * 1.6));
  if (after && !POINTING.test(after.text)) return undefined;
  const free = (q: Piece) => q !== p && q.x0 < s.b && q.x1 > s.a - 4 && !ownRow(q, lines);
  const under = pieces.some((q) => free(q) && q.baseline > y + q.fontSize * 0.4 && q.baseline - y < q.fontSize * 1.6 + 2);
  const over = pieces.some((q) => free(q) && q.baseline < y - 1 - q.fontSize * 0.75 && y - q.baseline < q.fontSize * 1.7);
  return under || over ? undefined : p;
}

/**
 * The caption of a row whose rule carries a joining word at its start ("Dates of Employment:  from ____
 * to ____"): the nearest words before that word ending in ":", which say what the parts are of.
 */
export function rowLead(word: Piece, pieces: Piece[]): string | undefined {
  if (!CONNECTOR.test(word.text.trim())) return undefined;
  const before = pieces.filter((q) => Math.abs(q.baseline - word.baseline) < 2 && q.x1 <= word.x0 + 1).sort((q, r) => r.x1 - q.x1);
  for (const q of before) {
    if (/:\s*$/.test(q.text)) return q.text;
    if (!CONNECTOR.test(q.text.trim())) return undefined;
  }
  return undefined;
}

/**
 * True when the words printed under a rule are its own captions, set one under each blank of a row
 * ("Street   Apt. #   Town/City   State   Zip"): each short, none an item number or a checkbox's choice.
 * Such a rule is named by them even when it sits right under another blank of the same length, which a
 * second line of that blank would otherwise be.
 */
export function captionsUnder(below: Piece[], marks: { x0: number; x1: number; baseline: number }[]): boolean {
  return (
    below.length > 0 &&
    below.every(
      (p) =>
        p.text.trim().split(/\s+/).length <= 3 &&
        !ITEM.test(p.text) &&
        !marks.some((m) => Math.abs(m.baseline - p.baseline) < 3 && m.x1 <= p.x0 + 1 && p.x0 - m.x1 < 12),
    )
  );
}

/**
 * True when the words under a rule are labels heading the cells under it ("LAST NAME:  FIRST NAME:" between
 * the rule and the next): each ends in a colon and has a cell bottom under it, so each names the room in its
 * own cell, not the rule above them.
 */
export function headCells(below: Piece[], lines: HLine[]): boolean {
  return below.every((p) => /:\s*$/.test(p.text) && cellBottom(p.seg, lines) !== undefined);
}
