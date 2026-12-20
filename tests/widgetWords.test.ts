/**
 * The words Step by step finds for a fillable PDF's own fields (src/ui/widgetWords.ts, src/ui/printedNames.ts,
 * src/ui/widgetTitle.ts): a field's name or tooltip made a title, an export value read as words, the words printed
 * round a field (a label left of it, a caption over it, an option's words right of its box, a group's question), and
 * what a step is finally called, all on made-up names, tooltips and lines of print.
 */
import { describe, expect, it } from 'vitest';
import type { FormWidget, Rect, WidgetType } from '../src/engine/types';
import type { TextLine } from '../src/ui/guideQuestion';
import { pageRects, widgetSteps } from '../src/ui/widgetSteps';
import { stepWords } from '../src/ui/widgetTitle';
import { asTitle, nameWords, namedThing, namesPart, sentences, tooltipWords, valueWords } from '../src/ui/widgetWords';
import { groupQuestion, wordsAbove, wordsLeftOf, wordsRightOf } from '../src/ui/printedNames';

/** A line of print, five points a character unless its right end is given. */
const line = (x: number, baseline: number, text: string, right = x + text.length * 5): TextLine => ({ x, right, baseline, text, size: 10 });
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

let n = 0;
function widget(name: string, type: WidgetType, r: Rect, extra: Partial<FormWidget> = {}): FormWidget {
  return { id: `p0-w${n++}`, page: 0, rect: r, name, type, kind: 'unknown', label: '', value: '', ...extra };
}

describe('nameWords', () => {
  it('reads a name made of words, and nothing from a name that holds none', () => {
    expect(nameWords('legalName')).toEqual({ text: 'Legal name', weak: false });
    expect(nameWords('OldPrior_Bank Name')).toEqual({ text: 'Old prior bank name', weak: false });
    expect(nameWords('phoneNumber[full]')?.text).toBe('Phone number');
    expect(nameWords('topmostSubform[0].Page1[0].f1_01[0]')).toBeNull();
    expect(nameWords('Text18')).toBeNull();
    expect(nameWords('Check Box3')).toBeNull();
    expect(nameWords('1Are26')).toBeNull();
  });

  it('calms a name in capitals and keeps short forms in them', () => {
    expect(nameWords('PRIMARY REGISTRANT SEX')?.text).toBe('Primary registrant sex');
    expect(nameWords('usgContact')?.text).toBe('USG contact');
    expect(nameWords('applicantSSN')?.text).toBe('Applicant SSN');
  });

  it('calls a name cut short or a single short word weak', () => {
    expect(nameWords('numberOf33')).toEqual({ text: 'Number of', weak: true });
    expect(nameWords('No')?.weak).toBe(true);
  });
});

describe('sentences and titles', () => {
  it('splits sentences, not after a short form, an item number or inside brackets', () => {
    expect(sentences('1 Name of entity/individual. An entry is required. (For a sole proprietor. See below.)')).toEqual([
      '1 Name of entity/individual.',
      'An entry is required.',
      '(For a sole proprietor. See below.)',
    ]);
    expect(sentences('Apt. no. and street')).toEqual(['Apt. no. and street']);
    expect(sentences('Page 1. 1a. Name shown on tax return.')).toEqual(['Page 1. 1a. Name shown on tax return.']);
  });

  it('takes from an instruction the thing it asks for', () => {
    expect(namedThing('Enter your name as shown on your income tax return')).toBe('name as shown on your income tax return');
    expect(namedThing("If a joint return, enter spouse's name")).toBe("spouse's name");
    expect(namedThing('If yes, explain')).toBe('If yes, explain');
    expect(namedThing('Check the appropriate box for federal tax classification of the entity whose name is entered on line 1')).toBe('federal tax classification of the entity');
    expect(namedThing('check this box if you have any foreign partners')).toBe('any foreign partners');
  });

  it('makes a title without brackets that say how, leader dots or a closing colon, in sentence case', () => {
    expect(asTitle('Exempt payee code (if any)')).toBe('Exempt payee code');
    expect(asTitle('Total income . . . . . . . 7')).toBe('Total income');
    expect(asTitle('City:')).toBe('City');
    expect(asTitle('PRIMARY REGISTRANT FORMER NAME')).toBe('Primary registrant former name');
    expect(asTitle('NYS driver license ID number of PRIMARY REGISTRANT')).toBe('NYS driver license ID number of primary registrant');
    expect(asTitle('(a)')).toBe('');
  });
});

describe('tooltipWords', () => {
  it('names the thing a tooltip asks for, past item numbers, notes and headings', () => {
    expect(tooltipWords('Enter your name as shown on your income tax return.')).toBe('Name as shown on your income tax return');
    expect(tooltipWords('Page 1. 1a. Name shown on tax return. If a joint return, enter the name shown first.')).toBe('Name shown on tax return');
    expect(tooltipWords("2a. If a joint return, enter spouse's name shown on tax return.")).toBe("Spouse's name shown on tax return");
    expect(tooltipWords('Caution. Do not sign this form unless all lines are completed. Signature of taxpayer(s).')).toBe('Signature of taxpayer(s)');
    expect(tooltipWords('Sign Here. Phone number of taxpayer on line 1a or 2a.')).toBe('Phone number of taxpayer on line 1a or 2a');
    expect(tooltipWords('Title (if line 1a above is a corporation, partnership, estate, or trust)')).toBe('Title');
    expect(tooltipWords('Old/Prior_Name on Account')).toBe('Old/Prior Name on Account');
    expect(tooltipWords('')).toBe('');
    expect(tooltipWords('See instructions.')).toBe('');
  });

  it('tells a tooltip that names one part of an answer', () => {
    expect(namesPart('2 digit month')).toBe(true);
    expect(namesPart('Area code')).toBe(true);
    expect(namesPart('Year or period requested')).toBe(false);
  });
});

describe('valueWords', () => {
  it('reads an encoded export value, and nothing from a bare one', () => {
    expect(valueWords('8:percentage:28a:percentage:29:plus:Contract:plus:Award')).toBe('8(a) Contract Award');
    expect(valueWords('Passenger_Plates')).toBe('Passenger Plates');
    expect(valueWords('M (Male)')).toBe('M (Male)');
    expect(valueWords('1')).toBe('');
    expect(valueWords('Choice2')).toBe('');
    expect(valueWords('On')).toBe('');
    expect(valueWords('Yes')).toBe('');
    expect(valueWords('Yes', true)).toBe('Yes');
  });
});

describe('printed words round a field', () => {
  it('reads a label right beside a field, sure of it with a colon', () => {
    const field = rect(120, 100, 200, 14);
    expect(wordsLeftOf(field, [line(70, 111, 'City:', 100)])).toMatchObject({ text: 'City', strong: true });
    // Far off without a colon: not its label.
    expect(wordsLeftOf(field, [line(20, 111, 'Notes', 45)])).toBeNull();
  });

  it('leaves a line that is the caption of the field under it', () => {
    const self = rect(390, 286, 186, 38);
    const under = rect(60, 300, 320, 14);
    expect(wordsLeftOf(self, [line(60, 296, '6 City, state, and ZIP code', 380)], [self, under])).toBeNull();
  });

  it('names a worksheet line by its words, or by its number when its words began above', () => {
    const field = rect(500, 200, 60, 12);
    expect(wordsLeftOf(field, [line(60, 210, '2a Enter the amount from line 1 . . . . . . . . 2a', 495)])?.text).toBe('Amount from line 1');
    expect(wordsLeftOf(field, [line(60, 210, 'the worksheet below . . . . . . . . . 3(a) $', 495)])?.text).toBe('Line 3(a)');
  });

  it('reads the caption over a field from its first sentence, across two lines', () => {
    const field = rect(60, 118, 500, 14);
    const lines = [line(58, 104, '1 Name of entity/individual. An entry is required. (For a sole proprietor or disregarded'), line(58, 113, 'entity, enter the owner’s name on line 1.)')];
    expect(wordsAbove(field, lines)?.text).toBe('Name of entity/individual');
    expect(wordsAbove(field, [line(58, 60, 'Far above')])).toBeNull();
  });

  it('reads an option right of its box, up to the next box on the row', () => {
    const a = rect(73, 200, 8, 8);
    const b = rect(221, 200, 8, 8);
    const lines = [line(85, 207, 'Individual/sole proprietor   C corporation', 300)];
    expect(wordsRightOf(a, lines, [a, b])?.text).toBe('Individual/sole proprietor');
    expect(wordsRightOf(rect(73, 300, 8, 8), lines, [])).toBeNull();
  });

  it('reads the question over a group of boxes and whether it says to check one', () => {
    const boxes = [rect(73, 200, 8, 8), rect(200, 200, 8, 8)];
    const lines = [
      line(58, 182, '3a Check the appropriate box for federal tax classification of the entity/individual whose name is'),
      line(58, 191, 'entered on line 1. Check only one of the following seven boxes.'),
    ];
    expect(groupQuestion(boxes, lines)).toMatchObject({ text: 'Federal tax classification of the entity/individual', one: true });
    expect(groupQuestion(boxes, [])).toBeNull();
  });
});

describe('stepWords', () => {
  it('titles a field the file names nothing by the words printed over it, and waits for them', () => {
    const w = widget('topmostSubform[0].Page1[0].f1_01[0]', 'text', rect(60, 118, 500, 14));
    const [step] = widgetSteps([w]);
    const lines = [line(58, 104, '1 Name of entity/individual. An entry is required.')];
    expect(stepWords(step, undefined, [w.rect])).toMatchObject({ title: '', known: false });
    const words = stepWords(step, lines, [w.rect]);
    expect(words).toMatchObject({ title: 'Name of entity/individual', known: true });
    expect(words.rect).not.toBeNull();
    // No words printed for it: what it takes, never "Blank".
    expect(stepWords(step, [], [w.rect]).title).toBe('Text');
  });

  it('keeps a tooltip title without waiting for the page', () => {
    const w = widget('f1_02[0]', 'text', rect(60, 140, 500, 14), { label: 'Business name/disregarded entity name, if different from above.' });
    const [step] = widgetSteps([w]);
    expect(stepWords(step, undefined, [w.rect])).toMatchObject({ title: 'Business name/disregarded entity name, if different from above', known: true });
  });

  it('names sibling boxes by the question over them and each option by the words right of it', () => {
    const widgets = [widget('c1_1[0]', 'checkbox', rect(73, 200, 8, 8), { exportValue: '1' }), widget('c1_1[1]', 'checkbox', rect(200, 200, 8, 8), { exportValue: '2' })];
    const [step] = widgetSteps(widgets);
    const lines = [
      line(58, 182, '3a Check the appropriate box for federal tax classification. Check only one of the following seven boxes.'),
      line(85, 207, 'Individual/sole proprietor', 190),
      line(212, 207, 'C corporation', 280),
    ];
    const words = stepWords(step, lines, pageRects(widgets, 0));
    expect(words).toMatchObject({ title: 'Federal tax classification', options: ['Individual/sole proprietor', 'C corporation'], one: true, known: true });
    // Nothing printed: numbered options under "Check any".
    expect(stepWords(step, [], pageRects(widgets, 0))).toMatchObject({ title: 'Check any', options: ['Option 1', 'Option 2'], one: false });
  });

  it('names a box alone by the words beside it, with a question printed over it as its caption', () => {
    const w = widget('Check Box7', 'checkbox', rect(60, 300, 9, 9));
    const [step] = widgetSteps([w]);
    const lines = [line(60, 288, 'Do you rent?'), line(73, 308, 'I rent this home', 150)];
    expect(stepWords(step, lines, [w.rect])).toMatchObject({ title: 'I rent this home', caption: 'Do you rent?' });
  });

  it('titles a signature field by its kind at once, not by a label printed near it, unless the file names it', () => {
    const sig = widget('Sig', 'signature', rect(300, 600, 200, 24), { kind: 'signature' });
    const own = widget('Applicant Signature', 'signature', rect(300, 650, 200, 24), { kind: 'signature' });
    const [step, named] = widgetSteps([sig, own]);
    const lines = [line(240, 616, 'Date:', 268)];
    expect(stepWords(step, undefined, [sig.rect])).toMatchObject({ title: 'Signature', known: true, rect: null });
    expect(stepWords(step, lines, [sig.rect])).toMatchObject({ title: 'Signature', rect: null });
    expect(stepWords(named, lines, [own.rect]).title).toBe('Applicant signature');
  });

  it('numbers later answers in a row after the first one when they have no words of their own', () => {
    const parts = [2, 2, 4, 2, 2, 4].map((ml, i) => widget(`f1_${40 + i}[0]`, 'text', rect(100 + i * 50, 586, 40, 14), { maxLength: ml }));
    const steps = widgetSteps(parts);
    expect(steps).toHaveLength(2);
    const lines = [line(98, 575, '9 Year or period requested')];
    const head = stepWords(steps[0], lines, pageRects(parts, 0));
    expect(head.title).toBe('Year or period requested');
    expect(stepWords(steps[1], lines, pageRects(parts, 0), head).title).toBe('Year or period requested · 2');
  });
});
