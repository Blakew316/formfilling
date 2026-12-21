/**
 * A fillable PDF's own fields as Step by step steps (src/ui/widgetSteps.ts, src/ui/widgetAnswers.ts): one step per
 * answer (a field and its copies, the parts of one answer, a radio group, sibling boxes, a list, a box alone, a
 * signature field), what each holds and what an answer writes into the form values, which are still to ask for and
 * count as blanks left, and how they join the printed blanks in reading order. All on made-up widgets.
 */
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field, FormWidget, Item, Rect, WidgetType } from '../src/engine/types';
import { guideSteps, skippedSteps } from '../src/ui/guideSteps';
import {
  countsAsBlank,
  isAnswered,
  isPicked,
  openWidgetSteps,
  pickPatch,
  splitParts,
  tickPatch,
  typedPatch,
  typedPrefill,
  typedValue,
  widgetBlanks,
  widgetBlanksLeft,
} from '../src/ui/widgetAnswers';
import { isWidgetStep, stepIdOf, widgetStepById, widgetSteps, withWidgetFields } from '../src/ui/widgetSteps';

// guideSteps reaches the text measurer through fill.ts; there is no canvas here.
vi.mock('../src/ui/textMetrics', () => ({
  DOC_FONT: 'Helvetica',
  DOC_LINE_HEIGHT: 1.2,
  MIN_FIT_SIZE: 8,
  baselineRatio: () => 0.9,
  textWidth: (s: string, size: number) => s.length * size * 0.5,
  fitFontSize: (_s: string, _w: number, preferred: number) => preferred,
  overflows: () => false,
}));

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
let n = 0;
function widget(name: string, type: WidgetType, r: Rect, extra: Partial<FormWidget> = {}): FormWidget {
  return { id: `p${extra.page ?? 0}-w${n++}`, page: 0, rect: r, name, type, kind: 'unknown', label: '', value: '', ...extra };
}
const none: Record<string, string> = {};

describe('widget steps', () => {
  it('makes one step of a field and its copies, titled by its tooltip, never a raw name or "Blank"', () => {
    const a = widget('topmostSubform[0].Page1[0].f1_01[0]', 'text', rect(60, 118, 500, 14));
    const b = widget('Name', 'text', rect(60, 40, 200, 14), { page: 1, label: 'Enter your name as shown on your income tax return.' });
    const copy = widget('Name', 'text', rect(60, 40, 200, 14), { page: 2, label: 'Enter your name as shown on your income tax return.' });
    const steps = widgetSteps([copy, b, a]);
    expect(steps.map((s) => [s.mode, s.field.label, s.titleFrom])).toEqual([
      ['text', 'Text', 'none'],
      ['text', 'Name as shown on your income tax return', 'tooltip'],
    ]);
    expect(steps[1].widgets).toEqual([b, copy]);
    expect(steps[1].id).toBe(`widget-${b.id}`);
    expect(isWidgetStep(steps[0].id)).toBe(true);
  });

  it('leaves out read-only fields and finds a step by its id or by any of its widgets', () => {
    const locked = widget('Total', 'text', rect(60, 100, 100, 14), { readOnly: true });
    const open = widget('Notes', 'text', rect(60, 130, 100, 14));
    const widgets = [locked, open];
    const [step] = widgetSteps(widgets);
    expect(widgetSteps(widgets)).toHaveLength(1);
    expect(widgetStepById(widgets, step.id)).toBe(step);
    expect(stepIdOf(widgets, open.id)).toBe(step.id);
    expect(stepIdOf(widgets, locked.id)).toBeUndefined();
    // The same list each time, so the page and the guide share it.
    const fields: Field[] = [];
    expect(withWidgetFields(fields, widgets)).toBe(withWidgetFields(fields, widgets));
    expect(withWidgetFields(fields, [])).toBe(fields);
  });

  it('makes one step of an SSN split over three fields, and writes what is typed across them', () => {
    const parts = [widget('f1_11[0]', 'text', rect(417.6, 372, 43.2, 24), { maxLength: 3, comb: true }), widget('f1_12[0]', 'text', rect(475.2, 372, 28.8, 24), { maxLength: 2 }), widget('f1_13[0]', 'text', rect(518.4, 372, 57.6, 24), { maxLength: 4 })];
    const steps = widgetSteps(parts);
    expect(steps).toHaveLength(1);
    const [ssn] = steps;
    expect(ssn).toMatchObject({ mode: 'parts', names: ['f1_11[0]', 'f1_12[0]', 'f1_13[0]'], lengths: [3, 2, 4], joiner: '-' });
    expect(ssn.field.kind).toBe('ssn');
    const patch = { 'f1_11[0]': '123', 'f1_12[0]': '45', 'f1_13[0]': '6789' };
    expect(typedPatch(ssn, '123-45-6789')).toEqual(patch);
    expect(typedPatch(ssn, '123456789')).toEqual(patch);
    expect(typedValue(ssn, patch)).toBe('123-45-6789');
    expect(typedValue(ssn, none)).toBe('');
    expect(typedPatch(ssn, '')).toEqual({ 'f1_11[0]': '', 'f1_12[0]': '', 'f1_13[0]': '' });
  });

  it('cuts a row of date fields into one step per date, numbered under the first one\'s tooltip', () => {
    // Twelve fields on one row, 7.2pt apart, as on a transcript request's line 9.
    const tips = ['9. Year or period requested. Enter the end date of the tax year or period.', '9. 2 digit day.', '9. 4 digit year.'];
    let x = 100;
    const row = [0, 1, 2, 3].flatMap((d) =>
      [2, 2, 4].map((ml, i) => {
        const w = widget(`f1_${d}${i}[0]`, 'text', rect(x, 586.8, ml * 8, 14), { maxLength: ml, label: d === 0 ? tips[0] : i === 0 ? '9. 2 digit month.' : tips[i] });
        x += ml * 8 + 7.2;
        return w;
      }),
    );
    const steps = widgetSteps(row);
    expect(steps.map((s) => s.field.label)).toEqual(['Year or period requested · 1', 'Year or period requested · 2', 'Year or period requested · 3', 'Year or period requested · 4']);
    expect(steps.every((s) => s.mode === 'parts' && s.field.kind === 'date' && s.field.dateHint === 'MM/DD/YYYY')).toBe(true);
    expect(steps[2].run).toEqual({ head: steps[0].id, index: 2 });
    const [m, d, y] = steps[0].names;
    expect(typedPatch(steps[0], '12/31/2024')).toEqual({ [m]: '12', [d]: '31', [y]: '2024' });
    expect(typedPatch(steps[0], 'Jan 5, 2025')).toEqual({ [m]: '01', [d]: '05', [y]: '2025' });
    expect(typedPatch(steps[0], '1/5/25')).toEqual({ [m]: '01', [d]: '05', [y]: '2025' });
  });

  it('keeps fields apart that do not make one answer', () => {
    // A known city then a ZIP, a field between two parts, and lengths that make nothing.
    const city = widget('City', 'text', rect(60, 100, 100, 14), { maxLength: 3, kind: 'city' });
    const zip = widget('Zip', 'text', rect(165, 100, 60, 14), { maxLength: 4 });
    const a = widget('a', 'text', rect(60, 200, 30, 14), { maxLength: 3 });
    const between = widget('mid', 'checkbox', rect(93, 202, 8, 8));
    const b = widget('b', 'text', rect(104, 200, 20, 14), { maxLength: 2 });
    const c = widget('c', 'text', rect(127, 200, 40, 14), { maxLength: 4 });
    const odd = [widget('x', 'text', rect(60, 300, 40, 14), { maxLength: 6 }), widget('y', 'text', rect(104, 300, 40, 14), { maxLength: 6 })];
    expect(widgetSteps([city, zip, a, between, b, c, ...odd]).filter((s) => s.mode === 'parts')).toHaveLength(0);
  });

  it('makes a radio group one choice, its options named by their export values', () => {
    const group = ['2-Door', '4-Door', 'Convertible'].map((v, i) => widget('Body Type', 'radio', rect(60 + i * 80, 300, 10, 10), { exportValue: v }));
    const [step] = widgetSteps(group);
    expect(step).toMatchObject({ mode: 'choice', names: ['Body Type'] });
    expect(step.multi).toBeFalsy();
    expect(step.field.label).toBe('Body type');
    expect(step.options!.map((o) => o.label)).toEqual(['2-Door', '4-Door', 'Convertible']);
    const four = step.options![1];
    expect(pickPatch(step, four, true, none)).toEqual({ 'Body Type': '4-Door' });
    expect(isPicked(step, four, { 'Body Type': '4-Door' }, group)).toBe(true);
    expect(isAnswered(step, { 'Body Type': '4-Door' }, [], group)).toBe(true);
    expect(isAnswered(step, none, [], group)).toBe(false);
    // Boxes of one name standing for different answers are a choice too.
    const pair = ['Yes', 'No'].map((v, i) => widget('Agree', 'checkbox', rect(60 + i * 40, 400, 10, 10), { exportValue: v }));
    const [agree] = widgetSteps(pair);
    expect(agree.mode).toBe('choice');
    expect(agree.options!.map((o) => o.label)).toEqual(['Yes', 'No']);
  });

  it('makes sibling boxes one choice of any number, or of one when the page says so', () => {
    const boxes = [0, 1, 2].map((i) => widget(`topmostSubform[0].Page1[0].c1_1[${i}]`, 'checkbox', rect(73 + i * 100, 200, 8, 8), { exportValue: String(i + 1) }));
    const [step] = widgetSteps(boxes);
    expect(step).toMatchObject({ mode: 'choice', multi: true, siblings: true });
    expect(step.field.kind).toBe('check');
    expect(step.options!.map((o) => o.label)).toEqual(['', '', '']);
    const [a, b] = step.options!;
    expect(pickPatch(step, a, true, none)).toEqual({ [a.name]: '1' });
    // Checking one of a group the page says to check one of clears the rest.
    expect(pickPatch(step, b, true, { [a.name]: '1' }, true)).toEqual({ [b.name]: '2', [a.name]: '', [step.options![2].name]: '' });
    expect(pickPatch(step, a, false, { [a.name]: '1' })).toEqual({ [a.name]: '' });
    expect(isPicked(step, a, { [a.name]: '1' }, boxes)).toBe(true);
    expect(isAnswered(step, { [a.name]: 'Off' }, [], boxes)).toBe(false);
  });

  it('reads encoded export values as option words', () => {
    const boxes = ['8:percentage:28a:percentage:29:plus:Contract:plus:Award', 'Other'].map((v, i) => widget(`smallDisadvantage31[${i}]`, 'checkbox', rect(60, 300 + i * 20, 10, 10), { exportValue: v }));
    const [step] = widgetSteps(boxes);
    expect(step.options!.map((o) => o.label)).toEqual(['8(a) Contract Award', 'Other']);
    expect(step.field.label).toBe('Small disadvantage');
  });

  it('makes a box alone Check or Leave empty, a list a choice of its options, a signature field Sign', () => {
    const lone = widget('REGISTER A VEHICLE', 'checkbox', rect(60, 100, 10, 10), { exportValue: 'On' });
    const list = widget('State', 'select', rect(60, 140, 60, 14), { options: [{ value: '', label: '' }, { value: 'NY', label: 'New York' }, { value: 'NJ', label: 'New Jersey' }] });
    const many = widget('Days', 'select', rect(60, 180, 60, 40), { multiple: true, options: [{ value: 'mon', label: 'Monday' }, { value: 'tue', label: 'Tuesday' }] });
    const sign = widget('Signature1', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
    const initials = widget('Init', 'signature', rect(300, 600, 60, 24), { kind: 'initials' });
    const widgets = [lone, list, many, sign, initials];
    const [check, state, days, signature, initial] = widgetSteps(widgets);
    expect(check).toMatchObject({ mode: 'check' });
    expect(check.field.label).toBe('Register a vehicle');
    expect(tickPatch(check, true)).toEqual({ 'REGISTER A VEHICLE': 'On' });
    expect(tickPatch(check, false)).toEqual({ 'REGISTER A VEHICLE': '' });
    expect(state).toMatchObject({ mode: 'choice', list: true });
    expect(state.options!.map((o) => o.label)).toEqual(['New York', 'New Jersey']);
    expect(pickPatch(state, state.options![1], true, none)).toEqual({ State: 'NJ' });
    expect(days).toMatchObject({ mode: 'choice', list: true, multi: true });
    expect(pickPatch(days, days.options![1], true, { Days: 'mon' })).toEqual({ Days: 'mon\ntue' });
    expect(pickPatch(days, days.options![0], false, { Days: 'mon\ntue' })).toEqual({ Days: 'tue' });
    expect(signature).toMatchObject({ mode: 'sign' });
    expect(signature.field.kind).toBe('signature');
    expect(signature.field.label).toBe('Signature');
    expect(initial.field.kind).toBe('initials');
  });

  it('fits a typed answer to the field: its cells, its length', () => {
    const comb = widget('ssn', 'text', rect(60, 100, 120, 14), { maxLength: 9, comb: true });
    const short = widget('st', 'text', rect(200, 100, 30, 14), { maxLength: 2 });
    const [a, b] = widgetSteps([comb, short]);
    expect(typedPatch(a, '123-45-6789')).toEqual({ ssn: '123456789' });
    expect(typedPatch(b, 'Texas')).toEqual({ st: 'Te' });
    expect(splitParts('12 345', [2, 3])).toEqual(['12', '345']);
    expect(splitParts('1234567', [3, 4])).toEqual(['123', '4567']);
  });

  it('starts a typed step with what the field holds, else the detail a field of a known kind asks for', () => {
    const profile = { ...EMPTY_PROFILE, email: 'pat@example.com', phone: '555-123-4567' };
    const email = widget('Email', 'text', rect(60, 100, 200, 14), { kind: 'email' });
    const other = widget('Notes', 'text', rect(60, 130, 200, 14));
    const phone = [3, 3, 4].map((ml, i) => widget(`ph${i}`, 'text', rect(60 + i * 50, 160, 40, 14), { maxLength: ml }));
    const [e, notes, ph] = widgetSteps([email, other, ...phone]);
    const today = new Date(2026, 0, 2);
    expect(typedPrefill(e, none, profile, today)).toBe('pat@example.com');
    expect(typedPrefill(e, { Email: 'kept@example.com' }, profile, today)).toBe('kept@example.com');
    expect(typedPrefill(notes, none, profile, today)).toBe('');
    expect(ph.field.kind).toBe('phone');
    expect(typedPrefill(ph, none, profile, today)).toBe('555-123-4567');
    expect(typedPatch(ph, '555-123-4567')).toEqual({ ph0: '555', ph1: '123', ph2: '4567' });
  });
});

describe('open widget steps', () => {
  const text = widget('Name', 'text', rect(60, 100, 200, 14));
  const box = widget('Agree', 'checkbox', rect(60, 140, 10, 10));
  const sign = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
  const widgets = [text, box, sign];
  const [name, agree, signature] = widgetSteps(widgets);

  it('asks for the steps not answered, not skipped and not under a whiteout', () => {
    const ids = (input: Partial<Parameters<typeof openWidgetSteps>[0]>) => openWidgetSteps({ widgets, formValues: none, items: [], ...input }).map((s) => s.id);
    expect(ids({})).toEqual([name.id, agree.id, signature.id]);
    expect(ids({ formValues: { Name: 'Pat', Agree: 'On' } })).toEqual([signature.id]);
    expect(ids({ skipped: [name.id] })).toEqual([agree.id, signature.id]);
    expect(ids({ skipped: [name.id], only: new Set([name.id]) })).toEqual([name.id]);
    const ink: Item = { id: 'i1', type: 'image', page: 0, x: 62, y: 590, w: 100, h: 30, src: '', role: 'signature', fieldId: signature.id };
    expect(ids({ items: [ink] })).toEqual([name.id, agree.id]);
    const whiteout: Item = { id: 'w1', type: 'box', page: 0, x: 50, y: 90, w: 300, h: 30, style: 'whiteout' } as Item;
    expect(ids({ items: [whiteout] })).toEqual([agree.id, signature.id]);
  });

  it('does not ask for a signature on a signed document, or where a printed signature blank asks for it', () => {
    expect(openWidgetSteps({ widgets, formValues: none, items: [], sealed: true }).map((s) => s.id)).toEqual([name.id, agree.id]);
    const printed: Field = { id: 'p0-sig', page: 0, rect: rect(60, 610, 180, 14), baseline: 622, fontSize: 11, kind: 'signature', label: '', confidence: 'auto', source: 'line' };
    expect(openWidgetSteps({ widgets, formValues: none, items: [], fields: [printed] }).map((s) => s.id)).toEqual([name.id, agree.id]);
  });

  it('counts typed steps, lists and signatures as blanks left; a box left empty is an answer', () => {
    expect([name, agree, signature].map(countsAsBlank)).toEqual([true, false, true]);
    expect(widgetBlanksLeft({ widgets, formValues: none, items: [] }).map((s) => s.id)).toEqual([name.id, signature.id]);
    expect(widgetBlanks(widgets).map((s) => s.id)).toEqual([name.id, signature.id]);
    expect(widgetBlanks(widgets, true).map((s) => s.id)).toEqual([name.id]);
  });
});

describe('guide steps with form fields', () => {
  const printed = (id: string, y: number, kind: Field['kind'] = 'unknown'): Field => ({ id, page: 0, rect: rect(72, y, 160, 14), baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore' });
  const nobody = () => false;

  it('asks the form fields among the printed blanks, in reading order', () => {
    const fields = [printed('p0-a', 100), printed('p0-b', 300)];
    const w = widget('Email', 'text', rect(72, 200, 160, 14));
    const steps = guideSteps({ fields, items: [], isOthers: nobody, widgets: [w], formValues: none });
    expect(steps.map((f) => f.id)).toEqual(['p0-a', `widget-${w.id}`, 'p0-b']);
    // Answered in the form, it is not asked; without form fields nothing changes.
    expect(guideSteps({ fields, items: [], isOthers: nobody, widgets: [w], formValues: { Email: 'a@b.co' } }).map((f) => f.id)).toEqual(['p0-a', 'p0-b']);
    expect(guideSteps({ fields, items: [], isOthers: nobody }).map((f) => f.id)).toEqual(['p0-a', 'p0-b']);
  });

  it('goes back over skipped form fields, but not boxes left empty', () => {
    const t = widget('Name', 'text', rect(72, 100, 160, 14));
    const b = widget('Agree', 'checkbox', rect(72, 140, 10, 10));
    const [name, agree] = widgetSteps([t, b]);
    const steps = skippedSteps({ fields: [], items: [], isOthers: nobody, skipped: [name.id, agree.id], widgets: [t, b], formValues: none });
    expect(steps.map((f) => f.id)).toEqual([name.id]);
  });
});
