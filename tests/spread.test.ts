/**
 * Where a typed answer goes besides its own blank (spreadTo, src/engine/autofill.ts) and what it teaches the
 * saved details (learnsFrom). Workspace's commitText asks both once an edit ends, in Step by step as well.
 */
import { describe, expect, it } from 'vitest';
import { blankValueFor, isOthersFor, learnsFrom, spreadTo } from '../src/engine/autofill';
import { detectFields } from '../src/engine/detect';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, FieldKind, Item } from '../src/engine/types';
import { guideSteps } from '../src/ui/guideSteps';
import { pageOf, rule, word } from './fixtures/pageText';

function field(id: string, page: number, y: number, kind: FieldKind, extra: Partial<Field> = {}): Field {
  return { id, page, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore', ...extra };
}

const typed = (f: Field, value: string): Item => ({ id: `t-${f.id}`, type: 'text', page: f.page, x: f.rect.x, y: f.rect.y, fontSize: 11, text: value, fieldId: f.id });
const saved: Profile = { ...EMPTY_PROFILE, fullName: 'Avery Stone', phone: '512-555-0100' };
const ids = (fields: Field[]) => fields.map((f) => f.id);

/** The contact rows of a Texas rental application (TXR-2003, page 1) as printed: three phone lines, one e-mail. */
function contactRows() {
  const words = [word('E-mail', 28.8, 262.6), word('Home Phone', 338.4, 262.6), word('Work Phone', 28.8, 274.6), word('Mobile/Pager', 338.4, 274.6)];
  const rules = [rule(61, 335, 264), rule(400, 576, 264), rule(86, 334, 276), rule(400, 576, 276)];
  const found = detectFields([pageOf(words, rules)]);
  const named = (caption: string) => found.fields.find((f) => f.caption === caption)!;
  return { ...found, home: named('Home Phone'), mobile: named('Mobile/Pager') };
}

describe('where a typed answer is also written', () => {
  it('writes it in the blanks that repeat its blank on other pages', () => {
    const header = [0, 1, 2].map((page) => field(`p${page}-f0`, page, 40, 'fullName', { label: 'Tenant', repeatKey: 'k' }));
    const fields = [...header, field('p0-f1', 0, 300, 'date', { label: 'Tenant', repeatKey: 'k' })];
    expect(ids(spreadTo(header[0], { fields, blocks: [], profile: saved, taken: new Set([header[0].id]) }))).toEqual(['p1-f0', 'p2-f0']);
  });

  it('leaves a repeat alone once something is on it, or the PDF itself has it written on', () => {
    const header = [0, 1, 2].map((page) => field(`p${page}-f0`, page, 40, 'fullName', { label: 'Tenant', repeatKey: 'k', filled: page === 2 }));
    expect(spreadTo(header[0], { fields: header, blocks: [], profile: saved, taken: new Set([header[0].id, header[1].id]) })).toEqual([]);
  });

  it('keeps the other party’s answer off the signer’s repeat, and the signer’s off theirs', () => {
    const mine = field('p0-f0', 0, 40, 'fullName', { repeatKey: 'k' });
    const theirs = field('p1-f0', 1, 40, 'fullName', { repeatKey: 'k', otherParty: true });
    const input = { fields: [mine, theirs], blocks: [], profile: saved, taken: new Set<string>() };
    expect(spreadTo(mine, input)).toEqual([]);
    expect(spreadTo(theirs, input)).toEqual([]);
  });

  it('does not write a first-typed phone in the form’s other phone blank', () => {
    const { fields, blocks, home, mobile } = contactRows();
    // Both are the applicant's own, and nothing is saved yet: the home phone is the first phone typed.
    expect([home, mobile].map((f) => `${f.kind}/${f.confidence}`)).toEqual(['phone/auto', 'phone/auto']);
    expect(spreadTo(home, { fields, blocks, profile: EMPTY_PROFILE, taken: new Set([home.id]) })).toEqual([]);
  });

  it('leaves that blank a step, starting with the phone just learned', () => {
    const { fields, blocks, home, mobile } = contactRows();
    const answer = typed(home, '512-555-0100');
    const copies = spreadTo(home, { fields, blocks, profile: EMPTY_PROFILE, taken: new Set([home.id]) }).map((f) => typed(f, '512-555-0100'));
    const steps = guideSteps({ fields, items: [answer, ...copies], isOthers: isOthersFor(blocks, EMPTY_PROFILE) });
    expect(ids(steps)).toContain(mobile.id);
    expect(blankValueFor(mobile, { ...EMPTY_PROFILE, phone: '512-555-0100' }, new Date(2026, 11, 20))).toBe('512-555-0100');
  });

  it('nor in a blank captioned the same: "Phone" under another heading asks about someone else', () => {
    const own = field('p1-f0', 1, 100, 'phone', { label: 'Phone', caption: 'Phone Number', section: 'Rental Application' });
    const contact = field('p3-f0', 3, 100, 'phone', { label: 'Phone', caption: 'Phone Number', section: 'Emergency Contact' });
    expect(spreadTo(own, { fields: [own, contact], blocks: [], profile: EMPTY_PROFILE, taken: new Set([own.id]) })).toEqual([]);
  });
});

describe('what a typed answer teaches the saved details', () => {
  const phone = field('p0-f0', 0, 100, 'phone', { label: 'Home Phone' });

  it('remembers the first answer of a kind the saved details keep', () => {
    expect(learnsFrom(phone, [], EMPTY_PROFILE)).toBe('phone');
    expect(learnsFrom(field('p0-f1', 0, 140, 'company'), [], saved)).toBe('company');
  });

  it('keeps the saved detail once there is one', () => {
    expect(learnsFrom(phone, [], saved)).toBeUndefined();
  });

  it('learns nothing from a blank about someone else, or one no saved detail answers', () => {
    expect(learnsFrom({ ...phone, confidence: 'none' }, [], EMPTY_PROFILE)).toBeUndefined();
    expect(learnsFrom({ ...phone, otherParty: true }, [], EMPTY_PROFILE)).toBeUndefined();
    expect(learnsFrom(field('p0-f2', 0, 180, 'date'), [], EMPTY_PROFILE)).toBeUndefined();
    expect(learnsFrom(field('p0-f3', 0, 220, 'ssn'), [], EMPTY_PROFILE)).toBeUndefined();
  });
});
