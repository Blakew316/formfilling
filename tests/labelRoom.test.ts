/**
 * Captions that name their blank from a distance, on synthetic page text: a "Label:" with empty room after
 * it, kept when it is one of a column of such labels even if no saved detail answers it, and a caption
 * ending in ":" whose rule starts further along its row ("Individual Employed:      ________"). Step by step
 * offers each blank under these words; Auto-fill never fills one it has no saved detail for.
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import { classifyLabel } from '../src/engine/classify';
import { tidyCaption } from '../src/engine/rowText';
import type { Field, Rules } from '../src/engine/types';
import { stepTitle } from '../src/ui/guideSteps';
import { box, endOf, pageOf, rule, word } from './fixtures/pageText';

const detect = (page: PageText) => detectFields([page]).fields;
const titles = (fields: Field[]) => fields.map((f) => stepTitle(f, fields));
const withWalls = (page: PageText, v: Rules['v']): PageText => ({ ...page, rules: { ...page.rules!, v } });

describe('a label with empty room after it', () => {
  it('is a blank in a column of labels even when no saved detail answers it, offered and never filled', () => {
    const items = ['Name:', 'Badge Number:', 'Purpose of Visit:'].map((t, i) => word(t, 72, 120 + i * 32, 11));
    const fields = detect(pageOf(items));
    expect(fields.map((f) => [f.caption, f.kind, f.confidence])).toEqual([
      ['Name', 'fullName', 'auto'],
      ['Badge Number', 'unknown', 'suggest'],
      ['Purpose of Visit', 'unknown', 'suggest'],
    ]);
    expect(titles(fields)).toEqual(['Name', 'Badge Number', 'Purpose of Visit']);
  });

  it('reads a label that keeps a bracket or a fifth word, and labels set right-aligned', () => {
    const items = [word('CITY AND ZIP CODE:', 60, 191, 6), word('ATTORNEY FOR (Name):', 49.4, 203, 6)];
    // Right edges line up at 119.6 or so: the column is aligned on the colon.
    items[1] = word('ATTORNEY FOR (Name):', endOf(items[0]) - (endOf(items[1]) - items[1].x), 203, 6);
    const fields = detect(pageOf(items));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([
      ['CITY AND ZIP CODE', 'city'],
      ['ATTORNEY FOR (Name)', 'unknown'],
    ]);
  });

  it('is no blank alone on its page, as a heading, or before a checkbox it names', () => {
    expect(detect(pageOf([word('Badge Number:', 72, 120, 11)]))).toHaveLength(0);
    const heading = [word('Applicant Information:', 72, 100, 11), word('Notes to Applicant:', 72, 130, 11)];
    expect(detect(pageOf(heading))).toHaveLength(0);
    const options = [word('Partnership:', 230, 169, 9), word('Joint Venture:', 380, 169, 9)];
    const squares = options.map((w) => box(endOf(w) + 18, 171, 12));
    expect(detect(pageOf(options, [], squares)).filter((f) => f.source === 'label')).toHaveLength(0);
  });

  it('stops at the wall of its box', () => {
    const city = word('CITY AND ZIP CODE:', 60, 191, 6);
    const branch = word('BRANCH NAME:', 0, 202, 6);
    // Set right-aligned on the colon, as the form sets them.
    const items = [{ ...branch, x: endOf(city) - branch.width }, city];
    const page = withWalls(pageOf(items), [{ x: 200, y1: 150, y2: 240 }]);
    const fields = detect(page);
    expect(fields).toHaveLength(2);
    for (const f of fields) expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(200);
  });

  it('takes the box drawn beside it on its row, though the next row’s box top runs under it', () => {
    // Boxes drawn as walls only, the way flattened field borders come out; the box top under the first label
    // belongs to the row below. "Business Summary" ends like a heading but has its own box.
    const items = [word('Company Legal Name:', 42, 95, 9), word('Company Primary Address:', 42, 109.7, 9), word('Business Summary:', 42, 139, 9)];
    const nameEnd = endOf(items[0]);
    const addressEnd = endOf(items[1]);
    const summaryEnd = endOf(items[2]);
    const walls: Rules['v'] = [
      { x: nameEnd + 4, y1: 85.4, y2: 97.6 },
      { x: 367.6, y1: 85.4, y2: 97.6 },
      { x: addressEnd + 3, y1: 100.4, y2: 112.6 },
      { x: 366.6, y1: 100.4, y2: 112.6 },
      { x: summaryEnd + 6, y1: 129.4, y2: 141.6 },
      { x: 568.6, y1: 129.4, y2: 141.6 },
    ];
    const page = withWalls(pageOf(items, [rule(addressEnd + 3, 366.6, 100.36), rule(summaryEnd + 6, 568.6, 129.36)]), walls);
    const fields = detect(page).sort((a, b) => a.baseline - b.baseline);
    expect(fields.map((f) => f.caption)).toEqual(['Company Legal Name', 'Company Primary Address', 'Business Summary']);
    expect(fields[0].rect.x).toBeCloseTo(nameEnd + 5, 0);
    expect(fields[0].rect.x + fields[0].rect.w).toBeCloseTo(366.6, 0);
    expect(fields[0].rect.y).toBeCloseTo(86.4, 0);
    expect(fields[2].rect.x + fields[2].rect.w).toBeCloseTo(567.6, 0);
  });

  it('leaves a label walled in a cell of its own to the table row it heads', () => {
    const head = word('List all undergraduate schools attended:', 75, 352.7, 10);
    const walls: Rules['v'] = [
      { x: 75.1, y1: 343.3, y2: 354.8 },
      { x: endOf(head) + 0.5, y1: 343.3, y2: 354.8 },
      { x: 581.5, y1: 343.3, y2: 354.8 },
    ];
    expect(detect(withWalls(pageOf([head]), walls)).filter((f) => f.source === 'label')).toHaveLength(0);
  });
});

describe('a label that heads something else', () => {
  it('is no blank when underlined, set larger than the labels, or numbered as a part', () => {
    const under = [word('Address:', 36, 100, 11), word('Phone:', 36, 130, 11)];
    expect(detect(pageOf(under, [rule(36, endOf(under[0]), 101.8)])).map((f) => f.caption)).toEqual(['Phone']);
    const larger = [word('Mailing Address:', 36, 100, 12), word('Name:', 36, 130, 9), word('Phone:', 36, 150, 9)];
    expect(detect(pageOf(larger)).map((f) => f.caption)).toEqual(['Name', 'Phone']);
    const part = [word('A. Applicant Identification:', 36, 100, 11), word('Badge Number:', 36, 124, 11)];
    expect(detect(pageOf(part)).map((f) => f.caption)).toEqual(['Badge Number']);
  });

  it('is no blank where it ends a sentence from the line above', () => {
    const items = [
      word('Applicants are hired on merit, and to keep this application on file the', 36, 100, 10),
      word('City must advise you of:', 36, 112, 10),
      word('Phone:', 36, 136, 10),
    ];
    expect(detect(pageOf(items)).map((f) => f.caption)).toEqual(['Phone']);
  });

  it('is no blank over a box, over checkboxes, or heading empty table rows', () => {
    const over = [word('Contact Person:', 36, 100, 9), word('Name:', 36, 140, 9)];
    const boxed = withWalls(pageOf(over, [rule(36, 290, 101.5), rule(36, 290, 126)]), [{ x: 36, y1: 101.5, y2: 126 }, { x: 290, y1: 101.5, y2: 126 }]);
    expect(detect(boxed).filter((f) => f.source === 'label').map((f) => f.caption)).toEqual(['Name']);
    const via = [word('Contacted employee via:', 36, 150, 9), word('Phone:', 36, 120, 9)];
    const choices = pageOf(via, [], [box(36, 165, 8), box(120, 165, 8)]);
    expect(detect(choices).filter((f) => f.source === 'label').map((f) => f.caption)).toEqual(['Phone']);
    const head = [word('Profession:', 75, 98, 8), word('Issuing Agency:', 247, 98, 8), word('License No.:', 420, 98, 8)];
    const rows = [rule(70, 586, 111.4), rule(70, 586, 132.7), rule(70, 586, 153.8)];
    expect(detect(pageOf(head, rows)).filter((f) => f.source === 'label')).toHaveLength(0);
  });

  it('is no blank heading a column of printed entries', () => {
    const items = [
      word('For this type account:', 38, 417.5, 9),
      word('Give name and SSN of:', 228, 417.5, 9),
      word('1. Individual', 40, 429, 9),
      word('The individual', 205, 429, 9),
      word('Name:', 38, 480, 9),
      word('Phone:', 228, 480, 9),
      word('(include area code)', 228, 491, 7),
      word('School:', 38, 540, 9.5),
      word('Student Email:', 228, 540, 9.5),
      word('Grade Level for School Year', 38, 554.7, 14),
    ];
    expect(detect(pageOf(items)).filter((f) => f.source === 'label').map((f) => f.caption)).toEqual(['Name', 'Phone', 'School', 'Student Email']);
  });

  it('is a blank in a row of labels with words under them, taking the height of its cell', () => {
    const items = [word('LAST NAME:', 40, 460, 10), word('FIRST NAME:', 219, 460, 10), word('MIDDLE NAME:', 399, 460, 10), word('ALL PREVIOUS NAMES:', 40, 486, 10)];
    const rows = [rule(36, 576, 451.3), rule(36, 576, 476.5), rule(36, 576, 502)];
    const fields = detect(pageOf(items, rows)).sort((a, b) => a.baseline - b.baseline || a.rect.x - b.rect.x);
    expect(fields.map((f) => f.caption)).toEqual(['LAST NAME', 'FIRST NAME', 'MIDDLE NAME', 'ALL PREVIOUS NAMES']);
    for (const f of fields.slice(0, 3)) expect(f.rect.y + f.rect.h).toBeCloseTo(475.5, 0);
    expect(fields[3].rect.y + fields[3].rect.h).toBeCloseTo(501, 0);
  });

  it('is no blank beside it when it heads a box drawn as walls only, with the room under it', () => {
    // Set as wide as the form sets them: the room beside the second label is just over 60 points.
    const items = [{ ...word('Student Name and Address:', 56, 283.5, 11), width: 123 }, { ...word('Student Identification Number:', 287, 284.3, 11), width: 138 }];
    const walls: Rules['v'] = [{ x: 298.5, y1: 273.8, y2: 303 }, { x: 486.8, y1: 273.8, y2: 303 }];
    const captions = detect(withWalls(pageOf(items), walls)).filter((f) => f.source === 'label').map((f) => f.caption);
    expect(captions).not.toContain('Student Identification Number');
  });

  it('is a blank beside it when a shorter wall closes its own row inside a taller box', () => {
    const items = [{ ...word('INDIVIDUAL GUARANTOR SIGNATURE:', 37, 466.6, 10), width: 154 }, { ...word('PRINT NAME:', 319, 466.6, 10), width: 53 }];
    const walls: Rules['v'] = [
      { x: 31.4, y1: 457.6, y2: 486.3 },
      { x: 312, y1: 457.6, y2: 486.3 },
      { x: 312, y1: 457.6, y2: 468.8 },
      { x: 580.9, y1: 457.6, y2: 486.3 },
    ];
    const fields = detect(withWalls(pageOf(items), walls)).filter((f) => f.source === 'label');
    expect(fields.map((f) => [f.caption, f.kind])).toContainEqual(['INDIVIDUAL GUARANTOR SIGNATURE', 'signature']);
  });
});

describe('a caption ending in ":" whose rule starts further along its row', () => {
  it('names the rule when nothing stands between them', () => {
    const items = [word('Individual Employed:', 26, 309.6, 9), word('Employer Name:', 26, 328.2, 9), word('Address:', 26, 346.7, 9)];
    const fields = detect(pageOf(items, [rule(145.8, 586.8, 312.5), rule(145.8, 586.8, 331.1), rule(145.8, 586.8, 349.6)]));
    expect(fields.map((f) => [f.caption, f.kind])).toEqual([
      ['Individual Employed', 'unknown'],
      ['Employer Name', 'company'],
      ['Address', 'address'],
    ]);
    for (const f of fields) expect(f.rect.x).toBeCloseTo(145.8, 0);
  });

  it('names the parts of a row whose rules start with "from" and "to" after the row’s caption', () => {
    const items = [word('Dates of Employment:', 26, 365.2, 9), word('from', 148, 365.2, 9), word('to', 278.4, 365.2, 9)];
    const fields = detect(pageOf(items, [rule(145.8, 267.4, 368), rule(276.4, 366.8, 368)]));
    expect(titles(fields)).toEqual(['From · Dates of Employment', 'To · Dates of Employment']);
    expect(fields[0].rect.x).toBeGreaterThan(endOf(items[1]));
  });

  it('keeps a known label’s own fill when its line starts well after it', () => {
    const items = [word('Company:', 72, 120, 11), word('Title:', 72, 160, 11)];
    const fields = detect(pageOf(items, [rule(150, 480, 122), rule(150, 480, 162)]));
    expect(fields.map((f) => [f.kind, f.confidence, Math.round(f.rect.x), Math.round(f.rect.x + f.rect.w)])).toEqual([
      ['company', 'auto', 150, 480],
      ['title', 'auto', 150, 480],
    ]);
  });

  it('leaves a signature line to the words under it, and a tick line to the choice after it', () => {
    const role = word('Landlord:', 36, 500, 10);
    const sign = [role, word('Signature', 160, 514, 8)];
    expect(detect(pageOf(sign, [rule(150, 400, 502)])).map((f) => f.caption)).toEqual(['Signature']);
    // The caption ends 20 points before the tick line, as the form sets it.
    const type = word('Type of work:', 0, 613, 11);
    const ticks = [{ ...type, x: 100 - type.width }, word('Full-time', 166.5, 613, 11)];
    expect(detect(pageOf(ticks, [rule(120.3, 164.7, 616.4)])).map((f) => f.caption)).not.toContain('Type of work');
  });
});

describe('a bracket in a caption', () => {
  it('stays when it lists parts or says what "for" or "by" asks for, and goes when it only instructs', () => {
    expect(tidyCaption('By (Name and Title):').text).toBe('By (Name and Title)');
    expect(tidyCaption('ATTORNEY FOR (Name):').text).toBe('ATTORNEY FOR (Name)');
    expect(tidyCaption('Phone (Optional):').text).toBe('Phone');
  });

  it('keeps "By" from reading as a signature when the bracket asks for a name and title', () => {
    expect(classifyLabel('By (Name and Title):')).toBe('unknown');
    expect(classifyLabel('By:')).toBe('signature');
  });
});
