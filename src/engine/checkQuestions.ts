/**
 * The question a row of checkboxes answers when no words stand before the boxes on their own line: a numbered
 * question printed to their left over several lines ("1. Have you ever … pending against you?" with its Yes
 * and No boxes at the right of the table row), or the last question of the paragraph just above the boxes
 * ("Can you perform the essential functions …? If you have questions … ask prior to answering."). And what
 * a lone box at the end of a paragraph ticks ("a Return Transcript, which includes … business days . . . ☐").
 * Also the lines a question or a box's words run on to, and the row labels that tell twin questions apart.
 * Used by checkboxes.ts, so a Yes / No pair reads as the question it answers and a lone box as what it ticks.
 */
import { lastPart } from './classify';
import type { Candidate } from './detect';
import { upperFirst, type Piece } from './rowText';
import type { Segment } from './textModel';
import type { Rect } from './types';

/** A list number or letter before a question or an item: "1.", "(a)", "6b", "A.", or a bare "b" before a capital. */
const LIST_MARK = /^(?:\(?\d{1,2}[a-z]?[.)]?|\(?[a-zA-Z][.)]|[a-z](?=\s+[A-Z]))\s+/;
/** Most lines read up or down for one question. */
const MAX_LINES = 6;
/** A box's bare Yes or No (or its letter). */
const ANSWER = /^(?:y|n|yes|no)$/i;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** The line just above or below `p` in the same block of text: within a line and a half, starting near its left edge. */
function nextLine(p: Piece, pieces: Piece[], dir: 1 | -1, fits: (q: Piece) => boolean): Piece | undefined {
  return pieces
    .filter((q) => q !== p && fits(q) && dir * (q.baseline - p.baseline) > 2 && dir * (q.baseline - p.baseline) < p.fontSize * 1.8 && Math.abs(q.x0 - p.x0) <= 30)
    .sort((a, b) => dir * (a.baseline - b.baseline))[0];
}

/** The sentence of `text` that ends in its first question mark, without a list number before it. */
function questionIn(text: string): string {
  const upTo = /^[^?]*\?/.exec(text)?.[0];
  if (!upTo) return '';
  return lastPart(upTo.trim(), /(?<=[.!:])\s+(?=[A-Z“"(])/).replace(LIST_MARK, '').trim();
}

/**
 * The question asked of the boxes from `first` (the row's first box) on: read from the lines to its left that
 * sit level with it, going up to where the question starts and down to its question mark, or else the last
 * question in the paragraph that ends just above the boxes. Empty when no question is printed there.
 */
export function questionNear(first: Rect, pieces: Piece[]): string {
  const leftOf = (q: Piece) => q.x1 <= first.x - 4;
  // Another pair's bare Yes and No on the row are no question.
  const level = pieces
    .filter((q) => leftOf(q) && q.baseline >= first.y - 2 && q.baseline <= first.y + first.h + 3 && !ANSWER.test(q.text.trim()))
    .sort((a, b) => a.baseline - b.baseline);
  if (level.length) {
    let top = level[0];
    // Up to where the question starts: a line that goes on from the one above starts in lower case.
    for (let i = 0; i < MAX_LINES && /^[a-z]/.test(top.text.trim()); i++) {
      const up = nextLine(top, pieces, -1, leftOf);
      if (!up) break;
      top = up;
    }
    let text = top.text.trim();
    let at = top;
    for (let i = 0; i < MAX_LINES && !text.includes('?'); i++) {
      const down = nextLine(at, pieces, 1, leftOf);
      if (!down || LIST_MARK.test(down.text.trim())) break;
      text += ` ${down.text.trim()}`;
      at = down;
    }
    return questionIn(text);
  }
  // The paragraph that ends just above the boxes, its last question.
  const above = pieces
    .filter((q) => q.x0 < first.x && q.baseline < first.y + 1 && first.y - q.baseline < q.fontSize * 1.6)
    .sort((a, b) => b.baseline - a.baseline)[0];
  if (!above) return '';
  const lines = [above];
  for (let i = 1; i < MAX_LINES; i++) {
    const up = nextLine(lines[0], pieces, -1, () => true);
    if (!up) break;
    lines.unshift(up);
  }
  const text = lines.map((q) => q.text.trim()).join(' ');
  const questions = text.split(/(?<=\?)\s+/).filter((s) => s.trim().endsWith('?'));
  return questions.length ? questionIn(questions[questions.length - 1]) : '';
}

/**
 * The line under `at` that its words wrap onto: within a line and a half, starting in lower case at most
 * `left` points from the left, holding no box, with `at` itself running near to that line's end (a line
 * wraps because it is full; a short one ends its words).
 */
function wrapsTo(at: Piece, pieces: Piece[], left: (q: Piece) => boolean, holdsBox: (q: Piece) => boolean): Piece | undefined {
  const down = pieces.filter((q) => q.baseline - at.baseline > 2 && q.baseline - at.baseline < at.fontSize * 1.8 && left(q)).sort((a, b) => a.baseline - b.baseline)[0];
  if (!down || !/^[a-z]/.test(down.text.trim()) || holdsBox(down) || at.x1 < down.x1 - at.fontSize * 2) return undefined;
  return down;
}

/**
 * A question that runs on under the line before its boxes ("Has the vehicle been wrecked, … of parts ❑ Yes
 * ❑ No", going on "and labor to rebuild … at the time of loss?"): the words of `opening` read on down the lines
 * they wrap onto (wrapsTo) to the question mark. Undefined when no question mark comes.
 */
export function questionGoesOn(opening: Piece, pieces: Piece[], holdsBox: (q: Piece) => boolean): string | undefined {
  let text = opening.text.trim();
  for (let at = opening, i = 0; i < MAX_LINES && !text.includes('?'); i++) {
    const down = wrapsTo(at, pieces, (q) => Math.abs(q.x0 - opening.x0) <= 30, holdsBox);
    if (!down) return undefined;
    text += ` ${down.text.trim()}`;
    at = down;
  }
  return questionIn(text) || undefined;
}

/** Where a box's words end a sentence: a full stop, question or exclamation mark, or semicolon, before a space or the end. */
const SENTENCE_END = /[.?!;](?=\s|$)/;

/**
 * The rest of a box's words where they wrap onto the lines under them ("❑ My signature authorizes the", going
 * on "person(s) named in Section 1 to register this vehicle in that person's name. I …"), back at or left of
 * where the words start: up to the end of the sentence, at most two lines. Undefined when the words end
 * their sentence on their own line or nothing goes on.
 */
export function captionGoesOn(words: Piece, pieces: Piece[], holdsBox: (q: Piece) => boolean): string | undefined {
  if (SENTENCE_END.test(words.text.trim())) return undefined;
  const more: string[] = [];
  for (let at = words, i = 0; i < 2; i++) {
    const down = wrapsTo(at, pieces, (q) => q.x0 <= words.x0 + 2 && q.x1 > words.x0 + 2, holdsBox);
    if (!down) break;
    const text = down.text.trim();
    const end = SENTENCE_END.exec(text);
    more.push(end ? text.slice(0, end.index) : text);
    if (end) break;
    at = down;
  }
  const rest = more.join(' ').replace(/[\s,:]+$/, '').trim();
  return rest || undefined;
}

/**
 * The heading of a column of boxes, a line ending in a colon printed just over its top box and across it
 * ("TYPE (check one):" over ❑ Home, ❑ Business, ❑ Other), starting near the column rather than at the left of
 * the table. Undefined when the box stands in no column of two or more, or nothing heads it.
 */
export function columnHeading(box: Candidate, boxes: Candidate[], pieces: Piece[]): Piece | undefined {
  const column = boxes.filter((b) => Math.abs(b.rect.x - box.rect.x) < 3).sort((a, b) => a.rect.y - b.rect.y);
  // Up the column from the box while the boxes follow each other closely.
  let top = box;
  for (let i = column.indexOf(box) - 1; i >= 0 && top.rect.y - (column[i].rect.y + column[i].rect.h) < top.rect.h * 1.5; i--) top = column[i];
  const below = column[column.indexOf(box) + 1];
  const near = (a: Candidate, b: Candidate | undefined) => !!b && b.rect.y - (a.rect.y + a.rect.h) < a.rect.h * 1.5;
  if (top === box && !near(box, below)) return undefined;
  return pieces.find(
    (p) =>
      /:$/.test(p.text.trim()) &&
      p.baseline <= top.rect.y + 1 &&
      top.rect.y - p.baseline < p.fontSize * 1.8 &&
      p.x0 <= top.rect.x + 4 &&
      p.x0 >= top.rect.x - p.fontSize * 3 &&
      p.x1 >= top.rect.x + top.rect.w,
  );
}

/**
 * The words of a box set between two lines of them rather than level with either ("☐" beside "Licensed
 * Social" over "Worker (LSW)"): two lines that start just right of it, one ending above its middle and the
 * next below, read as one caption. Neither line may start beside another box, have a box between it and
 * this one, or ask a question; undefined when no such pair of lines is there.
 */
export function besideTwoLines(box: Candidate, pieces: Piece[], boxes: Candidate[]): { text: string; rect: Rect } | undefined {
  const right = box.rect.x + box.rect.w;
  const mid = box.rect.y + box.rect.h / 2;
  const others = boxes.filter((b) => b !== box);
  const starts = (p: Piece) =>
    p.x0 >= right - 1 &&
    p.x0 - right < Math.max(6, box.rect.w * 1.2, p.fontSize * 1.3) &&
    !others.some((b) => b.rect.x >= right - 1 && b.rect.x < p.x0 && b.rect.y < mid && b.rect.y + b.rect.h > mid) &&
    !others.some((b) => b.rect.x < p.x0 && p.x0 - (b.rect.x + b.rect.w) < p.fontSize * 1.3 && b.rect.y < p.baseline && b.rect.y + b.rect.h > p.baseline - p.fontSize * 0.75);
  const upper = pieces.filter((p) => starts(p) && p.baseline <= mid + 1 && p.baseline >= mid - p.fontSize * 0.7).sort((a, b) => b.baseline - a.baseline)[0];
  if (!upper) return undefined;
  const lower = pieces
    .filter((p) => p !== upper && starts(p) && Math.abs(p.x0 - upper.x0) <= 2 && p.baseline > mid && p.baseline - upper.baseline >= upper.fontSize * 0.9 && p.baseline - upper.baseline <= upper.fontSize * 1.6)
    .sort((a, b) => a.baseline - b.baseline)[0];
  if (!lower) return undefined;
  const top = upper.text.trim();
  const text = (top.endsWith('-') ? top.slice(0, -1) + lower.text.trim() : `${top} ${lower.text.trim()}`).replace(/[\s,:;]+$/, '');
  if (text.includes('?')) return undefined;
  const y = upper.baseline - upper.fontSize * 0.8;
  return { text, rect: { x: upper.x0, y, w: Math.max(upper.x1, lower.x1) - upper.x0, h: lower.baseline + lower.fontSize * 0.2 - y } };
}

/**
 * The label of the row a box sits in: the line printed nearest above it that ends before it ("NAME OF
 * PRIMARY REGISTRANT (Last, First, …)" over the row that holds "Name Change Yes ❑ No ❑"), without its
 * bracketed note.
 */
function rowLabel(first: Candidate, pieces: Piece[]): string {
  const label = pieces
    .filter((p) => p.baseline < first.rect.y && first.rect.y - p.baseline < p.fontSize * 2.5 && p.x1 < first.rect.x - 8)
    .sort((a, b) => b.baseline - a.baseline)[0];
  return label ? label.text.split(/\s+\(/)[0].replace(/[\s:]+$/, '').trim() : '';
}

/**
 * Yes / No boxes on one page that ask the same question, printed over them, in different rows ("Name Change"
 * over "Yes ❑ No ❑" in the primary registrant's row and again in the co-registrant's) say whose row each is:
 * its row's label (rowLabel) goes before the question, when every row's label is found and they all differ.
 * Without it, Step by step would ask "Name Change" twice. A row with words of its own before the boxes is left
 * to titles.ts, which names copies by those words. Only the boxes in `boxes` are looked at.
 */
export function tellTwinsApart(boxes: Candidate[], pieces: Piece[]): void {
  const byQuestion = new Map<string, Candidate[]>();
  for (const b of boxes) {
    if (!b.section?.trim() || !ANSWER.test((b.caption ?? '').trim())) continue;
    const key = plain(b.section);
    byQuestion.set(key, [...(byQuestion.get(key) ?? []), b]);
  }
  for (const twins of byQuestion.values()) {
    const rows: Candidate[][] = [];
    for (const b of [...twins].sort((p, q) => p.baseline - q.baseline || p.rect.x - q.rect.x)) {
      const row = rows.find((r) => Math.abs(r[0].baseline - b.baseline) < 3);
      if (row) row.push(b);
      else rows.push([b]);
    }
    const bare = (first: Candidate) => pieces.every((p) => Math.abs(p.baseline - first.baseline) >= 3 || p.x1 > first.rect.x + 1 || ANSWER.test(p.text.trim()));
    if (rows.length < 2 || !rows.every((r) => bare(r[0]))) continue;
    const labels = rows.map((r) => rowLabel(r[0], pieces));
    if (labels.some((l) => !/\p{L}{2}/u.test(l)) || new Set(labels.map(plain)).size < labels.length) continue;
    rows.forEach((r, i) => r.forEach((b) => (b.section = `${labels[i]} · ${b.section}`)));
  }
}

/** Leader dots at the end of a line: the line ends an item that leads into its own box. */
const LEADER_END = /(?:\.\s?){3,}\s*$/;
/** Leader dots, or a last dot set apart from its word, at the end of the words before a box. */
const LEADERS = /\s*(?:(?:\.\s?){2,}|\s\.)\s*$/;
/** An instruction to tick the box: "check here", "check this box", "you may check this box", "(Check box here)". */
const CUE = /\b(?:you\s+(?:may|must|should|can)\s+)?check\s+(?:here|this\s+box|the\s+box|box(?:\s+here)?)\b/i;

const segRect = (s: Segment): Rect => ({ x: s.left, y: s.baseline - s.fontSize * 0.8, w: s.right - s.left, h: s.fontSize });

/** What a sentence with a cue says to tick for: the condition after the cue ("check this box if you have …"), or the words before it. */
function cueClause(sentence: string): string {
  const m = CUE.exec(sentence);
  if (!m) return '';
  const after = sentence.slice(m.index + m[0].length).replace(LEADERS, '').replace(/[\s.:;)]+$/, '').trim();
  if (/^if\s+\S/i.test(after)) return upperFirst(after);
  return sentence.slice(0, m.index).replace(/[\s,;:(]+$/, '').replace(/\s+(?:and|or)$/i, '').replace(/[\s,;:]+$/, '').trim();
}

/** A clause as a caption: no list number or arrow in front, no dots behind, a capital first. */
const tidy = (text: string) => upperFirst(text.replace(LIST_MARK, '').replace(/^[▶►•→]\s*/, '').replace(LEADERS, '').replace(/[\s,.:;]+$/, '').trim());

/**
 * What a lone box at the end of a paragraph ticks, read from the lines that lead into it, up to the line that
 * opens the item or to a line that `stops` (one holding another box): the clause a cue sentence gives ("If the
 * applicant is a minor, check this box" ticks "If the applicant is a minor"), or else the first clause of the
 * item's first line without its list letter ("a Return Transcript, which includes …" is "Return Transcript").
 * Undefined when neither is printed.
 */
export function tickedBy(last: Piece, pieces: Piece[], stops: (s: Segment) => boolean): { text: string; rect: Rect } | undefined {
  const segs = [...new Set(pieces.map((p) => p.seg))];
  // A cue set apart on the line ("3. I claim exemption …     (Check box here)") goes with the words before it.
  const words = last.text.trim();
  const bare = CUE.test(words) && words.split(/\s+/).length <= 4;
  const row = bare ? segs.filter((s) => Math.abs(s.baseline - last.seg.baseline) < 1 && s.left < last.seg.left).sort((a, b) => a.left - b.left) : [];
  const lines = [row[0] ?? last.seg];
  while (lines.length < 9 && !LIST_MARK.test(lines[0].text.trim())) {
    const cur = lines[0];
    const up = segs
      .filter((s) => s.baseline < cur.baseline - 2 && cur.baseline - s.baseline < cur.fontSize * 1.8 && Math.abs(s.left - cur.left) <= 30)
      .sort((a, b) => b.baseline - a.baseline)[0];
    if (!up || stops(up) || LEADER_END.test(up.text.trim())) break;
    lines.unshift(up);
  }
  const own = [...row.map((s) => s.text.trim()), last.seg.text.slice(0, last.start + last.text.length).trim()].join(' ');
  const text = [...lines.slice(0, -1).map((s) => s.text.trim()), own].join(' ').replace(LEADERS, '');
  const sentences = text.split(/(?<=[.?!)])\s+(?=[A-Z“"(])/);
  for (let i = 0; i < sentences.length; i++) {
    if (!CUE.test(sentences[i])) continue;
    // A cue standing alone ("(Check box here)") ticks the sentence before it.
    const c = tidy(cueClause(sentences[i]) || (i > 0 ? sentences[i - 1] : ''));
    if (/\p{L}{2}/u.test(c)) return { text: c, rect: segRect(last.seg) };
  }
  if (lines.length < 2) return undefined;
  const lead = tidy(lines[0].text.trim().replace(LIST_MARK, '').split(/,\s+(?:which|that|who)\b|\.\s|:\s|\s+\(/)[0]);
  return /\p{L}{2}/u.test(lead) ? { text: lead, rect: segRect(lines[0]) } : undefined;
}

/** The words before a lone box as its caption: without a list number in front or leader dots behind. */
export function statement(text: string): string {
  return tidy(text);
}

/**
 * The last box of a Yes / No pair set before the statement both boxes answer ("❑ Yes ❑ No Within the past two
 * (2) years, I/We have sold …"): its own word and the statement, from the words read for it. Undefined when the
 * words after its Yes or No are no sentence of their own: under six words, or not starting with a capital.
 */
export function pairStatement(words: string): { word: string; statement: string } | undefined {
  const m = /^([Yy]es|YES|[Nn]o|NO)[\s,.]+(\p{Lu}\S*(?:\s+\S+){5,})$/u.exec(words.trim());
  return m ? { word: m[1], statement: m[2] } : undefined;
}
