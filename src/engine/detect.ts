/**
 * Finds the blanks on flat (non-interactive) pages and works out what each wants.
 *
 * Recognised here: runs of underscores, and a known label followed by empty
 * space ("Date:" with nothing after it). Grid forms (captioned table cells,
 * ruled rows, checkboxes, signature lines) are handled by grid.ts.
 * Input comes from src/pdf/extract.ts; results feed autofill.ts and the UI.
 */
import { dateHintIn } from './dateHint';
import { classifyBlank, classifyLabel, inSection, kindLabel, type Classification } from './classify';
import { buildSegments, type Segment } from './textModel';
import { detectGridFields, mergeH } from './grid';
import { underscoreCombs } from './template';
import type { CharWidthLookup, Detection, Field, FieldKind, RawTextItem, Rect, Rules, SignatureBlock, Slot } from './types';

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
   * Set for scanned pages: the text and rules were read from a straightened copy of a scan that
   * is turned by this angle (radians), so found blanks are turned back onto the page as shown.
   */
  skew?: number;
}

/** Moves blanks found on a straightened scan back to where they sit on the page as displayed. */
function unskew(fields: Candidate[], page: PageText): void {
  const angle = page.skew;
  if (!angle) return;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cx = page.width / 2;
  const cy = page.height / 2;
  for (const f of fields) {
    // Anchor on the start of the writing line, where placed text begins.
    const x = f.rect.x - cx;
    const y = f.baseline - cy;
    const dx = cx + x * cos - y * sin - f.rect.x;
    const dy = cy + x * sin + y * cos - f.baseline;
    f.rect = { ...f.rect, x: f.rect.x + dx, y: f.rect.y + dy };
    f.baseline += dy;
    if (f.slots) f.slots = f.slots.map((s) => ({ ...s, x: s.x + dx, ...(s.boxes && { boxes: s.boxes.map((b) => ({ ...b, x: b.x + dx })) }) }));
  }
}

interface Fact {
  kind: FieldKind;
  value: string;
  column: number;
  baseline: number;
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
}

const MIN_FREE_SPACE = 60;
const BLOCK_KINDS: FieldKind[] = ['signature', 'fullName', 'title', 'date', 'email', 'company'];

interface Blank {
  start: number;
  end: number;
  slots?: Slot[];
  marks?: string;
}

/**
 * The blanks written with underscores in one segment. Runs joined only by printed separators,
 * such as "(____) ____-______" or "___/___/____", are one blank whose runs are its slots;
 * single underscores with spaces between ("_ _ _ - _ _") are comb boxes, one character each.
 */
function underscoreBlanks(seg: Segment): Blank[] {
  const blanks: Blank[] = [];
  // Pairs count too, as parts of a template: "__/__/____", "___-__-____", "$______.__".
  for (const run of seg.text.matchAll(/_{2,}/g)) {
    const start = run.index;
    const end = start + run[0].length;
    const slot: Slot = { x: seg.x0[start], w: seg.x1[end - 1] - seg.x0[start] };
    const last = blanks[blanks.length - 1];
    const between = last ? seg.text.slice(last.end, start) : '';
    if (last && between.length <= 5 && /^[ ()\-/.]*[()\-/.][ ()\-/.]*$/.test(between)) {
      last.end = end;
      last.slots!.push(slot);
      last.marks += between.replace(/ /g, '');
      continue;
    }
    const opener = /\(\s*$/.test(seg.text.slice(0, start)) ? '(' : '';
    blanks.push({ start, end, slots: [slot], marks: opener });
  }
  for (const b of blanks) {
    if (b.slots!.length < 2) {
      delete b.slots;
      delete b.marks;
    }
  }
  // A pair of underscores on its own is too short to be a blank.
  const kept = blanks.filter((b) => b.slots || b.end - b.start >= 3);
  kept.push(...underscoreCombs(seg));
  return kept.sort((a, b) => a.start - b.start);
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

function overlapsWidget(r: Rect, widgets: Rect[]): boolean {
  return widgets.some((w) => {
    const dx = Math.min(r.x + r.w, w.x + w.w) - Math.max(r.x, w.x);
    const dy = Math.min(r.y + r.h, w.y + w.h) - Math.max(r.y, w.y);
    return dy > 0 && dx > 0.4 * Math.min(r.w, w.w);
  });
}

/** True when other text sits on the underscores from `start` to `end` of `seg`: the blank was filled in before. */
function writtenOver(seg: Segment, start: number, end: number, segments: Segment[]): boolean {
  const x0 = seg.x0[start];
  const x1 = seg.x1[end - 1];
  return segments.some((s) => {
    // Typed answers sit on the line or a little above it, never a whole line away.
    if (s.right < x0 || s.left > x1 || s.baseline < seg.baseline - seg.fontSize * 0.9 || s.baseline > seg.baseline + seg.fontSize * 0.3) return false;
    for (let i = 0; i < s.text.length; i++) {
      if ((s === seg && i >= start && i < end) || s.text[i] === ' ' || s.text[i] === '_') continue;
      const mid = (s.x0[i] + s.x1[i]) / 2;
      if (mid > x0 + 1 && mid < x1 - 1) return true;
    }
    return false;
  });
}

/**
 * True when a picture already sits across the blank's writing line: a signature or initials put there
 * before. Page-sized pictures (a scan, a background) say nothing about one blank, and checkboxes are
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

/**
 * Widens a short printed line into the empty space after it, so a name or title written at the size
 * of the text around it is not refused or shrunk. It stops before the next text, blank, border or
 * picture on the row, and the blank never grows past 180pt.
 */
function runOn(f: Candidate, textRight: number, segments: Segment[], fields: Candidate[], rules: Rules | undefined, rects: Rect[]): void {
  const right = f.rect.x + f.rect.w;
  const top = f.rect.y;
  const bottom = f.rect.y + f.rect.h;
  const across = (y1: number, y2: number) => y1 < bottom - 1.5 && y2 > top + 1.5;
  let end = textRight - 10;
  for (const s of segments) if (s.left > right - 1 && across(s.baseline - s.fontSize * 0.8, s.baseline + s.fontSize * 0.2)) end = Math.min(end, s.left - 10);
  for (const o of fields) if (o !== f && o.rect.x > right - 1 && across(o.rect.y, o.rect.y + o.rect.h)) end = Math.min(end, o.rect.x - 6);
  // A box hugging the printed line itself, edge to edge and no taller than its text, is a highlight
  // on the blank (its edges come through as lines), not a border after it.
  const v = rules?.v ?? [];
  const ownBox = (l: Rules['v'][number]) =>
    Math.abs(l.x - right) < 2 &&
    l.y2 - l.y1 < f.fontSize * 2 &&
    v.some((o) => Math.abs(o.x - f.rect.x) < 2 && Math.abs(o.y1 - l.y1) < 1 && Math.abs(o.y2 - l.y2) < 1);
  for (const l of v) if (l.x > right && across(l.y1, l.y2) && !ownBox(l)) end = Math.min(end, l.x - 4);
  for (const r of rects) if (r.x > right - 1 && across(r.y, r.y + r.h)) end = Math.min(end, r.x - 4);
  const w = Math.min(Math.max(f.rect.w, 180), end - f.rect.x);
  if (w > f.rect.w) f.rect = { ...f.rect, w };
}

function detectPage(page: PageText, pageIndex: number): { fields: Candidate[]; facts: Fact[] } {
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
  let n = 0;

  segments.forEach((seg, i) => {
    const prev = segments[i - 1];
    const next = segments[i + 1];
    const leftNeighbour = prev && prev.line === seg.line ? prev : undefined;
    const rightNeighbour = next && next.line === seg.line ? next : undefined;
    const lineAbove = !leftNeighbour && prev && seg.baseline - prev.baseline < seg.fontSize * 2 ? prev.text : '';
    const lineBelow = !rightNeighbour && next && next.baseline - seg.baseline < seg.fontSize * 2 ? next.text : '';

    const runs = underscoreBlanks(seg);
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
      else if (labelStart === 0) before = `${lineAbove} ${before}`;
      let after = seg.text.slice(end, afterEnd);
      if (afterEnd === seg.text.length && !after.trim()) after = lineBelow;
      let c = judged(classifyBlank(before, after), seg);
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
        label: c.label,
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
    const trailing = /^\s*([A-Za-z][A-Za-z./-]*(?: [A-Za-z./-]+){0,2}):\s*$/.exec(tail);
    if (!trailing || rightNeighbour?.text.startsWith('_')) return;
    const c = judged(classifyBlank(`${trailing[1]}:`, ''), seg);
    if (c.kind === 'unknown' && !c.others) return;
    const limit = rightNeighbour ? rightNeighbour.left : textRight;
    const free = limit - seg.right;
    if (free < MIN_FREE_SPACE) {
      const kind = classifyLabel(`${trailing[1]}:`);
      if (rightNeighbour && !rightNeighbour.text.includes('_')) {
        facts.push({ kind, value: rightNeighbour.text.trim(), column: seg.left, baseline: seg.baseline });
      }
      return;
    }
    // A line drawn after the caption is the writing line: the blank runs its full length.
    const line = drawnLine(seg, lines, limit);
    const x = line ? Math.max(seg.right + 4, line.x1) : seg.right + 4;
    fields.push({
      id: `p${pageIndex}-f${n++}`,
      page: pageIndex,
      rect: {
        x,
        y: seg.baseline - seg.fontSize * 0.95,
        w: line ? Math.min(line.x2, limit) - x : Math.min(free - 10, 180),
        h: seg.fontSize * 1.25,
      },
      baseline: seg.baseline,
      fontSize: seg.fontSize,
      kind: c.kind,
      label: c.label,
      confidence: c.confidence,
      source: 'label',
      column: seg.left,
      prose: false,
      before: trailing[1],
      fromRow: false,
      others: c.others,
    });
  });

  fields.push(...detectGridFields(page.rules, segments, fields, pageIndex, n));
  const images = page.images ?? [];
  for (const f of fields) if (images.length && inked(f, images, page)) f.filled = true;
  // Where the PDF has its own form field over a printed blank, the form field is the place to write.
  const widgets = page.widgets ?? [];
  for (const f of open) if (!f.filled && f.kind !== 'signature' && f.kind !== 'initials') runOn(f, textRight, segments, fields, page.rules, [...widgets, ...images]);
  return { fields: widgets.length ? fields.filter((f) => !overlapsWidget(f.rect, widgets)) : fields, facts };
}

function setKind(f: Candidate, kind: FieldKind, confidence: Candidate['confidence']): void {
  f.kind = kind;
  f.label = kindLabel(kind);
  f.confidence = confidence;
}

/** Names the unlabelled blanks whose meaning comes from their position: party headers and address stacks. */
function inferFromLayout(fields: Candidate[]): void {
  const unknown = fields.filter((f) => f.kind === 'unknown' && !f.others);
  for (const f of unknown) {
    const sigBelow = fields.some(
      (s) =>
        s.kind === 'signature' &&
        Math.abs(s.column - f.rect.x) < 20 &&
        s.baseline > f.baseline &&
        s.baseline - f.baseline < 48,
    );
    if (sigBelow) setKind(f, 'company', 'auto');
  }
  // A labelled row followed by bare blanks directly beneath it is a postal address block.
  for (const first of fields) {
    if (!first.fromRow || first.source !== 'underscore' || first.prose || first.others) continue;
    const stack = [first];
    for (;;) {
      const last = stack[stack.length - 1];
      const below = fields.find(
        (f) =>
          f.kind === 'unknown' &&
          !f.before &&
          Math.abs(f.rect.x - last.rect.x) < 3 &&
          f.baseline > last.baseline &&
          f.baseline - last.baseline < last.fontSize * 2,
      );
      if (!below) break;
      stack.push(below);
    }
    const plan: FieldKind[] | undefined =
      stack.length === 3 ? ['company', 'street', 'cityStateZip'] : stack.length === 2 ? ['company', 'address'] : undefined;
    plan?.forEach((kind, i) => setKind(stack[i], kind, 'auto'));
  }
  // An address line with its own city, state or ZIP blank beside it or on the next row asks for the street only.
  const PARTS: FieldKind[] = ['city', 'state', 'zip', 'cityStateZip'];
  for (const f of fields) {
    if (f.kind !== 'address' || f.others) continue;
    const under = (p: Candidate) => p.baseline > f.baseline + 2 && p.rect.x < f.rect.x + f.rect.w && p.rect.x + p.rect.w > f.rect.x - 80;
    const next = Math.min(...fields.filter(under).map((p) => p.baseline));
    const parted = fields.some(
      (p) =>
        PARTS.includes(p.kind) &&
        (Math.abs(p.baseline - f.baseline) < 2 ? p.rect.x > f.rect.x : under(p) && p.baseline - next < 2 && next - f.baseline < f.fontSize * 4.5),
    );
    if (parted) setKind(f, 'street', f.confidence);
  }
}

/** Groups form-style rows under each signature line and records what is already printed there. */
function buildBlocks(fields: Candidate[], facts: Fact[], pageIndex: number): SignatureBlock[] {
  const blocks: SignatureBlock[] = [];
  const rows = fields.filter((f) => !f.prose && BLOCK_KINDS.includes(f.kind));
  // A witness's or co-signer's line (only suggested) is someone else's and heads no block of the signer's.
  const signatures = rows.filter((f) => f.kind === 'signature' && f.confidence === 'auto').sort((a, b) => a.baseline - b.baseline);
  signatures.forEach((sig, i) => {
    const sameColumn = (column: number) => Math.abs(column - sig.column) < 24;
    const nextSig = signatures.find((s, j) => j > i && sameColumn(s.column));
    const bottom = Math.min(nextSig ? nextSig.baseline - 30 : Infinity, sig.baseline + 200);
    const inBlock = (baseline: number) => baseline > sig.baseline - 48 && baseline < bottom;
    const id = `p${pageIndex}-b${i}`;
    // A line already signed belongs to whoever signed it; the rest of that block is not the signer's to fill.
    const block: SignatureBlock = { id, page: pageIndex, facts: sig.filled ? { signed: true } : {} };
    for (const row of rows) {
      const column = row.source === 'underscore' && !row.before ? row.rect.x : row.column;
      if (sameColumn(column) && inBlock(row.baseline) && !row.blockId) row.blockId = id;
    }
    // Answers in one block are written at one size: the size most of its lines are printed at.
    const members = rows.filter((r) => r.blockId === id && r.kind !== 'signature');
    const counts = new Map<number, number>();
    for (const r of members) counts.set(r.fontSize, (counts.get(r.fontSize) ?? 0) + 1);
    const common = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
    if (common) for (const r of members) if (Math.abs(r.fontSize - common) <= 2) r.fontSize = common;
    for (const fact of facts) {
      if (!sameColumn(fact.column) || !inBlock(fact.baseline)) continue;
      if (fact.kind === 'fullName') block.facts.name = fact.value;
      if (fact.kind === 'email') block.facts.email = fact.value;
      if (fact.kind === 'title') block.facts.title = fact.value;
    }
    blocks.push(block);
  });
  return blocks;
}

/**
 * Detects every fillable blank in a flat document.
 * When the text defines more than one blank party (a template with two sides to fill in),
 * guesses read from prose are downgraded to suggestions, since either side could be the signer.
 */
export function detectFields(pages: PageText[]): Detection {
  const all: Candidate[] = [];
  const blocks: SignatureBlock[] = [];
  pages.forEach((page, pageIndex) => {
    const { fields, facts } = detectPage(page, pageIndex);
    inferFromLayout(fields);
    blocks.push(...buildBlocks(fields, facts, pageIndex));
    unskew(fields, page);
    all.push(...fields);
  });

  const parties = new Set(all.map((f) => f.partyTerm).filter(Boolean));
  if (parties.size > 1) {
    for (const f of all) if (f.prose && f.confidence === 'auto') f.confidence = 'suggest';
  }

  // Blanks that recur at the same spot across pages, asking the same thing, are one running header or footer.
  const groups = new Map<string, Candidate[]>();
  for (const f of all) {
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

  const fields: Field[] = all.map(({ column: _c, prose: _p, partyTerm: _t, before, fromRow: _r, others: _o, ...field }) => {
    const dateHint = field.dateHint ?? dateHintIn(before);
    return dateHint ? { ...field, dateHint } : field;
  });
  return { fields, blocks };
}
