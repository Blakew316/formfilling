/**
 * The words printed round one of a fillable PDF's own fields that name it in Step by step (src/ui/widgetTitle.ts):
 * a text field is named by a label left of it ("City:"), else by the caption over it (a boxed form's caption at the
 * top of its cell); a box by the words right of it ("☐ C corporation"), or by what the paragraph it closes says it is
 * for ("If there are only two jobs total, you may check this box"); a group of boxes by the question printed over it.
 * Pure, so all of it is tested on made-up lines of print.
 */
import type { Rect } from '../engine/types';
import type { TextLine } from './guideQuestion';
import { asTitle, LEAD, namedThing, sentences, SKIP } from './widgetWords';

/** The band a field's own words sit in: from a little into its box down to just under it (its first line, for a tall box). */
function band(r: Rect): [number, number] {
  const h = Math.min(r.h, 22);
  return [r.y + h * 0.3, r.y + h + 3];
}

const lettered = (t: string) => /\p{L}{2}/u.test(t);
const overlapX = (a: { x: number; right: number }, r: Rect) => Math.min(a.right, r.x + r.w) - Math.max(a.x, r.x);

/** Where character `i` of a line starts, taking every character as wide as the line's average. */
function charAt(l: TextLine, x: number): number {
  return Math.max(0, Math.min(l.text.length, Math.round(((x - l.x) / Math.max(1, l.right - l.x)) * l.text.length)));
}

/** Text cut at the space nearest character `k` (within a few characters, as charAt only estimates), else at `k`. */
function cutNear(text: string, k: number): string {
  for (let d = 0; d <= 3; d++) {
    if (/\s/.test(text[k + d] ?? '')) return text.slice(0, k + d);
    if (k - d > 0 && /\s/.test(text[k - d])) return text.slice(0, k - d);
  }
  return text.slice(0, k);
}

/** Printed words and where they sit (from their capitals' tops to their descenders, as the guide lights a caption). */
export interface Printed {
  text: string;
  rect: Rect;
  /** The type size of the words (a heading is set larger than a field's caption). */
  size?: number;
}

/** A line, or its first `right` points, as a box. */
function lineRect(l: TextLine, right = l.right): Rect {
  const size = l.size ?? 10;
  return { x: l.x, y: l.baseline - size * 0.75, w: Math.max(0, Math.min(right, l.right) - l.x), h: size };
}

/** Boxes as one. */
function around(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/** A line of print just over another field (its caption), so not this field's. */
function overOther(l: TextLine, self: Rect, others: readonly Rect[]): boolean {
  return others.some((o) => o !== self && o.y >= l.baseline - 2 && o.y - l.baseline <= 12 && overlapX(l, o) > 0 && !(o.x === self.x && o.y === self.y));
}

/**
 * The words printed right after a box on its row ("☐ C corporation"), up to the next box: an option's or a lone
 * box's name, as a title. Null when nothing is printed there.
 */
export function wordsRightOf(box: Rect, lines: readonly TextLine[], others: readonly Rect[] = []): Printed | null {
  const [lo, hi] = band(box);
  const right = box.x + box.w;
  const line = lines.filter((l) => l.baseline >= lo && l.baseline <= hi && l.x >= right - 2 && l.x - right <= 16 && lettered(l.text)).sort((a, b) => a.x - b.x)[0];
  if (!line) return null;
  const next = others.filter((o) => o !== box && o.x > right && Math.abs(o.y + o.h / 2 - (box.y + box.h / 2)) < box.h).reduce((m, o) => Math.min(m, o.x), Infinity);
  const text = next < line.right ? cutNear(line.text, charAt(line, next)) : line.text;
  const title = asTitle(sentences(text)[0] ?? '');
  return title ? { text: title, rect: lineRect(line, next) } : null;
}

/** A worksheet line's number with its dollar sign, printed as a run of its own: "3(a) $", "4 $", "12e". */
const LINE_TAG = /^(\(?\d{1,2}[a-z]?\)?(?:\([a-z]\))?)\s*\$?$/i;

/** Leader dots printed as runs of their own ("Partnership) . . . . [field]"), so not joined into the line before them. */
const dotsOnly = (t: string) => /^[\s.…·]+$/.test(t) && /[.…·]/.test(t);

/**
 * A label set in a narrow column over several lines ("Exemption from Foreign Account Tax / Compliance Act (FATCA)
 * reporting / code (if any)"), whose last line starts in small letters: the short lines over it in the same column, up to
 * the one that ends a sentence, joined in front of it. A long line over it is running text, not part of the label.
 */
function withLinesOver(line: TextLine, lines: readonly TextLine[]): TextLine[] {
  const out = [line];
  for (let k = 0; k < 2 && /^\p{Ll}/u.test(line.text.trim()); k++) {
    const top = out[0];
    const size = top.size ?? 10;
    const over = lines
      .filter((l) => l.baseline < top.baseline - 1 && top.baseline - l.baseline <= size * 1.7 && Math.abs(l.x - line.x) <= 3 && lettered(l.text))
      .sort((a, b) => b.baseline - a.baseline)[0];
    if (!over || over.text.trim().length > 48 || /[.:;!?]\s*$/.test(over.text)) break;
    out.unshift(over);
  }
  return out;
}

/** The words printed left of a field on its row, with how sure they are its label ("City:" right beside it is, as is one joined to it by leader dots). */
export function wordsLeftOf(r: Rect, lines: readonly TextLine[], others: readonly Rect[] = []): (Printed & { strong: boolean }) | null {
  const [lo, hi] = band(r);
  const onRow = lines.filter((l) => l.baseline >= lo && l.baseline <= hi && l.right <= r.x + 3 && l.x < r.x - 2).sort((a, b) => b.right - a.right);
  // A worksheet line's number printed on its own right before the field ("… . . . . 3(a) $ [field]") names it; the
  // words of the line it ends are lit with it.
  // A dollar sign printed on its own in the amount column comes between them ("8f $ … $ [field]").
  const near = onRow.find((l) => l.text.trim() !== '$');
  const tag = near && r.x - near.right <= (near === onRow[0] ? 24 : 120) ? LINE_TAG.exec(near.text.trim()) : null;
  if (near && tag) {
    const words = onRow.find((l) => l.right <= near.x + 3 && lettered(l.text));
    const said = words?.text.replace(/(?:\s*\.){2,}.*$/, '').trim() ?? '';
    // Words that begin the line ("1a Amount you would have entered…") name it; words ending one begun above do not.
    const title = /^\(?\d{1,2}[a-z]?\)?\s+\p{L}/iu.test(said) ? asTitle(namedThing(sentences(said.replace(LEAD, ''))[0] ?? '')) : '';
    return { text: title || `Line ${tag[1]}`, rect: lineRect(words ?? near), size: near.size, strong: true };
  }
  const line = onRow.find((l) => lettered(l.text));
  if (!line || overOther(line, r, others)) return null;
  const gap = r.x - line.right;
  const dotted = lines.some((l) => l !== line && l.baseline >= lo && l.baseline <= hi && l.x >= line.right - 1 && l.right <= r.x + 3 && dotsOnly(l.text));
  const leaders = dotted || /(?:\.\s*){3,}/.test(line.text);
  const colon = /:\s*\*?\s*$/.test(line.text);
  if (!(gap <= 24 || (colon && gap <= 160) || (leaders && gap <= 420))) return null;
  const rect = lineRect(line);
  // A worksheet line ("Enter the result here . . . . 3(a) $"): its line number names it when its words began a row above.
  const number = leaders || /\$\s*$/.test(line.text) ? /(?:^|\s)(\d{1,2}(?:\([a-z]\)|[a-z])?)\s*\$?\s*$/i.exec(line.text.replace(/(?:\s*\.){2,}/g, ' ')) : null;
  if (leaders || number) {
    const words = line.text.replace(/(?:\s*\.){2,}.*$/, '').trim();
    const begins = /^(?:\(?\d{1,2}[a-z]?\)?|\(?[a-z]\))\s+\p{L}/iu.test(words);
    if (begins) {
      const title = asTitle(namedThing(sentences(words.replace(LEAD, ''))[0] ?? ''));
      if (title) return { text: title, rect, strong: true };
    }
    if (number) return { text: `Line ${number[1]}`, rect, strong: true };
  }
  if (/^(?:step|part|section|page)\s+[ivx\d]+[a-z]?\s*[:.]?$/i.test(line.text.trim())) return null;
  // The last sentence names the field, unless it only says how ("… or beneficiaries. See instructions .").
  const label = withLinesOver(line, lines);
  const all = sentences(label.map((l) => l.text.trim()).join(' ').replace(/(?:\s*\.){2,}\s*$/, ''));
  const last = [...all].reverse().find((t) => lettered(t) && !SKIP.test(t.replace(LEAD, '').trim())) ?? '';
  const text = asTitle(namedThing(last.replace(LEAD, '')));
  return text ? { text, rect: label.length > 1 ? around(label.map((l) => lineRect(l))) : rect, size: line.size, strong: colon || gap <= 12 || dotted } : null;
}

/**
 * A field in a later column of a table of fields ("City: [old city] [new city]"): the words that begin its row name it,
 * as they name the row's first field, and the line printed over its column (columnHead) says which column it is.
 * Null unless the row's first field is named by words beside it.
 */
export function rowLabel(r: Rect, lines: readonly TextLine[], others: readonly Rect[]): { title: Printed; column: Printed | null } | null {
  const mid = r.y + r.h / 2;
  const row = others.filter((o) => o !== r && o.x + o.w <= r.x + 3 && Math.abs(o.y + o.h / 2 - mid) < Math.min(o.h, r.h) / 2);
  if (!row.length) return null;
  const first = row.reduce((a, b) => (b.x < a.x ? b : a));
  const label = wordsLeftOf(first, lines, others);
  if (!label?.strong) return null;
  return { title: { text: label.text, rect: label.rect, size: label.size }, column: columnHead(r, lines, others)?.head ?? null };
}

/** The form's own particulars printed in a corner ("OMB No. 1545-0003", "Cat. No. 16055L", "Rev. 12-2023"), which name no field. */
const FORM_ID = /\b(?:OMB\s+No|Cat\.?\s+No|Rev\.\s|Form\s+\d)/i;

/**
 * The words printed over a column of fields stacked one under another, past the fields over this one (a table's "First
 * Name" over its rows), with which row this field is, counted from the top, how many rows the column has and the
 * field just under this one. Null when no line heads the column.
 */
export function columnHead(r: Rect, lines: readonly TextLine[], others: readonly Rect[]): { head: Printed; row: number; rows: number; below?: Rect } | null {
  // A field of the column is about as wide as this one (a box beside a column is no row of it).
  const inColumn = (o: Rect) => o !== r && Math.min(o.w, r.w) >= Math.max(o.w, r.w) * 0.5 && overlapX({ x: o.x, right: o.x + o.w }, r) > Math.min(o.w, r.w) * 0.6;
  const column = others.filter(inColumn);
  // Words printed between two fields of the column caption the lower one: the column ends there.
  const printedIn = (from: number, to: number) => lines.some((l) => l.baseline > from + 1 && l.baseline - (l.size ?? 10) * 0.75 < to - 1 && overlapX(l, r) > 0 && lettered(l.text));
  let top = r.y;
  let row = 1;
  for (const o of column.filter((o) => o.y + o.h <= r.y + 2).sort((a, b) => b.y - a.y)) {
    if (top - (o.y + o.h) > 12 || o.y + o.h > top + 2 || printedIn(o.y + o.h, top)) break;
    top = o.y;
    row++;
  }
  let bottom = r.y + r.h;
  let rows = row;
  let below: Rect | undefined;
  for (const o of column.filter((o) => o.y >= r.y + r.h - 2).sort((a, b) => a.y - b.y)) {
    if (o.y - bottom > 12 || o.y < bottom - 2 || printedIn(bottom, o.y)) break;
    below ??= o;
    bottom = o.y + o.h;
    rows++;
  }
  const over = lines.filter((l) => l.baseline <= top + 2 && top - l.baseline <= 30 && overlapX(l, r) > (l.right - l.x) * 0.6 && lettered(l.text) && !FORM_ID.test(l.text));
  if (!over.length) return null;
  // The nearest line over the column, with a line of the same heading set just over it ("Citizen" over "of the U.S.").
  const near = Math.max(...over.map((l) => l.baseline));
  const size = over.find((l) => l.baseline === near)?.size ?? 10;
  const parts = over.filter((l) => near - l.baseline <= size * 1.6).sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const text = asTitle(parts.map((l) => l.text.trim()).join(' '));
  return text ? { head: { text, rect: around(parts.map((l) => lineRect(l))), size }, row, rows, below } : null;
}

/**
 * What a box alone stands for, from the instruction printed round it: "If there are only two jobs total, you may check
 * this box" names "Only two jobs total"; "check this box if you have any foreign partners" names "Any foreign
 * partners". Empty when the words say neither.
 */
export function checkWhen(text: string): string {
  const t = text.replace(/\s+/g, ' ');
  const box = String.raw`(?:check|mark|tick)\s+(?:this\s+box|the\s+box|here)`;
  const after = new RegExp(String.raw`\b${box}\s+if\s+([^.;:]+)`, 'i').exec(t)?.[1];
  const before = after ? undefined : new RegExp(String.raw`\bif\s+([^.;:,]+?),?\s+(?:you\s+(?:may|must|should|can)\s+|then\s+)?${box}\b`, 'i').exec(t)?.[1];
  const clause = (after ?? before ?? '').replace(/^(?:there\s+(?:is|are)|you\s+(?:have|are|were|had|want(?:\s+to)?)|you)\s+/i, '');
  return clause ? asTitle(clause) : '';
}

/**
 * What a box closing a paragraph of two lines or more affirms, when no clause says when to check it: the paragraph's
 * first statement, up to its first comma ("I claim exemption from withholding for 2027, and I certify…" names "I claim
 * exemption from withholding for 2027"). Empty when that is not a short run of words.
 */
export function firstClause(text: string): string {
  const first = sentences(text.replace(LEAD, ''))[0] ?? '';
  if (SKIP.test(first)) return '';
  const clause = first.split(/[,;:]\s/)[0].replace(/[.?!]+$/, '').trim();
  return clause.split(/\s+/).length >= 3 && clause.length <= 60 ? asTitle(clause) : '';
}

/**
 * The paragraph a box at the end of a line closes: the words left of it on its row and the lines over them in the same
 * column (a hanging indent allowed), up to a gap. Null when nothing is printed left of it.
 */
export function paragraphLeft(box: Rect, lines: readonly TextLine[]): (Printed & { lines: number }) | null {
  const [lo, hi] = band(box);
  const row = lines.filter((l) => l.baseline >= lo && l.baseline <= hi && l.right <= box.x + 3 && lettered(l.text)).sort((a, b) => b.right - a.right)[0];
  if (!row) return null;
  const block = [row];
  for (let k = 0; k < 4; k++) {
    const top = block[0];
    const over = lines
      .filter((l) => l.baseline < top.baseline - 1 && top.baseline - l.baseline <= (top.size ?? 10) * 1.8 && Math.abs(l.x - top.x) <= 16 && lettered(l.text))
      .sort((a, b) => b.baseline - a.baseline)[0];
    if (!over) break;
    block.unshift(over);
  }
  return { text: block.map((l) => l.text.trim()).join(' '), rect: around(block.map((l) => lineRect(l))), size: row.size, lines: block.length };
}

/**
 * The caption printed over a field: the block of lines just above it, across its width and starting near its left
 * edge, read top to bottom, as a boxed form prints a caption at the top of its cell. Its first sentence names the
 * field ("1 Name of entity/individual. An entry is required." names "Name of entity/individual"). Lines over another
 * field between them are that field's. Null when nothing is printed there.
 */
export function wordsAbove(r: Rect, lines: readonly TextLine[], others: readonly Rect[] = [], reach = 40): Printed | null {
  const block = blockAbove(r, lines, others, reach, 14);
  if (!block.length) return null;
  const text = block.map((l) => l.text).join(' ');
  const first = sentences(text.replace(LEAD, ''))[0] ?? '';
  const title = asTitle(namedThing(first));
  return title ? { text: title, rect: around(block.map((l) => lineRect(l))), size: block[block.length - 1].size } : null;
}

/** The lines of the caption block over `r`, top to bottom, starting at most `slack` points left of it; empty when none. */
function blockAbove(r: Rect, lines: readonly TextLine[], others: readonly Rect[], reach: number, slack: number): TextLine[] {
  const between = (l: TextLine) => others.some((o) => o !== r && overlapX({ x: r.x, right: r.x + r.w }, o) > 0 && o.y >= l.baseline - 1 && o.y + o.h <= r.y + 2 && !(o.x === r.x && o.y === r.y));
  const over = lines
    .filter((l) => l.baseline <= r.y + 3 && r.y - l.baseline <= reach && l.x >= r.x - slack && l.x <= r.x + Math.min(r.w * 0.5, 60) && l.right > r.x && lettered(l.text) && !/_{3,}/.test(l.text) && !between(l))
    .sort((a, b) => b.baseline - a.baseline);
  if (!over.length) return [];
  const block = [over[0]];
  for (const l of over.slice(1)) {
    const top = block[block.length - 1];
    const size = top.size ?? 10;
    if (top.baseline - l.baseline > size * 1.7) break;
    // The caption of what is over this field ("Employee’s signature (… sign it.)" over "Employer’s name and address")
    // ends a sentence, and the words under it start one.
    const reads = /^[\p{Ll}(]/u.test(top.text.trim());
    if (/[.?!]["”’)]*\s*$/.test(l.text) && !reads) break;
    // A caption's lines start together; one starting off to the side is another column's, unless the line under it
    // reads on from it (a hanging indent after an item number).
    if (Math.abs(l.x - top.x) <= (reads ? slack : 3)) block.push(l);
  }
  return block.reverse();
}

/**
 * The question printed over a group of boxes, and whether it says to pick one ("Check only one of the following seven
 * boxes"): the caption block over the group's top row, across the group. Null when nothing is printed there.
 */
export function groupQuestion(boxes: readonly Rect[], lines: readonly TextLine[], others: readonly Rect[] = []): (Printed & { one: boolean }) | null {
  if (!boxes.length) return null;
  const top = Math.min(...boxes.map((b) => b.y));
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const area: Rect = { x: left, y: top, w: Math.max(right - left, 120), h: 1 };
  const over = blockAbove(area, lines, others.filter((o) => !boxes.includes(o)), 34, 24);
  // Only the options' words of the row over it ("Yes* No" under the question before) ask nothing; a question printed
  // from the margin and ending over the boxes ("C. Were you admitted…?" over a Yes / No pair at the right) asks it.
  const block = over.length && !OPTION_WORDS.test(over.map((l) => l.text).join(' ')) ? over : questionOver(top, left, lines);
  if (!block.length) return null;
  const text = block.map((l) => l.text).join(' ');
  const one = /\b(?:check|mark|select|choose|tick|pick)\s+(?:only\s+)?one\b|\bmark one\b|\bone only\b/i.test(text);
  const all = sentences(text.replace(LEAD, '')).filter((t) => !SKIP.test(t.replace(LEAD, '')));
  // Over the boxes, the caption's first sentence; across the page, the sentence that asks.
  const first = (block === over ? all[0] : [...all].reverse().find(asks)) ?? '';
  const title = asTitle(namedThing(first.replace(LEAD, '')));
  return title || one ? { text: title, rect: around(block.map((l) => lineRect(l))), one } : null;
}

/** A sentence that asks: it ends in a question mark or starts as a question does ("Have you ever…"). */
const asks = (t: string) => /\?["”’)]*$/.test(t) || /^(?:if\b[^,]*,\s*)?(?:are|is|was|were|do|does|did|have|has|had|will|would|can|could|should|may)\s+\p{L}/iu.test(t.replace(LEAD, ''));

/** Words that are only options ("Yes* No", "Y N", "N/A"), not a question. */
const OPTION_WORDS = /^(?:\s*(?:yes|no|y|n|n\/a|true|false)\b\W*)+$/i;

/**
 * The paragraph printed just over a row of boxes and starting left of them, as a question set across the page with
 * its Yes / No boxes at the right: its last line ends just over the boxes, the lines over it in the same column up to a
 * gap. Empty when none.
 */
function questionOver(top: number, left: number, lines: readonly TextLine[]): TextLine[] {
  const last = lines
    .filter((l) => l.baseline <= top + 3 && top - l.baseline <= 16 && l.x < left - 20 && lettered(l.text) && !OPTION_WORDS.test(l.text))
    .sort((a, b) => b.baseline - a.baseline)[0];
  if (!last) return [];
  const block = [last];
  for (let k = 0; k < 4; k++) {
    const head = block[0];
    const up = lines
      .filter((l) => l.baseline < head.baseline - 1 && head.baseline - l.baseline <= (head.size ?? 10) * 1.8 && Math.abs(l.x - head.x) <= 3 && lettered(l.text))
      .sort((a, b) => b.baseline - a.baseline)[0];
    // A paragraph's lines above the one that asks belong to it only while no sentence ends at a line's end.
    if (!up || /[.?!:]["”’)]*\s*$/.test(up.text)) break;
    block.unshift(up);
  }
  // A question that goes on past the top of the boxes ("… by this or any other / licensing agency?").
  for (let k = 0; k < 2 && !/[.?!]["”’)]*\s*$/.test(block[block.length - 1].text); k++) {
    const end = block[block.length - 1];
    const down = lines
      .filter((l) => l.baseline > end.baseline + 1 && l.baseline - end.baseline <= (end.size ?? 10) * 1.8 && Math.abs(l.x - end.x) <= 3 && lettered(l.text))
      .sort((a, b) => a.baseline - b.baseline)[0];
    if (!down) break;
    block.push(down);
  }
  return block;
}
