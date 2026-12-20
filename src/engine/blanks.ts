/**
 * The check before a document leaves the app: which detected blanks are still empty.
 *
 * A blank counts when nothing is placed on it and nothing is written on it in the PDF itself, it is not a checkbox (those are optional by
 * nature), it is not a term both parties settle (the effective date), it does not belong to the other party (the same rule Initial every page uses, see
 * isOthersFor in src/engine/autofill.ts), the person has not skipped it and it is not under a
 * redaction or whiteout (removed on purpose). One pass over the items and one over the blanks, so a
 * long contract costs nothing noticeable.
 */
import type { PageSource } from './pages';
import type { Field, FieldKind, FormWidget, Item, Rect } from './types';

export interface OpenBlank {
  /** The detected blank's id. */
  id: string;
  page: number;
  rect: Rect;
  /** Short name for the list: the printed caption, or what kind of blank it is. */
  label: string;
}

export interface BlankInput {
  fields: readonly Field[];
  items: readonly Item[];
  /** Blanks the person chose to leave empty. */
  skipped?: readonly string[];
  /** True for a blank that belongs to the other party. */
  isOthers: (field: Field) => boolean;
}

const KIND_LABEL: Record<FieldKind, string> = {
  fullName: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  middleInitial: 'Middle initial',
  company: 'Company',
  title: 'Title',
  email: 'Email',
  phone: 'Phone',
  address: 'Address',
  street: 'Street',
  city: 'City',
  state: 'State',
  zip: 'ZIP',
  cityStateZip: 'City, state, ZIP',
  date: 'Date',
  signature: 'Signature',
  initials: 'Initials',
  check: 'Check',
  ssn: 'SSN',
  license: 'License number',
  money: 'Amount',
  number: 'Number',
  unknown: 'Blank',
};

/** The name a blank goes by in the list. Signatures and initials always say so; others use their caption. */
export function blankLabel(field: Pick<Field, 'kind' | 'label'>): string {
  if (field.kind === 'signature' || field.kind === 'initials') return KIND_LABEL[field.kind];
  return field.label.trim() || KIND_LABEL[field.kind];
}

/** Ids of the blanks something is placed on. A text box left empty does not fill its blank. */
export function filledIds(items: readonly Item[]): Set<string> {
  const out = new Set<string>();
  for (const it of items) if (it.fieldId && (it.type !== 'text' || it.text.trim())) out.add(it.fieldId);
  return out;
}

/** Redaction and whiteout boxes by page: a blank whose middle is under one was removed on purpose. */
export function coverBoxes(items: readonly Item[]): Map<number, Rect[]> {
  const out = new Map<number, Rect[]>();
  for (const it of items) {
    if (it.type !== 'box' || it.style === 'highlight') continue;
    const list = out.get(it.page) ?? [];
    list.push(it);
    out.set(it.page, list);
  }
  return out;
}

export function covered(f: Pick<Field, 'page' | 'rect'>, boxes: Map<number, Rect[]>): boolean {
  const cx = f.rect.x + f.rect.w / 2;
  const cy = f.rect.y + f.rect.h / 2;
  return !!boxes.get(f.page)?.some((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h);
}

/** The person's own blanks that are still empty, in reading order (page, then top to bottom, then left to right). */
export function openBlanks({ fields, items, skipped, isOthers }: BlankInput): OpenBlank[] {
  const filled = filledIds(items);
  const skip = new Set(skipped);
  const boxes = coverBoxes(items);
  const out: OpenBlank[] = [];
  for (const f of fields) {
    if (f.kind === 'check' || f.shared || f.filled || filled.has(f.id) || skip.has(f.id) || covered(f, boxes) || isOthers(f)) continue;
    out.push({ id: f.id, page: f.page, rect: f.rect, label: blankLabel(f) });
  }
  return out.sort((a, b) => a.page - b.page || a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

/**
 * The PDF's own text and choice fields, one per field name (a field's widgets share its value), and how many are still
 * empty, for the library tile (isSigned in src/state/library.ts): a signature alone on a form whose fields are all
 * empty is not called signed. Read-only fields and checkboxes are left out (an unticked box is an answer too).
 */
export function widgetCounts(widgets: readonly FormWidget[], formValues: Readonly<Record<string, string>>): { widgets: number; widgetsLeft: number } {
  const all = new Set<string>();
  const empty = new Set<string>();
  for (const w of widgets) {
    if (w.readOnly || (w.type !== 'text' && w.type !== 'select')) continue;
    all.add(w.name);
    if (!(formValues[w.name] ?? w.value).trim()) empty.add(w.name);
  }
  return { widgets: all.size, widgetsLeft: empty.size };
}

/**
 * Skipped blanks after a page edit. Blank ids carry their page number ("p3-…"), so a blank on a page
 * that only moved is renumbered; blanks on deleted or turned pages are found again, so their skips go.
 */
export function remapSkipped(skipped: readonly string[] | undefined, plan: readonly PageSource[]): string[] | undefined {
  if (!skipped?.length) return skipped ? [] : undefined;
  const target = new Map<number, number>();
  plan.forEach((p, index) => {
    if (p.from === 'doc' && p.turn === 0) target.set(p.index, index);
  });
  return skipped.flatMap((id) => {
    const m = /^p(\d+)-(.*)$/s.exec(id);
    const to = m ? target.get(Number(m[1])) : undefined;
    return m && to !== undefined ? [`p${to}-${m[2]}`] : [];
  });
}
