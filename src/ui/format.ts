/**
 * Makes a value match what its blank expects: the date pattern printed in the caption
 * ("MM/DD/YYYY"), the date style already used in the document, a printed "$" that should
 * not be typed twice, two-letter states where a full name will not fit (alone or in an address),
 * a date as numbers where written out it would be too long for its blank, and an SSN typed as
 * nine digits with its dashes.
 */
import { stateCode } from '../engine/profile';
import type { Field, Item } from '../engine/types';

import { formatDateLike } from '../engine/dateHint';

export { dateHintIn, formatDateLike } from '../engine/dateHint';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** True when a date pattern puts the day before the month ("DD/MM/YYYY", "D.M.YY"). */
function dayFirst(pattern: string | undefined): boolean {
  const d = pattern?.indexOf('D') ?? -1;
  return d >= 0 && d < pattern!.indexOf('M');
}

/**
 * Reads the date forms people and this app write: 04/24/1996, 4-24-96, 1996-04-24, December 18, 2026,
 * Dec 18 2026. Numbers are read in the order of `pattern` when it puts the day first, so 05/04/2026
 * in a DD/MM/YYYY blank is 5 April; a value that is only valid month-first (12/18/2026) is still read.
 */
export function parseDate(text: string, pattern?: string): Date | null {
  const t = text.trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const y = +m[3] < 100 ? 2000 + +m[3] - (+m[3] > 50 ? 100 : 0) : +m[3];
    return dayFirst(pattern) ? make(y, +m[2], +m[1]) ?? make(y, +m[1], +m[2]) : make(y, +m[1], +m[2]) ?? make(y, +m[2], +m[1]);
  }
  m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.findIndex((name) => name.startsWith(m![1].toLowerCase()));
    if (month >= 0) return make(+m[3], month + 1, +m[2]);
  }
  return null;
}

function make(y: number, mo: number, d: number): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, mo - 1, d);
  return date.getMonth() === mo - 1 ? date : null;
}

/** The numeric pattern a date is written in: 12/20/2026 is MM/DD/YYYY, 20.12.26 is DD.MM.YY. Undefined for other text. */
function numericPattern(text: string): string | undefined {
  const m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(text.trim());
  if (!m) return undefined;
  // A first number over 12 can only be a day.
  const [a, b] = +m[1] > 12 && +m[3] <= 12 ? ['D', 'M'] : ['M', 'D'];
  return `${m[1].length === 2 ? a + a : a}${m[2]}${m[3].length === 2 ? b + b : b}${m[2]}${m[4].length === 4 ? 'YYYY' : 'YY'}`;
}

/** The numeric date pattern the person already typed elsewhere in the document, if they used one. */
export function datePatternOf(items: readonly Item[]): string | undefined {
  const counts = new Map<string, number>();
  for (const it of items) {
    const pattern = it.type === 'text' ? numericPattern(it.text) : undefined;
    if (pattern) counts.set(pattern, (counts.get(pattern) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * A date as numbers, longest first: 12/20/2026, then 12/20/26. Day and month keep the order of
 * `pattern` (the document's date style), or else of the date as it is written; a written-out month
 * ("December 20, 2026") and a year-first date read month first. Empty for text that is not a date.
 */
export function numericDates(text: string, pattern?: string): string[] {
  const date = parseDate(text, pattern);
  if (!date) return [];
  const order = pattern ?? numericPattern(text) ?? 'MM/DD/YYYY';
  return [...new Set(['YYYY', 'YY'].map((year) => formatDateLike(date, order.replace(/Y+/, year))))];
}

export interface FormatContext {
  /** Date pattern used elsewhere in the document; applied to date blanks that print none (formatContext, src/ui/fill.ts). */
  datePattern?: string;
  /** Page widths, so a date shortened to fit its blank is also measured against the page's edge. */
  pageWidth?: (page: number) => number;
}

/**
 * The value as this blank wants it. `fits` says whether a string fits the blank at its normal size,
 * so a state name is shortened only when it has to be; `fitsSmallest` whether it fits once shrunk to
 * the smallest size text is written at, so a date is shortened only where it would otherwise be too
 * long for its blank (spills, src/ui/fit.ts).
 */
export function conform(field: Field, text: string, ctx: FormatContext, fits: (s: string) => boolean, fitsSmallest = fits): string {
  let out = text.trim();
  if (field.prefix) out = out.replace(new RegExp(`^\\s*\\${field.prefix}\\s*`), '');
  const pattern = field.dateHint ?? (field.kind === 'date' ? ctx.datePattern : undefined);
  const date = pattern ? parseDate(out, pattern) : null;
  if (date && pattern) out = formatDateLike(date, pattern);
  // A date too long for its blank even shrunk ("December 20, 2026" on a short line) is written as the first of its
  // numeric forms that fits, rather than flagged. A blank that prints its own pattern or template is written as printed.
  // Where even the shortest form is too long, that one is written, flagged as too long but spilling least.
  if (field.kind === 'date' && !field.dateHint && !field.slots?.length && !fitsSmallest(out)) {
    const forms = numericDates(out, ctx.datePattern);
    out = forms.find(fitsSmallest) ?? forms[forms.length - 1] ?? out;
  }
  // Nine digits typed for an SSN (a phone's number pad has no dash) are written as an SSN is printed. A blank
  // that prints its own template ("   -   -   ", comb boxes) lays the digits into it instead.
  if (field.kind === 'ssn' && !field.slots?.length) out = out.replace(/^(\d{3})[\s-]?(\d{2})[\s-]?(\d{4})$/, '$1-$2-$3');
  const code = stateCode(out);
  if (field.kind === 'state' && code && (field.shortState || !fits(out))) out = code;
  // "Austin, Texas 78701" on a line too short for it reads "Austin, TX 78701", as addresses are written for mail.
  if ((field.kind === 'cityStateZip' || field.kind === 'address') && !fits(out)) {
    out = out.replace(/(,\s*)([A-Za-z][A-Za-z ]*?)(\s+\d{5}(?:-\d{4})?)?$/, (whole, sep: string, name: string, zip = '') => {
      const short = stateCode(name);
      return short ? `${sep}${short}${zip}` : whole;
    });
  }
  return out;
}
