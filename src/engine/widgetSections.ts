/**
 * What widgetCaptions.ts does with a fillable field's printed caption once it has one: tidies it for a title,
 * tells apart fields printed with the same caption by their section (a table's row, the address block they
 * belong to, the question a checkbox answers), and settles what a text field asks for from the page's own
 * words rather than from a tooltip or field name, which are often missing, copied from a neighbour or wrong.
 */
import { sentences } from './classify';
import { leftPhrase, lineThrough, rowBand as band, type Word } from './pageWords';
import type { FormWidget, Rect } from './types';

/** A field's caption as read from the page, with where it was found. */
export interface Named {
  text: string;
  rect: Rect;
  from: 'left' | 'right' | 'above' | 'column' | 'below';
  /** Words left of the caption on its own row ("NAME:" before "Last"): what a part of a row belongs to. */
  rowLead?: string;
  /** The checkbox whose option also names this text field ("☐ Other (specify) ____"). */
  option?: FormWidget;
  /** A caption over several fields together ("PATIENT'S BIRTH DATE" over "MM DD YY"): this field's section. */
  group?: string;
}

const isBox = (w: FormWidget) => w.type === 'checkbox' || w.type === 'radio';
const lettered = (t: string) => /\p{L}.*\p{L}/u.test(t);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const lineText = (line: Word[]) => line.map((w) => w.text).join(' ');

/**
 * A caption as printed, tidied for a title: bullets and a closing colon go, a leading item number goes on a
 * text field ("1a Name shown on tax return"), the end of an earlier sentence that ran onto the caption's line
 * goes ("electrónico. Employee's e-mail"), an instruction after the naming words goes ("An entry is
 * required.", "(Will be released to the public)"), and an option keeps only its first sentence ("LLC. Enter
 * the tax classification" names the box "LLC").
 */
export function tidyWidgetCaption(raw: string, box: boolean): string {
  // Bullets and symbol-font glyphs (a box drawn as a private-use character) are no words.
  let t = raw.replace(/[•●○◦▪\uE000-\uF8FF]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!box) t = t.replace(/^(?:\(?\d{1,2}[a-z]?[.)]?|\([a-z]\)|[A-Z]\.)\s+(?=\S)/, '');
  const parts = sentences(t);
  while (!box && parts.length > 1 && /^\p{Ll}/u.test(parts[0])) parts.shift();
  t = (parts[0] ?? t).replace(/[.;]$/, '').trim();
  // "(TYPE OR PRINT NAME)" under a line, "% (Percentage of net pay)" after a box: the words inside.
  t = t.replace(/^[^\p{L}\p{N}(]+(?=\()/u, '').replace(/^\(([^()]+)\)$/, '$1');
  // A note in brackets after the caption's colon says how to fill it in, not what it is.
  t = t.replace(/:\s*\([^()]*\)?\s*$/, '');
  // A currency sign after the colon is the field's unit: "Wages: $".
  return t.replace(/:\s*[$€£]$/, '').replace(/[\s:*]+$/, '').replace(/^[\s:*,.;]+/, '').trim();
}

/**
 * Sections, so fields printed with the same caption can be told apart: a table's row ("Row 2", or the words
 * that start the row), the words leading the caption's row ("NAME" before "Last"), or the caption of the line
 * over them ("PRACTICE ADDRESS" over its "City"). A checkbox or radio button always gets the question its
 * group answers when one is printed ("Account Type" before "☐ Checking ☐ Savings"), and a text field named
 * by an option shares the option's question.
 */
export function sections(order: FormWidget[], named: Map<FormWidget, Named>, words: Word[], stopsFor: (w: FormWidget) => Rect[]): void {
  const count = new Map<string, number>();
  for (const w of order) if (w.caption) count.set(norm(w.caption), (count.get(norm(w.caption)) ?? 0) + 1);
  for (const w of order.filter(isBox)) {
    const n = named.get(w);
    const q = n && question(w, order, words, stopsFor);
    if (n && q && norm(q) !== norm(n.text)) w.section = q;
  }
  for (const w of order.filter((x) => !isBox(x))) {
    const n = named.get(w);
    if (!n) continue;
    if (n.option) {
      if (n.option.section) w.section = n.option.section;
      continue;
    }
    if (n.group && norm(n.group) !== norm(n.text)) {
      w.section = n.group;
      continue;
    }
    if ((count.get(norm(n.text)) ?? 0) < 2) continue;
    const mate = order.find((o) => o !== w && !isBox(o) && o.section && Math.abs(o.rect.y - w.rect.y) < 3 && o.rect.x < w.rect.x);
    const section = rowStart(w, order, named, words, stopsFor) ?? n.rowLead ?? sectionOver(w, order) ?? mate?.section ?? lineOver(w, order, named);
    if (section && norm(section) !== norm(n.text)) w.section = section;
  }
}

/** What a table row's first words say ("1", "Pet 2"), left of the row's first field; a bare number reads "Row 1". */
function rowStart(w: FormWidget, order: FormWidget[], named: Map<FormWidget, Named>, words: Word[], stopsFor: (w: FormWidget) => Rect[]): string | undefined {
  const [lo, hi] = band(w.rect);
  const first = order.filter((o) => !isBox(o) && Math.abs(band(o.rect)[0] - lo) < 4).sort((a, b) => a.rect.x - b.rect.x)[0] ?? w;
  const p = leftPhrase(words, lo, hi, first.rect.x, 60, stopsFor(first));
  if (!p || (named.get(first)?.from === 'left' && named.get(first)?.text === tidyWidgetCaption(p.text, false))) return undefined;
  const t = p.text.replace(/[:.]$/, '').trim();
  if (/^\d{1,3}$/.test(t)) return `Row ${t}`;
  return lettered(t) && p.words.length <= 6 ? tidyWidgetCaption(t, false) : undefined;
}

/** The section of the nearest field over this one in its column: a block's later rows belong where its first row does. */
function sectionOver(w: FormWidget, order: FormWidget[]): string | undefined {
  const r = w.rect;
  return order
    .filter((o) => o !== w && !isBox(o) && o.section && o.rect.y + o.rect.h <= r.y + 2 && r.y - o.rect.y < 60 && o.rect.x < r.x + r.w && o.rect.x + o.rect.w > r.x)
    .sort((a, b) => b.rect.y - a.rect.y)[0]?.section;
}

/** The caption of the nearest field over this one whose caption is its own, cut at its colon or bracket. */
function lineOver(w: FormWidget, order: FormWidget[], named: Map<FormWidget, Named>): string | undefined {
  const r = w.rect;
  const over = order
    .filter((o) => o !== w && !isBox(o) && o.caption && o.rect.y + o.rect.h <= r.y + 2 && r.y - o.rect.y < 60 && o.rect.x <= r.x + 8 && o.caption !== w.caption)
    .sort((a, b) => b.rect.y - a.rect.y || a.rect.x - b.rect.x)[0];
  const text = over && named.get(over)?.text;
  return text ? text.split(/[:(]/)[0].trim() || undefined : undefined;
}

/** The question a box's group answers: the words before the group's first box on its row, else the line over the row. */
function question(w: FormWidget, order: FormWidget[], words: Word[], stopsFor: (w: FormWidget) => Rect[]): string | undefined {
  const [lo, hi] = band(w.rect);
  const row = order.filter((o) => isBox(o) && Math.abs(band(o.rect)[0] - lo) < 3).sort((a, b) => a.rect.x - b.rect.x);
  const first = row[0] ?? w;
  const p = leftPhrase(words, lo, hi, first.rect.x, 120, stopsFor(first));
  if (p && lettered(p.text) && first.caption && !p.text.includes(first.caption)) return tidyWidgetCaption(p.text, false);
  const above = words.filter((x) => x.baseline < lo - 1 && lo - x.baseline < x.fontSize * 2.4 && x.x1 > first.rect.x - 40 && x.x0 < first.rect.x + 200);
  if (!above.length) return undefined;
  const y = Math.max(...above.map((x) => x.baseline));
  const line = lineThrough(words, above.filter((x) => Math.abs(x.baseline - y) < 1.5).sort((a, b) => a.x0 - b.x0)[0], -Infinity, Infinity, []);
  const text = tidyWidgetCaption(lineText(line), false);
  return lettered(text) && line.length <= 14 ? text : undefined;
}

/** Words printed in capitals or larger than the row's own words, alone on their line: a heading over a part of the form. */
export function headingOver(words: Word[], r: Rect): string {
  const near = words.filter((w) => Math.abs(w.baseline - (r.y + r.h)) < 30 && w.x1 > r.x - 100 && w.x0 < r.x + r.w + 100);
  const size = near.length ? Math.min(...near.map((w) => w.fontSize)) : 9;
  const above = words.filter((w) => w.baseline < r.y - 1 && r.y - w.baseline < 260).sort((a, b) => b.baseline - a.baseline);
  for (const w of above) {
    const line = above.filter((v) => Math.abs(v.baseline - w.baseline) < 1.5).sort((a, b) => a.x0 - b.x0);
    const text = lineText(line);
    // A line that starts in lower case or ends in a period is part of a paragraph, not a heading.
    if (text.length < 3 || text.length > 70 || !/\p{L}{3}/u.test(text) || /[:.]$/.test(text) || /^\p{Ll}/u.test(text)) continue;
    if (text === text.toUpperCase() || line[0].fontSize >= size + 1.5) return text;
  }
  return '';
}
