/**
 * Finds blanks drawn as rule lines: "Move-in Date: ________", "________ (name)", a signature line with
 * "Applicant's Signature    Date" printed under it, the extra lines under a caption that asks for a few
 * lines of text, and the rows of a table under its column headings ("Type  Year  Make  Model").
 *
 * Names the free stretches of rules that ruleSpans.ts finds, from the row pieces of rowText.ts. A rule
 * that nothing on its row, under it or above it names is decoration (a separator, a footer rule), not a
 * blank. Each blank runs from its caption's end (or the rule's start) to the rule's end or the next text
 * on the row, and sits on the rule. Called by detect.ts after the underscore pass and before grid.ts,
 * which leaves alone the rules taken here.
 */
import type { Candidate } from './detect';
import { captionLabel, classifyLabel } from './classify';
import { nameKind } from './naming';
import { afterHint, CONNECTOR, hintText, isUnit, tidyCaption, type Piece } from './rowText';
import { askedBy, firstClause, headingOf, joinedOnly, leadCaption, leadIn, nounOf, onRow, punctuationOnly, rectOf, roleNoun } from './ruleWords';
import { boxesClosed, ITEM, roomBeside, type Named } from './ruleBands';
import { captionsUnder, farCaption, headCells, rowLead } from './ruleReach';
import { ruleSpans, type RuleInput, type Span } from './ruleSpans';
import type { Rect } from './types';

/** A signature line's last part shorter than this has too little room for a date. */
const SHORT_PART = 50;

/** Words that point at the blank after them: a colon or "$", "▶", dot leaders (not "IF the applicant..."), "(specify)". */
const POINTS = /(?:[:$#▶►]|(?:\.\s?){3,}\.|\((?:please\s+)?(?:specify|explain|describe|list|state|identify)\b[^()]*\))\s*$/i;

export interface RuleOutput {
  blanks: Candidate[];
  /** Underscore blanks that turned out to be part of another one on the same rule: they are dropped. */
  merged: Set<Candidate>;
}

export function ruleBlanks(input: RuleInput): RuleOutput {
  const { glyphs, segments, boxes, pageIndex } = input;
  let n = input.startId;
  const { spans, underlined, merged, pieces } = ruleSpans(input);
  if (!spans.length) return { blanks: [], merged };

  // Name each span from its row: the caption ending just before it, a bracketed hint just after it.
  spans.sort((p, q) => p.line.y - q.line.y || p.a - q.a);
  const gap = (s: Span) => Math.max(14, s.fontSize * 1.6);
  for (const s of spans) {
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, s.line.y));
    s.left = row.filter((p) => p.x1 <= s.a + 2 && s.a - p.x1 <= gap(s)).sort((p, q) => q.x1 - p.x1)[0] ?? farCaption(s, spans, pieces, input.lines, glyphs, boxes);
    s.right = row.filter((p) => p.x0 >= s.b - 2 && p.x0 - s.b <= gap(s)).sort((p, q) => p.x0 - q.x0)[0];
    // A box or another blank between the caption and the rule: the words name that, not this.
    if (s.left && glyphs.some((g) => onRow(g.baseline, g.fontSize, s.line.y) && g.x >= s.left!.x1 - 1 && g.x + g.w <= s.a + 1)) s.left = undefined;
    // Words the rule already runs under from their first letter are a heading, a notice or an answer written
    // on the line, not the caption of the rest of it ("APPLICANT INFORMATION" on a page-wide rule). Words
    // that point at what follows still name it: a form that rules whole rows ("Name: ________", "▶ Decedent's
    // name ____", "LLC members . . . . ____", "Other (specify) ____").
    if (s.left && s.line.x1 <= s.left.x0 + 2 && !POINTS.test(s.left.text) && !/^[▶►]/.test(s.left.text) && !CONNECTOR.test(s.left.text.trim())) s.left = undefined;
  }
  const rowOf = (s: Span) => spans.filter((o) => Math.abs(o.line.y - s.line.y) < 1);
  /** The words of the row just above a piece, when that row runs on into it (no full stop at its end). */
  const rowAbove = (p: Piece): string => {
    const up = pieces.filter((q) => q.baseline < p.baseline - 4 && p.baseline - q.baseline < p.fontSize * 1.8);
    const top = Math.max(...up.map((q) => q.baseline));
    const text = up.filter((q) => Math.abs(q.baseline - top) < 2).sort((q, r) => q.x0 - r.x0).map((q) => q.text).join(' ');
    return text && !/[.?!:;]\s*$/.test(text) ? text : '';
  };
  /** The words after a blank, carried onto the next line when they run on, without "as a" before the noun. */
  const rightWords = (p: Piece): string => {
    let text = p.text;
    if (/[,-]\s*$/.test(text)) {
      const next = pieces.filter((q) => q.baseline > p.baseline + 4 && q.baseline - p.baseline < p.fontSize * 1.8).sort((q, r) => q.baseline - r.baseline || q.x0 - r.x0)[0];
      if (next && /^[a-z]/.test(next.text)) text = `${text} ${next.text}`;
    }
    return text.replace(/^(?:as|for)\s+(?:a|an|the)\s+/i, '');
  };
  for (const s of spans) {
    const mates = rowOf(s);
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, s.line.y));
    const prev = mates.filter((o) => o.b <= s.a + 1).sort((p, q) => q.b - p.b)[0];
    // The hint of the blank before ("___ (name) ___ (phone)") is not this blank's caption; words after it
    // are ("___ (Tenant) Date: ___"). Heading no blank, the bracket says whose ("(Spouse's Employment) Started").
    const rest = s.left && afterHint(s.left.text);
    if (s.left && prev && prev.right === s.left && hintText(s.left.text) && !rest) s.left = undefined;
    const whose = rest && !(prev && prev.right === s.left) ? hintText(s.left!.text) : undefined;
    const lead = mates
      .filter((o) => o.b <= s.a + 1 && o.left && !CONNECTOR.test(o.left.text.trim()) && !hintText(o.left.text))
      .sort((p, q) => q.a - p.a)[0]?.left;
    // A bracket that opens a question or a dotted line ("(or a foreign equivalent)? . . .") is no hint.
    const hint = s.right && !/^\([^()]*\)\s*(?:\?|\.\s?\.)/.test(s.right.text.trim()) ? hintText(s.right.text) : undefined;
    const leftText = (rest || s.left?.text.trim()) ?? '';
    if (hint && !isUnit(hint)) {
      s.caption = hint;
      s.captionRect = rectOf(s.right!);
      const own = s.left && !CONNECTOR.test(leftText) && !hintText(leftText) ? tidyCaption(leftText).text : undefined;
      s.lead = own ?? (lead ? tidyCaption(lead.text).text : undefined);
    } else if (s.left && !hintText(leftText)) {
      let t = tidyCaption(leftText);
      // Words that start their row in lower case run on from the row above: "…the following repairs or
      // treatments should Applicant and Landlord enter into a / lease: ____" names "repairs or treatments".
      const above = /^[a-z]/.test(leftText) && !row.some((p) => p.x1 < s.left!.x0 - 1) ? rowAbove(s.left) : '';
      const whole = above ? tidyCaption(`${above} ${leftText}`).text : '';
      if (whole && whole !== t.text && whole.split(/\s+/).length <= 6) t = { ...t, text: whole };
      s.caption = t.text;
      s.captionRect = rectOf(s.left);
      const joined = CONNECTOR.test(leftText) ? (lead?.text ?? rowLead(s.left, pieces)) : undefined;
      s.lead = joined ? tidyCaption(joined).text : (t.lead ?? whose);
      // A short part after another on its row ("Phone: Day: ____ Nt: ____ Mb: ____") asks for more of the
      // same detail when its own words name nothing; the heading it sits under still tells the rows apart.
      const part = prev?.out && (prev.lead ?? prev.part);
      if (!s.lead && part && t.text.split(/\s+/).length <= 2 && classifyLabel(t.text) === 'unknown') s.part = part;
      // Only "$" before the blank: the words naming it end the line above ("…a pet deposit of / $ ____"),
      // or follow it ("$ ____ to be applied to…", "$ ____ as a one-time, / non-refundable payment").
      const ended = !t.text && !row.some((p) => p.x1 < s.left!.x0 - 1) ? rowAbove(s.left) : '';
      if (ended) {
        s.caption = tidyCaption(ended).text;
        s.captionRect = rectOf(s.left);
      } else if (!t.text && s.right && !hintText(s.right.text) && !/^[.;:]/.test(s.right.text)) {
        s.caption = firstClause(tidyCaption(rightWords(s.right)).text.replace(/\.$/, ''));
        s.captionRect = rectOf(s.right);
      }
      const unit = hint && isUnit(hint);
      s.out = make(s, { prefix: t.prefix, unit: !!unit });
      continue;
    }
    if (s.caption) {
      s.hinted = true;
      s.out = make(s, { hint: true });
    }
  }

  // Blanks set one after another with only commas or "and" between ("by Tenants: ____, ____") are more of
  // the same: each takes the first one's caption, and all are numbered after the role it names.
  const more: [Span, Span][] = [];
  for (const s of spans.filter((x) => x.caption === undefined).sort((p, q) => p.line.y - q.line.y || p.a - q.a)) {
    const prev = rowOf(s).filter((o) => o.b <= s.a + 1 && o.out).sort((p, q) => q.b - p.b)[0];
    if (!prev?.out || !joinedOnly(segments, prev.b, s.a, s.line.y)) continue;
    more.push([prev, s]);
    const noun = roleNoun(prev.caption ?? '');
    const k = prev.out.section && new RegExp(`^${noun} (\\d+)$`).exec(prev.out.section);
    if (!k) prev.out.section = `${noun} 1`;
    s.caption = prev.caption;
    s.captionRect = prev.captionRect;
    s.lead = prev.lead;
    s.out = make(s, {});
    Object.assign(s.out, { kind: prev.out.kind, label: prev.out.label, section: `${noun} ${k ? Number(k[1]) + 1 : 2}` });
    // One of several people's: the signer's at most once.
    s.out.confidence = prev.out.confidence === 'auto' ? 'suggest' : prev.out.confidence;
    if (prev.out.others) s.out.others = true;
  }

  // "Tenants: ____, ____, and Landlord: ____, ____": a role joined on with "and" signs or initials as the one
  // before it does, and so do the blanks that go on after it.
  for (const s of spans.filter((x) => x.out).sort((p, q) => p.line.y - q.line.y || p.a - q.a)) {
    const prev = rowOf(s).filter((o) => o.out && o.b <= s.a + 1).sort((p, q) => q.b - p.b)[0];
    if (!prev?.out || (prev.out.kind !== 'initials' && prev.out.kind !== 'signature') || s.out!.kind === prev.out.kind) continue;
    const joinedOn = /^[,;]?\s*(?:and|&)\s/i.test(s.left?.text ?? '') || (s.caption === prev.caption && joinedOnly(segments, prev.b, s.a, s.line.y));
    if (joinedOn) Object.assign(s.out!, { kind: prev.out.kind, label: prev.out.label });
  }

  // A line to sign or initial that goes on after the signer's own is printed for the next signer ("by
  // Tenants: ____, ____"): not the signer's to fill, as the lines after that one are not either. Which one it
  // goes on after is kept: where that one is already signed, parties.ts hands this one back.
  for (const [prev, s] of more) {
    const signed = s.out!.kind === 'signature' || s.out!.kind === 'initials';
    if (!signed) continue;
    s.out!.joins = prev.out;
    if (prev.out!.confidence === 'auto' || prev.out!.coSigner) s.out!.otherParty = s.out!.coSigner = true;
  }

  // A writing line right after a checkbox is the write-in choice of a list ("❑ Applicant ❑ ________"): a
  // blank with no caption of its own, under what the choices answer.
  const marks = [
    ...glyphs.map((g) => ({ x0: g.x, x1: g.x + g.w, baseline: g.baseline })),
    ...boxes.filter((b) => b.w <= 14 && b.h <= 14).map((b) => ({ x0: b.x, x1: b.x + b.w, baseline: b.y + b.h })),
  ];
  for (const s of spans.filter((x) => x.caption === undefined)) {
    const mark = marks.find((m) => Math.abs(m.baseline - s.line.y) < 3 && m.x1 <= s.a + 2 && s.a - m.x1 < 12);
    if (!mark) continue;
    s.caption = '';
    s.out = make(s, {});
    const asked = askedBy(mark, marks, pieces);
    if (asked) Object.assign(s.out, { section: asked, label: captionLabel(asked) });
  }

  // A line under a captioned line, ending where it ends, goes on with its answer. One may stop a little short,
  // before the full stop that ends the sentence, or end early as a last line can, but each reaches under the
  // line above, or the answer wraps: the line above ends its row and this one starts the next ("If so, what?
  // ________ / ________ Who will do? ____").
  const named = () => spans.filter((s) => s.out);
  const wraps = (o: Span, s: Span) => {
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, o.line.y));
    const ended = !row.some((p) => p.x0 >= o.b - 1) && !rowOf(o).some((x) => x.a >= o.b - 1);
    return ended && s.a <= Math.min(o.a, ...row.map((p) => p.x0)) + 6 && s.b - s.a >= Math.min(o.b - o.a, 120);
  };
  const ends = (o: Span, s: Span) =>
    (s.b > o.a + Math.min(20, (o.b - o.a) / 2) || wraps(o, s)) &&
    (Math.abs(o.b - s.b) < 4 ||
      (s.b < o.b && s.line.y - o.line.y >= Math.max(8, o.fontSize * 0.9) && (punctuationOnly(segments, s.b, o.b, s.line.y) || s.b - s.a >= (o.b - o.a) * 0.5)));
  const goesOn = (s: Span) =>
    named()
      .filter((o) => o.line.y < s.line.y - 4 && s.line.y - o.line.y < Math.max(o.fontSize, 9) * 1.9 && ends(o, s) && s.a <= o.a + 2)
      .sort((p, q) => q.line.y - p.line.y)[0];

  // A rule alone on its row, words printed just under it and none just over it, reads as a signature line,
  // unless it goes on from the line above ("Started new business (specify) ▶ ____" over a second line).
  const lone = spans.filter((s) => s.caption === undefined && !s.out && !pieces.some((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 > s.line.x1 - 20 && p.x0 < s.line.x2 + 20));
  const under = (s: Span) =>
    pieces
      .filter((p) => p.baseline > s.line.y + p.fontSize * 0.4 && p.baseline - s.line.y < p.fontSize * 1.6 + 2 && p.x0 < s.b && p.x1 > s.a - 4)
      .sort((p, q) => p.x0 - q.x0);
  // Words over it name it, unless they already name a blank on their own row ("Zip ____" over a date part).
  const naming = new Set(spans.flatMap((o) => (o.out && o.left ? [o.left] : [])));
  const over = (s: Span) => pieces.some((p) => !naming.has(p) && p.baseline < s.line.y - 1 && s.line.y - p.baseline < p.fontSize * 2 && p.x0 < s.b && p.x1 > s.a);
  // A rule a few points under another (a box's bottom edge, then the next box's top) has no room over it.
  const roofed = (s: Span) => input.lines.some((l) => l.y < s.line.y - 1 && l.y > s.line.y - 8 && Math.min(l.x2, s.b) - Math.max(l.x1, s.a) > 14);
  // One with walls hanging from it tops a table: the words under it head its columns, they sign nothing.
  const tops = (s: Span) => input.vs.some((v) => Math.abs(v.y1 - s.line.y) < 2 && v.y2 - s.line.y > 8 && v.x > s.a + 2 && v.x < s.b - 2);

  // Unless it closes boxes captioned at their top ("3a Your name" under one rule, this rule closing the box):
  // then it is the boxes' writing line, named by those captions, which name nothing under the rule above.
  const used = new Set<Piece>();
  for (const s of lone.filter((x) => under(x).length && !over(x) && !roofed(x) && !goesOn(x))) {
    const parts = boxesClosed(s, input.lines, input.vs, pieces, marks, used);
    if (!parts) continue;
    for (const part of parts) spans.push(roomPart(s, part));
    s.caption = '';
  }

  // Split a signature line where each caption under it starts: one blank ends a little before the next
  // caption, which starts its own just before its word. The last caption may write past the rule's end, as
  // far as a date needs, when nothing else is printed there. Words that open the next numbered item ("2. Are
  // you…", "4a") name nothing on the rule.
  for (const s of lone.filter((x) => x.caption === undefined)) {
    const below = under(s).filter((p) => !used.has(p));
    if (!below.length || over(s) || roofed(s) || tops(s) || (goesOn(s) && !captionsUnder(below, marks)) || ITEM.test(below[0].text) || headCells(below, input.lines)) continue;
    below.forEach((p, i) => {
      const last = i === below.length - 1;
      const a = i === 0 ? s.a : Math.max(s.a, p.x0 - 4);
      const b = last ? s.b : Math.max(a + 10, below[i + 1].x0 - 8);
      const part: Span = { ...s, a, b, under: p, fontSize: 10, baseline: s.line.y - 2 };
      const h = hintText(p.text);
      part.caption = h ?? tidyCaption(p.text).text;
      part.captionRect = rectOf(p);
      part.hinted = !!h;
      const out = make(part, { under: true, hint: !!h });
      // Too short to write on (a "Date" printed at the very end of the rule): it runs on past the rule, but
      // not off the page (18pt short of its edge, where printers stop).
      if (last && b - a < SHORT_PART) {
        const stops = [
          ...pieces.filter((q) => (Math.abs(q.baseline - p.baseline) < 2 && q.x0 > p.x1) || (onRow(q.baseline, q.fontSize, s.line.y) && q.x0 > s.b)).map((q) => q.x0 - 8),
          ...rowOf(s).filter((o) => o.a >= s.b - 1).map((o) => o.a - 4),
        ];
        const end = Math.min(Math.max(s.b, p.x1 + (out.kind === 'date' ? 80 : 30)), ...stops, (input.width ?? Infinity) - 18);
        if (end > out.rect.x + out.rect.w) out.rect = { ...out.rect, w: end - out.rect.x };
      }
      part.out = out;
      spans.push(part);
    });
    s.caption = '';
  }

  // A caption ending in ":" or "▶" a line above where a lone rule starts names the room beside it down to
  // the rule ("If yes, please describe:", "Daytime telephone number ▶").
  const unworded = (s: Span) => !pieces.some((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 > s.a - 2 && p.x0 < s.b + 2);
  for (const s of spans.filter((x) => x.caption === undefined && !x.out && unworded(x))) {
    const room = roomBeside(s, input.lines, pieces);
    if (!room) continue;
    Object.assign(s, { caption: room.caption, captionRect: room.captionRect });
    s.out = make({ ...s, fontSize: 10, baseline: s.line.y - 2 }, { room: room.top });
  }

  // Lines under a captioned line take more of the same answer ("line 2"), when they go on from it (above)
  // with a line of writing's room between them; a rule hard under it closes the row (a worksheet's border).
  // A stretch right after words the rule runs under (a heading on it, "Part II  Signature") goes on nothing.
  const headed = (s: Span) => pieces.some((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 <= s.a + 2 && s.a - p.x1 < gap(s));
  for (const s of spans.filter((x) => x.caption === undefined && !headed(x)).sort((p, q) => p.line.y - q.line.y)) {
    const prev = goesOn(s);
    if (!prev?.out || s.line.y - prev.line.y < 9) continue;
    const first = prev.out.section?.startsWith('line ') ? prev.out : undefined;
    const lineNo = first ? Number(first.section!.slice(5)) + 1 : 2;
    if (!first) prev.out.section = 'line 1';
    s.caption = prev.caption;
    s.captionRect = prev.captionRect;
    s.lead = prev.lead;
    s.out = make(s, {});
    s.out.kind = prev.out.kind === 'unknown' ? 'unknown' : prev.out.kind;
    s.out.confidence = 'none';
    s.out.label = prev.out.label;
    s.out.section = `line ${lineNo}`;
  }

  // Rows of a table under its column headings: one blank per row, named by the headings it spans.
  const heads = underlined.filter((u) => u.line.x2 - u.line.x1 < 160);
  let table: { b: number; a: number; y: number; k: number; noun: string } | undefined;
  for (const s of spans.filter((x) => x.caption === undefined).sort((p, q) => p.line.y - q.line.y)) {
    const cols = heads.filter((h) => h.baseline < s.line.y - 4 && s.line.y - h.baseline < 24 && h.line.x1 >= s.a - 3 && h.line.x2 <= s.b + 3);
    const goesOn = table && Math.abs(table.a - s.a) < 4 && Math.abs(table.b - s.b) < 4 && s.line.y - table.y < 20;
    if (!cols.length && !goesOn) continue;
    if (cols.length) {
      const top = Math.max(...cols.map((c) => c.baseline));
      const row = cols.filter((c) => Math.abs(c.baseline - top) < 3).sort((p, q) => p.line.x1 - q.line.x1);
      const names = row.map((c) => {
        // A heading set on two lines ("Rabies / Shots Current?").
        const over = pieces.find((p) => p.baseline < c.baseline - 4 && c.baseline - p.baseline < 14 && p.x0 >= c.line.x1 - 4 && p.x1 <= c.line.x2 + 4);
        return over ? `${over.text} ${c.text}` : c.text;
      });
      // What the table lists, from the nearest lead-in above that says (a heading's second line does not).
      const leadIns = pieces.filter((p) => p.baseline < top - 4 && top - p.baseline < 36).sort((p, q) => q.baseline - p.baseline);
      table = { a: s.a, b: s.b, y: s.line.y, k: 0, noun: leadIns.map((p) => nounOf(p.text)).find((n) => n !== 'Row') ?? 'Row' };
      s.caption = names.join(', ');
      s.captionRect = { x: row[0].line.x1, y: top - 9, w: row[row.length - 1].line.x2 - row[0].line.x1, h: 11 };
    } else {
      const prev = spans.find((o) => o.out && Math.abs(o.line.y - table!.y) < 1 && Math.abs(o.a - s.a) < 4);
      s.caption = prev?.caption;
      s.captionRect = prev?.captionRect;
    }
    table!.y = s.line.y;
    table!.k++;
    // A row that carries its own question ("Will any waterbeds…?   ________") is named by it; otherwise by number.
    const question = pieces.filter((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 < s.a).sort((p, q) => p.x0 - q.x0);
    s.out = make(s, {});
    s.out.section = question.length ? question.map((p) => p.text).join(' ') : `${table!.noun} ${table!.k}`;
  }

  // Bare writing lines stacked under a lead-in, with nothing printed on or between them ("Special
  // provisions:" over three lines, or more lines after a list of entries): each is a line of its answer.
  // They sit about a line of text apart; rules further apart frame table rows, which grid.ts reads as cells.
  const filled = (y: number) =>
    spans.some((o) => o.out && Math.abs(o.line.y - y) < 3) || marks.some((m) => Math.abs(m.baseline - y) < 3) || input.taken.some((f) => Math.abs(f.baseline - y) < 3);
  const bare = spans
    .filter((x) => x.caption === undefined && !pieces.some((p) => onRow(p.baseline, p.fontSize, x.line.y) && p.x1 > x.line.x1 - 20 && p.x0 < x.line.x2 + 20))
    .sort((p, q) => p.line.y - q.line.y);
  for (let i = 0; i < bare.length; ) {
    const group = [bare[i]];
    for (let j = i + 1; j < bare.length; j++) {
      const last = group[group.length - 1];
      const step = bare[j].line.y - last.line.y;
      const between = pieces.some((p) => p.baseline > last.line.y + 1 && p.baseline < bare[j].line.y - 1 && p.x1 > last.a && p.x0 < last.b);
      if (step < 9 || step > 16 || between || Math.abs(bare[j].a - last.a) > 6 || Math.abs(bare[j].b - last.b) > 6) break;
      group.push(bare[j]);
    }
    i += group.length;
    const lead = group.length > 1 ? leadIn(pieces, filled, group[0].a, group[0].line.y) : undefined;
    const caption = leadCaption(lead);
    if (!lead || !caption) continue;
    group.forEach((s, k) => {
      s.caption = caption;
      s.captionRect = rectOf(lead);
      s.out = make(s, {});
      // A few lines of one's own words: never filled from the profile.
      s.out.confidence = 'none';
      s.out.section = `line ${k + 1}`;
    });
  }

  return { blanks: spans.flatMap((s) => (s.out ? [s.out] : [])), merged };

  /** A stretch of a rule named by words above it, as a span of its own with its blank on it. */
  function roomPart(s: Span, part: Named): Span {
    const p: Span = { ...s, a: part.a, b: part.b, fontSize: 10, baseline: s.line.y - 2, caption: part.caption, captionRect: part.captionRect };
    p.out = make(p, { room: part.top });
    return p;
  }

  function make(s: Span, how: { prefix?: string; unit?: boolean; hint?: boolean; under?: boolean; room?: number }): Candidate {
    const caption = s.caption ?? '';
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 <= s.a + 2);
    const heading = row.length ? headingOf(pieces, row, s.line.y) : '';
    // A bracketed hint alone under a captioned line continues that caption: "(city, state, zip)" under an
    // address. A line named only by its own hint ("(name)" over "(address)") heads nothing.
    let lead = s.lead;
    if (how.hint && !lead) {
      const above = spans.find((o) => o.out && !o.hinted && o.line.y < s.line.y && s.line.y - o.line.y < 20 && o.a <= s.a + 4 && o.b >= s.a);
      lead = above?.caption ?? (heading || undefined);
    }
    const named = nameKind({ caption, lead: lead ?? s.part, section: heading, prefix: how.prefix, unit: how.unit, hint: how.hint, under: how.under });
    const x = s.a + (s.left && s.left.x1 > s.line.x1 - 1 ? 1 : 0);
    const end = s.right ? Math.min(s.b, s.right.x0 - 1) : s.b;
    const fontSize = how.under ? 10 : s.fontSize;
    // Named from above, the blank is the room between its caption and the rule.
    const rect: Rect =
      how.room !== undefined
        ? { x, y: how.room, w: end - x, h: s.line.y - 0.5 - how.room }
        : how.under
          ? { x, y: s.line.y - 20, w: end - x, h: 19.5 }
          : { x, y: s.baseline - fontSize * 0.95, w: end - x, h: fontSize * 1.25 };
    // A pronoun or joining word before the blank ("I, ________ (Applicant)") is no section.
    const section = lead && lead !== caption && lead.length > 1 && !CONNECTOR.test(lead) ? lead : heading || undefined;
    return {
      id: `p${pageIndex}-r${n++}`,
      page: pageIndex,
      rect,
      baseline: how.under ? s.line.y - 2 : s.baseline,
      fontSize,
      kind: named.kind,
      label: named.label,
      confidence: named.confidence,
      source: 'line',
      column: x,
      prose: false,
      before: caption,
      fromRow: false,
      ...(named.others ? { others: true } : {}),
      ...(how.prefix ? { prefix: how.prefix } : {}),
      ...(s.typed ? { filled: true } : {}),
      ...(caption ? { caption, ...(s.captionRect ? { captionRect: s.captionRect } : {}) } : {}),
      ...(section ? { section } : {}),
    };
  }
}
