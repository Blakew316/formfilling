import { describe, expect, it } from 'vitest';
import { captionLabel, classifyBlank, classifyLabel } from '../src/engine/classify';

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

describe('captions that list parts or name someone else', () => {
  const kind = (caption: string) => classifyBlank(`${caption}:`, '');

  it('reads a name asked for in its parts as the whole name', () => {
    expect(kind('First, Middle, Last Name').kind).toBe('fullName');
    expect(kind('Your name (first name, initial, and last name)').kind).toBe('fullName');
    expect(kind('Name (Last, First, M.I.)').kind).toBe('fullName');
    expect(kind('First name and middle initial').kind).toBe('firstName');
    expect(kind('Middle name').kind).toBe('unknown');
  });

  it('reads a whole address on one line, unless a name is asked too', () => {
    expect(kind('Address (number, street, and apt. or suite no.), city, state, and ZIP code').kind).toBe('address');
    expect(kind('Address and ZIP code').kind).toBe('address');
    expect(kind('Current name, address (including apt., room, suite, or inmate no.), city, state, and ZIP code').kind).toBe('unknown');
    expect(kind('Taxpayer name and address').kind).toBe('unknown');
    expect(kind('Name and title').kind).toBe('unknown');
  });

  it('does not read a question or a thing\'s name as a detail', () => {
    expect(kind('State the nature of such treatments').kind).toBe('unknown');
    expect(kind('State').kind).toBe('state');
    expect(kind('State/Province').kind).toBe('state');
    expect(kind('Branch Name').kind).toBe('unknown');
    expect(kind('Project Name').kind).toBe('unknown');
    expect(kind('If yes, please list County and officer’s name').kind).toBe('unknown');
  });

  it('marks details that belong to someone else', () => {
    for (const caption of ['Requester’s name', 'Decedent’s name', 'Designee’s telephone number', 'Physician’s phone', 'School address']) {
      const c = kind(caption);
      expect(c.others, caption).toBe(true);
      expect(c.confidence, caption).not.toBe('auto');
    }
  });
});
