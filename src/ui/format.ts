/**
 * Makes a value match what its blank expects: the date pattern printed in the caption
 * ("MM/DD/YYYY"), the date style already used in the document, a printed "$" that should
 * not be typed twice, and two-letter states where a full name will not fit.
 */
import type { Field, Item } from '../engine/types';

export { dateHintIn } from '../engine/dateHint';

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

export function formatDateLike(date: Date, pattern: string): string {
  const y = String(date.getFullYear());
  const mo = date.getMonth() + 1;
  const d = date.getDate();
  return pattern.replace(/YYYY|YY|MM|DD|M|D/g, (token) =>
    ({ YYYY: y, YY: y.slice(2), MM: String(mo).padStart(2, '0'), DD: String(d).padStart(2, '0'), M: String(mo), D: String(d) })[token]!,
  );
}

/** The numeric date pattern the person already typed elsewhere in the document, if they used one. */
export function datePatternOf(items: Item[]): string | undefined {
  const counts = new Map<string, number>();
  for (const it of items) {
    if (it.type !== 'text') continue;
    const m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(it.text.trim());
    if (!m) continue;
    // A first number over 12 can only be a day.
    const [a, b] = +m[1] > 12 && +m[3] <= 12 ? ['D', 'M'] : ['M', 'D'];
    const pattern = `${m[1].length === 2 ? a + a : a}${m[2]}${m[3].length === 2 ? b + b : b}${m[2]}${m[4].length === 4 ? 'YYYY' : 'YY'}`;
    counts.set(pattern, (counts.get(pattern) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
  pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};

export interface FormatContext {
  /** Date pattern used elsewhere in the document; applied to date blanks that print none. */
  datePattern?: string;
}

/**
 * The value as this blank wants it. `fits` says whether a string fits the blank at its normal size,
 * so a state name is shortened only when it has to be.
 */
export function conform(field: Field, text: string, ctx: FormatContext, fits: (s: string) => boolean): string {
  let out = text.trim();
  if (field.prefix) out = out.replace(new RegExp(`^\\s*\\${field.prefix}\\s*`), '');
  const pattern = field.dateHint ?? (field.kind === 'date' ? ctx.datePattern : undefined);
  const date = pattern ? parseDate(out, pattern) : null;
  if (date && pattern) out = formatDateLike(date, pattern);
  const code = STATES[out.toLowerCase()];
  if (field.kind === 'state' && code && (field.shortState || !fits(out))) out = code;
  return out;
}
