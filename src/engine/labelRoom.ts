/**
 * "Label:" with nothing after it: a caption ending in a colon, then empty room up to the next printed
 * words, a wall or the margin. Forms printed without lines or underscores ask for their answers this
 * way ("Badge Number:", "Apt:", "ATTORNEY FOR (Name):"), and the room is the blank even when no saved
 * detail answers it. A colon also ends headings, notes, column heads and lead-ins ("Applicant
 * Information:", "By signing below:", "Contacted employee via:" over checkboxes), so a label is read as
 * a blank only when it is set as a form's caption: neither underlined nor larger than the page's labels,
 * not heading a box, a table or a list of choices, and not the end of a sentence. A label no kind is
 * known for must also be one of a column or row of such labels.
 *
 * Pure helpers for detect.ts, which makes the blanks.
 */
import type { Segment } from './textModel';
import type { Rect, Rules } from './types';

type HLine = Rules['h'][number];

/**
 * A whole label and its colon: up to five words, a bracketed note ("(Optional)", "(Name)") and a space
 * before the colon as French sets it ("Nom :").
 */
export const LABEL_ONLY = /^\s*(\p{L}[\p{L}\p{N}'’./#&-]*(?:\s+[\p{L}\p{N}'’./#&-]+){0,4}(?:\s*\([^()]{1,30}\))?)\s*:\s*$/u;

/**
 * Words that head a part of the form or start a note, not a blank: "Applicant Information:", "Note:",
 * "By signing below:". "Please" opens a note unless it asks for the answer ("Please explain:").
 */
const HEADING =
  /^(?:section|part|step|schedule|exhibit|appendix|attachments?|enclosures?|notes? to|note|important|attention|warning|caution|please(?!\s+(?:explain|describe|list|specify|state|provide|give|indicate|identify|print))|instructions?|example|examples|for office use|office use)\b|\b(?:information|info|details|history|instructions?|summary|requirements?|checklist|notice|below|as follows|following)$/i;

/** A letter or roman numeral numbering a part of the form: "A. Applicant Identification:", "II) Income:". */
const PART_LETTER = /^(?:[A-Z]|[IVX]{1,4})[.)]\s/;

/** Room after a label too narrow to write in, in points. */
const MIN_ROOM = 60;

/** The page around the labels: its text, drawn lines and boxes, and where its text ends on the right. */
export interface LabelPage {
  segments: Segment[];
  lines: HLine[];
  vs: Rules['v'];
  boxes: Rect[];
  textRight: number;
}

/** The page's label-only rows that read as a form's captions, and the type size its labels are set in. */
export interface Labels {
  page: LabelPage;
  /** Labels set as one of a column or row of labels with room after them. */
  column: Set<Segment>;
  /** The usual (lower median) type size of the page's labels. */
  size: number;
}

/** True when a label's words head a part of the form or open a note rather than name a blank. */
export function headingWords(label: string): boolean {
  return HEADING.test(label.replace(/\s*\([^()]*\)\s*$/, '').trim());
}

/** The room after a segment on its row: up to the next segment there, or the page's text margin. */
function roomAfter(s: Segment, page: LabelPage): number {
  const next = page.segments.filter((o) => o.line === s.line && o.left > s.right).sort((a, b) => a.left - b.left)[0];
  return (next ? next.left : page.textRight) - s.right;
}

/**
 * The page's label-only rows set as a form's captions: each with room after it and aligned (by its left
 * or right edge) with another such label within three lines of it in type of the same size, or sharing
 * its row with one.
 */
export function readLabels(page: LabelPage): Labels {
  const all = page.segments.filter((s) => LABEL_ONLY.test(s.text));
  const sizes = all.map((s) => s.fontSize).sort((a, b) => a - b);
  const roomy = all.filter((s) => roomAfter(s, page) >= MIN_ROOM);
  const column = new Set<Segment>();
  for (const s of roomy) {
    const peer = roomy.some(
      (o) =>
        o !== s &&
        Math.abs(o.fontSize - s.fontSize) <= 0.6 &&
        (Math.abs(o.baseline - s.baseline) < 2 ||
          (Math.abs(o.baseline - s.baseline) <= s.fontSize * 3.2 && (Math.abs(o.left - s.left) < 3 || Math.abs(o.right - s.right) < 3))),
    );
    if (peer) column.add(s);
  }
  return { page, column, size: sizes[Math.floor((sizes.length - 1) / 2)] ?? 0 };
}

/** True when a drawn line is the top edge of a box: walls hang down from both its ends. */
function boxTop(l: HLine, vs: Rules['v']): boolean {
  const wall = (x: number) => vs.some((v) => Math.abs(v.x - x) < 3 && Math.abs(v.y1 - l.y) < 2 && v.y2 - l.y > 8);
  return wall(l.x1) && wall(l.x2);
}

/**
 * True when a label followed by room is no blank: heading words or a part letter before words no kind is
 * known for; underlined or set larger than the page's labels; the end of a sentence from the line above;
 * a caption over a box rather than beside room; the head of a table column (labels sharing a row over
 * empty ruled rows that cross from one column into the next, or over printed entries); or a lead-in to
 * checkboxes under it.
 * `line` is the drawn line the room would be written on, if any.
 */
export function notABlank(seg: Segment, label: string, known: boolean, labels: Labels, line?: HLine): boolean {
  const { segments, lines, vs, boxes } = labels.page;
  if (headingWords(label) || (!known && PART_LETTER.test(label))) return true;
  if (labels.size && seg.fontSize > labels.size + 1.2) return true;
  // Underlined: a rule just under the words, ending where they end.
  if (lines.some((l) => l.y >= seg.baseline - 1 && l.y <= seg.baseline + seg.fontSize * 0.5 && Math.abs(l.x1 - seg.left) < 4 && Math.abs(l.x2 - seg.right) < 6)) return true;
  // The end of a sentence: the line just above starts where it starts, runs long and does not end one.
  const above = segments.find((o) => o.baseline < seg.baseline - 2 && seg.baseline - o.baseline < seg.fontSize * 1.6 && Math.abs(o.left - seg.left) < 3);
  if (above && above.text.trim().length >= 50 && !/[.:;!?)]\s*$/.test(above.text)) return true;
  if (line && boxTop(line, vs)) return true;
  if (tableHead(seg, segments, lines) || textHead(seg, segments)) return true;
  // Choices to tick on the rows under it, starting under the label.
  return boxes.some((b) => b.w <= 20 && b.h <= 20 && b.y > seg.baseline - 2 && b.y < seg.baseline + seg.fontSize * 2.5 && Math.abs(b.x - seg.left) <= 20);
}

/**
 * True when a label heads a table's column: other labels share its row, and under them two or more drawn
 * rows run under every one of them with nothing printed on or between them ("Profession:  Issuing Agency:
 * License No.:" over empty rows). The rows are the blanks, the cells grid.ts reads.
 */
function tableHead(seg: Segment, segments: Segment[], lines: HLine[]): boolean {
  const row = segments.filter((o) => Math.abs(o.baseline - seg.baseline) < 2 && LABEL_ONLY.test(o.text));
  if (row.length < 2) return false;
  const first = Math.min(...row.map((o) => o.left));
  const last = Math.max(...row.map((o) => o.left));
  const rows = lines.filter((l) => l.y > seg.baseline + seg.fontSize * 0.8 && l.y <= seg.baseline + seg.fontSize * 4.5 && l.x1 <= first + 4 && l.x2 >= last + 4);
  if (rows.length < 2) return false;
  const bottom = Math.max(...rows.map((l) => l.y));
  const x1 = Math.min(...rows.map((l) => l.x1));
  const x2 = Math.max(...rows.map((l) => l.x2));
  return !segments.some((o) => o.baseline > seg.baseline + 2 && o.baseline <= bottom + 1.5 && o.right > x1 && o.left < x2);
}

/**
 * True when a label heads a column of printed entries: other labels share its row, and right under every
 * one of them a line of plain words in the same type starts (no colon, no blank, no bracketed note), as a
 * table of instructions sets "For this type account:  Give name and SSN of:" over "1. Individual  The
 * individual". A heading or a superscript under it is no entry.
 */
function textHead(seg: Segment, segments: Segment[]): boolean {
  const row = segments.filter((o) => Math.abs(o.baseline - seg.baseline) < 2 && LABEL_ONLY.test(o.text));
  if (row.length < 2) return false;
  const under = (m: Segment) =>
    segments.some(
      (o) =>
        o.baseline - m.baseline > m.fontSize * 0.8 &&
        o.baseline - m.baseline <= m.fontSize * 1.8 &&
        o.left >= m.left - 25 &&
        o.left <= m.right &&
        Math.abs(o.fontSize - m.fontSize) <= 1 &&
        !/[:_]/.test(o.text) &&
        !/^\s*\(/.test(o.text),
    );
  return row.every(under);
}

/**
 * True when a drawn line after a label is one to write on: open at its ends rather than a box's edge, and
 * with no words hard after its end, as a choice follows the tick line before it ("Type of work:  ____ Full-time").
 */
export function writingLine(seg: Segment, line: HLine, page: LabelPage): boolean {
  const wall = (x: number) => page.vs.some((v) => Math.abs(v.x - x) < 3 && (Math.abs(v.y1 - line.y) < 2 || Math.abs(v.y2 - line.y) < 2));
  if (wall(line.x1) && wall(line.x2)) return false;
  return !page.segments.some((o) => o.line === seg.line && o.left >= line.x2 - 2 && o.left - line.x2 <= Math.max(14, seg.fontSize * 1.6));
}

/**
 * The line that closes the cell a label heads: the drawn line over the label is the cell's top, and the next
 * drawn line under it, more than a line of type below its baseline, is the cell's bottom. The answer may take
 * the cell's height under the label's row, as the form's own field there does; the bottom line's end is how
 * far the cell runs.
 */
export function cellBottom(seg: Segment, lines: HLine[]): HLine | undefined {
  const spans = (l: HLine) => l.x1 <= seg.left + 2 && l.x2 >= seg.right - 2;
  if (!lines.some((l) => spans(l) && l.y < seg.baseline - seg.fontSize * 0.6 && l.y >= seg.baseline - seg.fontSize * 1.8)) return undefined;
  const below = lines.filter((l) => spans(l) && l.y > seg.baseline + 1).sort((a, b) => a.y - b.y)[0];
  return below && below.y - seg.baseline >= seg.fontSize * 1.2 && below.y - seg.baseline <= seg.fontSize * 3 ? below : undefined;
}

/**
 * The bottom of a box drawn as walls only, read from the wall that ends the room after a label: a wall that
 * starts just above the label and stops more than a line of type below it closes a cell the label heads,
 * as a drawn bottom line would (cellBottom). Where walls of several heights stand there, the shortest is
 * the label's own row.
 */
export function wallBottom(seg: Segment, vs: Rules['v'], end: number): HLine | undefined {
  const walls = vs.filter((v) => Math.abs(v.x - end) < 1 && v.y1 >= seg.baseline - seg.fontSize * 1.8 && v.y1 < seg.baseline - seg.fontSize * 0.6 && v.y2 >= seg.baseline - 1);
  const bottom = Math.min(...walls.map((v) => v.y2));
  return bottom - seg.baseline >= seg.fontSize * 1.2 && bottom - seg.baseline <= seg.fontSize * 3 ? { x1: seg.left, x2: end, y: bottom } : undefined;
}

/**
 * Where the room after a label stops at a wall: the first vertical rule crossing its row that is not the
 * near edge of the box the answer goes in (a wall hard after the label opens the room, it does not close it).
 */
export function wallAfter(seg: Segment, vs: Rules['v'], limit: number): number {
  const top = seg.baseline - seg.fontSize;
  const walls = vs.filter((v) => v.x > seg.right + 30 && v.x < limit && v.y1 <= top + 1 && v.y2 >= seg.baseline - 1).map((v) => v.x);
  return Math.min(limit, ...walls);
}

/**
 * The box drawn on a label's own row, starting hard after it: two walls of one row's height, the near one
 * within a few points of the label's end. The label captions that box whatever is drawn under it. Boxes
 * drawn from separate strokes can leave their top and bottom edges unread, and then the next row's box top
 * passes for a line under the label. A label walled in a cell of its own is a table row's head instead,
 * whose cells grid.ts reads.
 */
export function ownBox(seg: Segment, vs: Rules['v']): Rect | undefined {
  const row = (v: Rules['v'][number]) => v.y1 <= seg.baseline - seg.fontSize * 0.7 && v.y2 >= seg.baseline - 1 && v.y2 - v.y1 <= seg.fontSize * 3;
  const near = vs.filter((v) => row(v) && v.x >= seg.right - 1 && v.x <= seg.right + 30).sort((a, b) => a.x - b.x)[0];
  if (!near || vs.some((v) => row(v) && v.x <= seg.left + 2 && v.x >= seg.left - 12)) return undefined;
  const far = vs.filter((v) => row(v) && v.x > near.x + 30 && Math.abs(v.y1 - near.y1) < 2 && Math.abs(v.y2 - near.y2) < 2).sort((a, b) => a.x - b.x)[0];
  return far ? { x: near.x, y: near.y1, w: far.x - near.x, h: near.y2 - near.y1 } : undefined;
}

/** True when a drawn checkbox follows the label on its row: the label names that box ("Partnership: ☐"), not room to write. */
export function squareAfter(seg: Segment, boxes: Rect[]): boolean {
  return boxes.some((b) => b.w <= 16 && b.h <= 16 && b.x >= seg.right - 1 && b.x - seg.right <= 40 && Math.abs(b.y + b.h - seg.baseline) <= 4);
}
