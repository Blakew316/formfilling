/**
 * Batch: one saved document as the template, one CSV row per new document. This file decides where
 * each column goes and what each document is called; src/ui/batchRun.ts turns a row into fill-ins and
 * src/ui/Batch.tsx is the screen.
 *
 * A column goes to a target:
 * - "all": every blank of one kind (every Company blank, the running header included) and the PDF's
 *   own text fields of that kind. Blanks the template already fills are left alone.
 * - "one": a single blank, with its copies on other pages, or one PDF text field. Always written.
 * - "part": a part of a combined blank ("City" of "City, State ZIP" or of a full "Address") the template
 *   has no blank of its own for. A row's parts are joined into the combined blanks, as Auto-fill joins
 *   the profile's (combinedValue); a part with blanks of its own feeds them too.
 * Columns are matched to targets by header: a header that names a blank's own caption ("SSN",
 * "Birth Date") goes to that blank; one that names a kind of detail ("Company", "Contact", "Zip",
 * a profile key such as "fullName") goes to every blank of that kind.
 */
import { classifyLabel, isTodayDate, kindLabel } from './classify';
import { EMPTY_PROFILE, valueFor } from './profile';
import type { Field, FieldKind, FormWidget } from './types';

export interface Target {
  key: string;
  type: 'all' | 'one';
  kind: FieldKind;
  /** Caption shown in the picker, e.g. "Company · all 19" or "Birth Date · p1". */
  text: string;
  /** The blank's own caption (for "one") or the kind's name (for "all"). */
  label: string;
  fields: Field[];
  widgets: FormWidget[];
}

export type PartKind = 'street' | 'city' | 'state' | 'zip';
const PART_KINDS: PartKind[] = ['street', 'city', 'state', 'zip'];
export const isPart = (kind: FieldKind): kind is PartKind => (PART_KINDS as FieldKind[]).includes(kind);

/** Blanks that hold several parts, and the parts each is joined from. */
export const COMBINED: { kind: FieldKind; parts: PartKind[] }[] = [
  { kind: 'cityStateZip', parts: ['city', 'state', 'zip'] },
  { kind: 'address', parts: ['street', 'city', 'state', 'zip'] },
];

/** A combined blank's text from a row's parts, as Auto-fill joins the profile's: "12 Main St, Charlotte, NC 28202". */
export function combinedValue(kind: FieldKind, parts: Partial<Record<PartKind, string>>): string {
  // A full address without its street is only a city.
  if (kind === 'address' && !parts.street) return '';
  return valueFor(kind, { ...EMPTY_PROFILE, ...parts }, new Date());
}

/** Kinds a column can never fill: ink and marks. */
const UNFILLABLE: ReadonlySet<FieldKind> = new Set<FieldKind>(['signature', 'initials', 'check']);

/** Words in reading order, lower case: camelCase and snake_case split, punctuation dropped. */
export function words(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}#]+/u)
    .filter(Boolean);
}

const norm = (text: string) => words(text).join(' ');

/** Header words that name a kind of detail but that the blank classifier does not read as one. */
const HEADER_WORDS: [RegExp, FieldKind][] = [
  [/^(address (line )?[2-9]|suite|unit|apt|apartment)$/, 'unknown'],
  [/^(address ?1|addr ?1|street address)$/, 'street'],
  [/^(first|fname|forename)$/, 'firstName'],
  [/^(last|lname)$/, 'lastName'],
  [/^(middle|middle name)$/, 'middleInitial'],
  [/^(contact|contact person|representative|rep|owner|principal|applicant|tenant|signer|authorized signer)$/, 'fullName'],
  [/^(organization|organisation|org|client|customer|account)( name)?$/, 'company'],
  [/^(role|job|designation|job title)$/, 'title'],
  [/^(mail|e mail)$/, 'email'],
  [/^(postcode|post code|zipcode)$/, 'zip'],
  [/^(province|region|st)$/, 'state'],
  [/^(town)$/, 'city'],
  [/^(csz|city state zip( code)?)$/, 'cityStateZip'],
  [/^(effective date|agreement date|contract date|start date|execution date|signed date|signature date)$/, 'date'],
];

/** Kinds no saved detail answers: a header naming one ("SSN", "Monthly Rent") names a blank's own caption. */
const OWN_ANSWER: ReadonlySet<FieldKind> = new Set<FieldKind>(['ssn', 'license', 'money', 'number']);

/** The kind of detail a column header names; 'unknown' when it names something else. */
export function headerKind(header: string): FieldKind {
  const text = norm(header);
  if (!text) return 'unknown';
  for (const [re, kind] of HEADER_WORDS) if (re.test(text)) return kind;
  const kind = classifyLabel(text);
  if (OWN_ANSWER.has(kind) || (kind === 'date' && !isTodayDate(text))) return 'unknown';
  return UNFILLABLE.has(kind) ? 'unknown' : kind;
}

/**
 * The kind a blank is grouped under: a blank no saved detail answers (a landlord's phone, a birth date) is
 * a place of its own, matched by its caption, not one of every blank of its kind.
 */
const kindOf = (f: Field): FieldKind => (f.confidence === 'none' && f.kind !== 'check' ? 'unknown' : f.kind);

function pageSpan(fields: Field[]): string {
  const pages = fields.map((f) => f.page + 1);
  const lo = Math.min(...pages);
  const hi = Math.max(...pages);
  return lo === hi ? `p${lo}` : `p${lo}–${hi}`;
}

const isTextWidget = (w: FormWidget) => w.type === 'text' && !w.readOnly;

/**
 * Every place a column can go, kind-wide targets first. A kind with a single blank (and no copies)
 * offers only its kind-wide target, which is that blank.
 */
export function batchTargets(fields: Field[], widgets: FormWidget[]): Target[] {
  // A blank printed for someone else to fill in (a "For Landlord's Use" block) is not the signer's to answer.
  const fillable = fields.filter((f) => !UNFILLABLE.has(f.kind) && !f.otherParty);
  // One blank and its copies on other pages (a running header) are a single place.
  const places: Field[][] = [];
  const byRepeat = new Map<string, Field[]>();
  for (const f of fillable) {
    const key = f.repeatKey ? `${f.repeatKey}|${kindOf(f)}` : undefined;
    const group = key ? byRepeat.get(key) : undefined;
    if (group) group.push(f);
    else {
      const fresh = [f];
      places.push(fresh);
      if (key) byRepeat.set(key, fresh);
    }
  }
  const named = new Map<string, FormWidget>();
  for (const w of widgets) if (isTextWidget(w) && !named.has(w.name)) named.set(w.name, w);
  const textWidgets = [...named.values()];

  const kinds: FieldKind[] = [];
  for (const k of [...places.map((p) => kindOf(p[0])), ...textWidgets.map((w) => w.kind)]) if (k !== 'unknown' && !kinds.includes(k)) kinds.push(k);

  const out: Target[] = [];
  for (const kind of kinds) {
    const own = places.filter((p) => kindOf(p[0]) === kind);
    const forms = textWidgets.filter((w) => w.kind === kind);
    // Counted by place: a running header on every page is one place.
    const count = own.length + forms.length;
    const label = kindLabel(kind);
    out.push({ key: `all:${kind}`, type: 'all', kind, label, text: count === 1 ? `${label} · ${own.length ? pageSpan(own[0]) : 'form'}` : `${label} · all ${count}`, fields: own.flat(), widgets: forms });
  }
  // A column for each part of a combined blank that has no blank of its own.
  for (const part of PART_KINDS) {
    if (kinds.includes(part)) continue;
    const into = COMBINED.filter((c) => kinds.includes(c.kind) && c.parts.includes(part)).map((c) => kindLabel(c.kind));
    if (!into.length) continue;
    const label = kindLabel(part);
    out.push({ key: `part:${part}`, type: 'all', kind: part, label, text: `${label} · into ${into.join(' + ')}`, fields: [], widgets: [] });
  }
  for (const place of places) {
    const f = place[0];
    const kind = kindOf(f);
    // The only place of its kind is already offered as the kind-wide target.
    if (kind !== 'unknown' && places.filter((p) => kindOf(p[0]) === kind).length + textWidgets.filter((w) => w.kind === kind).length === 1) continue;
    const label = f.label || kindLabel(kind) || 'Blank';
    out.push({ key: `one:${f.id}`, type: 'one', kind, label, text: `${label} · ${pageSpan(place)}`, fields: place, widgets: [] });
  }
  for (const w of textWidgets) {
    if (w.kind !== 'unknown' && places.filter((p) => kindOf(p[0]) === w.kind).length + textWidgets.filter((o) => o.kind === w.kind).length === 1) continue;
    const label = w.label || w.name;
    out.push({ key: `form:${w.name}`, type: 'one', kind: w.kind, label, text: `${label} · form`, fields: [], widgets: [w] });
  }
  // Two blanks with the same caption on the same page read apart by number.
  const seen = new Map<string, number>();
  for (const t of out) {
    const n = (seen.get(t.text) ?? 0) + 1;
    seen.set(t.text, n);
    if (n > 1) t.text = `${t.text} (${n})`;
  }
  return out;
}

/** True when a blank's caption says more than its kind ("Birth Date", "Landlord Name"), so a header can name it. */
function captioned(t: Target): boolean {
  return t.type === 'one' && !!t.label && norm(t.label) !== norm(kindLabel(t.kind));
}

const STOP = new Set(['of', 'the', 'and', 'or', 'a', 'an', 'no', 'number', '#']);

function overlap(a: string, b: string): number {
  const x = new Set(words(a).filter((w) => !STOP.has(w)));
  const y = new Set(words(b).filter((w) => !STOP.has(w)));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** How well a header names a target, 0 when it does not. */
export function matchScore(header: string, t: Target): number {
  const h = norm(header);
  if (!h) return 0;
  if (captioned(t) || t.key.startsWith('form:')) {
    const names = [t.label, ...t.widgets.map((w) => w.name)];
    if (names.some((n) => norm(n) === h)) return 100;
    const best = Math.max(...names.map((n) => overlap(header, n)));
    if (best >= 0.5) return 50 + 30 * best;
    return 0;
  }
  if (t.type === 'all' && headerKind(header) === t.kind) return 90;
  return 0;
}

const MIN_SCORE = 60;

/**
 * A target key (or null for Skip) per column. Best matches are taken first; each target takes one
 * column, and a column aimed at a kind leaves the single blanks of that kind to other columns only
 * when they name them by caption.
 */
export function autoMap(headers: string[], targets: Target[]): (string | null)[] {
  const pairs: { col: number; t: number; score: number }[] = [];
  headers.forEach((h, col) =>
    targets.forEach((t, i) => {
      const score = matchScore(h, t);
      if (score >= MIN_SCORE) pairs.push({ col, t: i, score });
    }),
  );
  pairs.sort((a, b) => b.score - a.score || a.col - b.col || a.t - b.t);
  const out: (string | null)[] = headers.map(() => null);
  const used = new Set<number>();
  for (const p of pairs) {
    if (out[p.col] !== null || used.has(p.t)) continue;
    out[p.col] = targets[p.t].key;
    used.add(p.t);
  }
  return out;
}

/** The column documents are named from: a company column, else a person's name, else any "name", else the first. */
export function nameColumn(headers: string[]): number {
  const kinds = headers.map(headerKind);
  for (const want of ['company', 'fullName'] as FieldKind[]) {
    const i = kinds.indexOf(want);
    if (i >= 0) return i;
  }
  const named = headers.findIndex((h) => words(h).includes('name'));
  return named >= 0 ? named : 0;
}

/**
 * "Reseller Agreement.pdf" and "Acme Corp" make "Reseller Agreement · Acme Corp.pdf"; an empty cell uses
 * the row number. Dots and spaces the cell ends with are dropped ("Acme, Inc." → "… · Acme, Inc.pdf").
 */
export function batchName(template: string, value: string, row: number): string {
  const ext = /\.pdf$/i.test(template) ? template.slice(-4) : '';
  const stem = (ext ? template.slice(0, -4) : template).trim();
  const part = value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    // A trailing dot would read "Inc..pdf", and Windows drops it from file names anyway.
    .replace(/[.\s]+$/, '');
  return `${stem} · ${part || `Row ${row + 1}`}${ext}`;
}

/** The name, or "<name> (2)" and so on when the library (or this batch) already has it. */
export function uniqueName(name: string, taken: Set<string>): string {
  let out = name;
  if (taken.has(out.toLowerCase())) {
    const ext = /\.pdf$/i.test(name) ? name.slice(-4) : '';
    const stem = ext ? name.slice(0, -4) : name;
    for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${stem} (${n})${ext}`;
  }
  taken.add(out.toLowerCase());
  return out;
}
