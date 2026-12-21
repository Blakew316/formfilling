/**
 * "Fill again": what a fresh copy of a saved document starts with.
 *
 * A copy either starts blank or keeps only the signer's own details: text in blanks
 * that ask for the signer's name, company, title, email, phone or address and that do
 * not sit in someone else's signature block, plus loose text that is exactly one of the
 * signer's saved details. Signatures, initials, dates, check marks and anything typed
 * for the other party are dropped, because they belong to the earlier agreement.
 */
import { formValueFor, ownerOf } from './autofill';
import { valueFor, type Profile } from './profile';
import type { Field, FieldKind, FormWidget, Item, SignatureBlock, TextItem } from './types';

export interface ReusableContent {
  items: Item[];
  formValues: Record<string, string>;
}

const DETAIL_KINDS: ReadonlySet<FieldKind> = new Set<FieldKind>([
  'fullName',
  'firstName',
  'lastName',
  'middleInitial',
  'company',
  'title',
  'email',
  'phone',
  'address',
  'street',
  'city',
  'state',
  'zip',
  'cityStateZip',
]);

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Every text the profile can produce for a detail blank, normalised for comparison. */
function profileTexts(profile: Profile): Set<string> {
  const out = new Set<string>();
  for (const kind of DETAIL_KINDS) {
    const v = valueFor(kind, profile, new Date(0));
    // Single letters (a middle initial) are too common to identify anything.
    if (v.trim().length > 1) out.add(norm(v));
  }
  return out;
}

export function carryOver(
  content: ReusableContent,
  fields: Field[],
  blocks: SignatureBlock[],
  widgets: FormWidget[],
  profile: Profile,
): ReusableContent {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const mine = profileTexts(profile);
  // A detail blank marked as no saved detail's (a landlord's phone) holds someone else's answer.
  const ownField = (f: Field | undefined) => !!f && DETAIL_KINDS.has(f.kind) && f.confidence !== 'none' && ownerOf(f, blocks, profile) === 'me';

  const kept: TextItem[] = [];
  const loose: TextItem[] = [];
  for (const it of content.items) {
    if (it.type !== 'text' || !it.text.trim()) continue;
    const field = it.fieldId ? byId.get(it.fieldId) : undefined;
    if (it.fieldId) {
      if (ownField(field)) kept.push(it);
      continue;
    }
    loose.push(it);
  }
  // Documents saved before phone answers became one item hold the area code of a "(   )" box as a
  // separate item with no field; it follows its number.
  const bracketOf = (f: Field | undefined) => (f?.marks?.startsWith('(') ? f.slots?.[0] : undefined);
  const phones = kept.filter((it) => bracketOf(byId.get(it.fieldId!)));
  for (const it of loose) {
    const areaCode = /^\d{3}$/.test(it.text.trim()) && phones.some((p) => {
      const box = bracketOf(byId.get(p.fieldId!))!;
      return p.page === it.page && it.x >= box.x - 4 && it.x <= box.x + box.w && Math.abs(it.y + it.fontSize - (p.y + p.fontSize)) < 4;
    });
    if (areaCode || mine.has(norm(it.text))) kept.push(it);
  }
  const order = new Map(content.items.map((it, i) => [it.id, i]));
  kept.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

  // The PDF's own form fields carry no ownership, so only values that are the signer's saved details are kept.
  const formValues: Record<string, string> = {};
  for (const w of widgets) {
    const value = content.formValues[w.name];
    if (w.type !== 'text' || !value?.trim() || !DETAIL_KINDS.has(w.kind)) continue;
    // A capped field holds the detail in its short form ("TX", "5125550147").
    if (mine.has(norm(value)) || norm(value) === norm(formValueFor(w, profile, new Date(0)))) formValues[w.name] = value;
  }
  return { items: kept, formValues };
}

/** Name for a new copy: "Agreement.pdf" becomes "Agreement (2).pdf", or the next number not already taken. */
export function copyName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const ext = /\.pdf$/i.test(name) ? name.slice(-4) : '';
  const stem = (ext ? name.slice(0, -4) : name).replace(/\s\(\d+\)$/, '');
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
