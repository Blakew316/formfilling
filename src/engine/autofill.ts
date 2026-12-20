/**
 * Chooses which detected blanks Auto-fill may complete without asking.
 *
 * The rule is "confident or nothing": a blank is filled only when its meaning is
 * clear and it does not sit in someone else's signature block. Everything else
 * stays a one-click suggestion in the UI. A signature on the counterparty's line
 * is a worse outcome than an empty blank.
 */
import { formatDateLike } from './dateHint';
import { formatDate, profileKeyFor, stateCode, valueFor, type Profile } from './profile';
import { fitCells } from './template';
import type { Field, FormWidget, SignatureBlock } from './types';

export type Owner = 'me' | 'other' | 'unknown';

function same(a: string | undefined, b: string): boolean {
  return !!a && !!b.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Says whose a blank is. One printed for someone else to fill in (field.otherParty) is theirs. Otherwise its
 * signature block decides: a block with a printed name, title or email, or one already signed, is someone
 * else's unless that name or email is the signer's own, and a block with nothing printed is the signer's
 * only when it is the single such block on its page.
 */
export function ownerOf(field: Field, blocks: SignatureBlock[], profile: Profile): Owner {
  if (field.otherParty) return 'other';
  if (!field.blockId) return 'me';
  const block = blocks.find((b) => b.id === field.blockId);
  if (!block) return 'me';
  const { name, email, title, signed } = block.facts;
  if (same(name, profile.fullName) || same(email, profile.email)) return 'me';
  if (name || email || title || signed) return 'other';
  const openBlocks = blocks.filter((b) => b.page === block.page && !b.facts.name && !b.facts.email && !b.facts.title && !b.facts.signed);
  return openBlocks.length === 1 ? 'me' : 'unknown';
}

/**
 * "This blank is the other party's", as Initial every page and the check before export decide it.
 * Owners are worked out once per signature block, so long documents stay quick.
 */
export function isOthersFor(blocks: SignatureBlock[], profile: Profile): (field: Field) => boolean {
  const owners = new Map<string, Owner>();
  return (field) => {
    if (field.otherParty) return true;
    if (!field.blockId) return false;
    let owner = owners.get(field.blockId);
    if (owner === undefined) owners.set(field.blockId, (owner = ownerOf(field, blocks, profile)));
    return owner === 'other';
  };
}

/**
 * The saved detail an answer typed in `field` is remembered as: the blank is the signer's own, a saved
 * detail answers it (not a landlord's phone or a previous address, confidence 'none') and nothing is saved
 * for it yet. Undefined when the answer teaches nothing.
 */
export function learnsFrom(field: Field, blocks: SignatureBlock[], profile: Profile): ReturnType<typeof profileKeyFor> {
  const key = profileKeyFor(field.kind);
  return key && field.confidence !== 'none' && !profile[key] && ownerOf(field, blocks, profile) === 'me' ? key : undefined;
}

export interface SpreadInput {
  fields: readonly Field[];
  blocks: SignatureBlock[];
  /** The saved details as they stood before the answer was typed. */
  profile: Profile;
  /** Blanks something is placed on already. */
  taken: ReadonlySet<string | undefined>;
}

/**
 * The other blanks an answer typed in `field` is written in as well: the blanks that repeat it on other
 * pages (a running header), and no others. Another blank of its kind asks its own question, whatever it is
 * captioned ("Mobile" after "Home Phone", "Phone" under "Emergency contact"): it stays empty, and is offered
 * the saved detail like any blank (blankValueFor). Never one something is placed on, or one written on in
 * the PDF itself.
 */
export function spreadTo(field: Field, { fields, blocks, profile, taken }: SpreadInput): Field[] {
  if (!field.repeatKey) return [];
  // Only the signer's own answers describe the signer: the other party's are never spread over the signer's blanks.
  const owner = ownerOf(field, blocks, profile);
  return fields.filter(
    (f) =>
      f.id !== field.id &&
      f.repeatKey === field.repeatKey &&
      f.kind === field.kind &&
      !taken.has(f.id) &&
      // Someone already wrote on it (a copy filled earlier): the typed value is not spread over that.
      !f.filled &&
      ownerOf(f, blocks, profile) === owner,
  );
}

export type FillAction =
  | { type: 'text'; field: Field; text: string }
  | { type: 'image'; field: Field; role: 'signature' | 'initials' };

export interface AutofillInput {
  fields: Field[];
  blocks: SignatureBlock[];
  profile: Profile;
  today: Date;
  /** Blanks that already hold something and must be left alone. */
  filled: Set<string>;
  hasSignature: boolean;
  hasInitials: boolean;
}

/** Lists the fills Auto-fill should make. Blanks the profile has no answer for are skipped, not filled with placeholders. */
export function planAutofill(input: AutofillInput): FillAction[] {
  const actions: FillAction[] = [];
  for (const field of input.fields) {
    // Blanks already written on in the PDF itself are never written over.
    if (field.confidence !== 'auto' || field.filled || input.filled.has(field.id)) continue;
    if (ownerOf(field, input.blocks, input.profile) !== 'me') continue;
    if (field.kind === 'signature') {
      if (input.hasSignature) actions.push({ type: 'image', field, role: 'signature' });
    } else if (field.kind === 'initials') {
      if (input.hasInitials) actions.push({ type: 'image', field, role: 'initials' });
    } else {
      const text = blankValueFor(field, input.profile, input.today);
      if (text) actions.push({ type: 'text', field, text });
    }
  }
  return actions;
}

/**
 * What Auto-fill writes on a blank, and what one-click filling and Step by step start from, so all three
 * agree: the saved detail in the form the blank asks for. Laying it out (src/ui/fill.ts) words it to fit,
 * a state as its code or a date as numbers where the blank is too short. '' when nothing saved answers it,
 * or when the blank is marked as one no saved detail answers (confidence 'none').
 */
export function blankValueFor(field: Field, profile: Profile, today: Date): string {
  // Someone else's detail, or one the profile cannot know (a birth date, an SSN): no guess, even today's date.
  if (field.confidence === 'none') return '';
  if (field.kind === 'date') return dateFor(field, profile, today);
  const text = valueFor(field.kind, profile, today);
  // An "ST" box asks for the two-letter code, whatever the saved state says.
  return field.kind === 'state' && field.shortState ? (stateCode(text) ?? text) : text;
}

/**
 * Today's date as the blank asks for it: in the pattern printed with it ("MM/DD/YY", "the ___ day of"),
 * as numbers for a "___/___/____" template, otherwise in the saved style. Written this way up front,
 * the value is measured against the blank as it will be written, not as a long date that does not fit.
 */
function dateFor(field: Field, profile: Profile, today: Date): string {
  if (field.dateHint) return formatDateLike(today, field.dateHint);
  if (field.slots?.length) return formatDate(today, 'us');
  return valueFor('date', profile, today);
}

/**
 * Values for the PDF's own text form fields, keyed by field name. Fields that already have a value
 * are kept. Comb fields (one character per cell) get a value that fits their cells: dates as digits.
 */
export function planFormFill(
  widgets: FormWidget[],
  current: Record<string, string>,
  profile: Profile,
  today: Date,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const w of widgets) {
    if (w.type !== 'text' || w.readOnly || w.kind === 'unknown') continue;
    if ((current[w.name] ?? w.value).trim()) continue;
    const value = formValueFor(w, profile, today);
    if (value) out[w.name] = value;
  }
  return out;
}

/** The value Auto-fill writes in one of the PDF's own text fields: the saved detail, in a form the field accepts. */
export function formValueFor(w: FormWidget, profile: Profile, today: Date): string {
  const text = valueFor(w.kind, profile, today);
  return text && (w.maxLength ? shortForm(w, text, today) : text);
}

/**
 * A value for a field that takes at most `maxLength` characters, or '' when it cannot be written
 * without changing what it says. A longer value is refused when the file is written, so the field
 * would come out empty. Dates, phones, ZIPs and states have a shorter form that says the same thing.
 * `date` is the date the text gives, when it is one; it is then written as numbers.
 */
export function shortForm(w: Pick<FormWidget, 'kind' | 'maxLength' | 'comb'>, text: string, date?: Date): string {
  const cells = w.maxLength;
  if (cells === undefined) return text;
  let value = text;
  if (w.kind === 'date' && date && (w.comb || value.length > cells)) value = formatDate(date, 'us');
  if (w.kind === 'state' && value.length > cells) value = stateCode(value) ?? value;
  // ZIP+4 in a five-digit field is the ZIP.
  if (w.kind === 'zip' && value.length > cells) value = value.replace(/\D/g, '').slice(0, cells >= 9 ? 9 : 5);
  if (value.length > cells) {
    // Without its separators (a date as MMDDYYYY or MMDDYY, a phone as digits), as long as nothing else is lost.
    const shaped = fitCells(value, cells);
    const plain = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
    const same =
      plain(shaped) === plain(value) ||
      // A phone written with its country code, which fitCells drops.
      (w.kind === 'phone' && plain(shaped) === plain(value).slice(1)) ||
      (w.kind === 'date' && /^\d{6}(\d{2})?$/.test(shaped));
    if (same) value = shaped;
  }
  return value.length <= cells ? value : '';
}
