/**
 * The saved details by section (personal, contact, home, work, previous address, emergency contact, vehicle),
 * which of them a blank asks for, and the answers remembered from forms filled before.
 *
 * A blank's detail is read from its printed caption and the part of the form it sits in: "Phone" under
 * "Emergency Contact" is the emergency contact's phone, "Phone" under "Applicant's Current Employer" the work
 * phone, "Name" under "Co-Applicant" nobody's saved detail. Remembered answers are kept by section and caption
 * (questionKey), so the same question gets the same answer the next time it comes up, as a password manager
 * fills a site it has seen. They are saved at the end of Step by step (src/ui/learn.ts).
 *
 * Pure. The native Details form lists the same sections (native/SuitUp/Views/DetailsScreen.swift).
 */
import { isTodayDate } from './classify';
import type { Profile } from './profile';
import type { Field } from './types';

export type DetailKey = Exclude<keyof Profile, 'dateFormat'>;

export interface DetailSpec {
  key: DetailKey;
  label: string;
  /** The browser's autofill token, where one fits. */
  auto?: string;
  input?: 'email' | 'tel' | 'numeric' | 'decimal';
  /** Half a row in the web panel; halves come in pairs. */
  half?: boolean;
}

export interface DetailSection {
  title: string;
  fields: DetailSpec[];
}

export const DETAIL_SECTIONS: DetailSection[] = [
  {
    title: 'Personal',
    fields: [
      { key: 'fullName', label: 'Full name', auto: 'name' },
      { key: 'dob', label: 'Date of birth', auto: 'bday' },
      { key: 'ssn', label: 'SSN', input: 'numeric' },
      { key: 'license', label: 'Driver license', half: true },
      { key: 'licenseState', label: 'License state', half: true },
      { key: 'maritalStatus', label: 'Marital status' },
      { key: 'height', label: 'Height', half: true },
      { key: 'weight', label: 'Weight', half: true },
      { key: 'eyeColor', label: 'Eye color', half: true },
      { key: 'hairColor', label: 'Hair color', half: true },
    ],
  },
  {
    title: 'Contact',
    fields: [
      { key: 'email', label: 'Email', auto: 'email', input: 'email' },
      { key: 'phone', label: 'Mobile', auto: 'tel', input: 'tel' },
      { key: 'homePhone', label: 'Home phone', input: 'tel' },
    ],
  },
  {
    title: 'Home address',
    fields: [
      { key: 'street', label: 'Street', auto: 'address-line1' },
      { key: 'unit', label: 'Apt / unit', auto: 'address-line2', half: true },
      { key: 'city', label: 'City', auto: 'address-level2', half: true },
      { key: 'state', label: 'State', auto: 'address-level1', half: true },
      { key: 'zip', label: 'ZIP', auto: 'postal-code', input: 'numeric', half: true },
      { key: 'moveIn', label: 'Moved in', half: true },
      { key: 'rent', label: 'Rent', input: 'decimal', half: true },
      { key: 'landlord', label: 'Landlord' },
      { key: 'landlordPhone', label: 'Landlord phone', input: 'tel' },
      { key: 'landlordEmail', label: 'Landlord email', input: 'email' },
    ],
  },
  {
    title: 'Work',
    fields: [
      { key: 'company', label: 'Company', auto: 'organization' },
      { key: 'title', label: 'Job title', auto: 'organization-title' },
      { key: 'workPhone', label: 'Work phone', input: 'tel' },
      { key: 'supervisor', label: 'Supervisor' },
      { key: 'supervisorPhone', label: 'Supervisor phone', input: 'tel' },
      { key: 'workStart', label: 'Start date', half: true },
      { key: 'income', label: 'Monthly income', input: 'decimal', half: true },
    ],
  },
  {
    title: 'Work address',
    fields: [
      { key: 'workStreet', label: 'Street' },
      { key: 'workCity', label: 'City' },
      { key: 'workState', label: 'State', half: true },
      { key: 'workZip', label: 'ZIP', input: 'numeric', half: true },
    ],
  },
  {
    title: 'Previous address',
    fields: [
      { key: 'prevStreet', label: 'Street' },
      { key: 'prevUnit', label: 'Apt / unit', half: true },
      { key: 'prevCity', label: 'City', half: true },
      { key: 'prevState', label: 'State', half: true },
      { key: 'prevZip', label: 'ZIP', input: 'numeric', half: true },
      { key: 'prevMoveIn', label: 'Moved in', half: true },
      { key: 'prevMoveOut', label: 'Moved out', half: true },
      { key: 'prevRent', label: 'Rent', input: 'decimal' },
      { key: 'prevLandlord', label: 'Landlord' },
      { key: 'prevLandlordPhone', label: 'Landlord phone', input: 'tel' },
    ],
  },
  {
    title: 'Emergency contact',
    fields: [
      { key: 'emergencyName', label: 'Name' },
      { key: 'emergencyRelation', label: 'Relationship' },
      { key: 'emergencyPhone', label: 'Phone', input: 'tel' },
      { key: 'emergencyEmail', label: 'Email', input: 'email' },
      { key: 'emergencyAddress', label: 'Address' },
    ],
  },
  {
    title: 'Vehicle',
    fields: [
      { key: 'vehicleYear', label: 'Year', input: 'numeric', half: true },
      { key: 'vehicleColor', label: 'Color', half: true },
      { key: 'vehicleMake', label: 'Make', half: true },
      { key: 'vehicleModel', label: 'Model', half: true },
      { key: 'vehiclePlate', label: 'Plate', half: true },
      { key: 'vehicleState', label: 'Plate state', half: true },
    ],
  },
];

/** A blank that asks for several details on one line: written from all of them. */
type Composite =
  | 'homeAddress'
  | 'homeCityStateZip'
  | 'workAddress'
  | 'workCityStateZip'
  | 'prevAddress'
  | 'prevCityStateZip'
  | 'licenseAndState'
  | 'ssnLast4'
  | 'emergencyNameRelation'
  | 'vehicle'
  | 'makeModel'
  | 'plateState';

export type Detail = DetailKey | Composite;

const COMPOSITES: ReadonlySet<string> = new Set<Composite>([
  'homeAddress',
  'homeCityStateZip',
  'workAddress',
  'workCityStateZip',
  'prevAddress',
  'prevCityStateZip',
  'licenseAndState',
  'ssnLast4',
  'emergencyNameRelation',
  'vehicle',
  'makeModel',
  'plateState',
]);

/** One saved detail, not a line built from several. */
export function isDetailKey(detail: Detail): detail is DetailKey {
  return !COMPOSITES.has(detail);
}

/** A caption or section as matched: lower case, straight apostrophes, one space, without a closing colon. */
function words(text: string | undefined): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[\s:*_.]+$/, '')
    .trim();
}

type Group = 'main' | 'home' | 'prev' | 'work' | 'emergency' | 'vehicle' | 'none';

/** Parts of a form about someone or something other than the signer: none of the signer's details goes there. */
const NOT_MINE =
  /\b(co-?applicants?|co-?tenants?|co-?signers?|spouse'?s?|guarantors?|occupants?|person \d+|references?|real estate agent|agents?|brokers?|for landlord|landlord'?s use|office use|pets?|animals?|minors?|child(?:ren)?|dependents?|patients?|insured|policy ?holders?|household|roommates?|witness(?:es)?|notary)\b/;
/** A second or later row of its kind ("Vehicle 2", "Emergency contact #2"): the saved details are the first one's. */
const isLater = (section: string) => section.split(' · ').some((part) => /\s(?:no\.?\s*|#\s*)?[2-9]$/.test(part));
const PAST = /\b(previous|prior|former|past)\b/;

/** Which saved details the part of the form a blank sits in is about. */
function groupOf(section: string, caption: string): Group {
  if (NOT_MINE.test(section)) return 'none';
  const later = isLater(section);
  if (/\bemergency\b/.test(section)) return later ? 'none' : 'emergency';
  if (/\b(vehicles?|automobiles?|autos?|cars?)\b/.test(section)) return later ? 'none' : 'vehicle';
  if (/\b(other|additional) income\b/.test(section)) return 'none';
  if (/employ|occupation|\bjobs?\b|\bwork\b|\bincome\b/.test(section)) return later || PAST.test(section) ? 'none' : 'work';
  if (PAST.test(section) && /\b(address|residen\w*|home|landlord|rental)\b/.test(section)) return later ? 'none' : 'prev';
  if (/\b(current|present)\b.*\b(address|residen\w*|home)\b|\b(residence|rental|residential|housing) history\b/.test(section)) return 'home';
  if (/^emergency contact\b|\bin case of emergency\b/.test(caption)) return 'emergency';
  return 'main';
}

const CITY = /\b(city|town)\b/;
const ZIP = /\b(zip|postal)\b/;
const STATE = /^(state|st)$|\bstate$/;
const UNIT = /\b(apt|apartment no|unit|suite|ste)\b/;
const PHONE = /\b(phone|telephone|tel|cell|mobile|ph)\b/;
const EMAIL = /\be-?mail\b/;
const OWNER = /\b(landlord|manager|owner|management)\b/;
const MOVED_IN = /\bmoved?[- ]?in\b|\bdate in\b|^from$|\bresided from\b|\bsince\b/;
const MOVED_OUT = /\bmoved?[- ]?out\b|\bdate out\b|^to$|\bresided to\b/;

type Place = 'home' | 'work' | 'prev';
const STREET_KEY: Record<Place, DetailKey> = { home: 'street', work: 'workStreet', prev: 'prevStreet' };
const CITY_KEY: Record<Place, DetailKey> = { home: 'city', work: 'workCity', prev: 'prevCity' };
const STATE_KEY: Record<Place, DetailKey> = { home: 'state', work: 'workState', prev: 'prevState' };
const ZIP_KEY: Record<Place, DetailKey> = { home: 'zip', work: 'workZip', prev: 'prevZip' };
const FULL: Record<Place, Composite> = { home: 'homeAddress', work: 'workAddress', prev: 'prevAddress' };
const CITY_LINE: Record<Place, Composite> = { home: 'homeCityStateZip', work: 'workCityStateZip', prev: 'prevCityStateZip' };

/**
 * An address blank's part: the whole address, city-state-ZIP, or one part. A bare "Address" is the street when
 * its own city blank is printed beside it (`split`), else the whole address.
 */
function addressPart(caption: string, place: Place, split: boolean): Detail | undefined {
  if (/\b(street|address)\b.*\bcity\b|\baddress, city\b/.test(caption)) return FULL[place];
  if (CITY.test(caption) && /\b(state|st)\b/.test(caption)) return CITY_LINE[place];
  if (UNIT.test(caption)) return place === 'home' ? 'unit' : place === 'prev' ? 'prevUnit' : undefined;
  if (CITY.test(caption)) return CITY_KEY[place];
  if (ZIP.test(caption)) return ZIP_KEY[place];
  if (STATE.test(caption)) return STATE_KEY[place];
  if (/\bstreet\b|\baddress line 1\b/.test(caption)) return STREET_KEY[place];
  if (/\baddress\b/.test(caption)) return split ? STREET_KEY[place] : FULL[place];
  return undefined;
}

/**
 * The saved detail a blank asks for, or undefined when none does: then its kind decides as before
 * (src/engine/autofill.ts blankValueFor). `split` says a bare address caption has its own city blank beside it.
 */
export function detailOf(field: Pick<Field, 'kind' | 'caption' | 'label' | 'section'>, split = false): Detail | undefined {
  if (field.kind === 'signature' || field.kind === 'initials' || field.kind === 'check') return undefined;
  const caption = words(field.caption || field.label);
  const section = words(field.section);
  if (!caption) return undefined;
  const group = groupOf(section, caption);
  if (group === 'none') return undefined;

  if (group === 'emergency') {
    if (/\bname\b/.test(caption) && /\brelation/.test(caption)) return 'emergencyNameRelation';
    if (/\brelation/.test(caption)) return 'emergencyRelation';
    if (PHONE.test(caption)) return 'emergencyPhone';
    if (EMAIL.test(caption)) return 'emergencyEmail';
    if (/\baddress\b/.test(caption)) return 'emergencyAddress';
    if (/\bname\b|^emergency contact$|\bnotify\b|\bcontact person\b/.test(caption)) return 'emergencyName';
    return undefined;
  }

  if (group === 'vehicle') {
    if (/\bmake\b/.test(caption) && /\byear\b/.test(caption)) return 'vehicle';
    if (/\bmake\b/.test(caption) && /\bmodel\b/.test(caption)) return 'makeModel';
    if (/\b(plate|tag|licen[cs]e)\b/.test(caption)) return /\bstate\b/.test(caption) ? 'plateState' : 'vehiclePlate';
    if (/\bmake\b/.test(caption)) return 'vehicleMake';
    if (/\bmodel\b/.test(caption)) return 'vehicleModel';
    if (/\byear\b/.test(caption)) return 'vehicleYear';
    if (/\bcolou?r\b/.test(caption)) return 'vehicleColor';
    if (STATE.test(caption)) return 'vehicleState';
    return undefined;
  }

  if (group === 'work') {
    if (/\bfax\b|\be-?mail\b|\bend date\b|^to$|\breason\b/.test(caption)) return undefined;
    if (/\b(supervisor|manager|contact person|verification contact|boss)\b/.test(caption)) return PHONE.test(caption) ? 'supervisorPhone' : 'supervisor';
    if (PHONE.test(caption)) return 'workPhone';
    const address = addressPart(caption, 'work', split);
    if (address) return address;
    if (/\b(position|title|occupation|job|dept)\b/.test(caption)) return 'title';
    if (/\b(income|salary|wages?|pay|earnings)\b/.test(caption) && !/\b(other|additional|source|describe|description|desired)\b/.test(caption)) return 'income';
    if (/\b(start|hire|hired|employed (from|since))\b|^from$|\bsince\b/.test(caption)) return 'workStart';
    if (/\b(employer|company|business|employed by|firm)\b|^name$/.test(caption)) return 'company';
    return undefined;
  }

  if (group === 'home' || group === 'prev') {
    const prev = group === 'prev';
    if (OWNER.test(caption)) {
      if (PHONE.test(caption)) return prev ? 'prevLandlordPhone' : 'landlordPhone';
      if (EMAIL.test(caption)) return prev ? undefined : 'landlordEmail';
      if (/\baddress\b/.test(caption)) return undefined;
      return prev ? 'prevLandlord' : 'landlord';
    }
    if (/\brent\b/.test(caption)) return prev ? 'prevRent' : 'rent';
    if (MOVED_OUT.test(caption)) return prev ? 'prevMoveOut' : undefined;
    if (MOVED_IN.test(caption)) return prev ? 'prevMoveIn' : 'moveIn';
    if (PHONE.test(caption) || EMAIL.test(caption) || /\bfax\b|\breason\b/.test(caption)) return undefined;
    return addressPart(caption, prev ? 'prev' : 'home', split);
  }

  // The signer's own part of the form: personal details, phones, and captions that say whose they are.
  if (/\b(names|spouse|patient|policy ?holder|insured|child|minor|occupants?|additional|all)\b/.test(caption)) return undefined;
  if (/\b(date of birth|birth ?date|birthday|dob|d\.o\.b)\b/.test(caption)) return 'dob';
  if (field.kind === 'ssn' || /\b(ssn|social security|soc\.? ?sec)\b/.test(caption)) {
    if (/\bco-?applicant|\bspouse\b/.test(caption)) return undefined;
    return /\blast (4|four)\b/.test(caption) ? 'ssnLast4' : 'ssn';
  }
  const licenseHere = /\b(driver'?s?|dl|licen[cs]e)\b/;
  if (STATE.test(caption) && licenseHere.test(section)) return 'licenseState';
  if (/\b(licen[cs]e|dl)\b.*\bstate\b|\bstate of issue\b|\bissuing state\b/.test(caption) && !/\bplate\b/.test(caption)) {
    return /\b(no|number|#)\b/.test(caption) ? 'licenseAndState' : 'licenseState';
  }
  if (field.kind === 'license' && !/\b(plate|business|contractor|professional|broker|real estate)\b/.test(caption)) return 'license';
  if (/^height\b|\bheight$/.test(caption)) return 'height';
  if (/^weight\b|\bweight$/.test(caption) && !/\bunladen\b/.test(caption)) return 'weight';
  if (/\beye(s| colou?r)?\b/.test(caption)) return 'eyeColor';
  if (/\bhair\b/.test(caption)) return 'hairColor';
  if (/\bmarital\b/.test(caption)) return 'maritalStatus';
  if (/\bhome (phone|tel|telephone|#|no)\b|\bresidence (phone|tel)\b/.test(caption)) return 'homePhone';
  if (/\b(work|business|office|daytime) (phone|tel|telephone|#|no)\b/.test(caption)) return 'workPhone';
  if (/\b(mobile|cell)\b/.test(caption)) return 'phone';
  if (/\bemployer\b|\bemployed by\b/.test(caption)) {
    if (PAST.test(caption)) return undefined;
    if (PHONE.test(caption)) return 'workPhone';
    if (/\baddress\b/.test(caption)) return 'workAddress';
    if (/\b(identification|ein|id|tax)\b/.test(caption)) return undefined;
    return 'company';
  }
  if (/\bsupervisor\b/.test(caption)) return PHONE.test(caption) ? 'supervisorPhone' : 'supervisor';
  if (/\b(occupation|job title|position held)\b/.test(caption)) return 'title';
  if (/\b(gross )?monthly (income|salary|pay)\b|^(income|salary)$/.test(caption)) return 'income';
  if (PAST.test(caption) && /\baddress\b/.test(caption)) return split ? 'prevStreet' : 'prevAddress';
  if (/\b(current|present|home|residence) (street )?address\b/.test(caption)) return split ? 'street' : 'homeAddress';
  return undefined;
}

/** Each blank's saved detail, worked out once per set of blanks. */
const cache = new WeakMap<readonly Field[], Map<string, Detail | undefined>>();

/**
 * A bare address caption with its own city blank beside it: the blanks printed under it name it as their section
 * ("Applicant's Current Address" over "Apt. No." and "city, state, zip"), or one on its page is captioned City.
 */
function hasCityBeside(field: Field, fields: readonly Field[]): boolean {
  const caption = words(field.caption || field.label);
  const section = words(field.section);
  return fields.some((f) => {
    if (f === field || f.page !== field.page || !CITY.test(words(f.caption || f.label))) return false;
    const under = words(f.section);
    return (!!caption && under.includes(caption)) || (!!section && under === section && Math.abs(f.rect.y - field.rect.y) < 60);
  });
}

/** The saved detail a blank asks for, reading the blanks around it where the caption alone does not say. */
export function detailFor(field: Field, fields?: readonly Field[]): Detail | undefined {
  if (!fields) return detailOf(field);
  let known = cache.get(fields);
  if (!known) cache.set(fields, (known = new Map()));
  if (known.has(field.id)) return known.get(field.id);
  let detail = detailOf(field);
  if (detail === 'homeAddress' || detail === 'workAddress' || detail === 'prevAddress') {
    const split = detailOf(field, true);
    if (split !== detail && hasCityBeside(field, fields)) detail = split;
  }
  known.set(field.id, detail);
  return detail;
}

const get = (profile: Profile, key: DetailKey) => (profile[key] ?? '').trim();

function cityStateZip(city: string, state: string, zip: string): string {
  return [[city, state].filter(Boolean).join(', '), zip].filter(Boolean).join(' ');
}

function streetWithUnit(street: string, unit: string): string {
  if (!street || !unit) return street;
  return `${street}, ${/^(apt|unit|suite|ste|#|no\b)/i.test(unit) ? unit : `Apt ${unit}`}`;
}

/** The text a detail writes: '' when the profile lacks what it needs (a line built from several needs its main part). */
export function detailText(detail: Detail, profile: Profile): string {
  const p = (key: DetailKey) => get(profile, key);
  switch (detail) {
    case 'homeAddress':
      return p('street') && [streetWithUnit(p('street'), p('unit')), cityStateZip(p('city'), p('state'), p('zip'))].filter(Boolean).join(', ');
    case 'homeCityStateZip':
      return p('city') && cityStateZip(p('city'), p('state'), p('zip'));
    case 'workAddress':
      return p('workStreet') && [p('workStreet'), cityStateZip(p('workCity'), p('workState'), p('workZip'))].filter(Boolean).join(', ');
    case 'workCityStateZip':
      return p('workCity') && cityStateZip(p('workCity'), p('workState'), p('workZip'));
    case 'prevAddress':
      return p('prevStreet') && [streetWithUnit(p('prevStreet'), p('prevUnit')), cityStateZip(p('prevCity'), p('prevState'), p('prevZip'))].filter(Boolean).join(', ');
    case 'prevCityStateZip':
      return p('prevCity') && cityStateZip(p('prevCity'), p('prevState'), p('prevZip'));
    case 'licenseAndState':
      return p('license') && [p('license'), p('licenseState')].filter(Boolean).join(' ');
    case 'ssnLast4': {
      const digits = p('ssn').replace(/\D/g, '');
      return digits.length >= 4 ? digits.slice(-4) : '';
    }
    case 'emergencyNameRelation':
      return p('emergencyName') && (p('emergencyRelation') ? `${p('emergencyName')} (${p('emergencyRelation')})` : p('emergencyName'));
    case 'vehicle': {
      if (!p('vehicleMake') || !p('vehicleModel')) return '';
      const car = [p('vehicleYear'), p('vehicleMake'), p('vehicleModel')].filter(Boolean).join(' ');
      const plate = [p('vehiclePlate'), p('vehicleState')].filter(Boolean).join(' ');
      return plate ? `${car}, ${plate}` : car;
    }
    case 'makeModel':
      return p('vehicleMake') && [p('vehicleMake'), p('vehicleModel')].filter(Boolean).join(' ');
    case 'plateState':
      return p('vehiclePlate') && [p('vehiclePlate'), p('vehicleState')].filter(Boolean).join(' ');
    default:
      return p(detail);
  }
}

/** An answer remembered from a form filled before. */
export interface SavedAnswer {
  text: string;
  /** When it was saved, ms since 1970: the newest are kept when there are too many. */
  at: number;
}

/** Remembered answers by question (questionKey). */
export type SavedAnswers = Record<string, SavedAnswer>;

/** The most remembered answers kept per profile; the oldest go first. */
export const MAX_ANSWERS = 600;
/** Longer answers are not remembered: a paragraph is not an answer that repeats. */
const MAX_ANSWER_LENGTH = 300;

/** Captions that say too little to remember an answer by, unless the part of the form they sit in is named. */
const GENERIC = /^(name|full name|date|dated|phone|telephone|e-?mail|address|street|city|state|zip|zip code|signature|initials?|title|other|yes|no|amount|number|#|x|by|its|line \d+|row \d+)$/;

function keyText(text: string | undefined): string {
  return words(text)
    .replace(/[^a-z0-9#$%&/'+ -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The question a blank asks, as answers are remembered by: its section and caption ("employment 1|occupation").
 * Undefined when nothing printed names it, for a date meaning the day it is filled in, and for a bare caption
 * such as "Name" or "Date" that every form prints for something else.
 */
export function questionKey(field: Pick<Field, 'caption' | 'label' | 'section'>): string | undefined {
  const caption = keyText(field.caption || field.label);
  if (caption.length < 2 || isTodayDate(caption)) return undefined;
  const section = keyText(field.section);
  if (!section && GENERIC.test(caption)) return undefined;
  return `${section}|${caption}`;
}

/** The answer remembered for a blank's question, if there is one. */
export function rememberedFor(field: Pick<Field, 'caption' | 'label' | 'section' | 'kind'>, answers: SavedAnswers | undefined): string | undefined {
  if (!answers || field.kind === 'signature' || field.kind === 'initials' || field.kind === 'check') return undefined;
  const key = questionKey(field);
  return key ? answers[key]?.text : undefined;
}

/** Stored answers made safe to use: text answers under question keys, the newest MAX_ANSWERS. Undefined when none. */
export function cleanAnswers(raw: unknown): SavedAnswers | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const kept: [string, SavedAnswer][] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const a = value as Partial<SavedAnswer> | null;
    if (!key.includes('|') || !a || typeof a.text !== 'string' || !a.text.trim() || a.text.length > MAX_ANSWER_LENGTH) continue;
    kept.push([key, { text: a.text, at: Number(a.at) || 0 }]);
  }
  if (!kept.length) return undefined;
  kept.sort((x, y) => y[1].at - x[1].at);
  return Object.fromEntries(kept.slice(0, MAX_ANSWERS));
}

export { MAX_ANSWER_LENGTH };
