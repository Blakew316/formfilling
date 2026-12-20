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
import { captionLabel, classifyBlank, isTodayDate, kindLabel, OTHER_SECTION, thingNamed } from './classify';
import type { Candidate } from './detect';
import { NOT_SIGNER, OWN_KINDS } from './naming';
import { tidyCaption } from './rowText';
import { cellTemplate, findCombs, marksIn } from './template';
import type { Segment } from './textModel';
import type { Confidence, FieldKind, Rect, Rules } from './types';

type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

/** Captions are small; section titles and body text are larger. */
const CAPTION_MAX = 9.5;
const DECORATION = /^[\s$()\-/.:#]*$/;

/** Joins collinear pieces (cells usually draw their borders separately) into whole lines. */
/** Joins collinear pieces of a drawn horizontal line into one. */
export function mergeH(lines: HLine[]): HLine[] {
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
  // A thing's name ("Name" under the pets or the bank) is plain text that no saved detail answers.
  if (thingNamed(c.kind, caption, section) !== c.kind) return { kind: 'unknown', confidence: 'none', label: captionLabel(caption) };
  const own = !NOT_SIGNER.test(caption) && !OTHER_SECTION.test(section);
  // A witness's or co-applicant's line keeps its caption and is only signed when the person chooses to.
  if (c.kind === 'signature' || c.kind === 'initials') return c.confidence === 'auto' ? { kind: c.kind, confidence: 'auto', label: kindLabel(c.kind) } : { kind: c.kind, confidence: 'suggest', label: captionLabel(caption) };
  // Only the day the form is filled in is today; a start, birth or move-in date is the person's to type.
  if (c.kind === 'date') return own && isTodayDate(caption.replace(/^\(|\)$/g, '')) ? { kind: 'date', confidence: 'auto', label: 'Date' } : { kind: 'date', confidence: 'none', label: captionLabel(caption) };
  if (own && OWN_KINDS.includes(c.kind)) return { kind: c.kind, confidence: 'auto', label: kindLabel(c.kind) };
  // Someone else's detail, or one the profile cannot know: a kind that brings its own keyboard or format
  // stays (a phone, a date, an amount), but nothing fills it.
  return { kind: c.kind === 'company' || c.kind === 'title' ? 'unknown' : c.kind, confidence: 'none', label: captionLabel(caption) };
}

/**
 * Text someone wrote in as an answer, which is never a caption or a heading: writing over a blank
 * already found written on, or a line sitting on a ruled row's bottom line under that row's printed
 * caption, set in a font the caption does not use (how a filled-in application carries its answers).
 * Printed text under a caption, such as "Yes No" under a question or a table's second header line,
 * shares the form's fonts and stays printed text.
 */
function answerText(segments: Segment[], hs: HLine[], existing: Candidate[]): Set<Segment> {
  const out = new Set<Segment>();
  const filled = existing.filter((f) => f.filled);
  for (const s of segments) {
    if (s.text.includes('_') || DECORATION.test(s.text)) continue;
    const over = filled.some((f) => s.left < f.rect.x + f.rect.w && s.right > f.rect.x && s.baseline >= f.rect.y && s.baseline <= f.rect.y + f.rect.h + 1);
    // On the row's bottom line, below a caption printed in the same row in other type.
    const bottom = hs.some((l) => l.x1 <= s.left + 2 && l.x2 >= s.right - 2 && l.y >= s.baseline - 1 && l.y - s.baseline <= s.fontSize * 0.6);
    const top = bottom ? hs.filter((l) => l.x1 <= s.left + 2 && l.x2 >= s.left + 4 && l.y < s.baseline - s.fontSize * 0.6).sort((a, b) => b.y - a.y)[0] : undefined;
    const underCaption =
      !!top &&
      segments.some(
        (p) =>
          p !== s &&
          p.fontSize <= CAPTION_MAX &&
          !DECORATION.test(p.text) &&
          p.baseline > top.y + 1 &&
          p.baseline < s.baseline - s.fontSize * 0.6 &&
          p.left < s.right &&
          p.right > s.left &&
          !p.fonts.some((f) => s.fonts.includes(f)),
      );
    if (over || underCaption) out.add(s);
  }
  return out;
}

/** The answers already written in on a page (see answerText), which titles never read as a heading. */
export function writtenAnswers(rules: Rules | undefined, segments: Segment[], existing: Candidate[]): Set<Segment> {
  return answerText(segments, rules ? mergeH(rules.h) : [], existing);
}

/**
 * The heading word over a column of drawn squares that the box belongs to ("Yes" over a column of
 * answers), or '' when the box stands alone or its column has no word printed right over its top.
 */
function headingOver(box: Rect, boxes: Rect[], printed: Segment[]): string {
  const col = boxes.filter((b) => Math.abs(b.x - box.x) < 2 && Math.abs(b.w - box.w) < 2).sort((a, b) => a.y - b.y);
  let i = col.indexOf(box);
  if (i < 0 || !col.some((b) => b !== box && Math.abs(b.y - box.y) < 30)) return '';
  while (i > 0 && col[i].y - col[i - 1].y < 30) i--;
  const top = col[i];
  const cx = top.x + top.w / 2;
  for (const s of printed) {
    if (s.baseline > top.y + 1 || top.y - s.baseline > 16) continue;
    for (const m of s.text.matchAll(/\S+/g)) {
      if (s.x0[m.index] - 3 <= cx && s.x1[m.index + m[0].length - 1] + 3 >= cx) return m[0].replace(/[:?]+$/, '');
    }
  }
  return '';
}

export function detectGridFields(rules: Rules | undefined, segments: Segment[], existing: Candidate[], pageIndex: number, startId: number): Candidate[] {
  if (!rules || (!rules.h.length && !rules.boxes.length && !rules.cells?.length)) return [];
  const allH = mergeH(rules.h);
  const allV = mergeV(rules.v);
  const combs = findCombs(rules, segments, allH, allV);
  // A comb's own outline is not a cell border.
  const inComb = (x1: number, x2: number, y1: number, y2: number) =>
    combs.some((c) => x1 >= c.rect.x - 2 && x2 <= c.rect.x + c.rect.w + 2 && y1 >= c.rect.y - 1.5 && y2 <= c.rect.y + c.rect.h + 1.5);
  const hs = allH.filter((l) => !inComb(l.x1, l.x2, l.y, l.y));
  const vs = allV.filter((l) => !inComb(l.x, l.x, l.y1, l.y2));
  const out: Candidate[] = [];
  let n = startId;
  const taken = (r: Rect) => [...existing, ...out].some((f) => overlaps(f.rect, r));
  // Captions, labels and headings are read from printed text only; answers already written in are skipped.
  const answers = answerText(segments, hs, existing);
  const printed = segments.filter((s) => !answers.has(s));
  const sectionOf = (seg: Segment) =>
    printed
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
  // A cell keeps its whole caption and where it is printed, for the guide's title and its pointer.
  const captioned = (at?: Segment) => {
    const caption = at && tidyCaption(at.text).text;
    return caption && /\p{L}/u.test(caption) ? { caption, captionRect: { x: at.left, y: at.baseline - at.fontSize * 0.8, w: at.right - at.left, h: at.fontSize } } : {};
  };
  const push = (rect: Rect, baseline: number, fontSize: number, kind: FieldKind, confidence: Confidence, label: string, source: Candidate['source'], before: string, at?: Segment) => {
    if (taken(rect)) return;
    out.push({
      ...captioned(at),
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
  const captions = printed.filter((s) => s.fontSize <= CAPTION_MAX && !s.text.includes('_') && !DECORATION.test(s.text) && s.text.trim().length <= 90);
  // Rows where a name or contact cell already holds an answer: someone's details are written there.
  const takenRows: { top: number; bottom: number }[] = [];
  const rowOf = new Map<Candidate, { top: number; bottom: number }>();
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
    if (inside.some((s) => !DECORATION.test(s.text))) {
      const j = judge(seg.text, sectionOf(seg));
      if (j.confidence === 'auto' && OWN_KINDS.includes(j.kind)) takenRows.push({ top: top.y, bottom: bottom.y });
      continue;
    }
    const deco = inside.filter((s) => s.left < left + 40);
    // Answers line up under the caption; a printed "$" or "#" pushes the answer past it.
    const prefixEnds = deco.flatMap((d) => [...d.text].flatMap((ch, i) => ('$#'.includes(ch) ? [d.x1[i] + 3] : [])));
    const startX = Math.max(left + 1, seg.left - 2, ...prefixEnds);
    const rect: Rect = { x: startX, y: seg.baseline + 1.5, w: right - 3 - startX, h: bottom.y - 1 - (seg.baseline + 1.5) };
    if (rect.w < 14 || rect.h < 6) continue;
    const j = judge(seg.text, sectionOf(seg));
    const fontSize = Math.min(10, Math.max(6.5, rect.h * 0.82));
    push(rect, bottom.y - Math.max(2.2, rect.h * 0.16), fontSize, j.kind, j.confidence, j.label, 'cell', seg.text, seg);
    const added = out[out.length - 1];
    if (added?.rect === rect) {
      const mark = deco.map((d) => d.text).join('').match(/[$#]/);
      if (mark) added.prefix = mark[0];
      added.dateHint = dateHintIn(seg.text);
      if (/^st\.?$/i.test(seg.text.trim())) added.shortState = true;
    }
    // Separators printed in the cell, such as "(   )" in a phone box or "/   /" for a date: each part
    // of the answer goes in its own space. The box covers the template so its first part can go inside.
    const template = added?.rect === rect ? cellTemplate(marksIn(inside), startX, right - 3) : null;
    if (template) {
      added.slots = template.slots;
      added.marks = template.marks;
    }
    if (added?.rect === rect) rowOf.set(added, { top: top.y, bottom: bottom.y });
  }
  // The empty cells of such a row belong to that person: their middle initial, their email.
  for (const [f, row] of rowOf) {
    if (f.confidence === 'auto' && OWN_KINDS.includes(f.kind) && takenRows.some((t) => Math.abs(t.top - row.top) < 2 && Math.abs(t.bottom - row.bottom) < 2)) f.confidence = 'suggest';
  }

  // Tables in contracts and price lists also have captioned cells; only a page with several reads as a form.
  if (out.length < 4) out.length = 0;

  // Comb boxes take one character each. A comb inside a captioned cell or on a "Label:" blank is
  // that blank's template; any other comb is a blank of its own, named by the words beside it.
  for (const comb of combs) {
    const host = [...out, ...existing].find((f) => f.source !== 'box' && f.source !== 'line' && overlaps(f.rect, comb.rect));
    if (host && host.slots?.some((s) => !s.boxes)) continue;
    if (host) {
      const slots = [...(host.slots ?? []), ...comb.slots].sort((a, b) => a.x - b.x);
      const x = Math.min(...slots.map((s) => s.x));
      const right = Math.max(...slots.map((s) => s.x + s.w));
      Object.assign(host, {
        rect: { x, y: Math.min(comb.rect.y, host.slots ? host.rect.y : Infinity), w: right - x, h: comb.rect.h },
        baseline: comb.baseline,
        fontSize: comb.fontSize,
        slots,
        marks: (host.marks ?? '') + comb.marks,
      });
      continue;
    }
    const r = comb.rect;
    const midY = r.y + r.h / 2;
    const label =
      printed
        .filter((s) => s.right <= r.x + 2 && r.x - s.right < 150 && Math.abs(s.baseline - s.fontSize * 0.35 - midY) < Math.max(r.h * 0.75, 6))
        .sort((a, b) => b.right - a.right)[0] ??
      printed
        .filter((s) => s.baseline <= r.y + 1 && r.y - s.baseline < 14 && s.left < r.x + r.w && s.right > r.x - 4)
        .sort((a, b) => b.baseline - a.baseline)[0] ??
      printed
        .filter((s) => s.baseline - s.fontSize * 0.75 >= r.y + r.h - 1 && s.baseline - s.fontSize * 0.75 - (r.y + r.h) < 10 && s.left < r.x + r.w && s.right > r.x - 4)
        .sort((a, b) => a.baseline - b.baseline)[0];
    const caption = label?.text.replace(/[\s:*]+$/, '') ?? '';
    const j = caption ? judge(caption, sectionOf(label!)) : { kind: 'unknown' as FieldKind, confidence: 'none' as Confidence, label: '' };
    push(r, comb.baseline, comb.fontSize, j.kind, j.confidence, j.label, 'comb', caption);
    const added = out[out.length - 1];
    if (added?.rect === r) {
      added.slots = comb.slots;
      added.marks = comb.marks;
      added.dateHint = dateHintIn(caption);
    }
  }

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
    push(rect, b.y - Math.max(2.5, rect.h * 0.22), Math.min(10, rect.h * 0.7), 'unknown', 'none', captionLabel(above.text), 'cell', above.text, above);
  }

  // 4. Checkboxes: a small square counts when a word sits right beside it (Yes, No, an option name), or
  // when it is one of a column of squares under a printed heading ("Yes  No" over a list of questions).
  const wordAfter = (right: number, baseline: number) => {
    for (const s of segments) {
      if (Math.abs(s.baseline - baseline) > 4) continue;
      const i = s.x0.findIndex((x, k) => x >= right - 1 && x - right < 12 && s.text[k] !== ' ');
      if (i >= 0) return s.text.slice(i).split(/\s+/)[0];
    }
    return '';
  };
  for (const box of rules.boxes) {
    if (combs.some((c) => overlaps(c.rect, box))) continue;
    const word = wordAfter(box.x + box.w, box.y + box.h) || headingOver(box, rules.boxes, printed);
    // Or a writing line right after it: the write-in choice of a list ("❑ ________").
    const writeIn = !word && hs.some((l) => Math.abs(l.y - (box.y + box.h)) < 3 && l.x1 >= box.x + box.w - 1 && l.x1 - (box.x + box.w) < 12 && l.x2 - l.x1 >= 30);
    if (!word && !writeIn) continue;
    push({ x: box.x, y: box.y, w: box.w, h: box.h }, box.y + box.h, box.h, 'check', 'none', captionLabel(word), 'box', word);
  }
  // Yes / No answers whose squares could not be read from the drawing get a square in the usual place,
  // unless the words head a column: underlined, or with squares already found under them.
  for (const s of segments) {
    if (s.fontSize > CAPTION_MAX) continue;
    for (const m of s.text.matchAll(/(?<![A-Za-z])(Yes|No)(?![A-Za-z])/g)) {
      if (!/^\s*(Yes\s+No|No\s+Yes)\s*$/i.test(s.text) && s.text.trim().split(/\s+/).length > 2) continue;
      const x = s.x0[m.index];
      const end = s.x1[m.index + m[1].length - 1];
      const underlined = hs.some((l) => l.y >= s.baseline - 0.5 && l.y - s.baseline < 3 && l.x1 <= x + 1 && l.x2 >= end - 1);
      const boxBelow = [...existing, ...out].some((f) => f.kind === 'check' && f.rect.x < end + 3 && f.rect.x + f.rect.w > x - 3 && f.rect.y > s.baseline && f.rect.y - s.baseline < s.fontSize * 3);
      if (underlined || boxBelow) continue;
      const size = s.fontSize * 0.76;
      const rect: Rect = { x: x - s.fontSize * 1.03, y: s.baseline - s.fontSize * 0.73, w: size, h: size };
      push(rect, rect.y + size, size, 'check', 'none', m[1], 'box', m[1]);
    }
  }

  return out;
}
