/**
 * Taking in the stored copy of a document another window saved: what this window did meanwhile stays,
 * and the other window's changes come in.
 */
import { describe, expect, it } from 'vitest';
import type { Content } from '../src/state/editor';
import type { TextItem } from '../src/engine/types';
import { sameBytes, takeStored } from '../src/ui/useOtherWindow';

const text = (id: string, t: string): TextItem => ({ id, type: 'text', page: 0, x: 10, y: 10, fontSize: 11, text: t });

describe('takeStored', () => {
  const before: Content = { items: [text('a', 'Acme')], formValues: { State: 'TX' } };

  it('takes the stored copy as it is when nothing changed here', () => {
    const stored: Content = { items: [text('a', 'Acme'), text('b', 'Austin')], formValues: { State: 'TX' } };
    expect(takeStored(before, before, stored)).toBe(stored);
  });

  it('keeps what was done here while the stored copy was read, with the other window’s changes', () => {
    const mine: Content = { items: [text('a', 'Acme'), text('c', '78701')], formValues: { State: 'TX' } };
    const stored: Content = { items: [text('a', 'Acme'), text('b', 'Austin')], formValues: { State: 'OR' } };
    const out = takeStored(before, mine, stored);
    expect(out.items.map((it) => it.id).sort()).toEqual(['a', 'b', 'c']);
    expect(out.formValues.State).toBe('OR');
  });

  it('lets this window win where both changed the same thing', () => {
    const mine: Content = { items: [text('a', 'Acme Inc')], formValues: { State: 'TX' } };
    const stored: Content = { items: [text('a', 'Acme LLC')], formValues: { State: 'TX' } };
    expect((takeStored(before, mine, stored).items[0] as TextItem).text).toBe('Acme Inc');
  });
});

describe('sameBytes', () => {
  it('compares contents', () => {
    expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(sameBytes(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });
});
