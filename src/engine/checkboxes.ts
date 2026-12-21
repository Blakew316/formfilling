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
import { besideTwoLines, captionGoesOn, columnHeading, pairStatement, questionGoesOn, questionNear, statement, tellTwinsApart, tickedBy } from './checkQuestions';
import { captionLabel, lastPart } from './classify';
import type { Candidate } from './detect';
import { wordBy, YES_NO } from './drawnChecks';
import { negatedChoice, optionText, restOf } from './optionWords';
import { CONNECTOR, type Glyph, type Piece } from './rowText';
import type { Rect } from './types';

// Still exported from here for the modules and tests that import it from this file.
export { negatedChoice } from './optionWords';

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
 * The words a negated choice's sentence goes on with ("viewed the Property in-person" after "has not"), without
 * a "$" or a word left hanging before the blank that follows ("an application deposit of $" is "an application
 * deposit"). Empty when nothing follows.
 */
function sentenceRest(text: string, choice: string): string {
  return text
    .trim()
    .split(/\s+/)
    .slice(choice.trim().split(/\s+/).length)
    .join(' ')
    .replace(/[\s$:,.;]+$/, '')
    .replace(/\s+(?:of|to|for|in|at|by|with|from|the|a|an)$/i, '')
    .trim();
}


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
 * the last box has nothing of its own right after it: what follows it is well apart, or a follow-up that opens
 * with "if" ("YES ❑ NO ❑ ; if YES, please explain:"). Each box's option is the piece since the box before it,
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
  const apart = !tail || tail.x0 - end > Math.max(gap * 2 + 4, tail.fontSize * 1.2);
  return apart || /^[;,(]?\s*if\b/i.test(tail.text.trim()) ? out : undefined;
}

/**
 * The boxes at the end of a row that each have words hard against their left ("… communications ☐ Check if
 * new: Address ☐ Telephone No. ☐ Fax No. ☐" ends in three): the ones a row of options set before their boxes
 * holds when a box before them stands apart.
 */
function tightRun(row: Candidate[], onRow: Piece[]): Candidate[] {
  let from = row.length;
  while (from > 0) {
    const b = row[from - 1];
    const left = onRow.filter((p) => p.x1 <= b.rect.x + 1).sort((p, q) => q.x1 - p.x1)[0];
    if (!left || b.rect.x - left.x1 > Math.max(3, left.fontSize * 0.6)) break;
    from--;
  }
  return row.slice(from);
}

/**
 * What a row of boxes set after their options answers: the words before its first option, or the heading just
 * above it, or else the question in the paragraph just above the row ("Have you … ever committed any fraud …?"
 * over "YES ❑ NO ❑"), or the statement printed right over it ("I consent to being contacted …" over "Yes ❑
 * No ❑"). Words before the options that wrap onto the next line read on to their question mark ("… natural
 * cause or YES ❑ NO ❑" going on "declared disaster?"). `box` is the row's first box; `onRow` holds only the words
 * since the boxes before them.
 */
function trailingSection(first: { text: string; piece: Piece }, box: Candidate, onRow: Piece[], pieces: Piece[], holdsBox: (q: Piece) => boolean): string {
  const p = first.piece;
  const rest = p.text.trim().slice(0, -first.text.length).replace(/[\s.:]+$/, '').trim();
  const before = rest ? undefined : onRow.filter((q) => q.x1 <= p.x0 + 1).sort((a, b) => b.x1 - a.x1)[0];
  const text = rest || before?.text.trim().replace(/[\s.:]+$/, '') || '';
  const whole = text && !text.includes('?') ? questionGoesOn(before ?? { ...p, text: rest }, pieces, holdsBox) : undefined;
  if (text) return lastPart(whole ?? text, /(?<=[.?!;])\s+(?=[A-Z(])/);
  // A heading printed over the options, in the same cell ("Name Change" over "Yes ❑ No ❑").
  const above = pieces
    .filter((q) => q.baseline < p.baseline - 2 && p.baseline - q.baseline < p.fontSize * 2.2 && Math.abs(q.x0 - p.x0) < 8 && q.text.trim().split(/\s+/).length <= 5)
    .sort((a, b) => b.baseline - a.baseline)[0];
  if (above) return above.text.trim().replace(/:$/, '');
  // Read from the first option on, so it is not taken for words before the boxes.
  const asked = questionNear({ ...box.rect, x: p.x0 + 1 }, pieces);
  if (asked) return asked;
  const over = pieces
    .filter((q) => q.baseline < box.rect.y + 1 && box.rect.y - q.baseline < q.fontSize * 1.6 && Math.abs(q.x0 - p.x0) < 8)
    .sort((a, b) => b.baseline - a.baseline)[0];
  return over ? lastPart(over.text.trim(), /(?<=[.?!;])\s+(?=[A-Z(])/).replace(/[\s.:]+$/, '') : '';
}

/**
 * The boxes in `boxes` (one row's Yes / No boxes) that go with `box`: a row holding two questions' boxes ("Yes ❑
 * No ❑      Yes ❑ No ❑") parts where two boxes stand much further apart than the closest two.
 */
function groupOf(box: Candidate, boxes: Candidate[]): Candidate[] {
  const sorted = [...boxes].sort((a, b) => a.rect.x - b.rect.x);
  const gaps = sorted.slice(1).map((b, i) => b.rect.x - sorted[i].rect.x);
  const step = Math.min(...gaps);
  const groups: Candidate[][] = [[sorted[0]]];
  sorted.slice(1).forEach((b, i) => {
    if (gaps[i] > Math.max(50, step * 1.8)) groups.push([b]);
    else groups[groups.length - 1].push(b);
  });
  return groups.find((g) => g.includes(box)) ?? sorted;
}

/**
 * Names every checkbox on the page: caption, where it is printed, the question it answers (section) and a
 * short label. Boxes already named are left alone.
 */
export function nameChecks(fields: Candidate[], pieces: Piece[]): void {
  const boxes = fields.filter((f) => f.kind === 'check');
  const fresh = boxes.filter((b) => b.caption === undefined);
  // Yes / No pairs set before the statement both their boxes answer, with that statement.
  const stated: [Candidate, Candidate, string][] = [];
  // A line holding a box is a row of its own, never the rest of words wrapped from the line above.
  const holdsBox = (p: Piece) => boxes.some((b) => same(b.baseline, p.baseline));
  for (const box of fresh) {
    const right = box.rect.x + box.rect.w;
    const row = boxes.filter((b) => same(b.baseline, box.baseline)).sort((a, b) => a.rect.x - b.rect.x);
    const nextBox = row.find((b) => b.rect.x > right - 1);
    // Words level with the box or, starting hard after a box taller than they are, set within its height.
    const within = (p: Piece) =>
      p.fontSize < box.rect.h && p.baseline > box.rect.y + box.rect.h * 0.4 && p.baseline < box.rect.y + box.rect.h + 1 && p.x0 >= right - 1 && p.x0 - right < Math.max(6, p.fontSize * 1.3);
    const onRow = pieces.filter((p) => same(p.baseline, box.baseline) || within(p));
    const run = tightRun(row, onRow);
    const trailing = trailingOptions(row, onRow) ?? (run.length < row.length ? trailingOptions(run, onRow) : undefined);
    const own = trailing?.get(box);
    if (trailing && own) {
      box.caption = own.text;
      box.captionRect = own.rect;
      // A row of Yes / No pairs may ask more than one question: this box's group's own, from the words since
      // the group before it.
      const keys = [...trailing.keys()];
      const pairs = keys.every((b) => YES_NO.test(trailing.get(b)!.text));
      const firstBox = pairs ? groupOf(box, keys)[0] : keys[0];
      const prev = keys[keys.indexOf(firstBox) - 1];
      const since = prev ? onRow.filter((p) => p.x0 >= prev.rect.x + prev.rect.w - 1) : onRow;
      const section = trailingSection(trailing.get(firstBox)!, firstBox, since, pieces, holdsBox);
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
    const lone = !onRow.some((p) => p.x0 >= right - 1);
    const word = lone ? (wordBy(box.rect, pieces, 'below') ?? wordBy(box.rect, pieces, 'above')) : undefined;
    const under = word && (YES_NO.test(word.text) || word.alone) ? word : undefined;
    if (negated) {
      caption = negated;
      at = rectOf(after);
    } else if (blank) {
      caption = blank.caption ?? '';
      at = blank.captionRect;
    } else if (after) {
      caption = optionText(after.text);
      at = rectOf(after);
      // Words that run to the end of their line and wrap onto the next read on to the end of their sentence.
      const last = !onRow.some((p) => p !== after && p.x0 >= after.x1 - 1) && !row.some((b) => b.rect.x > after.x0);
      const more = last && caption === after.text.trim() ? captionGoesOn(after, pieces, holdsBox) : undefined;
      if (more) caption = `${caption} ${more}`;
      // "❑ Yes ❑ No Within the past two (2) years, …": the No (or Yes) of a pair, before what both answer.
      const said = prevBox && fresh.includes(prevBox) && !nextBox && !blank && YES_NO.test(optionText(prevOption?.text ?? '')) ? pairStatement(caption) : undefined;
      if (said) {
        caption = said.word;
        at = wordsRect(after, after.text.indexOf(said.word), after.text.indexOf(said.word) + said.word.length - 1);
        stated.push([prevBox!, box, said.statement]);
      }
    } else if (bare) {
      // A bare pair before a question reads Yes, then No.
      caption = box === row[0] ? 'Yes' : 'No';
    } else if (under) {
      // A box with its word printed under (or over) it, alone on that line: the "YES" under a box in a table row.
      caption = under.text;
      at = under.rect;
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
      } else if (lone) {
        // Its words beside it over two lines, the box set between them.
        const beside = besideTwoLines(box, pieces, boxes);
        if (beside) {
          caption = optionText(beside.text);
          at = beside.rect;
        }
      }
    }
    // The question or lead-in it answers: the nearest words before it that are no other box's option, or
    // what follows an option's own words ("in person that Applicant was ❑ approved").
    const isOption = (p: Piece) => row.some((b) => b !== box && b.rect.x < p.x0 && optionOf(b) === p);
    let section = '';
    let before: Piece | undefined;
    for (const p of onRow.filter((q) => q.x1 <= box.rect.x + 1).sort((p, q) => q.x1 - p.x1)) {
      // Without the bracket the choices open with: "The condition ( ❑ has / ❑ has not)" answers "The condition".
      const text = (isOption(p) ? restOf(p.text) : p.text.trim()).replace(/\s*\($/, '');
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
    // A question that runs on under the line before its boxes reads on to its question mark.
    if (before && !isOption(before) && !section.includes('?')) section = questionGoesOn(before, pieces, holdsBox) ?? section;
    // A column of boxes under its own heading answers that, not words left of the heading on their rows that
    // name a blank there ("ZIP CODE: ____  ❑ Business" under "TYPE (check one):") or lead into nothing of theirs.
    const heading = YES_NO.test(caption) ? undefined : columnHeading(box, boxes, pieces);
    const blankAfter = (p: Piece) => fields.some((f) => f.kind !== 'check' && f.rect.x >= p.x1 - 2 && f.rect.x < box.rect.x && f.rect.y < box.rect.y + box.rect.h && f.rect.y + f.rect.h > box.rect.y);
    const leadIn = (p: Piece) => /:$/.test(p.text.trim()) && !blankAfter(p);
    if (heading && (!before || (before.x1 < heading.x0 && !leadIn(before)))) section = heading.text.trim().replace(/:$/, '');
    if (!section && blank?.section) section = blank.section;
    if (!section && !after && !blank) section = questionRightOf(row[row.length - 1].rect.x + 4, box.baseline, pieces, boxes);
    // No words before the boxes on their line: the question printed to their left over its lines, or above them.
    if (!section && !before) section = questionNear(row[0].rect, pieces);
    if (!section) {
      // A lead-in line ending in a colon, unless it only gives an instruction in brackets; of two on one line
      // ("LICENSE NUMBER: ____  CURRENT LICENSE TYPE: ❑ LSW"), the one nearest before the boxes.
      const lead = pieces
        .filter((p) => p.baseline < box.baseline - 2 && box.baseline - p.baseline < 30 && p.x0 <= row[0].rect.x + 4 && /:$/.test(p.text.trim()) && /\w/.test(p.text.replace(/\([^)]*\)/g, '')))
        .sort((p, q) => q.baseline - p.baseline || q.x1 - p.x1)[0];
      if (lead) section = lead.text.trim().replace(/:$/, '');
    }
    // A lone box after words of its own ("Check if to be sent copies of notices ☐", "… business days . . . ☐")
    // ticks what they say: what a "check here" there gives, the item that opens the paragraph, or the words.
    if (!caption && before && !isOption(before) && !row.some((b) => b !== box && b.rect.x > before!.x1 && b.rect.x < box.rect.x)) {
      const lead = tickedBy(before, pieces, (s) => boxes.some((b) => b !== box && same(b.baseline, s.baseline)));
      caption = lead?.text ?? statement(section);
      at = lead?.rect ?? rectOf(before);
      section = '';
    }
    box.caption = caption;
    if (at) box.captionRect = at;
    if (section) box.section = section;
    // "❑ has ❑ has not viewed the Property": both choices finish the same sentence.
    if (negated && after) {
      const rest = sentenceRest(optionText(after.text), negated);
      if (rest) for (const b of [prevBox, box]) if (b) b.rest = rest;
    }
    // A box with no words of its own (the write-in choice "❑ ________ notified") is named by what it answers.
    const named = caption || section;
    if (named) box.label = captionLabel(named.split(/\s+/).length > 4 ? named.split(/\s+/).slice(0, 4).join(' ') : named);
  }
  for (const [yes, no, said] of stated) yes.section = no.section = said;
  tellTwinsApart(fresh, pieces);
}
