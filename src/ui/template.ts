/**
 * Splits an answer into the parts a printed template asks for: area code / exchange / line for
 * "(   )   -", month / day / year for "/   /", 3-2-4 digits for an SSN, one character per comb
 * box. Returns null when the value does not have the template's shape, so the caller places it
 * as plain text instead. Slots come from src/engine/template.ts; placement is fill.ts.
 */
import type { Field, Slot } from '../engine/types';
import { formatDateLike, parseDate, type FormatContext } from './format';

/** A US phone number as area code, exchange and line, however it was typed. */
export function splitPhone(text: string): [string, string, string] | null {
  const digits = text.replace(/\D/g, '');
  const local = digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
  if (local.length !== 10 || /[a-z]/i.test(text)) return null;
  return [local.slice(0, 3), local.slice(3, 6), local.slice(6)];
}

function splitBy(chars: string, sizes: number[]): string[] {
  const out: string[] = [];
  let at = 0;
  for (const n of sizes) {
    out.push(chars.slice(at, at + n));
    at += n;
  }
  return out;
}

const TOKENS = /YYYY|YY|MM|DD|M|D/g;

/** A date typed as bare digits (12082026, 120826) read in the order of the date pattern. */
function digitsDate(text: string, order: string[]): Date | null {
  const digits = text.trim();
  if (!/^\d{6}$|^\d{8}$/.test(digits)) return null;
  const sizes = order.map((t) => (t[0] === 'Y' ? digits.length - 4 : 2));
  const parts = splitBy(digits, sizes);
  const get = (c: string) => +parts[order.findIndex((t) => t[0] === c)];
  const year = get('Y') < 100 ? 2000 + get('Y') : get('Y');
  const date = new Date(year, get('M') - 1, get('D'));
  return date.getMonth() === get('M') - 1 && date.getDate() === get('D') ? date : null;
}

/** Date tokens resized to the boxes they go in: two boxes take "MM" or "YY", four take "YYYY". */
function sizedTokens(tokens: string[], caps: (number | undefined)[]): string[] {
  return tokens.map((t, i) => {
    const cap = caps[i];
    if (cap === undefined) return t;
    if (t[0] === 'Y') return cap >= 4 ? 'YYYY' : 'YY';
    return cap >= 2 ? t[0] + t[0] : t[0];
  });
}

function dateParts(field: Field, text: string, ctx: FormatContext, caps: (number | undefined)[]): { parts: string[]; text: string } | null {
  const pattern = field.dateHint ?? ctx.datePattern ?? 'MM/DD/YYYY';
  let tokens: string[] = pattern.match(TOKENS) ?? [];
  const date = parseDate(text, pattern) ?? digitsDate(text, tokens);
  if (!date || tokens.length !== 3) return null;
  const sep = field.marks?.match(/[/.-]/)?.[0] ?? pattern.match(/[/.-]/)?.[0] ?? '/';
  const n = caps.length;
  if (n === 3) {
    tokens = sizedTokens(tokens, caps);
    return { parts: tokens.map((t) => formatDateLike(date, t)), text: formatDateLike(date, tokens.join(sep)) };
  }
  // A single row of boxes: 10 boxes take MM/DD/YYYY, 8 take MMDDYYYY, 6 take MMDDYY.
  if (n === 1 && caps[0] !== undefined) {
    const full = tokens.map((t) => (t[0] === 'Y' ? (caps[0]! >= 8 ? 'YYYY' : 'YY') : t[0] + t[0]));
    const written = formatDateLike(date, full.join(sep));
    return { parts: [caps[0]! >= written.length ? written : full.map((t) => formatDateLike(date, t)).join('')], text: written };
  }
  return null;
}

/** Common shapes of digit strings that are typed without separators. */
function digitShape(d: number, slots: Slot[], kind: Field['kind']): number[] | null {
  const n = slots.length;
  if (n === 2 && d === 9) {
    if (kind === 'zip') return [5, 4];
    // ZIP+4 (5-4) or EIN (2-7): whichever the first space is sized for.
    const share = slots[1].open ? undefined : slots[0].w / (slots[0].w + slots[1].w);
    return share === undefined ? (slots[0].w > 18 ? [5, 4] : [2, 7]) : Math.abs(share - 5 / 9) < Math.abs(share - 2 / 9) ? [5, 4] : [2, 7];
  }
  if (n === 3 && d === 9) return [3, 2, 4];
  if (n === 3 && d === 10) return [3, 3, 4];
  if (d % n === 0) return Array<number>(n).fill(d / n);
  return null;
}

/**
 * The answer split into one part per slot of the field's template, plus the answer as it should
 * read (a date in the template's order). Null when the field has no template or the value does
 * not have its shape.
 */
export function templateParts(field: Field, text: string, ctx: FormatContext = {}): { parts: string[]; text: string } | null {
  const slots = field.slots ?? [];
  const value = text.trim();
  const n = slots.length;
  if (!n || !value) return null;
  const caps = slots.map((s) => s.boxes?.length);
  const comb = caps.every((c) => c !== undefined);
  const marks = field.marks ?? '';
  const fits = (parts: string[]) =>
    parts.length === n && parts.every((p, i) => (caps[i] === undefined ? p.length > 0 : p.length <= caps[i]!)) && parts.some(Boolean);
  const plain = (parts: string[] | null) => (parts && fits(parts) ? { parts, text: value } : null);

  if (field.kind === 'date' || field.dateHint || (/^\/+$/.test(marks) && n >= 2)) {
    const date = dateParts(field, value, ctx, caps);
    if (date && fits(date.parts)) return date;
  }
  if (field.kind === 'phone' || marks.includes('(')) {
    const p = splitPhone(value);
    const parts = !p ? null : n === 3 ? p : n === 2 ? [p[0], `${p[1]}-${p[2]}`] : n === 1 ? [p.join('')] : null;
    const found = plain(parts) ?? (p && comb && caps.reduce((a, b) => a! + b!, 0) === 10 ? plain(splitBy(p.join(''), caps as number[])) : null);
    if (found) return found;
  }
  // The answer's own grouping, split where the template prints a separator ("123-45-6789").
  const seps = [...new Set(marks.replace(/[()]/g, ''))];
  if (seps.length) {
    const own = value.split(new RegExp(`\\s*[${seps.map((c) => `\\${c}`).join('')}]\\s*`)).filter(Boolean);
    const found = plain(own);
    if (found) return found;
    // A whole amount in a "$   .  " template has no cents written.
    if (marks === '.' && n === 2 && own.length === 1 && /^\d[\d,]*$/.test(own[0])) return { parts: [own[0], '00'], text: `${own[0]}.00` };
  }
  // Digits lose every separator; words keep their spaces.
  const chars = /^[\d\s()+./-]+$/.test(value) ? value.replace(/\D/g, '') : value.replace(/[^\p{L}\p{N} ]/gu, '');
  if (comb) {
    // One row of boxes takes the answer as written, spaces included, or without its punctuation.
    if (n === 1) return plain([value]) ?? plain([chars]);
    // Groups of boxes fill in order; a short answer (a ZIP without its +4) leaves the last ones empty.
    let total = 0;
    for (let k = 0; k < n; k++) {
      total += caps[k]!;
      if (total === chars.length) return plain([...splitBy(chars, caps.slice(0, k + 1) as number[]), ...Array<string>(n - k - 1).fill('')]);
    }
    return null;
  }
  if (field.kind === 'zip' && n === 2 && /^\d{5}$/.test(value)) return { parts: [value, ''], text: value };
  if (/^\d+$/.test(chars) && /^[\d\s()+./-]+$/.test(value)) {
    const shape = digitShape(chars.length, slots, field.kind);
    if (shape) return plain(splitBy(chars, shape));
  }
  return null;
}
