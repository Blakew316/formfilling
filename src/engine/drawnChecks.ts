/**
 * Checkboxes drawn as squares that grid.ts passes over, and squares taken so far that are no checkbox.
 *
 * grid.ts takes a drawn square of 4–14pt when a word follows it within 12pt and nothing else overlaps it.
 * Forms also draw bigger squares (an 18pt box before "US Citizen"), squares as four strokes ("1 ☐ Individual
 * income tax returns"), squares after their option ("Single ☐ Married ☐", "Telephone No. ☐"), squares at the
 * end of a row of leader dots ("… check here . . . . ☐"), squares over their option (a box over "YES"), and
 * wide boxes before a Yes and a No ("[______] YES [______] NO"). A square counts once words make it a choice;
 * one with printed text inside (a circled number) or a rule run into its middle (an arrowhead) is none, and
 * neither is a square grid.ts guessed beside a Yes or a No where the form drew its square on the word's other
 * side, or where the guess falls on printed text (the "No." of "CAF No.").
 * Called by detect.ts after grid.ts, before checkboxes.ts names every checkbox.
 */
import type { Candidate } from './detect';
import type { Glyph, Piece } from './rowText';
import { drawnSquares, isSquare, strokeRects, type Drawn } from './squares';
import type { Segment } from './textModel';
import type { Rect, Rules } from './types';

const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const meets = (a: Rect, b: Rect) => overlap(a, b) > 0;
const sameRect = (a: Rect, b: Rect) => overlap(a, b) > 0.5 * Math.max(a.w * a.h, b.w * b.h);

/** A mark someone made in a box, which is no printed text inside it. */
const MARK = /^[xX✓✔✗✘√]$/;
/** A word that answers Yes or No. */
export const YES_NO = /^(?:yes|no|y|n)$/i;
/** Squares up to this size are too small to write in: a word beside them on either side makes them a choice. */
const SMALL = 12.5;
/**
 * The end of a row that leads into a box at its end: leader dots, a last dot set apart from its word where the
 * line had room for one ("… business days . ☐"), or an arrow, maybe with the box's letter ("…… A").
 */
const LEADER = /(?:(?:\.\s?){3,}|\s\.|…|[▶►→➔▸»])\s*(?:\(?[A-Z\d]{1,2}\)?)?\s*$/;
/** An instruction to tick the box that follows. */
const CHECK_CUE = /\bcheck(?:\s+(?:here|this\s+box|box(?:\s+here)?|one|all(?:\s+that\s+apply)?))?\)?\s*:?\s*$/i;

/** Middle of a piece's letters, up from its baseline. */
const mid = (p: Piece) => p.baseline - p.fontSize * 0.35;

/** A piece set level with the square: its letters' middle within about half the square's height of the square's. */
const level = (q: Rect, p: Piece) => Math.abs(mid(p) - (q.y + q.h / 2)) <= Math.max(q.h * 0.5, p.fontSize * 0.45);

/** The nearest words level with a square on each side, and how far each is from it. */
interface Sides {
  left?: Piece;
  right?: Piece;
  gapL: number;
  gapR: number;
}

function sides(q: Rect, pieces: Piece[]): Sides {
  const s: Sides = { gapL: Infinity, gapR: Infinity };
  for (const p of pieces) {
    if (!level(q, p)) continue;
    if (p.x0 >= q.x + q.w - 1 && p.x0 - (q.x + q.w) < s.gapR) Object.assign(s, { right: p, gapR: p.x0 - (q.x + q.w) });
    else if (p.x1 <= q.x + 1 && q.x - p.x1 < s.gapL) Object.assign(s, { left: p, gapL: q.x - p.x1 });
  }
  return s;
}

const tightRight = (q: Rect, s: Sides) => !!s.right && s.gapR <= Math.max(7, s.right.fontSize * 0.9, q.w * 0.5);
const tightLeft = (q: Rect, s: Sides) => !!s.left && s.gapL <= Math.max(6, s.left.fontSize * 0.7, q.w * 0.45);

/** Printed characters inside the square, other than a tick or cross someone made there. */
export function textInside(q: Rect, pieces: Piece[]): boolean {
  for (const p of pieces) {
    if (p.baseline - p.fontSize * 0.75 > q.y + q.h || p.baseline < q.y || p.x1 < q.x || p.x0 > q.x + q.w) continue;
    const cy = mid(p);
    if (cy <= q.y + q.h * 0.1 || cy >= q.y + q.h * 0.9) continue;
    for (let i = 0; i < p.text.length; i++) {
      if (p.text[i] === ' ' || MARK.test(p.text[i])) continue;
      const cx = (p.seg.x0[p.start + i] + p.seg.x1[p.start + i]) / 2;
      if (cx > q.x + q.w * 0.12 && cx < q.x + q.w * 0.88) return true;
    }
  }
  return false;
}

/** A rule run into the square's middle from outside it: the head of an arrow, not a box. */
function arrowHead(q: Rect, rules: Rules | undefined): boolean {
  const h = rules?.h.some((l) => l.y > q.y + q.h * 0.25 && l.y < q.y + q.h * 0.75 && ((l.x1 < q.x - 3 && l.x2 > q.x + q.w * 0.3) || (l.x2 > q.x + q.w + 3 && l.x1 < q.x + q.w * 0.7)));
  const v = rules?.v.some((l) => l.x > q.x + q.w * 0.25 && l.x < q.x + q.w * 0.75 && ((l.y1 < q.y - 3 && l.y2 > q.y + q.h * 0.3) || (l.y2 > q.y + q.h + 3 && l.y1 < q.y + q.h * 0.7)));
  return !!h || !!v;
}

/**
 * The closed loops of letters drawn as outlines (the eye of an e, the bowl of a d) that the page's small square
 * paths take in: five or more shapes under 8pt and of uneven height along one line, with no text on that line
 * near them. A row of real boxes keeps one height, or has its words beside it.
 */
function letterLoops(q: Rect, boxes: Rect[], pieces: Piece[]): boolean {
  if (Math.max(q.w, q.h) >= 8) return false;
  const cy = q.y + q.h / 2;
  const run = boxes.filter((o) => Math.max(o.w, o.h) < 8 && Math.abs(o.y + o.h / 2 - cy) <= 2.5 && Math.abs(o.x - q.x) <= 100);
  const hs = run.map((o) => o.h);
  if (run.length < 5 || Math.max(...hs) - Math.min(...hs) < 1) return false;
  return !pieces.some((p) => level(q, p) && p.x1 > q.x - 24 && p.x0 < q.x + q.w + 24);
}

/**
 * The short word printed just under (or over) a square's middle, with no other line between: the "YES" under
 * its box in a Yes / No column. Undefined when the nearest line there has no word across the middle.
 */
export function wordBy(q: Rect, pieces: Piece[], where: 'below' | 'above'): { text: string; rect: Rect; alone: boolean } | undefined {
  const cx = q.x + q.w / 2;
  const lines = pieces
    .filter((p) => {
      if (p.x1 < q.x - q.w || p.x0 > q.x + q.w * 2) return false;
      const top = p.baseline - p.fontSize * 0.75;
      return where === 'below' ? top >= q.y + q.h - 1.5 && top - (q.y + q.h) <= Math.max(q.h * 0.7, 9) : p.baseline <= q.y + 1.5 && q.y - p.baseline <= Math.max(q.h * 1.1, 12);
    })
    .sort((a, b) => (where === 'below' ? a.baseline - b.baseline : b.baseline - a.baseline));
  for (const p of lines) {
    for (const m of p.text.matchAll(/\S+/g)) {
      const a = p.seg.x0[p.start + m.index];
      const b = p.seg.x1[p.start + m.index + m[0].length - 1];
      if (b < cx - q.w * 0.35 || a > cx + q.w * 0.35) continue;
      const text = m[0].replace(/[.:,;]+$/, '');
      if (text.length > 14 || !/\p{L}/u.test(text)) return undefined;
      // `alone`: the word is a label of its own, not one word of a line of prose under the square.
      return { text, rect: { x: a, y: p.baseline - p.fontSize * 0.8, w: b - a, h: p.fontSize }, alone: p.text.trim().split(/\s+/).length <= 3 };
    }
    if (p.x0 <= cx && p.x1 >= cx) return undefined;
  }
  return undefined;
}

/** The first word of a piece, without its punctuation. */
const firstWord = (p: Piece | undefined) => p?.text.trim().split(/\s+/)[0].replace(/[.:,;!?]+$/, '') ?? '';
/** The last word of a piece, without its punctuation. */
const lastWord = (p: Piece | undefined) => p?.text.trim().split(/\s+/).pop()?.replace(/[.:,;!?]+$/, '') ?? '';

/** Why a drawn square is a checkbox: the side its words are on, or the lead into it. */
type Reason = 'right' | 'left' | 'below' | 'above' | 'lead' | 'bar';

/**
 * Whether the words round a drawn square make it a checkbox, and which words. `row` holds the squares level
 * with it and the words beside each, so a row of boxes set after their options counts as one pattern.
 */
function chosen(q: Drawn, s: Sides, row: { q: Drawn; s: Sides }[], pieces: Piece[], between: (x0: number, x1: number) => boolean): Reason | undefined {
  if (q.bar) {
    // A wide box is a choice only beside a Yes or a No, with the other answer's box on its row.
    const word = tightRight(q, s) && s.gapR <= Math.max(4, s.right!.fontSize * 0.5) ? firstWord(s.right) : '';
    if (!YES_NO.test(word)) return undefined;
    const other = row.some((o) => o.q !== q && o.q.bar && tightRight(o.q, o.s) && YES_NO.test(firstWord(o.s.right)) && firstWord(o.s.right).toLowerCase()[0] !== word.toLowerCase()[0]);
    return other ? 'bar' : undefined;
  }
  const right = tightRight(q, s);
  const left = tightLeft(q, s);
  if (right && (!left || s.gapR <= s.gapL)) return 'right';
  // Boxes set after their options: each has words nearer its left than its right, in a row of two or more.
  const after = (o: { q: Drawn; s: Sides }) => !!o.s.left && o.s.gapL <= Math.max(24, o.s.left.fontSize * 2.6) && o.s.gapL < o.s.gapR && !o.q.bar;
  const pattern = after({ q, s }) && row.filter((o) => after(o) && Math.abs(o.q.h - q.h) <= 2).length >= 2;
  if (left) {
    const text = s.left!.text.trim();
    if (Math.max(q.w, q.h) <= SMALL || pattern || CHECK_CUE.test(text) || /\?$/.test(text) || YES_NO.test(lastWord(s.left))) return 'left';
  }
  if (pattern) return 'left';
  // Squares too small to write in need words on their own line: the loops of letters drawn as outlines are no box.
  if (!isSquare(q)) return undefined;
  // A box over its option ("YES" under it): a Yes or a No, or one of a row of boxes each over a word of its own.
  for (const where of ['below', 'above'] as const) {
    const word = !s.right && !left ? wordBy(q, pieces, where) : undefined;
    if (word && (YES_NO.test(word.text) || (where === 'below' && word.alone && row.some((o) => o.q !== q && wordBy(o.q, pieces, 'below')?.alone)))) return where;
  }
  // The end of a row that leads into the box: leader dots or an arrow close by, or "check here" with nothing
  // between. The dots are no words, so the row's segment, which keeps them, is read up to where it stops.
  if (s.left && !between(s.left.x1, q.x)) {
    const seg = s.left.seg;
    const whole = seg.right <= q.x + 1;
    const text = (whole ? seg.text : s.left.text).trimEnd();
    const gap = q.x - (whole ? seg.right : s.left.x1);
    if ((LEADER.test(text) && gap <= 40) || (CHECK_CUE.test(text) && gap <= 130)) return 'lead';
  }
  return undefined;
}

/**
 * The square grid.ts guesses before a Yes or a No it found no drawn square for, if this check is one: the
 * segment and where its word starts.
 */
function guessed(f: Candidate, segs: Segment[]): { seg: Segment; at: number; word: string } | undefined {
  for (const s of segs) {
    if (Math.abs(s.baseline + s.fontSize * 0.03 - f.baseline) > 0.05 || Math.abs(f.rect.w - s.fontSize * 0.76) > 0.05) continue;
    for (const m of s.text.matchAll(/(?<![A-Za-z])(Yes|No)(?![A-Za-z])/g)) {
      if (Math.abs(s.x0[m.index] - s.fontSize * 1.03 - f.rect.x) < 0.05) return { seg: s, at: m.index, word: m[1] };
    }
  }
  return undefined;
}

/**
 * The page's fields with the drawn checkboxes grid.ts missed added, and squares that are no checkbox taken
 * out: a drawn square with text inside, an arrow run into it, or among the loops of outlined letters, and a
 * guessed Yes / No square that lands on printed text, on a drawn square, or before a word whose drawn square is
 * on its right.
 */
export function drawnChecks(fields: Candidate[], rules: Rules | undefined, pieces: Piece[], glyphs: Glyph[], pageIndex: number): Candidate[] {
  if (!rules) return fields;
  const squares = drawnSquares(rules);
  const raw = [...rules.boxes, ...(rules.cells ?? []), ...strokeRects(rules)];
  const segs = [...new Set(pieces.map((p) => p.seg))];
  const kept = fields.filter((f) => {
    if (f.kind !== 'check' || f.source !== 'box') return true;
    if (raw.some((r) => sameRect(r, f.rect)) && !glyphs.some((g) => sameRect(g, f.rect))) return !textInside(f.rect, pieces) && !arrowHead(f.rect, rules) && !letterLoops(f.rect, rules.boxes, pieces);
    const guess = guessed(f, segs);
    if (!guess) return true;
    const { seg, at, word } = guess;
    const end = seg.x1[at + word.length - 1];
    const onLine = (r: Rect) => Math.abs(r.y + r.h / 2 - (seg.baseline - seg.fontSize * 0.35)) <= Math.max(r.h * 0.5, seg.fontSize * 0.45);
    const boxAfter = [...squares, ...glyphs].some((r) => r.x >= end - 1 && r.x - end <= Math.max(8, seg.fontSize) && onLine(r));
    const numberSign = word === 'No' && seg.text[at + 2] === '.' && !/(?<![A-Za-z])Yes(?![A-Za-z])/.test(seg.text);
    return !textInside(f.rect, pieces) && !squares.some((q) => meets(q, f.rect)) && !boxAfter && !numberSign;
  });
  const out = [...kept];
  const info = squares.map((q) => ({ q, s: sides(q, pieces) }));
  const between = (q: Rect) => (x0: number, x1: number) =>
    squares.some((o) => o !== q && o.x > x0 && o.x + o.w < x1 && Math.abs(o.y + o.h / 2 - (q.y + q.h / 2)) < q.h) ||
    out.some((f) => f.rect.x > x0 && f.rect.x + f.rect.w < x1 && Math.abs(f.rect.y + f.rect.h / 2 - (q.y + q.h / 2)) < q.h);
  let n = 0;
  for (const { q, s } of info) {
    if (out.some((f) => f.kind === 'check' && meets(f.rect, q))) continue;
    // A blank already found over most of it (a cell the square is drawn in, read as a text blank) keeps its place.
    if (out.some((f) => f.kind !== 'check' && overlap(f.rect, q) >= 0.5 * q.w * q.h)) continue;
    if (textInside(q, pieces) || arrowHead(q, rules) || letterLoops(q, rules.boxes, pieces)) continue;
    const row = info.filter((o) => Math.abs(o.q.y + o.q.h / 2 - (q.y + q.h / 2)) <= 2);
    const why = chosen(q, s, row, pieces, between(q));
    if (!why) continue;
    // Set on the line of the words that make it a choice, so checkboxes.ts reads its option and question there.
    const words = why === 'right' || why === 'bar' ? s.right : why === 'left' || why === 'lead' ? s.left : undefined;
    out.push({
      id: `p${pageIndex}-d${n++}`,
      page: pageIndex,
      rect: { x: q.x, y: q.y, w: q.w, h: q.h },
      baseline: words?.baseline ?? q.y + q.h,
      fontSize: Math.min(q.h, 12),
      kind: 'check',
      label: '',
      confidence: 'none',
      source: 'box',
      column: q.x,
      prose: false,
      before: '',
      fromRow: false,
    });
  }
  return out;
}
