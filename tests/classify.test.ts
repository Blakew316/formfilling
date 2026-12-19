import { describe, expect, it } from 'vitest';
import { captionLabel, classifyLabel } from '../src/engine/classify';

describe('classifyLabel', () => {
  it('reads middle initial as printed and as scans misread it', () => {
    for (const label of ['M.I.', 'MI', 'M. I.', 'Middle Initial', 'Ml.', 'M.l.', 'M1', 'M|']) expect(classifyLabel(label), label).toBe('middleInitial');
  });

  it('does not take other short labels for a middle initial', () => {
    for (const label of ['Mile', 'MLS', 'Mail']) expect(classifyLabel(label), label).not.toBe('middleInitial');
  });
});

describe('captionLabel', () => {
  it('keeps abbreviations in capitals and small words in lower case', () => {
    expect(captionLabel('SSN')).toBe('SSN');
    expect(captionLabel('ZIP:')).toBe('ZIP');
    expect(captionLabel('DATE OF BIRTH')).toBe('Date of Birth');
    expect(captionLabel('P.O. BOX')).toBe('P.O. Box');
    expect(captionLabel('M.I.')).toBe('M.I.');
    expect(captionLabel('DOB')).toBe('DOB');
    expect(captionLabel('Agent/Referred By')).toBe('Agent/Referred by');
    expect(captionLabel('REASON FOR LEAVING')).toBe('Reason for Leaving');
    expect(captionLabel("DRIVER'S LICENSE #")).toBe("Driver's License #");
    expect(captionLabel('DATE IN')).toBe('Date In');
  });
});
