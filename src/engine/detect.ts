/**
 * Finds the blanks on flat (non-interactive) pages and works out what each wants.
 *
 * Recognised here: runs of underscores, and a known label followed by empty
 * space ("Date:" with nothing after it). Grid forms (captioned table cells,
 * ruled rows, checkboxes, signature lines) are handled by grid.ts.
 * Input comes from src/pdf/extract.ts; results feed autofill.ts and the UI.
 */
import { dateHintIn } from './dateHint';
import { captionLabel, classifyBlank, classifyLabel, inSection, type Classification } from './classify';
import { buildSegments, type Segment } from './textModel';
import { detectGridFields, mergeH, writtenAnswers } from './grid';
import { ruleBlanks } from './ruleBlanks';
import { runOn } from './runOn';
import { rowPieces, tidyCaption, type Piece } from './rowText';
import { glyphChecks, nameChecks } from './checkboxes';
import { drawnChecks } from './drawnChecks';
import { buildBlocks, inferFromLayout, setKind, type Fact } from './layout';
import { markParties, type Party } from './parties';
import { tellApart, type TitlePage } from './titles';
import { keepsCaption, underscoreBlanks, underscoreCaption, writtenOver, type RunCaption } from './underscores';
import type { Turn } from './pages';
import { toShownPage, unskew, uprightPage } from './scanFrame';
import { joinTouching, stackedLines } from './underscoreRows';
import { leftToWrite } from './widgetCover';
import { cellBottom, LABEL_ONLY, notABlank, ownBox, readLabels, squareAfter, wallAfter, wallBottom, writingLine } from './labelRoom';
import type { CharWidthLookup, Detection, Field, FieldKind, RawTextItem, Rect, Rules, SignatureBlock } from './types';

export interface PageText {
  width: number;
  height: number;
  items: RawTextItem[];
  charWidth?: CharWidthLookup;
  rules?: Rules;
  /** The page's own form fields. A printed blank under one is that field's, not a second place to write. */
  widgets?: Rect[];
  /** Pictures drawn on the page. One sitting on a blank's line is ink already there, such as a signature. */
  images?: Rect[];
  /**
   * Writing drawn or typed onto the page itself: pen strokes and Ink annotations (a signature drawn in another
   * app or with this app's pen) and FreeText annotations (another app's text tool). Like a picture, one sitting
   * on a blank's line is an answer already there.
   */
  inks?: Rect[];
  /**
   * Set for scanned pages: the text and rules were read from a straightened copy of a scan that
   * is turned by this angle (radians), so found blanks are turned back onto the page as shown.
   */
  skew?: number;
  /**
   * Set for scanned pages whose content is shown turned clockwise by this much: the text and rules
   * are those of the content turned upright (src/engine/scanFrame.ts), and `width` and `height`
   * stay the page's as shown.
   */
  turn?: Turn;
}

/** A detected blank plus the working notes detection needs; the notes are stripped before results leave this module. */
export interface Candidate extends Field {
  column: number;
  prose: boolean;
  partyTerm?: string;
  before: string;
  /** True when the label came from a separate cell to the left rather than the blank's own text. */
  fromRow: boolean;
  /** True when the blank asks about someone else (a landlord, an emergency contact); layout rules leave it alone. */
  others?: boolean;
  /** Where an underscore blank's caption was read, checked again once its place has settled its kind. */
  captionFrom?: RunCaption['from'];
  /** The blank this one goes on after with only a comma between ("by Tenants: ____, ____"). */
  joins?: Candidate;
}

const MIN_FREE_SPACE = 60;
/** How far from the top or bottom edge of the page a running header or footer is printed, at most, in points. */
const EDGE = 90;

/**
 * The kind an underscore blank's caption gives when its label gave none: a bracketed hint after it
 * ("____ (date)"), or the part it sits under ("Phone: Day: ____ Nt: ____"). Typed by hand ('none'), since
 * these words say what to write, not whose it is.
 */
function kindFromCaption(named: RunCaption): { kind: FieldKind; confidence: 'none' } | Record<string, never> {
  const hinted = named.from === 'hint' ? classifyLabel(named.caption) : 'unknown';
  const under = named.section ? classifyLabel(named.section) : 'unknown';
  const kind = hinted !== 'unknown' && hinted !== 'signature' && hinted !== 'initials' ? hinted : under === 'phone' || under === 'email' ? under : 'unknown';
  return kind === 'unknown' ? {} : { kind, confidence: 'none' };
}

/** The heading a form row sits under: the nearest line above it that reads as a title (capitals or larger type), not as a row. */
function headingAbove(segments: Segment[], seg: Segment): string {
  let best: Segment | undefined;
  for (const s of segments) {
    if (s.baseline >= seg.baseline - 2 || seg.baseline - s.baseline > 300 || (best && s.baseline <= best.baseline)) continue;
    const t = s.text.trim();
    if (t.length < 3 || t.length > 60 || /_|:$/.test(t) || !/[A-Za-z]{3}/.test(t)) continue;
    if (t !== t.toUpperCase() && s.fontSize < seg.fontSize + 1.5) continue;
    best = s;
  }
  return best?.text ?? '';
}

function overlapping(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * True when a picture or drawn ink already sits across the blank's writing line: a signature or initials put
 * there before. Page-sized pictures (a scan, a background) say nothing about one blank, and checkboxes are
 * left alone because forms often draw the empty square itself as a picture.
 */
function inked(f: Candidate, images: Rect[], page: PageText): boolean {
  if (f.source === 'box') return false;
  return images.some((im) => {
    if (im.w < 6 || im.w > page.width * 0.6 || im.h > Math.min(80, page.height * 0.4)) return false;
    const dx = Math.min(f.rect.x + f.rect.w, im.x + im.w) - Math.max(f.rect.x, im.x);
    // Ink crosses the line: it starts above it and reaches down at least to the middle of the letters.
    return dx > 0.3 * Math.min(f.rect.w, im.w) && im.y < f.baseline - 1 && im.y + im.h > f.baseline - f.fontSize * 0.5;
  });
}

/**
 * The drawn line a caption is written on: just under its baseline, passing under the caption's end
 * or starting soon after it, and long enough to write on before the next text on the row.
 */
function drawnLine(seg: Segment, lines: Rules['h'], limit: number): Rules['h'][number] | undefined {
  return lines
    .filter(
      (l) =>
        l.y >= seg.baseline - 1 &&
        l.y <= seg.baseline + seg.fontSize * 0.6 &&
        l.x1 >= seg.left - 4 &&
        l.x1 <= seg.right + 80 &&
        Math.min(l.x2, limit) - Math.max(seg.right + 4, l.x1) >= 30,
    )
    .sort((a, b) => a.y - b.y)[0];
}

function detectPage(page: PageText, pageIndex: number): { fields: Candidate[]; facts: Fact[]; pieces: Piece[]; printed: Piece[]; lines: Rules['h'] } {
  const segments = buildSegments(page.items, page.charWidth);
  // Form-style rows under a heading about someone else (previous residence, emergency contact) are not the signer's.
  const judged = (c: Classification, seg: Segment) => (c.prose || c.kind === 'unknown' ? c : inSection(c, headingAbove(segments, seg)));
  const textRight = Math.min(
    page.width - 36,
    Math.max(page.width - 72, ...segments.map((s) => s.right)),
  );
  const fields: Candidate[] = [];
  const facts: Fact[] = [];
  const lines = mergeH(page.rules?.h ?? []);
  const open = new Set<Candidate>();
  const labels = readLabels({ segments, lines, vs: page.rules?.v ?? [], boxes: page.rules?.boxes ?? [], textRight });
  let n = 0;

  segments.forEach((seg, i) => {
    const prev = segments[i - 1];
    const next = segments[i + 1];
    const leftNeighbour = prev && prev.line === seg.line ? prev : undefined;
    const rightNeighbour = next && next.line === seg.line ? next : undefined;
    const lineAbove = !leftNeighbour && prev && seg.baseline - prev.baseline < seg.fontSize * 2 ? prev.text : '';
    const lineBelow = !rightNeighbour && next && next.baseline - seg.baseline < seg.fontSize * 2 ? next.text : '';

    const runs = underscoreBlanks(seg);
    let priorCaption: RunCaption | undefined;
    runs.forEach((run, r) => {
      const { start, end } = run;
      const labelStart = r > 0 ? runs[r - 1].end : 0;
      const afterEnd = r < runs.length - 1 ? runs[r + 1].start : seg.text.length;
      let before = seg.text.slice(labelStart, start);
      // The opening bracket of a "(____) ____-____" template is part of the blank, not its label.
      if (run.marks?.startsWith('(')) before = before.replace(/\(\s*$/, '');
      const own = before.trim();
      const fromRow = !own && labelStart === 0 && !!leftNeighbour;
      if (fromRow) before = leftNeighbour!.text;
      // A label carried over from the line above, unless the blank's own text already holds a whole
      // "Label:" ("Phone:____" under "Email:", "Phone:Day:") or the line above is a row of blanks itself.
      else if (labelStart === 0 && !own.includes(':') && !lineAbove.includes('__')) before = `${lineAbove} ${before}`;
      const found = underscoreCaption(seg, labelStart, start, end, afterEnd, fromRow ? leftNeighbour : lineAbove ? prev : undefined, priorCaption);
      priorCaption = found;
      let after = seg.text.slice(end, afterEnd);
      if (afterEnd === seg.text.length && !after.trim()) after = lineBelow;
      let c = judged(classifyBlank(before, after), seg);
      const named: RunCaption = keepsCaption(found, c.kind, !!c.prose) ? found : { caption: '' };
      if (c.kind === 'unknown' && !c.prose) c = { ...c, ...kindFromCaption(named) };
      // "day of ________, ________": the blank after the month, with only a comma between, is the year.
      const prior = fields[fields.length - 1];
      if (c.kind === 'unknown' && r > 0 && /^,?$/.test(own) && prior?.dateHint === 'MMMM' && prior.baseline === seg.baseline) {
        c = { ...c, kind: 'date', confidence: 'suggest', label: 'Year', prose: true, dateHint: 'YYYY' };
      }
      // A date pattern printed right after the line, or on the line under it: "____ (MM/DD/YYYY)".
      const printedAfter = /^\s*\(?\s*([MDY]{1,4}([/.-])[MDY]{1,4}\2[MDY]{2,4})\b/i.exec(after)?.[1];
      const dateHint = c.dateHint ?? dateHintIn(own) ?? (printedAfter && dateHintIn(printedAfter));
      const x = seg.x0[start];
      const field: Candidate = {
        id: `p${pageIndex}-f${n++}`,
        page: pageIndex,
        rect: { x, y: seg.baseline - seg.fontSize * 0.95, w: seg.x1[end - 1] - x, h: seg.fontSize * 1.25 },
        baseline: seg.baseline,
        fontSize: seg.fontSize,
        kind: c.kind,
        // A blank of no known kind is called by its printed caption, not "Blank".
        label: c.label || (named.caption ? captionLabel(named.caption) : ''),
        confidence: c.confidence,
        source: 'underscore',
        column: seg.left,
        prose: c.prose,
        partyTerm: c.partyTerm,
        before: fromRow ? before.trim() : own,
        fromRow,
        others: c.others,
        ...(writtenOver(seg, start, end, segments) ? { filled: true } : {}),
        ...(dateHint ? { dateHint } : {}),
        ...(c.kind === 'state' && /^st\.?:?$/i.test(own) ? { shortState: true } : {}),
        ...(c.shared ? { shared: true } : {}),
        ...(run.slots ? { slots: run.slots, marks: run.marks } : {}),
        ...(named.caption ? { caption: named.caption, captionFrom: named.from, ...(named.captionRect ? { captionRect: named.captionRect } : {}) } : {}),
        ...(named.section ? { section: named.section } : {}),
      };
      fields.push(field);
      // Nothing written after the line on its row: the answer may run on past its end.
      if (r === runs.length - 1 && !c.prose && !run.slots && !seg.text.slice(end).trim()) open.add(field);
    });

    // A label with a value already printed after it tells us whose signature block this is.
    const printed = /^\s*([A-Za-z][A-Za-z -]{1,20})\s*:\s*([^_\s][^_]*)$/.exec(seg.text);
    if (printed) {
      const kind = classifyLabel(`${printed[1]}:`);
      if (kind !== 'unknown') facts.push({ kind, value: printed[2].trim(), column: seg.left, baseline: seg.baseline });
    }

    // Label followed by nothing: either a value sits in the next column, or it is a blank.
    const lastRun = runs[runs.length - 1];
    const tail = seg.text.slice(lastRun ? lastRun.end : 0);
    const trailing = LABEL_ONLY.exec(tail);
    if (!trailing || rightNeighbour?.text.startsWith('_') || squareAfter(seg, page.rules?.boxes ?? [])) return;
    const c = judged(classifyBlank(`${trailing[1]}:`, ''), seg);
    const unknown = c.kind === 'unknown' && !c.others;
    // A line drawn after it runs to its own end; room left open, to the text's margin.
    const end = wallAfter(seg, page.rules?.v ?? [], rightNeighbour ? rightNeighbour.left : page.width);
    const limit = Math.min(end, textRight);
    const free = limit - seg.right;
    if (free < MIN_FREE_SPACE) {
      const kind = classifyLabel(`${trailing[1]}:`);
      if (kind !== 'unknown' && rightNeighbour && !rightNeighbour.text.includes('_')) {
        facts.push({ kind, value: rightNeighbour.text.trim(), column: seg.left, baseline: seg.baseline });
      }
      return;
    }
    // A box drawn beside the caption on its row is the blank; else a line drawn after it is the writing line,
    // and the blank runs its full length.
    const own = ownBox(seg, page.rules?.v ?? []);
    const line = own ? undefined : drawnLine(seg, lines, end);
    // No saved detail answers it: still a blank where a box or line is drawn for it or it is set as one of a
    // form's captions, offered, never filled.
    if (!own && ((unknown && !(line && writingLine(seg, line, labels.page)) && !labels.column.has(seg)) || notABlank(seg, trailing[1], !unknown, labels, line))) return;
    const x = own ? own.x + 1 : line ? Math.max(seg.right + 4, line.x1) : seg.right + 4;
    const y = own ? own.y + 1 : seg.baseline - seg.fontSize * 0.95;
    const floor = line || own ? undefined : (cellBottom(seg, lines) ?? wallBottom(seg, page.rules?.v ?? [], end));
    // A caption wider than the room left beside it in its cell heads the cell: the room under it is the blank, which grid.ts reads.
    if (floor && Math.min(end, floor.x2) - seg.right < seg.right - seg.left) return;
    fields.push({
      id: `p${pageIndex}-f${n++}`,
      page: pageIndex,
      rect: own ? { x, y, w: own.w - 2, h: own.h - 2 } : { x, y, w: line ? Math.min(line.x2, end) - x : Math.min(free - 10, 180), h: floor ? floor.y - 1 - y : seg.fontSize * 1.25 },
      baseline: seg.baseline,
      fontSize: seg.fontSize,
      kind: c.kind,
      label: c.label || captionLabel(trailing[1]),
      confidence: unknown ? 'suggest' : c.confidence,
      source: 'label',
      column: seg.left,
      prose: false,
      before: trailing[1],
      fromRow: false,
      others: c.others,
      caption: tidyCaption(trailing[1]).text,
      captionRect: { x: seg.x0[seg.text.length - tail.length + tail.indexOf(trailing[1])], y: seg.baseline - seg.fontSize * 0.8, w: seg.right - seg.x0[seg.text.length - tail.length + tail.indexOf(trailing[1])], h: seg.fontSize },
    });
  });

  // Blanks drawn as rules, named by the words on their row. A label's blank found there again is named
  // better from the rule, so the rule's stays.
  const { pieces, glyphs } = rowPieces(segments);
  const rules = page.rules;
  const { blanks: drawn, merged } = ruleBlanks({ lines, vs: rules?.v ?? [], boxes: [...(rules?.boxes ?? []), ...(rules?.cells ?? [])], pieces, glyphs, segments, taken: fields, pageIndex, startId: 0, width: page.width });
  // An underscore run inside another blank on its row (stray underscores typed on a ruled line) is that blank.
  const inside = (f: Candidate) =>
    f.source === 'underscore' &&
    [...fields, ...drawn].some((o) => o !== f && !merged.has(o) && Math.abs(o.baseline - f.baseline) < 3 && o.rect.w > f.rect.w && o.rect.x <= f.rect.x + 1 && o.rect.x + o.rect.w >= f.rect.x + f.rect.w - 1);
  const kept = fields.filter((f) => !merged.has(f) && !inside(f) && (f.source !== 'label' || !drawn.some((d) => overlapping(d.rect, f.rect))));
  for (const f of open) if (!kept.includes(f)) open.delete(f);
  fields.splice(0, fields.length, ...kept, ...drawn);
  fields.push(...glyphChecks(glyphs, fields, pageIndex));
  fields.push(...detectGridFields(page.rules, segments, fields, pageIndex, n));
  fields.splice(0, fields.length, ...drawnChecks(fields, page.rules, pieces, glyphs, pageIndex));
  nameChecks(fields, pieces);
  const images = page.images ?? [];
  const marks = [...images, ...(page.inks ?? [])];
  for (const f of fields) if (marks.length && inked(f, marks, page)) f.filled = true;
  // Where the PDF has its own form field over a printed blank, the form field is the place to write: judged
  // on the blank as printed, before the room after it is added.
  const widgets = page.widgets ?? [];
  const owned = new Set<Candidate>();
  for (const f of widgets.length ? fields : []) {
    const rest = leftToWrite(f, widgets, MIN_FREE_SPACE);
    if (rest) f.rect = rest;
    else owned.add(f);
  }
  for (const f of open) if (!owned.has(f) && !f.filled && f.kind !== 'signature' && f.kind !== 'initials') runOn(f, textRight, segments, fields, page.rules, [...widgets, ...images]);
  fields.splice(0, fields.length, ...joinTouching(fields, segments));
  stackedLines(fields, segments);
  const written = writtenAnswers(page.rules, segments, fields);
  const printed = pieces.filter((p) => !written.has(p.seg));
  return { fields: widgets.length ? fields.filter((f) => !owned.has(f) && leftToWrite(f, widgets, MIN_FREE_SPACE)) : fields, facts, pieces, printed, lines };
}

/**
 * Detects every fillable blank in a flat document.
 * When the text defines more than one blank party (a template with two sides to fill in),
 * guesses read from prose are downgraded to suggestions, since either side could be the signer.
 */
export function detectFields(pages: PageText[]): Detection {
  const all: Candidate[] = [];
  const blocks: SignatureBlock[] = [];
  const read: TitlePage[] = [];
  // Who the rows at the foot of the page before were about: a section running over a page break.
  let carry: Party;
  // Blanks on a scan read turned upright go back on the page as shown only after their titles are told apart,
  // since that compares them with the printed words in the upright frame.
  const toShown: (() => void)[] = [];
  const heights: number[] = [];
  pages.forEach((shown, pageIndex) => {
    // A scan read turned upright is searched in that frame.
    const page = uprightPage(shown);
    heights.push(page.height);
    const { fields, facts, pieces, printed, lines } = detectPage(page, pageIndex);
    inferFromLayout(fields);
    carry = markParties(fields, pieces, lines, page.width, carry);
    blocks.push(...buildBlocks(fields, facts, pageIndex));
    unskew(fields, page);
    all.push(...fields);
    read.push({ fields, pieces: printed });
    toShown.push(() => toShownPage(fields, shown));
  });

  const parties = new Set(all.map((f) => f.partyTerm).filter(Boolean));
  if (parties.size > 1) {
    for (const f of all) if (f.prose && f.confidence === 'auto') f.confidence = 'suggest';
  }

  // Blanks that recur at the same spot across pages, asking the same thing, are one running header or footer.
  // Only at the head or foot of the page: down the body, a worksheet printed on two pages asks each line anew.
  const groups = new Map<string, Candidate[]>();
  for (const f of all) {
    if (Math.min(f.baseline, heights[f.page] - f.baseline) > EDGE) continue;
    const key = `${Math.round(f.rect.x)}|${Math.round(f.baseline)}|${f.source}|${f.kind}|${f.label}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const [key, group] of groups) {
    if (new Set(group.map((f) => f.page)).size < 2) continue;
    for (const f of group) {
      f.repeatKey = key;
      if (f.kind === 'unknown' && !f.others && parties.size === 1) setKind(f, 'company', 'suggest');
    }
  }

  // Initials asked for on a page whose every signature line someone else has signed are that person's,
  // unless they recur on other pages as a running "Initials" footer.
  const signedPages = new Set(blocks.filter((b) => b.facts.signed && blocks.every((o) => o.page !== b.page || o.facts.signed)).map((b) => b.page));
  for (const f of all) {
    if (f.kind === 'initials' && f.confidence === 'auto' && !f.repeatKey && signedPages.has(f.page)) f.confidence = 'suggest';
  }

  // A blank whose place gave its kind (the company over a signature line, an address stack) is named by that
  // kind, not by the words beside it, which there are the other party's printed name.
  for (const f of all) {
    if (!f.captionFrom || keepsCaption({ caption: f.caption ?? '', from: f.captionFrom }, f.kind, f.prose)) continue;
    delete f.caption;
    delete f.captionRect;
    delete f.section;
  }

  // Blanks whose captions repeat are told apart by their row's number, their column or their heading.
  tellApart(read);
  for (const put of toShown) put();

  const fields: Field[] = all.map(({ column: _c, prose: _p, partyTerm: _t, before, fromRow: _r, others: _o, captionFrom: _f, joins: _j, ...field }) => {
    const dateHint = field.dateHint ?? dateHintIn(before);
    return dateHint ? { ...field, dateHint } : field;
  });
  return { fields, blocks };
}
