/**
 * The words that name a blank, cleaned for a title, and what they make of it: tidied captions and hints,
 * which found captions an underscore blank keeps, the kind a caption gives, a negated choice, step titles,
 * the keyboard a step brings up, and the gates that keep a blank no saved detail answers out of Auto-fill,
 * one-click filling and the batch picker.
 */
import { describe, expect, it } from 'vitest';
import { blankValueFor } from '../src/engine/autofill';
import { batchTargets, headerKind } from '../src/engine/batch';
import { negatedChoice } from '../src/engine/checkboxes';
import { calmCaps, classifyLabel } from '../src/engine/classify';
import { nameKind } from '../src/engine/naming';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import { hintText, tidyCaption } from '../src/engine/rowText';
import type { Field } from '../src/engine/types';
import { keepsCaption } from '../src/engine/underscores';
import { keyboardFor, stepTitle } from '../src/ui/guideSteps';

const profile: Profile = { ...EMPTY_PROFILE, fullName: 'Avery Stone', phone: '512-555-0100' };
const today = new Date(2026, 11, 20);

const field = (over: Partial<Field>): Field =>
  ({ id: 'p0-f0', page: 0, rect: { x: 100, y: 100, w: 150, h: 14 }, baseline: 112, fontSize: 10, kind: 'unknown', label: '', confidence: 'none', source: 'line', ...over }) as Field;

describe('tidyCaption', () => {
  it('drops the trailing colon, a "$" and a list number', () => {
    expect(tidyCaption('Name:').text).toBe('Name');
    expect(tidyCaption('Monthly rent: $')).toMatchObject({ text: 'Monthly rent', prefix: '$' });
    expect(tidyCaption('(1) Security deposit:').text).toBe('Security deposit');
  });

  it('splits an inner colon into the part and the caption', () => {
    expect(tidyCaption('Phone:Day:')).toMatchObject({ text: 'Day', lead: 'Phone' });
  });

  it('keeps a bracket that lists parts and drops one that only instructs', () => {
    expect(tidyCaption('Name (first, middle, last):').text).toBe('Name (first, middle, last)');
    expect(tidyCaption('Middle name (if applicable):').text).toBe('Middle name');
  });

  it('names a defined term without its quotes', () => {
    expect(tidyCaption('(“Effective Date”)'.slice(1, -1)).text).toBe('Effective Date');
  });

  it('keeps "If yes, explain" whole but drops "If yes," before a caption', () => {
    expect(tidyCaption('If yes, explain:').text).toBe('If yes, explain');
    expect(tidyCaption('If yes, Name of bank:').text).toBe('Name of bank');
  });

  it('keeps the last sentence, where an abbreviation’s period ends none', () => {
    expect(tidyCaption('See the notice above. Soc. Sec. No.').text).toBe('Soc. Sec. No.');
  });

  it('keeps only the noun a blank stands for in running prose', () => {
    expect(tidyCaption('Applicant submits a non-refundable fee of $').text).toBe('non-refundable fee');
  });
});

describe('hintText', () => {
  it('reads a bracketed word after a blank as a hint, never a list number', () => {
    expect(hintText('(date)')).toBe('date');
    expect(hintText('(city, state, zip) and more')).toBe('city, state, zip');
    expect(hintText('(1)')).toBeUndefined();
    expect(hintText('(b)')).toBeUndefined();
    expect(hintText('(iv)')).toBeUndefined();
  });
});

describe('keepsCaption', () => {
  it('keeps a hint and a short label', () => {
    expect(keepsCaption({ caption: 'Effective Date', from: 'hint' }, 'date', true)).toBe(true);
    expect(keepsCaption({ caption: 'Title', from: 'label' }, 'title', false)).toBe(true);
  });

  it('keeps words with no colon only as a short caption that asks for its kind', () => {
    expect(keepsCaption({ caption: 'Co-applicant’s name', from: 'words' }, 'fullName', false)).toBe(true);
    expect(keepsCaption({ caption: 'DeNovo Systems, LLC', from: 'beside' }, 'company', false)).toBe(false);
    expect(keepsCaption({ caption: 'to lease a property located at', from: 'words' }, 'address', true)).toBe(false);
  });

  it('drops a condition, a lone pronoun and a caption with no letters', () => {
    expect(keepsCaption({ caption: 'If for Reseller', from: 'label' }, 'company', false)).toBe(false);
    expect(keepsCaption({ caption: 'its', from: 'words' }, 'title', false)).toBe(false);
    expect(keepsCaption({ caption: '2', from: 'beside' }, 'unknown', false)).toBe(false);
  });
});

describe('the kind a caption gives', () => {
  it('reads the details a lease application asks for', () => {
    expect(classifyLabel('Home Ph.')).toBe('phone');
    expect(classifyLabel('Applicant’s name (first, middle, last)')).toBe('fullName');
    expect(classifyLabel('Driver License No.')).toBe('license');
    expect(classifyLabel('Soc. Sec. No.')).toBe('ssn');
    expect(classifyLabel('Monthly Rent')).toBe('money');
    expect(classifyLabel('Age')).toBe('number');
    expect(classifyLabel('Date of Birth')).toBe('date');
    expect(classifyLabel('Initial Lease Term')).not.toBe('initials');
  });

  it('reads a place, the dates of a stay and the part a blank sits under', () => {
    expect(nameKind({ caption: 'to lease a property located at' })).toMatchObject({ kind: 'address', confidence: 'none' });
    expect(nameKind({ caption: 'Employed from' })).toMatchObject({ kind: 'date', confidence: 'none' });
    expect(nameKind({ caption: 'to', lead: 'Employed from' })).toMatchObject({ kind: 'date', confidence: 'none' });
    expect(nameKind({ caption: 'Nt', lead: 'Phone' })).toMatchObject({ kind: 'phone', confidence: 'none' });
  });

  it('weighs a bracket after the words only when the words alone name nothing', () => {
    expect(nameKind({ caption: 'Applicant’s name (first, middle, last)' })).toMatchObject({ kind: 'fullName', confidence: 'auto' });
    expect(nameKind({ caption: 'Applicant’s former last name (maiden or married)' })).toMatchObject({ kind: 'lastName', confidence: 'none', others: true });
    expect(nameKind({ caption: '(city, state, zip)', hint: true, lead: 'Address' })).toMatchObject({ kind: 'cityStateZip', confidence: 'auto' });
  });
});

describe('negatedChoice', () => {
  it('ends the second of two choices with its verb', () => {
    expect(negatedChoice('will not submit an application deposit', 'submits')).toBe('will not submit');
    expect(negatedChoice('has not viewed the Property in-person', 'has')).toBe('has not');
    expect(negatedChoice('approved', 'not approved')).toBeUndefined();
    expect(negatedChoice('does not agree to the terms', undefined)).toBeUndefined();
  });
});

describe('calmCaps', () => {
  it('puts words printed in capitals in sentence case, abbreviations as printed', () => {
    expect(calmCaps('HAVE YOU EVER')).toBe('Have you ever');
    expect(calmCaps('RESELLER')).toBe('Reseller');
    expect(calmCaps('SSN')).toBe('SSN');
    expect(calmCaps('TX DL')).toBe('TX DL');
    expect(calmCaps('Name of bank')).toBe('Name of bank');
  });
});

describe('stepTitle', () => {
  it('is the printed caption whole, never the kind of blank', () => {
    const f = field({ kind: 'unknown', label: '', caption: 'Pet’s name and breed' });
    expect(stepTitle(f, [f])).toBe('Pet’s name and breed');
  });

  it('adds the section only when another step has the same title', () => {
    const a = field({ id: 'a', caption: 'Name', section: 'Co-applicant 1', kind: 'fullName', label: 'Name' });
    const b = field({ id: 'b', caption: 'Name', section: 'Co-applicant 2', kind: 'fullName', label: 'Name' });
    const c = field({ id: 'c', caption: 'Phone', section: 'Employer', kind: 'phone', label: 'Phone' });
    expect([a, b, c].map((f) => stepTitle(f, [a, b, c]))).toEqual(['Name · Co-applicant 1', 'Name · Co-applicant 2', 'Phone']);
  });

  it('names a write-in choice by what it answers, and calms capitals', () => {
    const writeIn = field({ section: 'notified', label: '' });
    expect(stepTitle(writeIn, [writeIn])).toBe('Notified');
    const shout = field({ caption: 'RESELLER', kind: 'company', label: 'Company' });
    expect(stepTitle(shout, [shout])).toBe('Reseller');
  });
});

describe('keyboardFor', () => {
  it('brings up the keyboard the kind wants, without the browser’s autofill for someone else’s detail', () => {
    expect(keyboardFor(field({ kind: 'phone', confidence: 'none' }))).toMatchObject({ inputMode: 'tel', autoComplete: 'off' });
    expect(keyboardFor(field({ kind: 'phone', confidence: 'auto' }))).toMatchObject({ inputMode: 'tel', autoComplete: 'tel' });
    expect(keyboardFor(field({ kind: 'money' }))).toMatchObject({ inputMode: 'decimal' });
    expect(keyboardFor(field({ kind: 'ssn' }))).toMatchObject({ inputMode: 'numeric' });
    expect(keyboardFor(field({ kind: 'license' }))).toMatchObject({ autoCapitalize: 'characters' });
  });
});

describe('a blank no saved detail answers', () => {
  it('starts empty in one-click filling and Step by step, even a date or a phone', () => {
    expect(blankValueFor(field({ kind: 'phone', confidence: 'none' }), profile, today)).toBe('');
    expect(blankValueFor(field({ kind: 'date', confidence: 'none', label: 'Date of Birth' }), profile, today)).toBe('');
    expect(blankValueFor(field({ kind: 'phone', confidence: 'auto' }), profile, today)).toBe('512-555-0100');
  });

  it('is offered in the batch picker by its own caption, not with the signer’s blanks of its kind', () => {
    const own = field({ id: 'p0-f0', kind: 'phone', label: 'Phone', confidence: 'auto' });
    const theirs = field({ id: 'p0-f1', kind: 'phone', label: 'Landlord Phone', confidence: 'none', rect: { x: 100, y: 200, w: 150, h: 14 }, baseline: 212 });
    const targets = batchTargets([own, theirs], []);
    expect(targets.find((t) => t.type === 'all' && t.kind === 'phone')?.fields ?? []).not.toContain(theirs);
    expect(targets.find((t) => t.fields.includes(theirs))).toMatchObject({ type: 'one', label: 'Landlord Phone' });
  });

  it('is never what a column header names', () => {
    expect(headerKind('SSN')).toBe('unknown');
    expect(headerKind('Birth Date')).toBe('unknown');
    expect(headerKind('Phone')).toBe('phone');
  });
});
