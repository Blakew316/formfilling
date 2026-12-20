/**
 * Checkboxes printed as a symbol-font character (❑) rather than drawn, and the words that name every
 * checkbox on a page, printed or drawn.
 *
 * A box is named by the words right after it, up to the next box or blank ("❑ Real estate agent"); a box
 * with no words of its own sits in a column under a heading ("Yes  No") or is one of a bare pair before a
 * question, which reads Yes then No. Its section is the question or lead-in it answers: the words before it
 * on its row ("Is there a co-applicant?"), the question printed to the right of a Yes/No column, or the
 * line above that ends in a colon ("Applicant was referred to Landlord by:").
 * Called by detect.ts: glyphChecks before grid.ts, nameChecks once every blank on the page is known.
 */
import { captionLabel, lastPart } from './classify';
import type { Candidate } from './detect';
import { CONNECTOR, type Glyph, type Piece } from './rowText';
import type { Rect } from './types';

const same = (a: number, b: number) => Math.abs(a - b) < 3;
/** An option set before its box has at most this many words ("Not sure ❑"). */
const SHORT_OPTION = 4;

/**
 * A checkbox for every printed box glyph that no blank found so far covers. A glyph printed twice over itself
 * (a bold effect, or a box and its shadow) is one checkbox.
 */
export function glyphChecks(glyphs: Glyph[], taken: Candidate[], pageIndex: number): Candidate[] {
  const out: Candidate[] = [];
  const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const overHalf = (a: Rect, b: Rect) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) > Math.min(a.w, b.w) / 2 &&
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) > Math.min(a.h, b.h) / 2;
  glyphs.forEach((g, i) => {
    const rect: Rect = { x: g.x, y: g.y, w: g.w, h: g.h };
    if (taken.some((f) => meets(f.rect, rect)) || out.some((f) => overHalf(f.rect, rect))) return;
    out.push({
      id: `p${pageIndex}-c${i}`,
      page: pageIndex,
      rect,
      baseline: g.baseline,
      fontSize: g.h,
      kind: 'check',
      label: '',
      confidence: 'none',
      source: 'box',
      column: g.x,
      prose: false,
      before: '',
      fromRow: false,
    });
  });
  return out;
}

/**
 * Cuts an option's words where a new sentence or clause starts after it: "no If yes, co-applicant must…" is
 * "no", "in person that Applicant was" is "in person".
 */
function optionText(text: string): string {
  return text
    .split(/\s+(?=(?:If|Note|Please|See)\b)|[.;:]\s|\s+(?=(?:that|which|who)\s)/)[0]
    .replace(/[\s:,]+$/, '')
    .trim();
}

/**
 * The second of two choices set in a sentence ends with its verb: after "❑ submits", "❑ will not submit an
 * application deposit" is the choice "will not submit"; after "❑ has", "❑ has not viewed the Property" is
 * "has not". The rest of the sentence is what both choices answer. Undefined when it is no such choice.
 */
export function negatedChoice(text: string, prev: string | undefined): string | undefined {
  const m = /^((?:\S+\s+){0,2}?not)\b\s*(\S+)?/i.exec(text.trim());
  if (!m || !prev || prev.trim().split(/\s+/).length > 3) return undefined;
  const stem = (w: string) => w.toLowerCase().replace(/(?:es|s|ed|ing)$/, '').slice(0, 5);
  const verb = m[2]?.replace(/[.,;:]+$/, '') ?? '';
  const last = prev.trim().split(/\s+/).pop() ?? '';
  return verb && stem(verb) === stem(last) ? `${m[1]} ${verb}` : m[1];
}

/** What is left of a piece after its option's words: the question for the boxes after it ("that Applicant was"). */
const restOf = (text: string) => text.slice(optionText(text).length).replace(/^[\s.;:,]+/, '').trim();

/** Only a list number and a "$" before a blank ("(1) $ ________"): no words of a caption. */
const MARKER_ONLY = /^(?:\(?\d{1,2}[.)]|\([a-z]\)|[a-z][.)])?\s*\$?$/i;

/** A numbered clause: "(3) Tenant will … pay Landlord $ ____ as a one-time payment". */
const NUMBERED = /^(?:\(\d{1,2}\)|\d{1,2}[.)]|\([a-z]\))\s/i;

/**
 * The blank a box chooses when the box's option is that blank: "❑ (2) an Application Deposit of $ ________",
 * "❑ ________ (write in)". Only the blank's own caption or a list number may stand between them, or the
 * box opens a numbered clause that holds the blank, on its row or where the clause runs onto the next line.
 */
function optionBlank(box: Candidate, fields: Candidate[], pieces: Piece[], nextBox: Candidate | undefined, after: Piece | undefined): Candidate | undefined {
  const right = box.rect.x + box.rect.w;
  const onRow = pieces.filter((p) => same(p.baseline, box.baseline));
  const numbered = !!after && NUMBERED.test(after.text);
  const blank = fields
    .filter((f) => f.kind !== 'check' && same(f.baseline, box.baseline) && f.rect.x >= right - 1 && f.rect.x - right < 400 && (!nextBox || f.rect.x < nextBox.rect.x))
    .sort((p, q) => p.rect.x - q.rect.x)[0];
  if (blank) {
    const between = onRow.filter((p) => p.x0 >= right - 1 && p.x1 <= blank.rect.x + 1);
    // The blank's caption with no option words of its own ahead of it ("not approved. Reason: ____" is not).
    const own = (p: Piece) => !!blank.captionRect && Math.abs(blank.captionRect.x - p.x0) < 2 && !restOf(p.text);
    if (!between.length) return blank.rect.x - right < 14 ? blank : undefined;
    if (numbered && blank.caption) return blank;
    return blank.rect.x - right < 260 && between.every((p) => own(p) || MARKER_ONLY.test(p.text.trim())) ? blank : undefined;
  }
  if (!numbered || nextBox) return undefined;
  const below = (f: { baseline: number }) => f.baseline > box.baseline + 4 && f.baseline - box.baseline < after!.fontSize * 2 + 2;
  const next = fields.filter((f) => f.kind !== 'check' && below(f) && f.caption).sort((p, q) => p.baseline - q.baseline || p.rect.x - q.rect.x)[0];
  // The next line goes on with the clause: it opens no new item and holds no box of its own.
  const opens = next && pieces.some((p) => same(p.baseline, next.baseline) && p.x1 <= next.rect.x + 1 && NUMBERED.test(p.text));
  const boxed = next && fields.some((f) => f.kind === 'check' && same(f.baseline, next.baseline));
  return next && !opens && !boxed ? next : undefined;
}

const rectOf = (p: Piece): Rect => ({ x: p.x0, y: p.baseline - p.fontSize * 0.8, w: p.x1 - p.x0, h: p.fontSize });

/** The word of `p` printed over x (a column heading such as the "No" of "Yes No"). */
function wordAt(p: Piece, x: number): string {
  for (const m of p.text.matchAll(/\S+/g)) {
    const a = p.seg.x0[p.start + m.index];
    const b = p.seg.x1[p.start + m.index + m[0].length - 1];
    if (a - 3 <= x && b + 3 >= x) return m[0];
  }
  return '';
}

/** A question printed to the right of a Yes/No column, with its lines and the lead-in it finishes ("Has Applicant ever:"). */
function questionRightOf(x: number, baseline: number, pieces: Piece[], boxes: Candidate[]): string {
  const first = pieces.filter((p) => same(p.baseline, baseline) && p.x0 > x).sort((p, q) => p.x0 - q.x0)[0];
  if (!first) return '';
  let text = first.text;
  let at = first.baseline;
  // Its next lines, up to the question mark, as long as no new row of boxes starts.
  while (!/\?\s*$/.test(text)) {
    const next = pieces.find((p) => p.baseline > at + 2 && p.baseline - at < first.fontSize * 1.6 && Math.abs(p.x0 - first.x0) < 24 && p.x0 > x);
    if (!next || boxes.some((b) => same(b.baseline, next.baseline) && b.rect.x < first.x0)) break;
    text += ` ${next.text}`;
    at = next.baseline;
  }
  // Only the question: "…a crime? If yes, provide the location…" stops at its question mark.
  text = text.replace(/\?.*$/, '?');
  if (/^[a-z]/.test(text)) {
    const lead = pieces.filter((p) => p.baseline < first.baseline - 2 && first.baseline - p.baseline < 160 && p.x0 < first.x0 - 4 && /:$/.test(p.text.trim())).sort((p, q) => q.baseline - p.baseline)[0];
    if (lead) text = `${lead.text.trim().replace(/:$/, '')} ${text}`;
  }
  return text;
}

/** Where the words of `p` from character `a` to `b` (inclusive, in its text) are printed. */
function wordsRect(p: Piece, a: number, b: number): Rect {
  const x0 = p.seg.x0[p.start + a];
  const x1 = p.seg.x1[p.start + b];
  return { x: x0, y: p.baseline - p.fontSize * 0.8, w: x1 - x0, h: p.fontSize };
}

/**
 * Boxes set after their options ("Yes ❑ No ❑"): every box on the row has words hard against its left, and
 * the last box has nothing of its own right after it. Each box's option is the piece since the box before it,
 * or for the first box the last word of the line it ends ("… seating positions? . . . Yes ❑").
 */
function trailingOptions(row: Candidate[], onRow: Piece[]): Map<Candidate, { text: string; rect: Rect; piece: Piece }> | undefined {
  if (row.length < 2) return undefined;
  const out = new Map<Candidate, { text: string; rect: Rect; piece: Piece }>();
  let prev: Candidate | undefined;
  let gap = 0;
  for (const b of row) {
    const from = prev ? prev.rect.x + prev.rect.w - 1 : -Infinity;
    const left = onRow.filter((p) => p.x1 <= b.rect.x + 1 && p.x0 >= from).sort((p, q) => q.x1 - p.x1)[0];
    gap = left ? b.rect.x - left.x1 : Infinity;
    if (!left || gap > Math.max(3, left.fontSize * 0.6)) return undefined;
    const text = left.text.trim();
    const words = [...text.matchAll(/\S+/g)];
    if (prev && words.length <= SHORT_OPTION) out.set(b, { text: optionText(text), rect: wordsRect(left, 0, left.text.length - 1), piece: left });
    else {
      const last = words[words.length - 1];
      out.set(b, { text: last[0].replace(/[:,]+$/, ''), rect: wordsRect(left, last.index, last.index + last[0].length - 1), piece: left });
    }
    prev = b;
  }
  const end = prev!.rect.x + prev!.rect.w;
  const tail = onRow.filter((p) => p.x0 >= end - 1).sort((p, q) => p.x0 - q.x0)[0];
  return !tail || tail.x0 - end > Math.max(gap * 2 + 4, tail.fontSize * 1.2) ? out : undefined;
}

/** What a row of boxes set after their options answers: the words before its first option, or the heading just above it. */
function trailingSection(first: { text: string; piece: Piece }, onRow: Piece[], pieces: Piece[]): string {
  const p = first.piece;
  const rest = p.text.trim().slice(0, -first.text.length).replace(/[\s.:]+$/, '').trim();
  const before = rest ? undefined : onRow.filter((q) => q.x1 <= p.x0 + 1).sort((a, b) => b.x1 - a.x1)[0];
  const text = rest || before?.text.trim().replace(/[\s.:]+$/, '') || '';
  if (text) return lastPart(text, /(?<=[.?!;])\s+(?=[A-Z(])/);
  // A heading printed over the options, in the same cell ("Name Change" over "Yes ❑ No ❑").
  const above = pieces
    .filter((q) => q.baseline < p.baseline - 2 && p.baseline - q.baseline < p.fontSize * 2.2 && Math.abs(q.x0 - p.x0) < 8 && q.text.trim().split(/\s+/).length <= 5)
    .sort((a, b) => b.baseline - a.baseline)[0];
  return above ? above.text.trim().replace(/:$/, '') : '';
}

/**
 * Names every checkbox on the page: caption, where it is printed, the question it answers (section) and a
 * short label. Boxes already named are left alone.
 */
export function nameChecks(fields: Candidate[], pieces: Piece[]): void {
  const boxes = fields.filter((f) => f.kind === 'check');
  for (const box of boxes) {
    if (box.caption !== undefined) continue;
    const right = box.rect.x + box.rect.w;
    const row = boxes.filter((b) => same(b.baseline, box.baseline)).sort((a, b) => a.rect.x - b.rect.x);
    const nextBox = row.find((b) => b.rect.x > right - 1);
    const onRow = pieces.filter((p) => same(p.baseline, box.baseline));
    const trailing = trailingOptions(row, onRow);
    const own = trailing?.get(box);
    if (trailing && own) {
      box.caption = own.text;
      box.captionRect = own.rect;
      const section = trailingSection(trailing.get(row[0])!, onRow, pieces);
      if (section) box.section = section;
      box.label = captionLabel(own.text);
      continue;
    }
    // Its words follow it within about an em (a box glyph is often set wide, with a space after it), or, in
    // justified prose that spreads the words of a line, within three ems with nothing else between.
    const near = (p: Piece, b: Candidate) => p.x0 >= b.rect.x + b.rect.w - 1 && p.x0 - (b.rect.x + b.rect.w) < Math.max(6, b.fontSize * 0.9, p.fontSize * 1.3);
    const spread = (p: Piece, b: Candidate) => {
      const end = b.rect.x + b.rect.w;
      return p.x0 >= end - 1 && p.x0 - end < p.fontSize * 3 && !fields.some((f) => f !== b && same(f.baseline, b.baseline) && f.rect.x >= end - 1 && f.rect.x < p.x0);
    };
    const optionOf = (b: Candidate) => {
      const next = row.find((o) => o.rect.x > b.rect.x + b.rect.w - 1);
      const mine = onRow.filter((p) => !next || p.x0 < next.rect.x).sort((p, q) => p.x0 - q.x0);
      return mine.find((p) => near(p, b)) ?? mine.find((p) => spread(p, b));
    };
    const after = optionOf(box);
    const blank = optionBlank(box, fields, pieces, nextBox, after);
    // "❑ submits ❑ will not submit an application deposit of $ ____": the second box is the choice
    // "will not submit", even with the blank's caption in the same words.
    const prevBox = row.filter((b) => b.rect.x + b.rect.w <= box.rect.x + 1).pop();
    const prevOption = prevBox && optionOf(prevBox);
    const negated = after && negatedChoice(optionText(after.text), prevOption && optionText(prevOption.text));
    let caption = '';
    let at: Rect | undefined;
    const bare = row.length === 2 && !onRow.some((p) => p.x1 < row[1].rect.x && p.x0 > row[0].rect.x) && onRow.some((p) => p.x0 > row[1].rect.x && /\?/.test(p.text));
    if (negated) {
      caption = negated;
      at = rectOf(after);
    } else if (blank) {
      caption = blank.caption ?? '';
      at = blank.captionRect;
    } else if (after) {
      caption = optionText(after.text);
      at = rectOf(after);
    } else if (bare) {
      // A bare pair before a question reads Yes, then No.
      caption = box === row[0] ? 'Yes' : 'No';
    } else {
      // A column heading straight above the box, with nothing else printed between: close by, or over a
      // column of boxes that reaches down to this one. A word that names a blank on its own row is no heading.
      const cx = box.rect.x + box.rect.w / 2;
      const head = pieces
        .filter((p) => p.baseline < box.rect.y - 1 && box.rect.y - p.baseline < 220 && p.x0 - 3 <= cx && p.x1 + 3 >= cx && p.text.trim().split(/\s+/).length <= 4)
        .sort((p, q) => q.baseline - p.baseline)[0];
      const between = head && pieces.some((p) => p !== head && p.baseline > head.baseline + 2 && p.baseline < box.baseline - 2 && p.x0 - 1 <= cx && p.x1 + 1 >= cx);
      const column = head && (box.rect.y - head.baseline < 40 || boxes.some((b) => b !== box && Math.abs(b.rect.x - box.rect.x) < 3 && b.baseline < box.baseline - 2 && b.rect.y > head.baseline));
      const names = head && fields.some((f) => f.kind !== 'check' && same(f.baseline, head.baseline) && f.rect.x >= head.x1 - 2 && f.rect.x - head.x1 < 20);
      if (head && !between && column && !names) {
        caption = wordAt(head, cx).replace(/[:?]+$/, '');
        at = rectOf(head);
      }
    }
    // The question or lead-in it answers: the nearest words before it that are no other box's option, or
    // what follows an option's own words ("in person that Applicant was ❑ approved").
    const isOption = (p: Piece) => row.some((b) => b !== box && b.rect.x < p.x0 && optionOf(b) === p);
    let section = '';
    let before: Piece | undefined;
    for (const p of onRow.filter((q) => q.x1 <= box.rect.x + 1).sort((p, q) => q.x1 - p.x1)) {
      const text = isOption(p) ? restOf(p.text) : p.text.trim();
      if (!text) continue;
      // The last sentence only: "…reviewing this application. Applicant ❑ submits" answers "Applicant".
      section = lastPart(text, /(?<=[.?!;])\s+(?=[A-Z(])/).replace(/:$/, '');
      before = p;
      break;
    }
    // A joining word ("… ________ by ❑ phone") goes on from what the blank before it answers.
    if (before && CONNECTOR.test(section)) {
      const prev = fields
        .filter((f) => f !== box && same(f.baseline, box.baseline) && f.rect.x + f.rect.w <= before!.x0 + 1 && f.section)
        .sort((p, q) => q.rect.x - p.rect.x)[0];
      if (prev?.section) section = `${prev.section} ${section}`;
    }
    if (!section && blank?.section) section = blank.section;
    if (!section && !after && !blank) section = questionRightOf(row[row.length - 1].rect.x + 4, box.baseline, pieces, boxes);
    if (!section) {
      // A lead-in line ending in a colon, unless it only gives an instruction in brackets.
      const lead = pieces
        .filter((p) => p.baseline < box.baseline - 2 && box.baseline - p.baseline < 30 && p.x0 <= row[0].rect.x + 4 && /:$/.test(p.text.trim()) && /\w/.test(p.text.replace(/\([^)]*\)/g, '')))
        .sort((p, q) => q.baseline - p.baseline)[0];
      if (lead) section = lead.text.trim().replace(/:$/, '');
    }
    box.caption = caption;
    if (at) box.captionRect = at;
    if (section) box.section = section;
    // A box with no words of its own (the write-in choice "❑ ________ notified") is named by what it answers.
    const named = caption || section;
    if (named) box.label = captionLabel(named.split(/\s+/).length > 4 ? named.split(/\s+/).slice(0, 4).join(' ') : named);
  }
}
