/**
 * Finds blanks drawn as rule lines: "Move-in Date: ________", "________ (name)", a signature line with
 * "Applicant's Signature    Date" printed under it, the extra lines under a caption that asks for a few
 * lines of text, and the rows of a table under its column headings ("Type  Year  Make  Model").
 *
 * Works from the page's merged horizontal rules (grid.ts mergeH) and the row pieces of rowText.ts. A rule
 * with text sitting on most of it is an underline, a rule with a vertical line at each end is a box's
 * border, and a rule that nothing on its row, under it or above it names is decoration (a separator, a
 * footer rule): none of those is a blank. Each blank runs from its caption's end (or the rule's start) to
 * the rule's end or the next text on the row, and sits on the rule. Called by detect.ts after the
 * underscore pass and before grid.ts, which leaves alone the rules taken here.
 */
import type { Candidate } from './detect';
import { captionLabel, classifyLabel } from './classify';
import { nameKind } from './naming';
import { CONNECTOR, hintText, isUnit, tidyCaption, type Glyph, type Piece } from './rowText';
import { askedBy, firstClause, headingOf, joinedOnly, leadCaption, leadIn, nounOf, onRow, punctuationOnly, rectOf, roleNoun } from './ruleWords';
import type { Segment } from './textModel';
import type { Rect, Rules } from './types';

type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

/** Shortest rule that can be written on. */
const MIN_RULE = 14;
/** A signature line's last part shorter than this has too little room for a date. */
const SHORT_PART = 50;

export interface RuleInput {
  /** Horizontal rules, already merged (grid.ts mergeH). */
  lines: HLine[];
  vs: VLine[];
  /** Drawn checkbox squares and comb cells: their edges are not writing lines. */
  boxes: Rect[];
  pieces: Piece[];
  glyphs: Glyph[];
  segments: Segment[];
  /** Blanks found so far (underscores); a rule they already sit on is theirs. */
  taken: Candidate[];
  pageIndex: number;
  startId: number;
}

/** A stretch of one rule that is free to write on. */
interface Span {
  line: HLine;
  a: number;
  b: number;
  /** Text size on the rule's row. */
  fontSize: number;
  baseline: number;
  left?: Piece;
  right?: Piece;
  under?: Piece;
  /** Filled in once the blank is named. */
  caption?: string;
  captionRect?: Rect;
  lead?: string;
  /** The detail a short part continues ("Phone" for "Nt" in "Phone: Day: ____ Nt: ____"); it gives the kind only. */
  part?: string;
  /** True when a bracketed hint ("(name)") is all that names the blank. */
  hinted?: boolean;
  out?: Candidate;
}

export function ruleBlanks(input: RuleInput): Candidate[] {
  const { pieces, glyphs, segments, vs, boxes, pageIndex } = input;
  let n = input.startId;
  // Underscore runs cover a rule as text does: a rule continuing underscores is part of that blank.
  const runs: { x0: number; x1: number; baseline: number; fontSize: number }[] = [];
  for (const s of segments) for (const m of s.text.matchAll(/_{2,}/g)) runs.push({ x0: s.x0[m.index], x1: s.x1[m.index + m[0].length - 1], baseline: s.baseline, fontSize: s.fontSize });
  const edge = (l: HLine) =>
    boxes.some((b) => l.x1 >= b.x - 2 && l.x2 <= b.x + b.w + 2 && (Math.abs(l.y - b.y) < 1.5 || Math.abs(l.y - b.y - b.h) < 1.5)) ||
    // A box's border: a vertical line meets each end.
    [l.x1, l.x2].every((x) => vs.some((v) => Math.abs(v.x - x) < 2.5 && v.y1 <= l.y + 1 && v.y2 >= l.y - 1 && v.y2 - v.y1 > 4));
  const spans: Span[] = [];
  /** Rules with a word sitting on them: column headings ("Type", "Explanation") and underlined text. */
  const underlined: { line: HLine; text: string; baseline: number }[] = [];
  for (const line of input.lines) {
    const len = line.x2 - line.x1;
    if (len < MIN_RULE || edge(line)) continue;
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, line.y));
    const cover = [
      ...row.map((p) => [p.x0, p.x1]),
      ...runs.filter((r) => onRow(r.baseline, r.fontSize, line.y)).map((r) => [r.x0, r.x1]),
      ...glyphs.filter((g) => onRow(g.baseline, g.fontSize, line.y)).map((g) => [g.x, g.x + g.w]),
    ]
      .map(([x0, x1]) => [Math.max(line.x1, x0 - 1), Math.min(line.x2, x1 + 1)])
      .filter(([x0, x1]) => x1 > x0)
      .sort((p, q) => p[0] - q[0]);
    let covered = 0;
    let at = line.x1;
    const free: [number, number][] = [];
    for (const [x0, x1] of cover) {
      if (x0 > at) free.push([at, x0]);
      covered += Math.max(0, x1 - Math.max(at, x0));
      at = Math.max(at, x1);
    }
    if (line.x2 > at) free.push([at, line.x2]);
    if (covered > len * 0.5) {
      const words = row.filter((p) => p.x1 > line.x1 && p.x0 < line.x2);
      // Only the letters over the rule: one segment can run across several headings' rules.
      const over = (p: Piece, i: number) => (p.seg.x0[p.start + i] + p.seg.x1[p.start + i]) / 2;
      const text = words
        .map((p) => [...p.text].filter((_, i) => over(p, i) > line.x1 - 1 && over(p, i) < line.x2 + 1).join('').trim())
        .join(' ')
        .trim();
      if (text) underlined.push({ line, text, baseline: Math.max(...words.map((p) => p.baseline)) });
      continue;
    }
    // Underscores carried on by a rule: the underscore blank runs on along it.
    const run = input.taken.find((f) => f.source === 'underscore' && Math.abs(f.baseline - line.y) < 3 && f.rect.x + f.rect.w > line.x1 - 3 && f.rect.x + f.rect.w < line.x2);
    if (run) {
      run.rect = { ...run.rect, w: line.x2 - run.rect.x };
      continue;
    }
    const size = row.length ? Math.max(...row.map((p) => p.fontSize)) : 10;
    const base = row.find((p) => p.baseline <= line.y + 1)?.baseline ?? line.y - 1.6;
    for (const [a, b] of free) if (b - a >= Math.max(MIN_RULE, size)) spans.push({ line, a, b, fontSize: size, baseline: Math.min(base, line.y - 0.5) });
  }
  if (!spans.length) return [];

  // Name each span from its row: the caption ending just before it, a bracketed hint just after it.
  spans.sort((p, q) => p.line.y - q.line.y || p.a - q.a);
  const gap = (s: Span) => Math.max(14, s.fontSize * 1.6);
  for (const s of spans) {
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, s.line.y));
    s.left = row.filter((p) => p.x1 <= s.a + 2 && s.a - p.x1 <= gap(s)).sort((p, q) => q.x1 - p.x1)[0];
    s.right = row.filter((p) => p.x0 >= s.b - 2 && p.x0 - s.b <= gap(s)).sort((p, q) => p.x0 - q.x0)[0];
    // A box or another blank between the caption and the rule: the words name that, not this.
    if (s.left && glyphs.some((g) => onRow(g.baseline, g.fontSize, s.line.y) && g.x >= s.left!.x1 - 1 && g.x + g.w <= s.a + 1)) s.left = undefined;
    // Words the rule already runs under from their first letter are a heading, a notice or an answer written
    // on the line, not the caption of the rest of it ("APPLICANT INFORMATION" on a page-wide rule). Words
    // ending in ":" still name it: a form that rules whole rows ("Name: ________").
    if (s.left && s.line.x1 <= s.left.x0 + 2 && !/[:$#]\s*$/.test(s.left.text)) s.left = undefined;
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
    // The hint of the blank before ("___ (name) ___ (phone)") is not this blank's caption.
    if (s.left && prev && prev.right === s.left && hintText(s.left.text)) s.left = undefined;
    const lead = mates
      .filter((o) => o.b <= s.a + 1 && o.left && !CONNECTOR.test(o.left.text.trim()) && !hintText(o.left.text))
      .sort((p, q) => q.a - p.a)[0]?.left;
    const hint = s.right ? hintText(s.right.text) : undefined;
    const leftText = s.left?.text.trim() ?? '';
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
      s.lead = CONNECTOR.test(leftText) && lead ? tidyCaption(lead.text).text : t.lead;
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
  for (const s of spans.filter((x) => x.caption === undefined).sort((p, q) => p.line.y - q.line.y || p.a - q.a)) {
    const prev = rowOf(s).filter((o) => o.b <= s.a + 1 && o.out).sort((p, q) => q.b - p.b)[0];
    if (!prev?.out || !joinedOnly(segments, prev.b, s.a, s.line.y)) continue;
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

  // A rule alone on its row with words printed under it: a signature line ("Applicant's Signature   Date").
  // Split where each caption under it starts: one blank ends a little before the next caption, which
  // starts its own just before its word. The last caption may write past the rule's end, as far as a date
  // needs, when nothing else is printed there.
  const lone = spans.filter((s) => !s.caption && !pieces.some((p) => onRow(p.baseline, p.fontSize, s.line.y) && p.x1 > s.line.x1 - 20 && p.x0 < s.line.x2 + 20));
  for (const s of lone) {
    const below = pieces
      .filter((p) => p.baseline > s.line.y + p.fontSize * 0.4 && p.baseline - s.line.y < p.fontSize * 1.6 + 2 && p.x0 < s.b && p.x1 > s.a - 4)
      .sort((p, q) => p.x0 - q.x0);
    const above = pieces.some((p) => p.baseline < s.line.y - 1 && s.line.y - p.baseline < p.fontSize * 2 && p.x0 < s.b && p.x1 > s.a);
    if (!below.length || above) continue;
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
      // Too short to write on (a "Date" printed at the very end of the rule): it runs on past the rule.
      if (last && b - a < SHORT_PART) {
        const stops = pieces.filter((q) => (Math.abs(q.baseline - p.baseline) < 2 && q.x0 > p.x1) || (onRow(q.baseline, q.fontSize, s.line.y) && q.x0 > s.b)).map((q) => q.x0 - 8);
        const end = Math.min(Math.max(s.b, p.x1 + (out.kind === 'date' ? 80 : 30)), ...stops);
        if (end > out.rect.x + out.rect.w) out.rect = { ...out.rect, w: end - out.rect.x };
      }
      part.out = out;
      spans.push(part);
    });
    s.caption = '';
  }

  // Lines under a captioned line, ending where it ends, take more of the same answer ("line 2"). One may
  // stop a little short, before the full stop that ends the sentence, or end early as a last line can.
  const named = () => spans.filter((s) => s.out);
  const ends = (o: Span, s: Span) =>
    Math.abs(o.b - s.b) < 4 ||
    (s.b < o.b && s.line.y - o.line.y >= Math.max(8, o.fontSize * 0.9) && (punctuationOnly(segments, s.b, o.b, s.line.y) || s.b - s.a >= (o.b - o.a) * 0.5));
  for (const s of spans.filter((x) => x.caption === undefined).sort((p, q) => p.line.y - q.line.y)) {
    const prev = named()
      .filter((o) => o.line.y < s.line.y - 4 && s.line.y - o.line.y < Math.max(o.fontSize, 9) * 1.9 && ends(o, s) && s.a <= o.a + 2)
      .sort((p, q) => q.line.y - p.line.y)[0];
    if (!prev?.out) continue;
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
      const leadIn = pieces.filter((p) => p.baseline < top - 4 && top - p.baseline < 36).sort((p, q) => q.baseline - p.baseline)[0];
      table = { a: s.a, b: s.b, y: s.line.y, k: 0, noun: nounOf(leadIn?.text ?? '') };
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

  return spans.flatMap((s) => (s.out ? [s.out] : []));

  function make(s: Span, how: { prefix?: string; unit?: boolean; hint?: boolean; under?: boolean }): Candidate {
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
    const rect: Rect = how.under ? { x, y: s.line.y - 20, w: end - x, h: 19.5 } : { x, y: s.baseline - fontSize * 0.95, w: end - x, h: fontSize * 1.25 };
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
      ...(caption ? { caption, ...(s.captionRect ? { captionRect: s.captionRect } : {}) } : {}),
      ...(section ? { section } : {}),
    };
  }
}
