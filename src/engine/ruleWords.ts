/**
 * What the words around a rule-drawn blank say about it: whether text sits on the rule's row, the heading
 * over an indented block of rows, the lead-in a block of bare writing lines answers, what a list of checkbox
 * choices answers, whether only "and" or commas join two blanks, the role a caption names and the thing a
 * table lists. Pure helpers for ruleBlanks.ts, kept apart so that file holds only the passes.
 */
import { tidyCaption, upperFirst, type Piece } from './rowText';
import type { Segment } from './textModel';
import type { Rect } from './types';

/** Where a piece of text is printed. */
export const rectOf = (p: Piece): Rect => ({ x: p.x0, y: p.baseline - p.fontSize * 0.8, w: p.x1 - p.x0, h: p.fontSize });

/** True when the text sits on the rule: its baseline just above it, as a caption's or an underlined word's does. */
export const onRow = (baseline: number, fontSize: number, y: number) => baseline <= y + 1.5 && baseline >= y - fontSize * 0.75 - 0.5;

/**
 * The heading an indented block of rows sits under ("Emergency Contact:", "Applicant's Current Address:"),
 * never an instruction in brackets ("(check only one box if applicable):").
 */
export function headingOf(pieces: Piece[], row: Piece[], y: number): string {
  const indent = Math.min(...row.map((p) => p.x0));
  const above = pieces
    .filter((p) => p.baseline < y - 3 && y - p.baseline < 160 && p.x0 < indent - 8 && /:\s*(\(.*\))?\s*$/.test(p.text) && /\p{L}/u.test(p.text.replace(/\([^)]*\)/g, '')))
    .sort((p, q) => q.baseline - p.baseline)[0];
  if (!above) return '';
  // Nothing between the heading and the row starts as far left as the heading does.
  const blocked = pieces.some((p) => p.baseline > above.baseline + 2 && p.baseline < y - 3 && p.x0 <= above.x0 + 2);
  return blocked ? '' : above.text.replace(/:.*$/, '').trim();
}

/**
 * What a block of bare writing lines is for: the nearest line of words above it that is not on the row of
 * another blank ("Special provisions:", or the sentence that opens a list of entries), within a short reach.
 * Rows of blanks between the lead-in and the lines belong to the same answer (more lines after a table).
 */
export function leadIn(pieces: Piece[], filled: (baseline: number) => boolean, x0: number, y: number): Piece | undefined {
  const above = pieces.filter((p) => p.baseline < y - 4 && y - p.baseline < 130 && p.x0 <= x0 + 24).sort((p, q) => q.baseline - p.baseline);
  return above.find((p) => !filled(p.baseline));
}

/** The first clause of words printed after a blank: "to be applied to the deposit upon execution of…" gives "to be applied to the deposit". */
export function firstClause(text: string): string {
  const m = /,|\s(?:upon|unless|if|when|whenever|within|after|before|until|provided|because|while|where)\s/i.exec(text);
  return m && text.slice(0, m.index).trim().split(/\s+/).length >= 2 ? text.slice(0, m.index).trim() : text;
}

/** A tidy caption from a lead-in line, or '' when it carries no words. */
export const leadCaption = (p: Piece | undefined) => (p ? tidyCaption(p.text).text : '');

export interface Mark {
  x0: number;
  x1: number;
  baseline: number;
}

/**
 * What a list of checkbox choices answers: the nearest words before the choices that are not a choice
 * themselves, on the row or at the end of the row above ("(name/initials) notified ❑ Applicant ❑ ____" gives
 * "notified").
 */
export function askedBy(mark: Mark, marks: Mark[], pieces: Piece[]): string {
  const choice = (p: Piece) => marks.some((m) => Math.abs(m.baseline - p.baseline) < 3 && m.x1 <= p.x0 + 1 && p.x0 - m.x1 < 8);
  const clean = (t: string) => t.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s*:$/, '');
  const before = pieces.filter((p) => Math.abs(p.baseline - mark.baseline) < 3 && p.x1 <= mark.x0 + 1).sort((p, q) => q.x1 - p.x1);
  const own = before.find((p) => !choice(p));
  if (own) return clean(own.text);
  // Rows of a form with writing lines between them sit up to about three ems apart.
  const above = pieces.filter((p) => p.baseline < mark.baseline - 3 && mark.baseline - p.baseline < p.fontSize * 3);
  const top = Math.max(...above.map((p) => p.baseline));
  const row = above.filter((p) => Math.abs(p.baseline - top) < 3).sort((p, q) => q.x1 - p.x1);
  const asked = row.find((p) => !choice(p));
  return asked ? clean(asked.text) : '';
}

/** True when only commas, "and" or "or" are printed on the rule's row between x0 and x1. */
export function joinedOnly(segments: Segment[], x0: number, x1: number, y: number): boolean {
  return /[,&]|\b(and|or)\b/i.test(rowChars(segments, x0, x1, y)) && /^[\s,;&]*(?:(?:and|or)[\s,;&]*)?$/i.test(rowChars(segments, x0, x1, y));
}

/** True when nothing but punctuation is printed on the rule's row between x0 and x1 (the full stop after a blank). */
export const punctuationOnly = (segments: Segment[], x0: number, x1: number, y: number) => /^[\s.,;:!?]*$/.test(rowChars(segments, x0, x1, y));

/** The characters printed on the rule's row between x0 and x1. */
function rowChars(segments: Segment[], x0: number, x1: number, y: number): string {
  let text = '';
  for (const seg of segments) {
    if (!onRow(seg.baseline, seg.fontSize, y)) continue;
    for (let i = 0; i < seg.text.length; i++) if ((seg.x0[i] + seg.x1[i]) / 2 > x0 - 1 && (seg.x0[i] + seg.x1[i]) / 2 < x1 + 1) text += seg.text[i];
  }
  return text;
}

/** The person a caption's last word names, as one of several: "…by Tenants" gives "Tenant". */
export function roleNoun(caption: string): string {
  const word = (/([A-Za-z]+)[^A-Za-z]*$/.exec(caption)?.[1] ?? 'Blank').toLowerCase();
  return upperFirst(/[^s]s$/.test(word) ? word.slice(0, -1) : word);
}

/**
 * The thing a table lists, from its lead-in: "List all vehicles to be parked…" gives "Vehicle", "Tenant
 * may keep the following pet(s)" gives "Pet", and "List names and birth dates of all occupants" gives
 * "Occupant", whose names they are.
 */
export function nounOf(text: string): string {
  const asks = /\b(?:list|name|describe)\s+(?:all\s+)?(?:other\s+)?(?:the\s+)?([A-Za-z-]+)|\bthe following\s+([A-Za-z-]+)/i.exec(text);
  const whose = asks && /\bof all\s+(?:other\s+|additional\s+)?([A-Za-z-]+)/i.exec(text);
  const m = whose ?? asks;
  const word = (m?.[1] ?? m?.[2] ?? 'row').toLowerCase();
  const one = /(?:ss|x|ch|sh)es$/.test(word) ? word.slice(0, -2) : /[^s]s$/.test(word) ? word.slice(0, -1) : word;
  return upperFirst(one);
}
