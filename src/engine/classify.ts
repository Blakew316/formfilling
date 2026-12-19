/**
 * Decides what a blank is asking for from the words around it.
 *
 * Pure text rules, no geometry. `classifyBlank` is used both for blanks on flat
 * pages and for form widgets (where the "label" is the field's tooltip or name).
 */
import type { Confidence, FieldKind } from './types';

export interface Classification {
  kind: FieldKind;
  confidence: Confidence;
  /** Short label for the UI. */
  label: string;
  /** True when the rule read running prose rather than a form-style label. */
  prose: boolean;
  /** The defined term when the blank is followed by one, e.g. RESELLER in `____ ("RESELLER")`. */
  partyTerm?: string;
  /** True when the label, or the section it sits in, is about someone other than the signer. */
  others?: boolean;
  /** How the sentence around the blank writes its part of the date: "Do" for "the ___ day of", "MMMM" for the month after it. */
  dateHint?: string;
  /** The agreement's effective date: a term the parties settle, not one of the signer's details. */
  shared?: boolean;
}

const DISPLAY: Record<FieldKind, string> = {
  fullName: 'Name',
  firstName: 'First name',
  lastName: 'Last name',
  middleInitial: 'M.I.',
  company: 'Company',
  title: 'Title',
  email: 'Email',
  phone: 'Phone',
  address: 'Address',
  street: 'Street',
  city: 'City',
  state: 'State',
  zip: 'ZIP',
  cityStateZip: 'City, State ZIP',
  date: 'Date',
  signature: 'Signature',
  initials: 'Initials',
  check: 'Check',
  unknown: '',
};

export function kindLabel(kind: FieldKind): string {
  return DISPLAY[kind];
}

/** A caption as a short label: "LANDLORD NAME:" becomes "Landlord Name". */
export function captionLabel(text: string): string {
  const t = text.replace(/[:*_]+\s*$/, '').replace(/^\d+\.\s*/, '').trim().toLowerCase();
  const short = t.length > 26 ? `${t.slice(0, 25).trimEnd()}…` : t;
  return short.replace(/(^|[\s/(&-])([a-z][a-z.']*)/g, (_, p: string, word: string) => {
    if (ABBREVIATIONS.has(word.replace(/\./g, ''))) return p + word.toUpperCase();
    if (p && SMALL_WORDS.has(word)) return p + word;
    return p + word[0].toUpperCase() + word.slice(1);
  });
}

/** Written in capitals in a caption: "SSN", "ZIP", "P.O. Box". */
const ABBREVIATIONS = new Set(['ssn', 'zip', 'id', 'dob', 'ein', 'fein', 'tin', 'itin', 'po', 'mi', 'usa', 'llc', 'vin', 'dl']);
/** Kept in lower case inside a caption: "Date of Birth", "Reason for Leaving". */
const SMALL_WORDS = new Set(['of', 'and', 'or', 'the', 'an', 'for', 'to', 'by', 'at', 'per', 'with', 'from']);

/** Labels about someone other than the signer: a landlord's name, an emergency contact's phone, a previous address, a witness. */
const OTHERS =
  /\b(landlords?|supervisors?|managers?|emergency|references?|co-?applicants?|co-?signers?|spouses?|guarantors?|previous|prior|former|relationship|occupants?|referred|banks?|beneficiar(?:y|ies)|father|mother|parents?|guardians?|relatives?|kin|witness(?:es)?|notary|employers?)\b/i;

/** Section headings whose rows describe someone or something other than the signer. */
export const OTHER_SECTION =
  /\b(previous|prior|emergency|references?|landlords?|employment|income|vehicles?|occupants?|pets?|background|co-?applicants?|guarantors?)\b/i;

/**
 * A form-style answer that sits in a section about someone else (previous residence, emergency
 * contact, employment) is not the signer's: it keeps its label but is never filled on its own.
 * A bare date there is only suggested. Signature lines are left as they are.
 */
export function inSection(c: Classification, section: string): Classification {
  if (c.prose || c.kind === 'unknown' || c.kind === 'signature' || c.kind === 'initials' || !OTHER_SECTION.test(section)) return c;
  if (c.kind === 'date') return { ...c, confidence: c.confidence === 'auto' ? 'suggest' : c.confidence, others: true };
  return { ...c, kind: 'unknown', confidence: 'none', others: true };
}

const COMPANY_WORDS =
  'company|business|legal|entity|reseller|merchant|organi[sz]ation|firm|corporate|corporation|dba|vendor|distributor|partner|employer|contractor|supplier|licensee|isv|iso|sub-iso|agent|referrer|affiliate';

/** Matches a short form-style label such as "Print Name" or "Reseller Name", whoever it belongs to. */
export function classifyLabel(raw: string): FieldKind {
  const label = raw
    .toLowerCase()
    .replace(/[_:*.\s]+$/g, '')
    // A printed format note says how to write the answer, not what it is: "Date (MM/DD/YYYY)", "Name (please print)".
    .replace(/\s*\((?:[^)]*\b(?:mm|dd|yy|yyyy)\b[^)]*|please print|print|printed)\)$/, '')
    .replace(/[_:*.\s]+$/g, '')
    .replace(/^[\s(*]+/, '')
    .trim();
  if (!label || label.length > 40) return 'unknown';
  // Before initials: "Middle Initial" wants one letter, not the signer's initials. Scans often read the I of "M.I." as l, 1 or |.
  if (/^(m\.?\s?[il1|]\.?|middle initial)$/.test(label)) return 'middleInitial';
  if (/\binitial/.test(label)) return 'initials';
  // Only a bare date line means "today"; birth, start and move-in dates are the person's to type.
  // Before signatures: "Date Signed" and "Signature Date" ask for the date the signature is made.
  if (/^(date|dated|date signed|signature date|signing date|date of signing|date of signature|date executed|execution date|today[’']?s date)$/.test(label)) {
    return 'date';
  }
  // Where it was signed is a place, not a signature.
  if (/\bsigned (at|in)$/.test(label)) return 'unknown';
  if (/\b(signature|sign here|signed|signatory)\b/.test(label) || /^(x|by)$/.test(label)) return 'signature';
  if (/e-?mail/.test(label)) return 'email';
  if (/\b(phone|telephone|tel|mobile|cell)\b/.test(label)) return 'phone';
  if (/\bfax\b/.test(label)) return 'unknown';
  // One line for the whole address: "Address, City, State, Zip".
  if (/\b(address|street)\b.*\bcity\b/.test(label)) return 'address';
  if (/\bcity\b.*\b(state|st)\b/.test(label)) return 'cityStateZip';
  if (/\bcity\b/.test(label)) return 'city';
  if (/\b(zip|postal)\b/.test(label)) return 'zip';
  // "ST" alone is the two-letter state box of an address row.
  if (/^state\b|\bstate$|^st$/.test(label)) return 'state';
  if (/\bstreet\b|address line 1/.test(label)) return 'street';
  if (/\baddress\b/.test(label)) return 'address';
  if (/\b(first name|given name)\b/.test(label)) return 'firstName';
  if (/\b(last name|surname|family name)\b/.test(label)) return 'lastName';
  if (/\b(print(ed)? name|name printed|full name|your name|signer|attn|attention)\b/.test(label)) return 'fullName';
  if (new RegExp(`\\b(${COMPANY_WORDS})\\b`).test(label)) return 'company';
  if (/\bname$/.test(label)) return 'fullName';
  if (/\b(title|position)$/.test(label) || label === 'its') return 'title';
  return 'unknown';
}

const DEFINED_TERM = /^\s*\(\s*(?:the\s+)?[“"'‘]\s*([A-Za-z][A-Za-z .&-]{1,40}?)\s*[”"'’]/;

/**
 * Classifies a blank from the text just before it (`before`) and just after it (`after`).
 * Effective-date blanks are only ever suggested, because that date is a negotiated term
 * rather than something the signer's saved details can answer.
 */
export function classifyBlank(before: string, after: string): Classification {
  const pre = before.replace(/\s+/g, ' ').trimEnd();
  const lower = pre.toLowerCase();
  const make = (kind: FieldKind, confidence: Confidence, prose: boolean, partyTerm?: string): Classification => ({
    kind,
    confidence: kind === 'unknown' ? 'none' : confidence,
    label: DISPLAY[kind],
    prose,
    partyTerm,
  });

  // "this ____ day of ________, 20____": the day as an ordinal, the month by name, the year after a printed "20".
  if (/^\s*(?:st|nd|rd|th)?\s*day\s+of\b/i.test(after)) return { ...make('date', 'suggest', true), label: 'Day', dateHint: 'Do' };
  if (/\bday\s+of$/.test(lower)) return { ...make('date', 'suggest', true), label: 'Month', dateHint: 'MMMM' };
  if (/^[\s,]*20$/.test(pre) && !/^\s*\d/.test(after)) return { ...make('date', 'suggest', true), label: 'Year', dateHint: 'YY' };

  const term = DEFINED_TERM.exec(after)?.[1];
  if (term) {
    if (/date/i.test(term)) return { ...make('date', 'suggest', true), ...(/effective/i.test(term) ? { shared: true } : {}) };
    if (!/^[“"'‘_]/.test(after.trim().slice(1))) return make('company', 'auto', true, term.toUpperCase());
  }
  // The full legal name, directly followed by a quoted short-name blank.
  if (/^\s*\(\s*[“"'‘]\s*$/.test(after)) return make('company', 'auto', true);
  // A short name in quotes right after the party's full name: ____ ("____" or "RESELLER").
  if (/\(\s*[“"'‘]$/.test(pre) && /^\s*[”"'’]\s*or\b/i.test(after)) {
    const role = /or\s*[“"'‘]\s*([A-Za-z ]{2,30}?)\s*[”"'’]/i.exec(after)?.[1];
    return make('company', 'auto', true, role?.toUpperCase());
  }
  if (/\b(located at|address (of|is)|offices? at|place of business at|residing at)$/.test(lower)) {
    return make('address', 'auto', true);
  }
  if (/\b(executed|represented|signed) by$/.test(lower)) return make('fullName', 'auto', true);
  if (/[,\s]its$/.test(lower) && pre.length > 5) return make('title', 'auto', true);
  const dated = /\b(effective as of|effective on|made on|made as of|dated as of|dated|entered into on|entered into as of|as of)$/.exec(lower);
  if (dated) {
    // "Dated" or "as of" alone may name the date of another document; this agreement's own start date is shared.
    const shared = /effective|made|entered/.test(dated[1]) || /effective date/i.test(after);
    return { ...make('date', 'suggest', true), ...(shared ? { shared: true } : {}) };
  }
  if (/\bbetween$/.test(lower)) return make('company', 'auto', true);

  // Form-style label: the last few words before the blank, usually ending in a colon. A caption that
  // lists the parts of one address line ("City, State, ZIP") is kept whole rather than cut at its commas.
  const clause = pre.split(/(?<=[.;)])\s+/).pop() ?? pre;
  const whole = classifyLabel(clause);
  const listed = (whole === 'cityStateZip' || whole === 'address') && /\bcity\b/i.test(clause);
  const tail = listed ? clause : (pre.split(/(?<=[.;,)])\s+/).pop() ?? pre);
  const kind = classifyLabel(tail);
  if (kind !== 'unknown' && OTHERS.test(tail)) {
    // Someone else's details: a signature or date there is the signer's only if they say so; anything else is typed by hand.
    const own = kind === 'signature' || kind === 'initials' || kind === 'date';
    return { ...make(own ? kind : 'unknown', own ? 'suggest' : 'none', false), label: captionLabel(tail), others: true };
  }
  if (kind !== 'unknown') return make(kind, 'auto', false);

  if (/\band$/.test(lower) && /^\s*(are|is|entered|have|has|hereby|agree)\b/i.test(after)) {
    return make('company', 'suggest', true);
  }
  return make('unknown', 'none', false);
}
