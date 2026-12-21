/** Finding 6: the blank a detail was learned from corrects it. Fails at 409e9cc (the fourth argument does not exist), passes with the fix. */
import { describe, expect, it } from 'vitest';
import { learnsFrom } from '../src/engine/autofill';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Field, FieldKind } from '../src/engine/types';

function field(id: string, y: number, kind: FieldKind, extra: Partial<Field> = {}): Field {
  return { id, page: 0, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore', ...extra };
}

describe('a saved detail and the blank it was learned from', () => {
  const home = field('p0-f0', 100, 'phone', { label: 'Home Phone' });
  const mobile = field('p0-f1', 140, 'phone', { label: 'Mobile' });
  const saved: Profile = { ...EMPTY_PROFILE, phone: '512-555-0100' };
  const learn = learnsFrom as (...args: unknown[]) => string | undefined;

  it('is corrected by an answer changed in that blank, and by no other', () => {
    const taught = new Map([['phone', home.id]]);
    expect(learn(home, [], saved, taught)).toBe('phone');
    expect(learn(mobile, [], saved, taught)).toBeUndefined();
    expect(learn(home, [], saved)).toBeUndefined();
    expect(learn({ ...home, otherParty: true }, [], saved, taught)).toBeUndefined();
  });
});
