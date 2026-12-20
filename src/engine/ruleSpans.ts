/**
 * Finds the stretches of drawn rules that are free to write on, before ruleBlanks.ts names them.
 *
 * A rule with printed words over most of it is an underline or a column heading, and a rule with a
 * vertical line at each end (or a checkbox's edge) is a border: neither is a writing line. Underscores
 * typed on a ruled row take their stretch of it, so one blank never turns into two. Words typed onto a
 * line before the form reached us (a copy filled in on a computer) fill the line: they neither cover it
 * nor cut it in two, and the blank they sit on is marked as already filled.
 */
import type { Candidate } from './detect';
import { captionLabel } from './classify';
import { hintText, tidyCaption, type Glyph, type Piece } from './rowText';
import { onRow, rectOf } from './ruleWords';
import type { Segment } from './textModel';
import type { Rect, Rules } from './types';

export type HLine = Rules['h'][number];
type VLine = Rules['v'][number];

/** Shortest rule that can be written on. */
const MIN_RULE = 14;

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
  /** The page's width: a blank run on past its rule stops short of the page's edge. */
  width?: number;
}

/** A stretch of one rule that is free to write on. */
export interface Span {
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
  /** True when a typed answer already sits on the stretch. */
  typed?: boolean;
  out?: Candidate;
}

/** A rule with words over most of it: a column heading ("Type", "Explanation") or underlined text. */
export interface Underlined {
  line: HLine;
  text: string;
  baseline: number;
}

/** A run of underscores printed as a blank. */
export interface Run {
  x0: number;
  x1: number;
  baseline: number;
  fontSize: number;
}

export interface SpanOutput {
  spans: Span[];
  underlined: Underlined[];
  /** Underscore blanks that turned out to be part of another one on the same rule: they are dropped. */
  merged: Set<Candidate>;
  /** The page's pieces without the typed answers, for naming the blanks. */
  pieces: Piece[];
}

/** Lists the free stretches of every writing line on the page. */
export function ruleSpans(input: RuleInput): SpanOutput {
  const { glyphs, segments, vs, boxes } = input;
  const merged = new Set<Candidate>();
  const edge = (l: HLine) =>
    boxes.some((b) => l.x1 >= b.x - 2 && l.x2 <= b.x + b.w + 2 && (Math.abs(l.y - b.y) < 1.5 || Math.abs(l.y - b.y - b.h) < 1.5)) ||
    // A box's border: a vertical line meets each end.
    [l.x1, l.x2].every((x) => vs.some((v) => Math.abs(v.x - x) < 2.5 && v.y1 <= l.y + 1 && v.y2 >= l.y - 1 && v.y2 - v.y1 > 4));
  const lines = input.lines.filter((l) => l.x2 - l.x1 >= MIN_RULE && !edge(l));
  // Underscore runs cover a rule as text does: a rule continuing underscores is part of that blank.
  const runs: Run[] = [];
  for (const s of segments) for (const m of s.text.matchAll(/_{2,}/g)) runs.push({ x0: s.x0[m.index], x1: s.x1[m.index + m[0].length - 1], baseline: s.baseline, fontSize: s.fontSize });
  const typed = typedAnswers(lines, input.pieces, runs);
  const pieces = input.pieces.filter((p) => !typed.has(p));
  const spans: Span[] = [];
  const underlined: Underlined[] = [];
  for (const line of lines) {
    const len = line.x2 - line.x1;
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, line.y));
    const clip = (xs: number[][]) =>
      xs
        .map(([x0, x1]) => [Math.max(line.x1, x0 - 1), Math.min(line.x2, x1 + 1)])
        .filter(([x0, x1]) => x1 > x0)
        .sort((p, q) => p[0] - q[0]);
    const printed = [...row.map((p) => [p.x0, p.x1]), ...glyphs.filter((g) => onRow(g.baseline, g.fontSize, line.y)).map((g) => [g.x, g.x + g.w])];
    const words = clip(printed);
    const free = gaps(line, clip([...printed, ...runs.filter((r) => onRow(r.baseline, r.fontSize, line.y)).map((r) => [r.x0, r.x1])]));
    // Words over most of the rule: an underline or a column heading. Underscores do not count, they are a blank.
    let covered = 0;
    let at = line.x1;
    for (const [x0, x1] of words) {
      covered += Math.max(0, x1 - Math.max(at, x0));
      at = Math.max(at, x1);
    }
    if (covered > len * 0.5) {
      const over = row.filter((p) => p.x1 > line.x1 && p.x0 < line.x2);
      // Only the letters over the rule: one segment can run across several headings' rules.
      const mid = (p: Piece, i: number) => (p.seg.x0[p.start + i] + p.seg.x1[p.start + i]) / 2;
      const text = over
        .map((p) => [...p.text].filter((_, i) => mid(p, i) > line.x1 - 1 && mid(p, i) < line.x2 + 1).join('').trim())
        .join(' ')
        .trim();
      if (text) underlined.push({ line, text, baseline: Math.max(...over.map((p) => p.baseline)) });
      continue;
    }
    const size = row.length ? Math.max(...row.map((p) => p.fontSize)) : 10;
    const base = row.find((p) => p.baseline <= line.y + 1)?.baseline ?? line.y - 1.6;
    // Underscores typed on the rule, or carried on by it, take their stretch of it; the rest stays free.
    const open = underscoresOn(line, row, words) ?? free;
    for (const [a, b] of open) {
      if (b - a < Math.max(MIN_RULE, size)) continue;
      const filled = [...typed].some((p) => onRow(p.baseline, p.fontSize, line.y) && p.x0 < b && p.x1 > a);
      spans.push({ line, a, b, fontSize: size, baseline: Math.min(base, line.y - 0.5), ...(filled ? { typed: true } : {}) });
    }
  }
  return { spans, underlined, merged, pieces };

  /**
   * Underscore blanks typed on a rule, or running into it ("Name: _____" with the rule going on past the
   * underscores, or a few underscores typed anywhere along a ruled line): each stretch of the rule between
   * printed words is one blank, from the caption's end (or where the underscores start, before the rule)
   * to the next words or the rule's end. The first underscore blank on a stretch takes it and the others
   * there merge into it. Returns the stretches no underscores sit on, or undefined when none do.
   */
  function underscoresOn(line: HLine, row: Piece[], words: number[][]): [number, number][] | undefined {
    const on = input.taken.filter(
      (f) => f.source === 'underscore' && !f.slots && !merged.has(f) && Math.abs(f.baseline - line.y) < 3 && f.rect.x < line.x2 - 1 && f.rect.x + f.rect.w > line.x1 - 3,
    );
    if (!on.length) return undefined;
    const left: [number, number][] = [];
    for (const [a, b] of gaps(line, words)) {
      const mine = on.filter((f) => f.rect.x + f.rect.w > a - 3 && f.rect.x < b).sort((p, q) => p.rect.x - q.rect.x);
      if (!mine.length) {
        left.push([a, b]);
        continue;
      }
      const [first, ...rest] = mine;
      // Clear of a caption that ends on the rule, as a drawn blank starts.
      const x = Math.min(first.rect.x, a > line.x1 ? a + 1 : a);
      first.rect = { ...first.rect, x, w: Math.max(first.rect.x + first.rect.w, b) - x };
      for (const f of rest) merged.add(f);
      // Typed far along its rule, the blank was named by the words beside it; the caption just before the stretch names it too.
      if (!first.caption) {
        const cap = row.filter((p) => p.x1 <= a + 2 && a - p.x1 <= 24).sort((p, q) => q.x1 - p.x1)[0];
        const text = cap && !hintText(cap.text) ? tidyCaption(cap.text).text : '';
        if (cap && /\p{L}/u.test(text)) Object.assign(first, { caption: text, captionRect: rectOf(cap), ...(first.label ? {} : { label: captionLabel(text) }) });
      }
    }
    return left;
  }
}

/** The stretches of a rule between the given covered intervals (sorted, already clipped to the rule). */
function gaps(line: HLine, cover: number[][]): [number, number][] {
  const out: [number, number][] = [];
  let at = line.x1;
  for (const [x0, x1] of cover) {
    if (x0 > at) out.push([at, x0]);
    at = Math.max(at, x1);
  }
  if (line.x2 > at) out.push([at, line.x2]);
  return out;
}

/** How far apart two pieces of one row are. */
const apart = (p: Piece, q: Piece) => Math.max(0, p.x0 - q.x1, q.x0 - p.x1);

/**
 * Words typed onto a writing line before the form reached us: they start on the rule, carry no ":" and no
 * brackets, and are set apart from the printed words that name the line by another font and another size
 * or height. Those printed words are the caption the rule starts right after, a caption ending in ":" on
 * the rule before the words, or the bracketed hint or caption right after the rule's end. The typing's font
 * carries nothing else on the page: every word set in it sits on a drawn rule or on underscores ("OMB No.
 * 1545-0074" on a form's header rule is in the type of the form, which prints its title too).
 */
export function typedAnswers(lines: HLine[], pieces: Piece[], runs: Run[] = []): Set<Piece> {
  // Writing lines are the drawn rules and the blanks printed as underscores, which sit just under their baseline.
  const writing = [...lines, ...runs.map((r) => ({ y: r.baseline + 1, x1: r.x0, x2: r.x1 }))];
  const onLine = (p: Piece) => writing.some((l) => onRow(p.baseline, p.fontSize, l.y) && p.x0 >= l.x1 - 2 && p.x1 <= l.x2 + 2);
  const elsewhere = new Set(pieces.filter((p) => !onLine(p)).flatMap((p) => p.seg.fonts));
  const typed = new Set<Piece>();
  for (const line of [...lines].sort((p, q) => p.y - q.y || p.x1 - q.x1)) {
    const row = pieces.filter((p) => onRow(p.baseline, p.fontSize, line.y));
    for (const p of row) {
      if (p.x0 < line.x1 + 2 || p.x1 > line.x2 + 2 || /:\s*$/.test(p.text) || hintText(p.text) || !/[\p{L}\p{N}]/u.test(p.text)) continue;
      if (p.seg.fonts.some((f) => elsewhere.has(f))) continue;
      const names = row.filter(
        (q) =>
          q !== p &&
          !typed.has(q) &&
          ((q.x1 <= line.x1 + 2 && line.x1 - q.x1 <= q.fontSize * 1.6) ||
            (/:\s*$/.test(q.text) && q.x0 >= line.x1 - 2 && q.x1 <= p.x0 + 1) ||
            ((/:\s*$/.test(q.text) || !!hintText(q.text)) && q.x0 >= line.x2 - 2 && q.x0 - line.x2 <= q.fontSize * 1.6)),
      );
      if (!names.length) continue;
      const near = names.reduce((a, b) => (apart(a, p) <= apart(b, p) ? a : b));
      const font = !p.seg.fonts.some((f) => near.seg.fonts.includes(f));
      if (font && (Math.abs(p.fontSize - near.fontSize) >= 1 || Math.abs(p.baseline - near.baseline) >= 1.5)) typed.add(p);
    }
  }
  return typed;
}
