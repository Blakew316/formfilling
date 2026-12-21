/**
 * What a blank named by its printed caption asks for, and whether Auto-fill may answer it.
 *
 * Grid forms (grid.ts) and drawn-line forms (ruleBlanks.ts) are applications: most blanks there ask about
 * someone or something other than the signer (a landlord, an employer, the property, a vehicle), so a
 * blank is the signer's own only when its caption names one of the signer's details and nothing around it
 * (its caption, the row's lead, the heading it sits under) names someone else. Every blank still gets the
 * kind its words give, so the right keyboard and format come up; only the confidence says who it is for.
 */
import { captionLabel, classifyLabel, isTodayDate, kindLabel, OTHER_SECTION, thingNamed } from './classify';
import type { Confidence, FieldKind } from './types';

/** Captions about someone other than the signer, or about things the profile cannot know. */
export const NOT_SIGNER =
  /work|landlord|supervisor|manager|emergency|reference|co-?applicant|spouse|guarantor|previous|prior|former|\bold\b|foreign|maiden|relationship|occupant|agent|referred|apartment|unit|rent\b|salary|income|employer|company|make|model|year|license|vehicle|pet|occupation|reason|birth|ssn|social|driver/i;

/** Kinds the signer's saved details answer on a grid or drawn-line form. */
export const OWN_KINDS: FieldKind[] = ['fullName', 'firstName', 'lastName', 'middleInitial', 'email', 'phone', 'street', 'city', 'state', 'zip', 'cityStateZip', 'address'];

/** A place that is not where the signer lives: the property applied for, the premises leased. */
const PLACE = /\b(property|premises|leased|rental|site)\b/i;
const ADDRESS_KINDS: FieldKind[] = ['address', 'street', 'city', 'state', 'zip', 'cityStateZip'];

/** The start of a stay given by dates: "Employed from", "Dates of residence from". */
const SPAN_FROM = /\b(?:employed|worked|resided|lived|attended|occupied|dates?|period)\b.*\bfrom$/i;

/** A party named alone under a line ("Tenant", "Landlord"): that party signs there. */
const ROLE = /^(the )?(applicant|co-?applicant|tenant|landlord|owner|lessee|lessor|buyer|seller|purchaser|guarantor|witness|broker|agent|spouse|borrower)s?$/i;

export interface Named {
  kind: FieldKind;
  confidence: Confidence;
  label: string;
  others?: boolean;
}

export interface NameInput {
  /** The words that name the blank (a hint's words when a hint names it). */
  caption: string;
  /** The row's lead or the caption a hint sits beside ("Real estate agent", "Citizenship"). */
  lead?: string;
  /** The heading the blank sits under. */
  section?: string;
  /** "$" printed before the answer. */
  prefix?: string;
  /** A unit printed after the line ("months"): the blank takes a number. */
  unit?: boolean;
  /** The caption is a bracketed hint after or under the line, which says what to write but not whose it is. */
  hint?: boolean;
  /** The caption is printed under a line that stands alone, as a signature line's is. */
  under?: boolean;
}

/** Kind, confidence and short label for a captioned blank. */
export function nameKind({ caption, lead = '', section = '', prefix, unit, hint, under }: NameInput): Named {
  // A hint's own bracket goes ("(city, state, zip)"); a bracket after the words stays for classifyLabel to
  // weigh ("Applicant’s name (first, middle, last)").
  const words = caption.replace(/^\(([^()]*)\)?$/, '$1').replace(/^([^()]*)\)$/, '$1');
  let kind = classifyLabel(`${words}:`);
  // A thing's name ("Bank Name", "Name" under the pets) is plain text that no saved detail answers.
  if (thingNamed(kind, words, section) !== kind) return { kind: 'unknown', confidence: 'none', label: captionLabel(words), others: true };
  if (kind === 'unknown' && /\bfax\b/i.test(words)) kind = 'phone';
  if (kind === 'unknown' && prefix === '$') kind = 'money';
  if (unit && (kind === 'unknown' || kind === 'company')) kind = 'number';
  // What the words around it give: a place ("…property located at ____"), the dates of a stay ("Employed
  // from ____ to ____"), or the part it sits under ("Phone: Day: ____ Nt: ____"). Typed by hand.
  let around: FieldKind = 'unknown';
  if (kind === 'unknown' && /\b(?:located|situated|property|premises)\s+at$/i.test(words)) around = 'address';
  if (kind === 'unknown' && (SPAN_FROM.test(words) || (/^(?:to|through|thru|until)$/i.test(words.trim()) && SPAN_FROM.test(lead)))) around = 'date';
  if (kind === 'unknown' && around === 'unknown' && lead && ['phone', 'email'].includes(classifyLabel(`${lead}:`))) around = classifyLabel(`${lead}:`);
  // "I, ________ (Applicant)": the name of the party the bracket names; alone under a line, that party's signature.
  if (ROLE.test(words.trim())) kind = under ? 'signature' : 'fullName';
  const context = `${lead} ${section}`;
  const others = NOT_SIGNER.test(words) || NOT_SIGNER.test(lead) || OTHER_SECTION.test(section) || /\b(landlord|employer|supervisor|emergency|co-?applicant|agent|broker|representative)/i.test(context);
  const label = captionLabel(words);
  if (around !== 'unknown') return { kind: around, confidence: 'none', label, ...(others || around === 'address' ? { others: true } : {}) };
  if (kind === 'signature' || kind === 'initials') {
    // A bracketed hint alone ("(name/initials)") says what to write there, not that the signer writes it,
    // unless it names the signer ("(Signed/Applicant)").
    const signer = /applicant|tenant|lessee|buyer|borrower/i.test(words);
    const own = !others && (!hint || !!lead || signer) && (!ROLE.test(words.trim()) || signer);
    return { kind, confidence: own ? 'auto' : 'suggest', label: own ? kindLabel(kind) : label, ...(others ? { others } : {}) };
  }
  if (kind === 'date') {
    const today = isTodayDate(words) && !hint && !others;
    return { kind, confidence: today ? 'auto' : 'none', label: today ? 'Date' : label, ...(others ? { others } : {}) };
  }
  const place = ADDRESS_KINDS.includes(kind) && PLACE.test(`${words} ${lead}`);
  const own = OWN_KINDS.includes(kind) && !others && !place && (!hint || !!lead || ROLE.test(words.trim()));
  if (own) return { kind, confidence: 'auto', label: kindLabel(kind) };
  return { kind, confidence: 'none', label, ...(others || place ? { others: true } : {}) };
}
