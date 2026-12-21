/**
 * The saved details by section (src/engine/details.ts): which one a blank asks for, what Auto-fill writes from
 * them and from answers remembered by question (src/engine/autofill.ts), what the end of Step by step saves
 * (src/ui/learn.ts), and how the profile store keeps them (src/state/profiles.ts).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blankValueFor, planAutofill, savedValueFor } from '../src/engine/autofill';
import { DETAIL_SECTIONS, detailOf, detailText, questionKey } from '../src/engine/details';
import { detectFields } from '../src/engine/detect';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, FieldKind, Item } from '../src/engine/types';
import { emptyEntry, normalizeStore, patchActive } from '../src/state/profiles';
import { learnedFrom } from '../src/ui/learn';
import { pageOf, rule, word } from './fixtures/pageText';

function field(id: string, y: number, kind: FieldKind, extra: Partial<Field> = {}): Field {
  return { id, page: 0, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore', ...extra };
}

const typed = (f: Field, value: string): Item => ({ id: `t-${f.id}`, type: 'text', page: f.page, x: f.rect.x, y: f.rect.y, fontSize: 11, text: value, fieldId: f.id });

const me: Profile = {
  ...EMPTY_PROFILE,
  fullName: 'Avery Stone',
  phone: '512-555-0100',
  homePhone: '512-555-0199',
  street: '1 Main St',
  unit: '4B',
  city: 'Austin',
  state: 'Texas',
  zip: '78701',
  emergencyPhone: '512-555-0177',
  vehicleYear: '2020',
  vehicleMake: 'Honda',
  vehicleModel: 'Civic',
  vehiclePlate: 'ABC123',
  vehicleState: 'TX',
};

describe('which saved detail a blank asks for', () => {
  const ask = (caption: string, section = '', kind: FieldKind = 'unknown') => detailOf({ kind, caption, label: caption, section });

  it('reads a caption by the part of the form it sits in', () => {
    expect(ask('Phone', 'Emergency Contact', 'phone')).toBe('emergencyPhone');
    expect(ask('Phone', 'Applicant’s Current Employer', 'phone')).toBe('workPhone');
    expect(ask('Monthly Rent', 'Applicant’s Current Address')).toBe('rent');
    expect(ask('Landlord Name', 'Applicant’s Previous Address')).toBe('prevLandlord');
    expect(ask('Make', 'Vehicle 1')).toBe('vehicleMake');
    expect(ask('Date of Birth', '', 'date')).toBe('dob');
    expect(ask('Home Phone', '', 'phone')).toBe('homePhone');
    expect(ask('State', 'Driver License No.')).toBe('licenseState');
  });

  it('gives none of the signer’s details to someone else’s part of the form, or to a second row of a kind', () => {
    expect(ask('Name', 'Co-Applicant', 'fullName')).toBeUndefined();
    expect(ask('Phone', 'Personal reference 1', 'phone')).toBeUndefined();
    expect(ask('Make', 'Vehicle 2')).toBeUndefined();
    expect(ask('Phone', 'Emergency contact 2', 'phone')).toBeUndefined();
  });

  it('writes a line built from several details only when its main part is saved', () => {
    expect(detailText('homeAddress', me)).toBe('1 Main St, Apt 4B, Austin, Texas 78701');
    expect(detailText('vehicle', me)).toBe('2020 Honda Civic, ABC123 TX');
    expect(detailText('ssnLast4', { ...me, ssn: '123-45-6789' })).toBe('6789');
    expect(detailText('workAddress', me)).toBe('');
  });

  it('lists the same details in the iPhone app, in the same sections and order', () => {
    const swift = readFileSync(new URL('../native/SuitUp/Views/DetailsScreen.swift', import.meta.url), 'utf8');
    expect([...swift.matchAll(/Part\(title: "([^"]+)"/g)].map((m) => m[1])).toEqual(DETAIL_SECTIONS.map((s) => s.title));
    expect([...swift.matchAll(/Item\(key: "([^"]+)"/g)].map((m) => m[1])).toEqual(DETAIL_SECTIONS.flatMap((s) => s.fields.map((f) => f.key)));
  });

  it('remembers an answer by its section and caption, never by a bare caption or a signing date', () => {
    expect(questionKey({ caption: 'Occupation', label: 'Occupation', section: 'Employment 1' })).toBe('employment 1|occupation');
    expect(questionKey({ caption: 'Name', label: 'Name', section: '' })).toBeUndefined();
    expect(questionKey({ caption: 'Date Signed', label: 'Date Signed', section: 'Tenant' })).toBeUndefined();
  });
});

describe('what a blank is filled with', () => {
  const today = new Date(2026, 11, 21);

  it('fills a blank detection was unsure of from the detail saved for it', () => {
    const phone = field('f1', 100, 'phone', { caption: 'Phone', label: 'Phone', section: 'Emergency Contact', confidence: 'none' });
    expect(blankValueFor(phone, me, today)).toBe('512-555-0177');
    const plan = planAutofill({ fields: [phone], blocks: [], profile: me, today, filled: new Set(), hasSignature: false, hasInitials: false });
    expect(plan).toEqual([{ type: 'text', field: phone, text: '512-555-0177' }]);
  });

  it('gives the answer remembered for the same question first, and nothing saved to the other party’s blank', () => {
    const occupants = field('f1', 100, 'unknown', { caption: 'Number of occupants', label: 'Number of occupants', confidence: 'none' });
    expect(blankValueFor(occupants, me, today, { answers: { '|number of occupants': { text: '2', at: 1 } } })).toBe('2');
    const theirs = field('f2', 130, 'date', { caption: 'Date of Birth', label: 'Date of Birth', confidence: 'none', otherParty: true });
    expect(savedValueFor(theirs, { ...me, dob: '04/24/1996' })).toBe('');
  });

  it('gives each phone row of the Texas rental application its own saved phone', () => {
    const words = [word('E-mail', 28.8, 262.6), word('Home Phone', 338.4, 262.6), word('Work Phone', 28.8, 274.6), word('Mobile/Pager', 338.4, 274.6)];
    const rules = [rule(61, 335, 264), rule(400, 576, 264), rule(86, 334, 276), rule(400, 576, 276)];
    const { fields } = detectFields([pageOf(words, rules)]);
    const named = (caption: string) => fields.find((f) => f.caption === caption)!;
    expect(blankValueFor(named('Home Phone'), me, today, { fields })).toBe('512-555-0199');
    expect(blankValueFor(named('Mobile/Pager'), me, today, { fields })).toBe('512-555-0100');
  });
});

describe('saving the answers at the end of Step by step', () => {
  const today = new Date(2026, 11, 21);
  const input = (fields: Field[], items: Item[], profile: Profile = EMPTY_PROFILE) => ({ fields, items, profile, answers: undefined, isOthers: () => false, today, now: 5 });

  it('saves a detail not saved yet, and remembers any other answer by its question', () => {
    const emergency = field('f1', 100, 'phone', { caption: 'Phone', label: 'Phone', section: 'Emergency Contact', confidence: 'none' });
    const pets = field('f2', 130, 'unknown', { caption: 'Number of pets', label: 'Number of pets', confidence: 'none' });
    const learned = learnedFrom(input([emergency, pets], [typed(emergency, '512-555-0177'), typed(pets, '1')]));
    expect(learned.profile).toEqual({ emergencyPhone: '512-555-0177' });
    expect(learned.answers).toEqual({ '|number of pets': { text: '1', at: 5 } });
    expect(learned.count).toBe(2);
  });

  it('skips what Auto-fill already gives, today’s date and the other party’s blanks', () => {
    const name = field('f1', 100, 'fullName', { caption: 'Name', label: 'Name' });
    const date = field('f2', 130, 'date', { caption: 'Date available', label: 'Date available', confidence: 'none' });
    const theirs = field('f3', 160, 'unknown', { caption: 'Unit number', label: 'Unit number', confidence: 'none', otherParty: true });
    expect(learnedFrom(input([name, date, theirs], [typed(name, 'Avery Stone'), typed(date, '12/21/2026'), typed(theirs, '7')], me)).count).toBe(0);
  });

  it('leaves a saved detail as it is and remembers the different answer for its question', () => {
    const home = field('f1', 100, 'phone', { caption: 'Home Phone', label: 'Home Phone' });
    const learned = learnedFrom(input([home], [typed(home, '512-555-0000')], me));
    expect(learned.profile).toEqual({});
    expect(learned.answers).toEqual({ '|home phone': { text: '512-555-0000', at: 5 } });
  });
});

describe('the profile store', () => {
  it('keeps details an edit leaves out, and replaces or clears the remembered answers', () => {
    const entry = { ...emptyEntry(() => 'a', 1), profile: { ...EMPTY_PROFILE, fullName: 'Avery', dob: '1/2/1990' } };
    // An older iPhone build sends only the details it lists.
    const fewer = { fullName: 'Avery Stone' } as unknown as Profile;
    const next = patchActive({ activeId: 'a', profiles: [entry] }, { profile: fewer, answers: { '|pets': { text: '1', at: 2 } } }, 3);
    expect(next.profiles[0].profile).toMatchObject({ fullName: 'Avery Stone', dob: '1/2/1990' });
    expect(next.profiles[0].answers).toEqual({ '|pets': { text: '1', at: 2 } });
    expect(patchActive(next, { answers: undefined }, 4).profiles[0].answers).toBeUndefined();
  });

  it('reads remembered answers back, dropping malformed ones', () => {
    const answers = { '|pets': { text: '1', at: 2 }, bad: { text: 'x', at: 1 }, '|n': { text: 5 } };
    const store = normalizeStore({ activeId: 'a', profiles: [{ id: 'a', profile: {}, answers, updatedAt: 1 }] });
    expect(store?.profiles[0].answers).toEqual({ '|pets': { text: '1', at: 2 } });
  });
});
