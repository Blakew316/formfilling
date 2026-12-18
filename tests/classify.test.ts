import { describe, expect, it } from 'vitest';
import { classifyLabel } from '../src/engine/classify';

describe('classifyLabel', () => {
  it('reads middle initial as printed and as scans misread it', () => {
    for (const label of ['M.I.', 'MI', 'M. I.', 'Middle Initial', 'Ml.', 'M.l.', 'M1', 'M|']) expect(classifyLabel(label), label).toBe('middleInitial');
  });

  it('does not take other short labels for a middle initial', () => {
    for (const label of ['Mile', 'MLS', 'Mail']) expect(classifyLabel(label), label).not.toBe('middleInitial');
  });
});
