/**
 * The words printed round a fillable PDF's own fields that name them in Step by step (src/ui/printedNames.ts), how a
 * step reads them (src/ui/widgetTitle.ts), and where a choice falls in reading order (src/ui/widgetSteps.ts), on
 * made-up lines of print shaped like the tax and licence forms the guide meets: leader dots set as runs of their own,
 * worksheet line numbers, labels in a narrow column, questions set across the page over Yes / No boxes.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FormWidget, Rect, WidgetType } from '../src/engine/types';
import { readsAcross, type TextLine } from '../src/ui/guideQuestion';
import { guideSteps } from '../src/ui/guideSteps';
import { checkWhen, columnHead, firstClause, groupQuestion, paragraphLeft, wordsAbove, wordsLeftOf } from '../src/ui/printedNames';
import { widgetSteps } from '../src/ui/widgetSteps';
import { stepWords } from '../src/ui/widgetTitle';
import { asTitle, nameWords, namedThing, sentences, tooltipWords, valueWords } from '../src/ui/widgetWords';

vi.mock('../src/ui/textMetrics', () => ({
  DOC_FONT: 'Helvetica',
  DOC_LINE_HEIGHT: 1.2,
  MIN_FIT_SIZE: 8,
  baselineRatio: () => 0.9,
  textWidth: (s: string, size: number) => s.length * size * 0.5,
  fitFontSize: (_s: string, _w: number, preferred: number) => preferred,
  overflows: () => false,
}));

/** A line of print in 7-point type, three and a half points a character unless its right end is given. */
const line = (x: number, baseline: number, text: string, right = x + text.length * 3.5, size = 7): TextLine => ({ x, right, baseline, text, size });
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
let n = 0;
function widget(name: string, type: WidgetType, r: Rect, extra: Partial<FormWidget> = {}): FormWidget {
  return { id: `p0-w${n++}`, page: 0, rect: r, name, type, kind: 'unknown', label: '', value: '', ...extra };
}
/** Leader dots set one run each, as tax forms print them, from `from` to `to` on a baseline. */
const dots = (from: number, to: number, baseline: number) => Array.from({ length: Math.floor((to - from) / 12) }, (_, i) => line(from + i * 12, baseline, '.', from + i * 12 + 2));

describe('labels left of a field', () => {
  it('reads a label joined to the field by leader dots set as runs of their own', () => {
    const field = rect(417.6, 192, 28.8, 11);
    const lines = [line(86.4, 200.5, 'LLC. Enter the tax classification (C = C corporation, S = S corporation, P = Partnership)', 358.5), ...dots(372, 420, 200.5)];
    expect(wordsLeftOf(field, lines)).toMatchObject({ text: 'Tax classification', strong: true });
  });

  it('passes over a closing instruction and joins a label set over several short lines of a column', () => {
    const fatca = rect(500.6, 228, 75.4, 12);
    const column = [line(457.6, 217.6, 'Exemption from Foreign Account Tax', 574.3), line(457.6, 226, 'Compliance Act (FATCA) reporting', 565.5), line(458, 235, 'code (if any)', 496)];
    expect(wordsLeftOf(fatca, column)?.text).toBe('Exemption from Foreign Account Tax Compliance Act reporting code');
    const box = rect(440.6, 263, 8, 8);
    const para = [line(73.6, 270, 'this box if you have any foreign partners, owners, or beneficiaries. See instructions .', 338), ...dots(348, 436, 270)];
    expect(wordsLeftOf(box, para)?.text).toBe('Any foreign partners, owners, or beneficiaries');
  });

  it('names a worksheet field by the line number printed on its own before it, past a dollar sign in the amount column', () => {
    const field = rect(417.6, 474.5, 64, 11);
    const lines = [line(136.8, 472.6, '(a) Multiply the number of qualifying children under age 17', 381.6, 9), line(151.2, 483.4, 'by $2,300', 191, 9), ...dots(204, 374, 483.4), line(391.9, 483.4, '3(a) $', 416.5, 9)];
    expect(wordsLeftOf(field, lines)).toMatchObject({ text: 'Line 3(a)', strong: true });
    const total = rect(511.2, 228.5, 64.8, 11);
    const row = [line(50.4, 237.4, 'f', 53.4, 9), line(64.8, 237.4, 'Add lines 8b and 8e. Enter the result here . . . . . .', 398.5, 9), line(410, 237.4, '8f $', 430.9, 9), line(505.1, 236.9, '$', 510.1, 9)];
    expect(wordsLeftOf(total, row)?.text).toBe('Line 8f');
    // Words that begin the line name it.
    const own = [line(50.4, 237.4, '1a Amount you would have entered in Step 3(a) of Form W-4 . . . .', 398.5, 9), line(410, 237.4, '1a $', 430.9, 9)];
    expect(wordsLeftOf(total, own)?.text).toBe('Amount you would have entered in Step 3(a) of Form W-4');
  });
});

describe('captions over a field', () => {
  it('stops at the caption of what is over it and at a line starting in another column', () => {
    const employer = rect(94.6, 726, 293.5, 29.5);
    const lines = [line(102.8, 710.3, 'Employee’s signature (This form is not valid unless you sign it.)', 331.7, 8), line(97.6, 723.7, 'Employer’s name and address', 206.4, 8)];
    expect(wordsAbove(employer, lines)?.text).toBe('Employer’s name and address');
    const ein = rect(469, 744, 107, 11.5);
    const cell = [line(462.8, 710.2, 'Date', 480.7, 8), line(474, 723.7, 'Employer identification', 555.6, 8), line(474, 732.7, 'number (EIN)', 520.5, 8)];
    expect(wordsAbove(ein, cell)?.text).toBe('Employer identification number');
  });

  it('takes the caption over a field before a heading set larger beside it', () => {
    const w = widget('topmostSubform[0].Page1[0].Step1a[0].f1_03[0]', 'text', rect(94.6, 118, 379.9, 13.5));
    const [step] = widgetSteps([w]);
    const lines = [line(36, 122.6, 'Personal', 76.8, 10), line(97.6, 115, 'Address', 123.5), line(36, 134.1, 'Information', 89.5, 10)];
    expect(stepWords(step, lines, [w.rect]).title).toBe('Address');
  });
});

describe('a table of fields', () => {
  it('names a later column by the words that begin its row and captions it with its column’s header', () => {
    const lines = [
      line(144, 461.2, 'Old/Prior Address Information:', 255, 8),
      line(393.5, 460.4, 'New Address Information:', 488, 8),
      line(37.3, 484.5, 'Address:', 77.4, 10),
      line(56.3, 512.2, 'City:', 76.7, 10),
    ];
    const ws = [
      widget('Text40', 'text', rect(80, 468.3, 236.9, 27.3)),
      widget('Text42', 'text', rect(320.1, 468.3, 236.9, 27.3)),
      widget('Text41', 'text', rect(80, 497.7, 236.9, 27.3)),
      widget('Text43', 'text', rect(320.1, 497.7, 236.9, 27.3)),
    ];
    const steps = widgetSteps(ws);
    const words = steps.map((s) => stepWords(s, lines, ws.map((w) => w.rect)));
    expect(words.map((w) => w.title)).toEqual(['Address', 'Address', 'City', 'City']);
    expect(words.map((w) => w.caption)).toEqual(['', 'New Address Information', '', 'New Address Information']);
  });

  it('names the rows of a table whose rows are not labelled by the column’s header, numbered from the top', () => {
    const lines = [line(66.1, 385.7, 'First Name', 105.8, 9), line(167.5, 385.7, 'Last Name', 206, 9), line(300, 60, 'OMB No. 1545-0003', 380, 7)];
    const ws = [0, 1, 2].flatMap((i) => [widget(`Text${2 * i}`, 'text', rect(36.7, 410.4 + i * 22.5, 101.6, 22)), widget(`Text${2 * i + 1}`, 'text', rect(139.4, 410.4 + i * 22.5, 99.6, 22))]);
    const rects = ws.map((w) => w.rect);
    expect(columnHead(rects[2], lines, rects)).toMatchObject({ head: { text: 'First Name' }, row: 2, rows: 3 });
    const titles = widgetSteps(ws).map((s) => stepWords(s, lines, rects).title);
    expect(titles).toEqual(['First Name · 1', 'Last Name · 1', 'First Name · 2', 'Last Name · 2', 'First Name · 3', 'Last Name · 3']);
    // The form's own particulars printed over a column name none of its fields.
    expect(columnHead(rect(300, 70, 80, 14), lines, [])).toBeNull();
  });

  it('leaves a field alone when the field before it on the row is not named by words beside it', () => {
    const lines = [line(37.3, 484.5, 'Address:', 77.4, 10)];
    const ws = [widget('Text1', 'text', rect(250, 468.3, 60, 27.3)), widget('Text2', 'text', rect(320.1, 468.3, 236.9, 27.3))];
    const [, second] = widgetSteps(ws);
    expect(stepWords(second, lines, ws.map((w) => w.rect)).title).toBe('Text');
  });
});

describe('a box alone', () => {
  it('is named by the clause that says when to check it, either way round', () => {
    expect(checkWhen('(c) If there are only two jobs total, you may check this box. Do the same on Form W-4 for the other job.')).toBe('Only two jobs total');
    expect(checkWhen('and you are providing this form to a partnership, check this box if you have any foreign partners, owners, or beneficiaries.')).toBe('Any foreign partners, owners, or beneficiaries');
    expect(checkWhen('Married filing jointly')).toBe('');
    expect(firstClause('I claim exemption from withholding for 2027, and I certify that I meet both conditions.')).toBe('I claim exemption from withholding for 2027');
    expect(firstClause('See instructions on page 3, then sign.')).toBe('');
  });

  it('reads the paragraph a box closes and names the box from it', () => {
    const box = rect(564, 398, 8, 8);
    const lines = [
      line(122.4, 383.8, '(c) If there are only two jobs total, you may check this box. Do the same on Form W-4 for the other job. This', 556.6, 9),
      line(136.8, 394.6, 'option is generally more accurate than Step 2(b) if pay at the lower paying job is more than half of the pay at', 570.2, 9),
      line(136.8, 405.4, 'the higher paying job. Otherwise, Step 2(b) is more accurate . . . . . . . . . . . .', 554.5, 9),
    ];
    expect(paragraphLeft(box, lines)).toMatchObject({ lines: 3 });
    const w = widget('topmostSubform[0].Page1[0].c1_2[0]', 'checkbox', box, { exportValue: '1' });
    const [step] = widgetSteps([w]);
    expect(stepWords(step, lines, [w.rect]).title).toBe('Only two jobs total');
  });
});

describe('the question over a group of boxes', () => {
  it('passes over the option words of the row above and reads the question set across the page', () => {
    const boxes = [rect(438.6, 117, 10, 10), rect(472, 117, 10, 10)];
    const lines = [
      line(450.8, 85.8, 'Yes*', 469.4),
      line(483.7, 85.8, 'No', 495),
      line(75.1, 105.4, 'D. Were you granted asylum by the Secretary of Homeland Security or the United States Attorney', 470.1),
      line(75.1, 115.1, 'General pursuant to section 1158 of title 8 of the United States Code?', 355.3),
    ];
    expect(groupQuestion(boxes, lines)?.text).toBe('Were you granted asylum by the Secretary of Homeland Security or the United States Attorney General pursuant to section 1158 of title 8 of the United States Code?');
    // A question running on below the top of its boxes is read to its end.
    const on = [line(75.1, 400, 'Have you ever been denied a license by this or any other', 300), line(75.1, 410, 'licensing agency?', 140)];
    expect(groupQuestion([rect(438, 402, 10, 10)], on)?.text).toBe('Have you ever been denied a license by this or any other licensing agency?');
    // Words across the page that ask nothing are no question.
    expect(groupQuestion([rect(438, 402, 10, 10)], [line(75.1, 400, 'Return transcripts are available for the current year.', 300)])).toBeNull();
  });
});

describe('words made titles', () => {
  it('passes over placeholder tooltips, an e-signing tag in a name, a closing dollar sign and a rule of underscores', () => {
    expect(tooltipWords('undefined')).toBe('');
    expect(tooltipWords('Check Box3')).toBe('');
    expect(tooltipWords('Text 12')).toBe('');
    expect(tooltipWords('Text of the agreement')).toBe('Text of the agreement');
    expect(nameWords('Signature1_es_:signer:signature')?.text).toBe('Signature');
    expect(asTitle('Account number $')).toBe('Account number');
    expect(asTitle('_________________Landlord')).toBe('Landlord');
    expect(tooltipWords('\uf09e Unemployment: $')).toBe('Unemployment');
    expect(tooltipWords('Date/Time Application Received [2]')).toBe('Date/Time Application Received · 2');
  });

  it('splits after a bracket closing a sentence, drops a leading "or" and a closing "here"', () => {
    expect(sentences('Employee’s signature (This form is not valid unless you sign it.) Employer’s name and address')).toEqual([
      'Employee’s signature (This form is not valid unless you sign it.)',
      'Employer’s name and address',
    ]);
    expect(asTitle('or Employer identification number')).toBe('Employer identification number');
    expect(asTitle('Or')).toBe('Or');
    expect(namedThing('List account number(s) here (optional)')).toBe('account number(s)');
    expect(valueWords('Yes 5', true)).toBe('Yes');
    expect(valueWords('No 13', true)).toBe('No');
  });

  it('keeps words that read across the page and leaves words printed sideways', () => {
    const upright = [1, 0, 0, -1, 0, 792];
    expect(readsAcross(upright, [8, 0, 0, 8, 100, 500])).toBe(true);
    expect(readsAcross(upright, [0, 8, -8, 0, 40, 300])).toBe(false);
    // A page turned a quarter: its text, turned the other way, reads across as shown.
    expect(readsAcross([0, 1, 1, 0, 0, 0], [0, 8, -8, 0, 40, 300])).toBe(true);
  });
});

describe('a choice in reading order', () => {
  it('comes where its first box is, before a field printed beside one of its later options', () => {
    const boxes = [0, 1, 2].map((i) => widget(`topmostSubform[0].Page1[0].c1_1[${i}]`, 'checkbox', rect(73 + i * 120, 181, 8, 8), { exportValue: String(i + 1) }));
    const last = widget('topmostSubform[0].Page1[0].c1_1[3]', 'checkbox', rect(73, 236, 8, 8), { exportValue: '4' });
    const letter = widget('topmostSubform[0].Page1[0].f1_03[0]', 'text', rect(417.6, 192, 28.8, 11));
    const all = [...boxes, last, letter];
    expect(widgetSteps(all).map((s) => s.mode)).toEqual(['choice', 'text']);
    const steps = guideSteps({ fields: [], items: [], isOthers: () => false, widgets: all, formValues: {} });
    expect(steps.map((f) => f.kind)).toEqual(['check', 'unknown']);
  });
});
