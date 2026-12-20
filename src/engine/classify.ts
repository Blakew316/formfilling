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
  ssn: 'SSN',
  license: 'License No.',
  money: 'Amount',
  number: 'Number',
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

/** Short words that stay in lower case when capitals are calmed: "HAVE YOU EVER" reads "Have you ever". */
const PLAIN_SHORT = new Set(['a', 'an', 'as', 'at', 'be', 'by', 'do', 'if', 'in', 'is', 'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'we']);

/**
 * A caption printed all in capitals, in sentence case for a title, so a step does not shout: "HAVE YOU
 * EVER" reads "Have you ever" and "RESELLER" reads "Reseller", while "SSN" and "TX DL" stay as printed.
 */
export function calmCaps(text: string): string {
  const words = text.match(/\p{L}+/gu) ?? [];
  if (/\p{Ll}/u.test(text) || !words.some((w) => w.length >= 4 && !ABBREVIATIONS.has(w.toLowerCase()))) return text;
  // A word with an apostrophe ("DRIVER'S") is one word, calmed whole.
  const calm = text.replace(/\p{L}+(?:['’]\p{L}+)*/gu, (w) => {
    const lower = w.toLowerCase();
    return ABBREVIATIONS.has(lower) || (w.length <= 2 && !PLAIN_SHORT.has(lower)) ? w : lower;
  });
  return calm.replace(/\p{L}/u, (c) => c.toUpperCase());
}

/** Written in capitals in a caption: "SSN", "ZIP", "P.O. Box". */
const ABBREVIATIONS = new Set(['ssn', 'zip', 'id', 'dob', 'ein', 'fein', 'tin', 'itin', 'po', 'mi', 'usa', 'llc', 'vin', 'dl']);
/** Kept in lower case inside a caption: "Date of Birth", "Reason for Leaving". */
const SMALL_WORDS = new Set(['of', 'and', 'or', 'the', 'an', 'for', 'to', 'by', 'at', 'per', 'with', 'from']);

/**
 * Labels about someone other than the signer: a landlord's name, an emergency contact's phone, a previous address, a
 * witness, the requester of a tax form, a doctor, a school or the host a visitor comes to see.
 */
const OTHERS =
  /\b(landlords?|supervisors?|managers?|emergency|references?|co-?applicants?|co-?signers?|spouses?|guarantors?|previous|prior|former|relationship|occupants?|referred|referring|banks?|beneficiar(?:y|ies)|father|mother|parents?|guardians?|relatives?|kin|witness(?:es)?|notary|employers?|decedents?|deceased|requesters?|designees?|representatives?|executors?|care of|c\/o|preparers?|carriers?|insurers?|payers?|providers?|physicians?|doctors?|practitioners?|hospitals?|clinics?|facilit(?:y|ies)|schools?|colleges?|universit(?:y|ies)|hosts?)\b/i;

/** True when a caption or a field's name is about someone other than the signer ("Requester's name", "Employer Address"). */
export function aboutOthers(text: string): boolean {
  return OTHERS.test(text);
}

/** Section headings whose rows describe someone or something other than the signer. */
export const OTHER_SECTION =
  /\b(previous|prior|emergency|references?|landlords?|employment|income|vehicles?|occupants?|pets?|background|co-?applicants?|guarantors?)\b/i;

/** A thing's name, not a person's: "Bank Name", "Pet's Name", "Pet 2 Name" (but "Property Owner Name" is a person's). */
const THING_NAME =
  /\b(?:banks?|credit unions?|lenders?|insurers?|insurance|pets?|animals?|dogs?|cats?|vehicles?|schools?|colleges?|universit(?:y|ies)|apartments?|propert(?:y|ies)|communit(?:y|ies))(?:['’]s)?(?:\s+#?\d+)?\s+name$/;
/** A name that is a thing's by the word before it: "Branch Name", "Project Name", "Program Name". */
const THING_BEFORE =
  /\b(?:branch|court|project|program|plan|product|trade|fund|account|course|county|street|store|event|file|brand|model|drug|medication|test|service|benefit|fb|group|team|department|agency|site|location|plant|vessel|district|town|city|country|policy|unit|building|complex|form|document)\s+name$/;
/** Parts of a form where a bare "Name" is a thing's: the pets, the vehicles, the bank. */
const THING_SECTION = /\b(banks?|banking|pets?|animals?|vehicles?)\b/i;
/** Kinds that hold a person's name. */
const NAME_KINDS = new Set<FieldKind>(['fullName', 'firstName', 'lastName', 'middleInitial']);

/**
 * A person's-name kind on a blank that names a thing (the bank's, the pet's) is no one's name: it is plain
 * text, so no saved name is offered for it. The caption says whose it is; a bare "Name" goes by the part of
 * the form it sits in.
 */
export function thingNamed(kind: FieldKind, caption: string, section = ''): FieldKind {
  if (!NAME_KINDS.has(kind)) return kind;
  const label = labelText(caption);
  const bare = /^(?:(?:first|last|full|middle)\s+)?name$/.test(label);
  return THING_NAME.test(label) || (bare && THING_SECTION.test(section)) ? 'unknown' : kind;
}

/**
 * A form-style answer that sits in a section about someone else (previous residence, emergency
 * contact, employment) is not the signer's: it keeps its label but is never filled on its own.
 * A bare date there is only suggested. Signature lines are left as they are.
 */
export function inSection(c: Classification, section: string, caption = c.label): Classification {
  if (c.prose || c.kind === 'unknown' || c.kind === 'signature' || c.kind === 'initials' || !OTHER_SECTION.test(section)) return c;
  if (c.kind === 'date') return { ...c, confidence: c.confidence === 'auto' ? 'suggest' : c.confidence, others: true };
  // The kind stays, so the right keyboard comes up, unless it is a thing's name ("Name" under the pets);
  // 'none' keeps the signer's details out of it.
  return { ...c, kind: thingNamed(c.kind, caption, section), confidence: 'none', others: true };
}

/** Labels of a date line that means the day it is filled in: the date beside a signature. */
const TODAY = /^(date|dated|date signed|signature date|signing date|date of signing|date of signature|date executed|execution date|today[’']?s date)$/;

/** Kinds the signer's saved details can answer. Others (an SSN, a rent, a birth date) are typed each time. */
const PROFILE_KINDS = new Set<FieldKind>(['fullName', 'firstName', 'lastName', 'middleInitial', 'company', 'title', 'email', 'phone', 'address', 'street', 'city', 'state', 'zip', 'cityStateZip']);

/**
 * True when a date label asks for the day the form is filled in ("Date", "Date Signed"), not a date the
 * person types (a birth, start or move-in date): only those are filled with today.
 */
export function isTodayDate(raw: string): boolean {
  return TODAY.test(labelText(raw));
}

/** A caption as the classifier reads it: lower case, without its colon, and without a printed format note. */
function labelText(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[_:*.\s]+$/g, '')
      // A printed format note says how to write the answer, not what it is: "Date (MM/DD/YYYY)", "Name (please print)".
      .replace(/\s*\((?:[^)]*\b(?:mm|dd|yy|yyyy)\b[^)]*|please print|print|printed)\)$/, '')
      .replace(/[_:*.\s]+$/g, '')
      .replace(/^[\s(*]+/, '')
      .trim()
  );
}

const COMPANY_WORDS =
  'company|business|legal|entity|reseller|merchant|organi[sz]ation|firm|corporate|corporation|dba|vendor|distributor|partner|employer|contractor|supplier|licensee|isv|iso|sub-iso|agent|referrer|affiliate';

/** Matches a short form-style label such as "Print Name" or "Reseller Name", whoever it belongs to. */
export function classifyLabel(raw: string): FieldKind {
  const whole = labelText(raw);
  const kind = kindOfLabel(whole);
  // A bracket after the words lists the parts or says whose it is: "Applicant’s name (first, middle, last)",
  // "Former last name (maiden or married)". It is read without them only when the whole says nothing.
  // A bare "By" or "X" signs, but not when the bracket asks for something else: "By (Name and Title)".
  const bare = whole.replace(/\s*\([^()]*\)$/, '');
  return kind === 'unknown' && bare && bare !== whole && !/^(x|by)$/.test(bare) ? kindOfLabel(bare) : kind;
}

/** The kind a lower-case label asks for, or 'unknown' when it names none or is too long to be a label. */
function kindOfLabel(label: string): FieldKind {
  if (!label || label.length > 40) return 'unknown';
  // A name asked for in its parts ("First, Middle, Last Name", "Name (Last, First, M.I.)") is the whole name.
  if (/\bname\b/.test(label) && /\bfirst\b/.test(label) && /\blast\b/.test(label)) return 'fullName';
  // "First name and middle initial": the first name, before the initial is read as the signer's initials.
  if (/\b(first|given) name\b/.test(label) && /\binitial\b/.test(label)) return 'firstName';
  // Before initials: "Middle Initial" wants one letter, not the signer's initials. Scans often read the I of "M.I." as l, 1 or |.
  if (/^(m\.?\s?[il1|]\.?|middle initial)$/.test(label)) return 'middleInitial';
  // Initials asked for, not the word "initial" as in "Initial Lease Term" or "Initial Deposit".
  if (/\binitials\b|\binitial$|\binitial here\b|\binitialed\b/.test(label)) return 'initials';
  // Before signatures: "Date Signed" and "Signature Date" ask for the date the signature is made.
  if (TODAY.test(label)) return 'date';
  if (/\b(ssn|soc\.? ?sec\.?|social security)\b/.test(label)) return 'ssn';
  if (/\bdriver[’']?s?\b.*\blicen[cs]e\b|^d\.?l\.?\s*(#|no\.?)?$|\blicen[cs]e\s*(\/\s*id\b|no\b|number\b|#)/.test(label) && !/\bplate\b/.test(label)) return 'license';
  // Where it was signed is a place, not a signature.
  if (/\bsigned (at|in)$/.test(label)) return 'unknown';
  if (/\b(signature|sign here|signed|signatory)\b/.test(label) || /^(x|by)$/.test(label)) return 'signature';
  // Birth, start and move-in dates are dates too, but only a bare date line means "today" (isTodayDate).
  if (/\b(date|dob|d\.o\.b|birthday)\b|\bmoved?[- ](in|out)\b/.test(label)) return 'date';
  if (/e-?mail/.test(label)) return 'email';
  if (/\b(phone|telephone|tel|mobile|cell|ph)\b/.test(label)) return 'phone';
  if (/\bfax\b/.test(label)) return 'unknown';
  // A name with an address or a title in one box is neither alone.
  if (/\bname\b/.test(label) && /\b(address|title|position)\b/.test(label)) return 'unknown';
  // One line for the whole address: "Address, City, State, Zip", "Address and ZIP code".
  if (/\b(address|street)\b.*\b(city|zip|postal)\b/.test(label)) return 'address';
  if (/\bcity\b.*\b(state|st)\b/.test(label)) return 'cityStateZip';
  if (/\bcity\b/.test(label)) return 'city';
  if (/\b(zip|postal)\b/.test(label)) return 'zip';
  // "ST" alone is the two-letter state box of an address row; "State the nature of..." asks a question.
  if (/^state(?:\s*[(/].*)?$|\bstate$|^st$/.test(label)) return 'state';
  if (/\bstreet\b|address line 1/.test(label)) return 'street';
  if (/\baddress\b/.test(label)) return 'address';
  if (/\b(first name|given name)\b/.test(label)) return 'firstName';
  if (/\b(last name|surname|family name)\b/.test(label)) return 'lastName';
  // No saved detail holds a middle name.
  if (/\bmiddle name\b/.test(label)) return 'unknown';
  if (/\b(print(ed)? name|name printed|full name|your name|signer|attn|attention)\b/.test(label)) return 'fullName';
  // An amount, unless the words ask what it is for ("Other Income Description", "Source of Income").
  if (/\b(rent|deposit|fees?|income|salary|wages?|amount|price|payment|balance)\b/.test(label) && !/\b(description|describe|source|type|kind|explain|explanation|name|reason)\b/.test(label)) return 'money';
  // Not a weight: it is written with its unit ("25 lbs").
  if (/\b(age|qty|quantity|how many|number of|no\. of)\b/.test(label)) return 'number';
  if (new RegExp(`\\b(${COMPANY_WORDS})\\b`).test(label)) return 'company';
  // A caption ending in "name" is a person's, unless it names a thing ("Branch Name", "Project Name") or asks
  // for a list ("If yes, please list County and officer's name").
  if (/\bname$/.test(label) && label.split(/\s+/).length <= 6 && !THING_BEFORE.test(label) && !/\b(please|list|if|explain|describe|provide|give)\b/.test(label)) return 'fullName';
  if (/\b(title|position)$/.test(label) || label === 'its') return 'title';
  return 'unknown';
}

/** Abbreviations whose period ends no sentence: "Soc. Sec. No.", "License No. & State", "Apt. #". */
const ABBREVIATION = /\b(no|nos|soc|sec|lic|apt|ste|st|tel|ph|ext|dept|acct|reg|ins|approx|est|mr|mrs|ms|dr|jr|sr)\.$/i;

/** The clauses of `text` split at `at`, keeping an abbreviation's period inside its clause. */
function clauses(text: string, at: RegExp): string[] {
  const parts: string[] = [];
  for (const p of text.split(at)) {
    if (parts.length && ABBREVIATION.test(parts[parts.length - 1])) parts[parts.length - 1] += ` ${p}`;
    else parts.push(p);
  }
  return parts;
}

/** The last clause of `text` split at `at`, keeping an abbreviation's period inside its clause. */
export function lastPart(text: string, at: RegExp): string {
  return clauses(text, at).pop() ?? text;
}

/** The sentences of a printed caption: split where a period or semicolon is followed by a capital or bracket. */
export function sentences(text: string): string[] {
  return clauses(text, /(?<=[\p{L}\p{N})”"’][.;])\s+(?=[\p{Lu}(“"])/u);
}

/**
 * The first sentence of a printed caption, without the instructions after it: "Name of entity/individual. An
 * entry is required." gives "Name of entity/individual"; "Soc. Sec. No." stays whole.
 */
export function firstSentence(text: string): string {
  const first = sentences(text)[0] ?? text;
  return first.replace(/[.;]$/, '').trim();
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
  const clause = lastPart(pre, /(?<=[.;)])\s+/);
  // A whole address asked for in one line, however long ("Address (number, street, apt.), city, state, and ZIP
  // code"): the address, unless the line asks for a name too, which no one saved detail answers.
  if (clause.length <= 120 && /\b(address|street)\b/i.test(clause) && /\bcity\b/i.test(clause) && !OTHERS.test(clause)) {
    return /\bname\b/i.test(clause) ? { ...make('unknown', 'none', false), label: captionLabel(clause) } : make('address', 'auto', false);
  }
  const whole = classifyLabel(clause);
  const cut = lastPart(pre, /(?<=[.;,)])\s+/);
  // Kept whole: a list of one address line's parts ("City, State, ZIP"), a name in its parts ("First, Middle, Last
  // Name"), and a caption whose commas sit inside its bracket ("Your name (first name, initial, and last name)").
  const listed =
    ((whole === 'cityStateZip' || whole === 'address') && /\bcity\b/i.test(clause)) ||
    (whole === 'fullName' && NAME_KINDS.has(classifyLabel(cut))) ||
    (/\)/.test(cut) && !/\(/.test(cut) && whole !== 'unknown');
  const tail = listed ? clause : cut;
  const kind = classifyLabel(tail);
  // A thing's name ("Bank Name", "Pet Name") is typed as written: no saved detail answers it.
  if (thingNamed(kind, tail) !== kind) return { ...make('unknown', 'none', false), label: captionLabel(tail), others: true };
  // A fax number takes a phone's keyboard, but the signer's phone is not their fax.
  if (kind === 'unknown' && /\bfax\b/i.test(tail) && tail.length <= 40) return { ...make('phone', 'none', false), label: captionLabel(tail), ...(OTHERS.test(tail) ? { others: true } : {}) };
  if (kind !== 'unknown' && OTHERS.test(tail)) {
    // Someone else's details: a signature or date there is the signer's only if they say so; anything else is
    // typed by hand. The kind stays, for the keyboard and the format.
    const own = kind === 'signature' || kind === 'initials' || (kind === 'date' && isTodayDate(tail));
    return { ...make(kind, own ? 'suggest' : 'none', false), label: captionLabel(tail), others: true };
  }
  // A date that is not today, an SSN or an amount: the right keyboard, but nothing saved answers it.
  if (kind !== 'unknown' && !PROFILE_KINDS.has(kind) && !['signature', 'initials', 'check'].includes(kind) && !(kind === 'date' && isTodayDate(tail))) {
    return { ...make(kind, 'none', false), label: captionLabel(tail) };
  }
  if (kind !== 'unknown') return make(kind, 'auto', false);

  if (/\band$/.test(lower) && /^\s*(are|is|entered|have|has|hereby|agree)\b/i.test(after)) {
    return make('company', 'suggest', true);
  }
  return make('unknown', 'none', false);
}
