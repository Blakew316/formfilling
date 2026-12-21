/**
 * What a fillable PDF's text field asks for, settled from its printed caption and its own name together.
 *
 * The reader of the PDF gives each field a first kind from its tooltip or name. Those are often generated
 * ("Text12", "f1_01[0]") or describe a group ("Patient's Address (multiple fields)"), and then the printed caption
 * is the better witness. When the name is a real description it is kept, because it is often more exact than
 * the caption ("Trial date 1" under a column printed "Date", "city" under a row printed "Address"). Either way,
 * printed words that say the detail is someone else's take the field out of auto-fill.
 */
import { aboutOthers, classifyBlank, inSection, type Classification } from './classify';
import type { Word } from './pageWords';
import { headingOver, type Named } from './widgetSections';
import type { FieldKind, FormWidget } from './types';

/** Words naming only a part of a row's detail ("Last" under "NAME:"), read with the row's lead to find the kind. */
const PART = /^(?:first|last|middle|m\.?\s?i\.?|initial|street|city|state|zip(?: code)?|apt\.?|number|no\.?)$/i;

/** Words a generated field name is made of ("Text12", "FillText3", "f1_01", "text_2umzd"): they name nothing. */
const GENERIC = /^(?:text|fill|field|form|box|txt|fld|input|entry|undefined|untitled|topmost|subform|page|row|col|cell|check|line|data|value)$/i;

/** A name that asks for one part of a detail ("Employee name First", "Phone ext"): more exact than its caption. */
const PART_WORD = /\b(?:first|middle|last|given|family|maiden|initial|line|apt|unit|suite|area|ext|extension|prefix|suffix|time|start|end|begin)\b/i;

/** Kinds a field named only "Address" can be narrowed to by its printed caption (CITY, STATE, ZIP CODE beside each part). */
const NARROWS = new Set<FieldKind>(['street', 'city', 'state', 'zip', 'cityStateZip', 'phone']);

/** Words too common to show that a name and a caption speak of the same thing. */
const COMMON = new Set(['the', 'and', 'for', 'your', 'enter', 'this', 'that', 'with', 'from', 'here', 'please', 'type', 'print', 'number']);

/** The field's tooltip or the last part of its name, read as the PDF reader read it, without a copy index ("Date [2]", "Name 3"). */
export function nameHint(w: FormWidget): string {
  const raw = w.label || w.name.split('.').pop()!.replace(/\[\d+\]/g, '');
  return raw.replace(/[_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s*\[\d+\]/g, '').replace(/\s+\d+$/, '').trim();
}

/** True when a field's name has a real word in it, not only a generated name. */
export function describes(hint: string): boolean {
  return hint.split(/[^\p{L}\p{N}]+/u).some((t) => /^\p{L}{2,}$/u.test(t) && !GENERIC.test(t));
}

/** The printed names of the parts of a date, which many forms print under a date's parts whatever the layout. */
const DATE_WORDS = new Set(['month', 'day', 'year', 'yyyy', 'ccyy']);

/**
 * The content words of a caption or name, for telling whether the two speak of the same thing: without a
 * possessive or plural ending ("Patient's" and "Patients" are one word) and, with `noDates`, without the parts of a date.
 */
function contentWords(text: string, noDates = false): Set<string> {
  const words = (text.toLowerCase().match(/\p{L}+(?:['’]\p{L}+)?/gu) ?? []).map((t) => t.replace(/['’]s$/, '').replace(/(?<=\p{L}{3})s$/u, ''));
  return new Set(words.filter((t) => t.length >= 3 && !COMMON.has(t) && !(noDates && DATE_WORDS.has(t))));
}

/** True when the name and the caption share a content word ("Enter State as a two-letter abbreviation" and "State"). */
export function sameSubject(hint: string, caption: string, noDates = false): boolean {
  const a = contentWords(hint, noDates);
  return [...contentWords(caption, noDates)].some((t) => a.has(t));
}

/**
 * True when the field is one cell of a table column: the same caption as a field of the same width stacked
 * right over or under it. Each row of a table is a different entry (an occupant, a reference, a trial date), so
 * no single saved detail answers all of them.
 */
function inColumn(w: FormWidget, n: Named, order: FormWidget[], named: Map<FormWidget, Named>): boolean {
  const r = w.rect;
  // Fields named apart ("TaxpayerName" over "TaxpayerAddress") are the lines of one block, not a table's rows.
  const row = (o: FormWidget) => (describes(nameHint(o)) ? nameHint(o).toLowerCase().replace(/\brow\b|\d+/g, '').trim() : '');
  return order.some((o) => {
    if (o === w || o.type !== 'text' || named.get(o)?.text !== n.text || Math.abs(o.rect.x - r.x) > 4 || Math.abs(o.rect.w - r.w) > 4 || row(o) !== row(w)) return false;
    const [top, bottom] = o.rect.y < r.y ? [o.rect, r] : [r, o.rect];
    const gap = bottom.y - (top.y + top.h);
    return gap >= -1 && gap <= Math.max(6, top.h);
  });
}

/** The kind a caption gives on its own: kept only when it is the signer's detail, sure and not someone else's. */
const ownKind = (c: Classification): FieldKind => (c.kind !== 'unknown' && c.confidence === 'auto' && !c.others ? c.kind : 'unknown');

/**
 * Settles each captioned text field's kind. A generated name gives way to the caption. A descriptive name keeps
 * its own kind, except that a plain "Address" is narrowed by a caption naming one of its parts, and a name that
 * names no kind takes the caption's when both speak of the same thing and the name asks for no part of it. A
 * caption, section heading or name about someone else ("Requester's name and address", "Employer Address")
 * leaves the field for the person to type.
 */
export function refineKinds(order: FormWidget[], named: Map<FormWidget, Named>, words: Word[]): void {
  for (const w of order) {
    const n = named.get(w);
    if (w.type !== 'text' || !n || n.option) continue;
    let c = classifyBlank(`${n.text}:`, '');
    if (c.kind === 'unknown' && n.rowLead && PART.test(n.text)) c = classifyBlank(`${n.text} ${n.rowLead}:`, '');
    c = inSection(c, headingOver(words, w.rect));
    const hint = nameHint(w);
    const told = describes(hint) ? classifyBlank(hint, '') : undefined;
    if (c.others || aboutOthers(hint) || inColumn(w, n, order, named)) w.kind = 'unknown';
    else if (!told) w.kind = c.kind === 'unknown' ? w.kind : ownKind(c);
    else if (told.kind !== 'unknown') {
      const own = ownKind(told);
      w.kind = own === 'address' && NARROWS.has(ownKind(c)) ? ownKind(c) : own;
    } else if (c.kind !== 'unknown' && sameSubject(hint, n.text) && !PART_WORD.test(hint)) w.kind = ownKind(c);
  }
}
