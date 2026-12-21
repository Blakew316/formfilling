/**
 * The signer's saved details and how they turn into text for each kind of blank.
 *
 * Storage of the profile is the UI's job (src/state/storage.ts); this file only
 * defines the shape and the formatting rules, so it can be tested without a browser.
 */
import type { FieldKind } from './types';

export type DateFormat = 'long' | 'us' | 'iso';

/**
 * The signer's saved details. Name, company, title, email, phone (their mobile) and the home address are the
 * ones the first builds had; the rest (personal, home, work, previous address, emergency contact, vehicle) are
 * listed by section in src/engine/details.ts, which also says which blanks ask for them. Every value is text.
 */
export interface Profile {
  fullName: string;
  company: string;
  title: string;
  email: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  dob: string;
  ssn: string;
  license: string;
  licenseState: string;
  maritalStatus: string;
  height: string;
  weight: string;
  eyeColor: string;
  hairColor: string;
  homePhone: string;
  unit: string;
  moveIn: string;
  rent: string;
  landlord: string;
  landlordPhone: string;
  landlordEmail: string;
  workPhone: string;
  supervisor: string;
  supervisorPhone: string;
  workStart: string;
  income: string;
  workStreet: string;
  workCity: string;
  workState: string;
  workZip: string;
  prevStreet: string;
  prevUnit: string;
  prevCity: string;
  prevState: string;
  prevZip: string;
  prevMoveIn: string;
  prevMoveOut: string;
  prevRent: string;
  prevLandlord: string;
  prevLandlordPhone: string;
  emergencyName: string;
  emergencyRelation: string;
  emergencyPhone: string;
  emergencyEmail: string;
  emergencyAddress: string;
  vehicleYear: string;
  vehicleMake: string;
  vehicleModel: string;
  vehicleColor: string;
  vehiclePlate: string;
  vehicleState: string;
  dateFormat: DateFormat;
}

export const EMPTY_PROFILE: Profile = {
  fullName: '',
  company: '',
  title: '',
  email: '',
  phone: '',
  street: '',
  city: '',
  state: '',
  zip: '',
  dob: '',
  ssn: '',
  license: '',
  licenseState: '',
  maritalStatus: '',
  height: '',
  weight: '',
  eyeColor: '',
  hairColor: '',
  homePhone: '',
  unit: '',
  moveIn: '',
  rent: '',
  landlord: '',
  landlordPhone: '',
  landlordEmail: '',
  workPhone: '',
  supervisor: '',
  supervisorPhone: '',
  workStart: '',
  income: '',
  workStreet: '',
  workCity: '',
  workState: '',
  workZip: '',
  prevStreet: '',
  prevUnit: '',
  prevCity: '',
  prevState: '',
  prevZip: '',
  prevMoveIn: '',
  prevMoveOut: '',
  prevRent: '',
  prevLandlord: '',
  prevLandlordPhone: '',
  emergencyName: '',
  emergencyRelation: '',
  emergencyPhone: '',
  emergencyEmail: '',
  emergencyAddress: '',
  vehicleYear: '',
  vehicleMake: '',
  vehicleModel: '',
  vehicleColor: '',
  vehiclePlate: '',
  vehicleState: '',
  dateFormat: 'long',
};

/** Formats in the signer's local time zone, since "today" on a contract means their today. */
export function formatDate(date: Date, format: DateFormat): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  if (format === 'iso') return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (format === 'us') return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

export function initialsOf(fullName: string): string {
  return fullName
    .split(/[\s-]+/)
    .filter((part) => /^\p{L}/u.test(part))
    .map((part) => part[0].toUpperCase())
    .join('');
}

/** First / last / middle initial from a full name. Single-word names fill first name only. */
function namePart(kind: 'firstName' | 'lastName' | 'middleInitial', fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (kind === 'firstName') return parts[0];
  if (kind === 'lastName') return parts.length > 1 ? parts[parts.length - 1] : '';
  return parts.length > 2 ? parts[1][0].toUpperCase() : '';
}

function cityStateZip(p: Profile): string {
  const left = [p.city, p.state].filter(Boolean).join(', ');
  return [left, p.zip].filter(Boolean).join(' ');
}

/** Returns the text for a blank, or '' when the profile cannot answer it (signatures and initials are images, not text). */
export function valueFor(kind: FieldKind, profile: Profile, today: Date): string {
  switch (kind) {
    case 'fullName':
    case 'company':
    case 'title':
    case 'email':
    case 'phone':
    case 'street':
    case 'city':
    case 'state':
    case 'zip':
      return profile[kind].trim();
    case 'cityStateZip':
      return cityStateZip(profile);
    case 'firstName':
    case 'lastName':
    case 'middleInitial':
      return namePart(kind, profile.fullName);
    case 'address':
      return [profile.street.trim(), cityStateZip(profile)].filter(Boolean).join(', ');
    case 'date':
      return formatDate(today, profile.dateFormat);
    default:
      return '';
  }
}

/** Which profile field a typed value should be remembered under; undefined for kinds built from several fields. */
export function profileKeyFor(kind: FieldKind): keyof Omit<Profile, 'dateFormat'> | undefined {
  const direct: FieldKind[] = ['fullName', 'company', 'title', 'email', 'phone', 'street', 'city', 'state', 'zip'];
  return direct.includes(kind) ? (kind as keyof Omit<Profile, 'dateFormat'>) : undefined;
}

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
  pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};

/** The two-letter postal code for a US state written out ("Texas" → "TX"); undefined for anything else. */
export function stateCode(name: string): string | undefined {
  return STATES[name.trim().toLowerCase()];
}
