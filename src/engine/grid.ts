/**
 * Finds the blanks on grid forms: applications and intake forms where each answer goes in a
 * table cell headed by a small caption ("LAST NAME", "CITY"), empty ruled rows under a caption,
 * checkboxes, and free-standing signature lines with the caption underneath ("(Signed)", "Date").
 *
 * Works from the page's drawn lines (src/pdf/extract.ts) plus its text segments. Called by
 * detect.ts after the underscore/label pass; returns candidates in the same shape.
 *
 * Auto-fill safety lives here too: captions only auto-fill when they clearly ask for the signer's
 * own details in the signer's own section, so a landlord's, supervisor's or emergency contact's
 * name, or a previous address, is never filled with the signer's.
 */
import { dateHintIn } from './dateHint';
import { classifyBlank, kindLabel } from './classify';
import type { Candidate } from './detect';
import type { Segment } from './textModel';
import type { Confidence, FieldKind, Rect, Rules } from './types';

type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

/** Captions are small; section titles and body text are larger. */
const CAPTION_MAX = 9.5;
const DECORATION = /^[\s$()\-/.:#]*$/;
/** Captions about someone other than the signer, or about things the profile cannot know. */
const NOT_SIGNER = /work|landlord|supervisor|manager|emergency|reference|co-?applicant|spouse|guarantor|previous|prior|relationship|occupant|agent|referred|apartment|unit|rent\b|salary|income|employer|company|make|model|year|license|vehicle|pet|occupation|reason|birth|ssn|social|driver/i;
/** Sections whose captions describe someone or something other than the signer. */
const OTHER_SECTION = /previous|prior|emergency|reference|landlord|employment|income|vehicle|occupant|pet|background|co-?applicant|guarantor/i;
const OWN_KINDS: FieldKind[] = ['fullName', 'firstName', 'lastName', 'middleInitial', 'email', 'phone', 'street', 'city', 'state', 'zip', 'cityStateZip', 'address'];

function titleCase(text: string): string {
  const t = text.replace(/[:*]+$/, '').replace(/^\d+\.\s*/, '').trim().toLowerCase();
  const short = t.length > 26 ? `${t.slice(0, 25).trimEnd()}…` : t;
  return short.replace(/(^|[\s/(&-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
}

/** Joins collinear pieces (cells usually draw their borders separately) into whole lines. */
function mergeH(lines: HLine[]): HLine[] {
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const out: HLine[] = [];
  for (const l of sorted) {
    const last = out.find((o) => Math.abs(o.y - l.y) < 1 && l.x1 <= o.x2 + 2 && l.x2 >= o.x1 - 2);
    if (last) {
      last.x1 = Math.min(last.x1, l.x1);
      last.x2 = Math.max(last.x2, l.x2);
    } else out.push({ ...l });
  }
  return out;
}

function mergeV(lines: VLine[]): VLine[] {
  const sorted = [...lines].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const out: VLine[] = [];
  for (const l of sorted) {
    const last = out.find((o) => Math.abs(o.x - l.x) < 1 && l.y1 <= o.y2 + 2 && l.y2 >= o.y1 - 2);
    if (last) {
      last.y1 = Math.min(last.y1, l.y1);
      last.y2 = Math.max(last.y2, l.y2);
    } else out.push({ ...l });
  }
  return out;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Decides kind and confidence for a cell caption, given the section it sits in. */
function judge(caption: string, section: string): { kind: FieldKind; confidence: Confidence; label: string } {
  const c = classifyBlank(`${caption.replace(/^\(|\)$/g, '')}:`, '');
  const own = !NOT_SIGNER.test(caption) && !OTHER_SECTION.test(section);
  if (c.kind === 'signature' || c.kind === 'initials') return { kind: c.kind, confidence: 'auto', label: kindLabel(c.kind) };
  if (c.kind === 'date') return { kind: 'date', confidence: own ? 'auto' : 'none', label: 'Date' };
  if (own && OWN_KINDS.includes(c.kind)) return { kind: c.kind, confidence: 'auto', label: kindLabel(c.kind) };
  return { kind: 'unknown', confidence: 'none', label: titleCase(caption) };
}

export function detectGridFields(rules: Rules | undefined, segments: Segment[], existing: Candidate[], pageIndex: number, startId: number): Candidate[] {
  if (!rules || (!rules.h.length && !rules.boxes.length)) return [];
  const hs = mergeH(rules.h);
  const vs = mergeV(rules.v);
  const out: Candidate[] = [];
  let n = startId;
  const taken = (r: Rect) => [...existing, ...out].some((f) => overlaps(f.rect, r));
  const sectionOf = (seg: Segment) =>
    segments
      .filter((s) => s.fontSize >= 10 && s.baseline < seg.baseline && seg.baseline - s.baseline < 400)
      .sort((a, b) => b.baseline - a.baseline)[0]?.text ?? '';
  const textIn = (r: Rect, except?: Segment) =>
    segments.filter(
      (s) =>
        s !== except &&
        s.baseline > r.y + 1 &&
        s.baseline - s.fontSize * 0.7 < r.y + r.h &&
        s.left < r.x + r.w &&
        s.right > r.x,
    );
  const push = (rect: Rect, baseline: number, fontSize: number, kind: FieldKind, confidence: Confidence, label: string, source: Candidate['source'], before: string) => {
    if (taken(rect)) return;
    out.push({
      id: `p${pageIndex}-g${n++}`,
      page: pageIndex,
      rect,
      baseline,
      fontSize,
      kind,
      label,
      confidence,
      source,
      column: rect.x,
      prose: false,
      before,
      fromRow: false,
    });
  };

  // 1. Cells headed by a caption: the answer goes in the space under the caption.
  const captions = segments.filter((s) => s.fontSize <= CAPTION_MAX && !s.text.includes('_') && !DECORATION.test(s.text) && s.text.trim().length <= 90);
  for (const seg of captions) {
    const midY = seg.baseline - seg.fontSize / 2;
    const spans = (l: HLine) => l.x1 <= seg.left + 2 && l.x2 >= seg.left + 4;
    const bottom = hs.filter((l) => spans(l) && l.y > seg.baseline + 1).sort((a, b) => a.y - b.y)[0];
    const top = hs.filter((l) => spans(l) && l.y < seg.baseline - seg.fontSize * 0.6).sort((a, b) => b.y - a.y)[0];
    if (!bottom || !top || bottom.y - top.y > 90) continue;
    const across = vs.filter((l) => l.y1 <= midY && l.y2 >= midY);
    // Columns are often marked only by where the captions start, with no ruled divider between them.
    const rowmates = captions.filter((s) => s !== seg && Math.abs(s.baseline - seg.baseline) < 2);
    // Captions sit at the left of their cell, so an unruled column starts just before its caption.
    const ruledLeft = Math.max(bottom.x1, ...across.filter((l) => l.x <= seg.left + 1).map((l) => l.x));
    const left = rowmates.some((s) => s.right <= seg.left && s.right > ruledLeft) ? seg.left - 3 : ruledLeft;
    const right = Math.min(
      bottom.x2,
      ...across.filter((l) => l.x >= seg.right - 2).map((l) => l.x),
      ...rowmates.filter((s) => s.left >= seg.right).map((s) => s.left - 4),
    );
    if (/:\s*$/.test(seg.text) && bottom.y - seg.baseline > 30) continue;
    const cell: Rect = { x: left, y: seg.baseline, w: right - left, h: bottom.y - seg.baseline };
    const inside = textIn(cell, seg);
    if (inside.some((s) => !DECORATION.test(s.text))) continue;
    const deco = inside.filter((s) => s.left < left + 40);
    // Printed "(   )" in a phone box: the box covers the brackets so the area code can go inside them.
    const parens = deco.find((d) => d.text.includes('(') && d.text.includes(')'));
    // Answers line up under the caption; other printed marks such as "$" push the answer past them.
    const startX = Math.max(left + 1, seg.left - 2, ...deco.filter((d) => d !== parens).map((d) => d.right + 3));
    const rect: Rect = { x: startX, y: seg.baseline + 1.5, w: right - 3 - startX, h: bottom.y - 1 - (seg.baseline + 1.5) };
    if (rect.w < 14 || rect.h < 6) continue;
    const j = judge(seg.text, sectionOf(seg));
    const fontSize = Math.min(10, Math.max(6.5, rect.h * 0.82));
    push(rect, bottom.y - Math.max(2.2, rect.h * 0.16), fontSize, j.kind, j.confidence, j.label, 'cell', seg.text);
    const added = out[out.length - 1];
    if (added?.rect === rect) {
      const mark = deco.map((d) => d.text).join('').match(/[$#]/);
      if (mark) added.prefix = mark[0];
      added.dateHint = dateHintIn(seg.text);
      if (/^st\.?$/i.test(seg.text.trim())) added.shortState = true;
    }
    if (parens && added?.rect === rect) {
      const open = parens.text.indexOf('(');
      const close = parens.text.indexOf(')', open);
      const x = parens.x1[open] + 1;
      added.areaCode = { x, w: parens.x0[close] - 1 - x };
    }
  }

  // Tables in contracts and price lists also have captioned cells; only a page with several reads as a form.
  if (out.length < 4) out.length = 0;

  // 2. Free-standing lines with their caption underneath: "(Signed/Applicant)   Date".
  for (const seg of captions) {
    const capTop = seg.baseline - seg.fontSize;
    const line = hs.find((l) => l.y <= capTop + 1 && l.y >= capTop - 9 && l.x1 <= seg.left + 6 && l.x2 >= seg.left + 6);
    if (!line) continue;
    if (vs.some((v) => v.x >= line.x1 - 1 && v.x <= line.x2 + 1 && v.y1 <= seg.baseline && v.y2 >= capTop)) continue;
    const c = classifyBlank(`${seg.text.replace(/^\(|\)$/g, '')}:`, '');
    if (!['signature', 'initials', 'date', 'fullName', 'title'].includes(c.kind)) continue;
    const next = captions.filter((s) => s !== seg && Math.abs(s.baseline - seg.baseline) < 2 && s.left > seg.left).sort((a, b) => a.left - b.left)[0];
    // A caption at the far end of the line (often "Date") may write a little past the line's end.
    const x = Math.max(line.x1, seg.left - 4);
    const x2 = Math.min(Math.max(line.x2, seg.right + (c.kind === 'date' ? 80 : 30)), next ? next.left - 8 : Infinity);
    const rect: Rect = { x, y: line.y - 20, w: x2 - x, h: 19.5 };
    if (rect.w < 30 || textIn(rect).length) continue;
    push(rect, line.y - 2, 10, c.kind, 'auto', kindLabel(c.kind), 'line', seg.text);
  }

  // 3. Empty ruled bands (writing lines under a caption such as "List all occupants"), on form pages only.
  const isForm = out.some((f) => f.source === 'cell');
  const wide = !isForm ? [] : hs.filter((l) => l.x2 - l.x1 >= 150).sort((a, b) => a.y - b.y);
  for (let i = 0; i < wide.length; i++) {
    const a = wide[i];
    const b = wide.slice(i + 1).find((l) => l.y - a.y > 1 && Math.min(a.x2, l.x2) - Math.max(a.x1, l.x1) >= 150);
    if (!b || b.y - a.y < 9 || b.y - a.y > 40) continue;
    const x1 = Math.max(a.x1, b.x1);
    const x2 = Math.min(a.x2, b.x2);
    const rect: Rect = { x: x1 + 3, y: a.y + 1, w: x2 - x1 - 6, h: b.y - a.y - 2 };
    if (textIn(rect).length) continue;
    const above = captions
      .filter((s) => s.baseline < a.y && a.y - s.baseline < 70 && s.left < x2 && s.right > x1)
      .sort((p, q) => q.baseline - p.baseline)[0];
    if (!above) continue;
    push(rect, b.y - Math.max(2.5, rect.h * 0.22), Math.min(10, rect.h * 0.7), 'unknown', 'none', titleCase(above.text), 'cell', above.text);
  }

  // 4. Checkboxes: a small square counts only when a word sits right beside it (Yes, No, an option name).
  const wordAfter = (right: number, baseline: number) => {
    for (const s of segments) {
      if (Math.abs(s.baseline - baseline) > 4) continue;
      const i = s.x0.findIndex((x, k) => x >= right - 1 && x - right < 12 && s.text[k] !== ' ');
      if (i >= 0) return s.text.slice(i).split(/\s+/)[0];
    }
    return '';
  };
  for (const box of rules.boxes) {
    const word = wordAfter(box.x + box.w, box.y + box.h);
    if (!word) continue;
    push({ x: box.x, y: box.y, w: box.w, h: box.h }, box.y + box.h, box.h, 'check', 'none', titleCase(word), 'box', word);
  }
  // Yes / No answers whose squares could not be read from the drawing get a square in the usual place.
  for (const s of segments) {
    if (s.fontSize > CAPTION_MAX) continue;
    for (const m of s.text.matchAll(/(?<![A-Za-z])(Yes|No)(?![A-Za-z])/g)) {
      if (!/^\s*(Yes\s+No|No\s+Yes)\s*$/i.test(s.text) && s.text.trim().split(/\s+/).length > 2) continue;
      const x = s.x0[m.index];
      const size = s.fontSize * 0.76;
      const rect: Rect = { x: x - s.fontSize * 1.03, y: s.baseline - s.fontSize * 0.73, w: size, h: size };
      push(rect, rect.y + size, size, 'check', 'none', m[1], 'box', m[1]);
    }
  }

  return out;
}
