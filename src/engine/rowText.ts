/**
 * The words printed on a form's rows, cut into the pieces that can name a blank, and tidied into captions.
 *
 * One segment from textModel.ts can carry several captions and checkboxes: "❑ Newspaper ❑ Sign",
 * "…text messages? ❑ yes ❑ no     Soc. Sec. No.", "(state)Date of Birth". A piece ends where a checkbox
 * glyph, an underscore blank, a wide gap or a bracket glued to the next word breaks the row, so each piece
 * can be matched to the blank beside it. Used by ruleBlanks.ts, checkboxes.ts and parties.ts.
 */
import { lastPart } from './classify';
import type { Segment } from './textModel';

/** A run of words on one row with no blank, checkbox or wide gap inside. */
export interface Piece {
  text: string;
  x0: number;
  x1: number;
  baseline: number;
  fontSize: number;
  seg: Segment;
  /** Index of the piece's first character in its segment's text. */
  start: number;
}

/** A checkbox printed as a character of a symbol font. */
export interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  baseline: number;
  fontSize: number;
}

/** Characters fonts use to print a checkbox: Wingdings squares (private-use codes) and the Unicode ballot boxes. */
export const BOX_GLYPH = /[\uf06f\uf070\uf071\uf072\uf0a8\uf0fd\uf0fe\u2610\u2611\u2612\u25a1\u25a2\u25fb\u2751\u2752]/;

/** A gap this many ems wide inside one segment separates two captions ("no      Soc. Sec. No."). */
const WIDE_GAP = 0.8;

/** Splits every segment into pieces and checkbox glyphs. */
export function rowPieces(segments: Segment[]): { pieces: Piece[]; glyphs: Glyph[] } {
  const pieces: Piece[] = [];
  const glyphs: Glyph[] = [];
  for (const seg of segments) {
    const t = seg.text;
    let start = -1;
    const flush = (end: number) => {
      if (start < 0) return;
      let a = start;
      let b = end - 1;
      while (a <= b && t[a] === ' ') a++;
      while (b >= a && t[b] === ' ') b--;
      start = -1;
      if (b < a || !/[\p{L}\p{N}$#&?]/u.test(t.slice(a, b + 1))) return;
      pieces.push({ text: t.slice(a, b + 1), x0: seg.x0[a], x1: seg.x1[b], baseline: seg.baseline, fontSize: seg.fontSize, seg, start: a });
    };
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (BOX_GLYPH.test(ch)) {
        flush(i);
        // The square fills about 0.7 em of the character's width, centred, sitting on the baseline.
        const w = Math.min(seg.fontSize * 0.71, seg.x1[i] - seg.x0[i]);
        const x = seg.x0[i] + Math.max(0, (seg.x1[i] - seg.x0[i] - w) / 2);
        glyphs.push({ x, y: seg.baseline - w, w, h: w, baseline: seg.baseline, fontSize: seg.fontSize });
        continue;
      }
      if (ch === '_' || (ch === ' ' && seg.x1[i] - seg.x0[i] > seg.fontSize * WIDE_GAP)) {
        flush(i);
        continue;
      }
      // "(state)Date of Birth": a hint printed hard against the next caption.
      if (start >= 0 && t[i - 1] === ')' && /\p{L}/u.test(ch)) flush(i);
      if (start < 0 && ch !== ' ') start = i;
    }
    flush(t.length);
  }
  return { pieces, glyphs };
}

/** Words that join two blanks on one row ("from ___ to ___", "___ in ___ (state)") rather than name one. */
export const CONNECTOR = /^(to|in|at|of|on|and|or|from|for|by|thru|through|until|per|x)$/i;

/** A bracketed note after a blank that gives a unit rather than a name: "(months)", "(lbs)". */
const UNIT = /^(months?|mos?\.?|years?|yrs?\.?|weeks?|days?|hours?|hrs?\.?|minutes?|lbs?\.?|pounds?|kg|feet|ft\.?|inches|in\.?|%|percent|sq\.? ?ft\.?)$/i;

/**
 * The text inside a bracketed hint printed beside a blank: "(street, city, state, zip)." gives "street, city,
 * state, zip". A list number in brackets ("(1) $", "(b) the rent…") opens a caption and is no hint.
 */
export function hintText(text: string): string | undefined {
  const m = /^\(([^()]{1,48})\)/.exec(text.trim());
  return m && !/^(\d{1,2}|[a-z]|[ivx]{1,4})$/i.test(m[1].trim()) ? m[1].trim() : undefined;
}

export const isUnit = (hint: string) => UNIT.test(hint.trim());

/**
 * The words after a leading bracketed hint, when there are any: "(Applicant Employment) Started" gives
 * "Started", "(Tenant) Date:" gives "Date:". The bracket belongs to the blank before or heads this one; the
 * words still name the blank after them.
 */
export function afterHint(text: string): string | undefined {
  const m = /^\(([^()]{1,48})\)\s*(.*)$/.exec(text.trim());
  return m && hintText(text) && /\p{L}/u.test(m[2]) ? m[2].trim() : undefined;
}

export interface Tidy {
  /** The words that name the blank. */
  text: string;
  /** A mark printed before the answer ("$"). */
  prefix?: string;
  /** What comes before an inner colon: "Anticipated" in "Anticipated: Move-in Date:". */
  lead?: string;
}

/**
 * A caption as printed, tidied for a title: the trailing colon, "$" and arrow go, a list number goes, an inner
 * colon splits off its lead ("Phone:Day" names "Day", under "Phone"), and a bracketed instruction goes
 * ("(if applicable)") while a bracket that lists parts stays ("(first, middle, last)"). In running prose
 * only the noun the blank stands for is kept: "Applicant submits a non-refundable fee of $" gives
 * "non-refundable fee".
 */
export function tidyCaption(raw: string): Tidy {
  // An arrow pointing at the blank ("▶ Decedent's name", "Date ▶") is no part of its name.
  let t = raw.replace(/\s+/g, ' ').trim().replace(/^[▶►▸]\s*/, '').replace(/\s*[▶►▸]$/, '');
  let prefix: string | undefined;
  const mark = /\s*([$#])\s*$/.exec(t);
  if (mark) {
    prefix = mark[1];
    t = t.slice(0, mark.index);
  }
  // Dot leaders run up to the blank ("LLC members . . . ."), and an item number opens the row ("8b", "(3)").
  t = t.replace(/(?:\s*\.){2,}\s*$/, '');
  t = t.replace(/[\s:;*,]+$/, '').replace(/^(?:\(\d{1,2}\)|\d{1,2}[a-z]?[.)]|\d{1,2}[a-z]|[A-Z]\.)\s+/, '').trim();
  // A defined term in quotes ("“Effective Date”") is named without them.
  t = t.replace(/^[“"‘]+([^“”"‘’]+)[”"’]+$/, '$1');
  // What joins it to the blank before ("____, and Landlord:") is not part of its name.
  t = t.replace(/^[\s,;&]+/, '').replace(/^(?:and|or)\s+/i, '');
  let lead: string | undefined;
  const colon = t.lastIndexOf(':');
  if (colon > 0 && colon < t.length - 1) {
    lead = t.slice(0, colon).replace(/^(?:[A-Z]\.)\s+/, '').trim();
    t = t.slice(colon + 1).trim();
  }
  // A bracket that only tells how to answer is not part of the name; one that lists parts ("(Name and Title)")
  // or says what words ending in "for" or "by" ask for ("ATTORNEY FOR (Name)") is.
  t = t.replace(/\s*\(([^()]*)\)$/, (whole, inner: string, at: number) => (/,|\b(?:or|and)\b/.test(inner) || /\b(?:for|by)$/i.test(t.slice(0, at)) ? whole : '')).trim();
  // The last sentence (an abbreviation's period ends none: "Soc. Sec. No."), and what follows "If yes,"
  // unless that only says what to do ("If yes, explain").
  t = lastPart(t, /(?<=[.?!;])\s+(?=[A-Z(])/);
  const ifYes = /^if (?:yes|no|so|applicable),?\s*/i.exec(t);
  if (ifYes && !/^(?:please\s+)?(?:explain|describe|list|specify|state|give|provide|detail|identify|indicate)\b\W*$/i.test(t.slice(ifYes[0].length))) t = t.slice(ifYes[0].length);
  // "…a non-refundable fee of $": the blank is the fee.
  if (/\s+of$/i.test(t)) t = t.replace(/\s+of$/i, '').replace(/^.*\b(?:a|an|the)\s+/i, '');
  const following = t.split(' ').length > 4 && /\bthe following (.+?)(?= should\b| that\b| which\b| to\b| on\b| in\b|$)/i.exec(t);
  if (following) t = following[1];
  return { text: t.trim(), ...(prefix ? { prefix } : {}), ...(lead ? { lead } : {}) };
}

/** Capitalises a caption's first letter for a title: "relationship" reads "Relationship". */
export const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
