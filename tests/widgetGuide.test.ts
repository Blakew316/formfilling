/**
 * Step by step and the counts on a PDF's own form fields: what Next does on a field's step, the values an answer
 * writes as an editor update, the answer shown live in the fields while typing, signature fields as blanks on the
 * page, a tap on a field, the panel's and the check's counts with form fields among the printed blanks, and form
 * fields kept out of printed Yes / No pairs. All on made-up widgets and blanks.
 */
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field, FormWidget, Item, Rect, WidgetType } from '../src/engine/types';
import type { Content } from '../src/state/editor';
import { blankElementId, blanksLeft, myBlanks } from '../src/ui/blanksLeft';
import { yesNoPartner } from '../src/ui/guideSteps';
import { liveValues, nextMove, signFields, typedLimit, withValues } from '../src/ui/widgetAnswers';
import { widgetStepAt, widgetSteps } from '../src/ui/widgetSteps';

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
const printed = (id: string, r: Rect, kind: Field['kind'] = 'unknown', label = ''): Field => ({ id, page: 0, rect: r, baseline: r.y + r.h - 2, fontSize: 11, kind, label, confidence: 'auto', source: 'underscore' });
const none: Record<string, string> = {};
/** The three fields of an SSN on one row, 7pt apart, named `${prefix}0..2`. */
function ssnFields(prefix: string, x: number, y: number): FormWidget[] {
  return [3, 2, 4].map((ml, i) => widget(`${prefix}${i}`, 'text', rect(x + [0, 37, 64][i], y, ml * 10, 14), { maxLength: ml }));
}

describe('Next on a form field', () => {
  const name = widget('Name', 'text', rect(60, 100, 200, 14));
  const ssn = ssnFields('ssn', 300, 100);
  const box = widget('Agree', 'checkbox', rect(60, 140, 10, 10));
  const radios = ['A', 'B'].map((v, i) => widget('Pick', 'radio', rect(60 + i * 40, 180, 10, 10), { exportValue: v }));
  const list = widget('State', 'select', rect(60, 220, 60, 14), { options: [{ value: 'NY', label: 'New York' }] });
  const sig = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
  const all = [name, ...ssn, box, ...radios, list, sig];
  const [text, parts, check, choice, pick, sign] = widgetSteps(all);
  const move = (step: typeof text, typed: string, values = none, items: Item[] = []) => nextMove(step, typed, values, items, all);

  it('writes a typed answer that changed, goes on past one unchanged, skips an empty one and clears one emptied', () => {
    expect(move(text, 'Pat Doe')).toEqual({ write: { Name: 'Pat Doe' }, then: 'go' });
    expect(move(text, 'Pat Doe', { Name: 'Pat Doe' })).toEqual({ then: 'go' });
    expect(move(text, '  ')).toEqual({ then: 'skip' });
    expect(move(text, '', { Name: 'Pat Doe' })).toEqual({ write: { Name: '' }, then: 'go' });
    expect(move(parts, '123-45-6789')).toEqual({ write: { ssn0: '123', ssn1: '45', ssn2: '6789' }, then: 'go' });
    expect(move(parts, '123-45-6789', { ssn0: '123', ssn1: '45', ssn2: '6789' })).toEqual({ then: 'go' });
  });

  it('leaves boxes not checked empty, which answers them; skips a list or a signature not given', () => {
    expect(move(check, '')).toEqual({ then: 'leave' });
    expect(move(check, '', { Agree: 'On' })).toEqual({ then: 'go' });
    expect(move(choice, '')).toEqual({ then: 'leave' });
    expect(move(choice, '', { Pick: 'B' })).toEqual({ then: 'go' });
    expect(move(pick, '')).toEqual({ then: 'skip' });
    expect(move(sign, '')).toEqual({ then: 'skip' });
    const ink: Item = { id: 'i', type: 'image', page: 0, x: 60, y: 600, w: 100, h: 24, src: '', role: 'signature', fieldId: sign.id };
    expect(move(sign, '', none, [ink])).toEqual({ then: 'go' });
  });

  it('writes values as one editor update, and none when the fields hold them already', () => {
    const c: Content = { items: [], formValues: { Name: 'Pat' } };
    expect(withValues({ Name: 'Pat' })(c)).toBe(c);
    expect(withValues({ Name: 'Lee', Agree: 'On' })(c)).toEqual({ items: [], formValues: { Name: 'Lee', Agree: 'On' } });
  });

  it('shows what is typed in the fields while it differs from what they hold', () => {
    expect(liveValues(parts, '123-4', none)).toEqual({ ssn0: '123', ssn1: '4', ssn2: '' });
    expect(liveValues(text, 'Pat', { Name: 'Pat' })).toBeNull();
    expect(liveValues(text, '', { Name: 'Pat' })).toEqual({ Name: '' });
    expect(liveValues(check, 'x', none)).toBeNull();
    expect(liveValues(undefined, 'x', none)).toBeNull();
  });

  it('limits the box to a plain field\'s length only', () => {
    const plain = widget('St', 'text', rect(60, 300, 30, 14), { maxLength: 2 });
    const comb = widget('Zip', 'text', rect(100, 300, 60, 14), { maxLength: 5, comb: true });
    const [st, zip] = widgetSteps([plain, comb]);
    expect([typedLimit(st), typedLimit(zip), typedLimit(parts)]).toEqual([2, undefined, undefined]);
  });
});

describe('form fields on the page', () => {
  it('shows signature fields as signature blanks, unless signed already or a printed blank asks there', () => {
    const sig = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
    const text = widget('Name', 'text', rect(60, 100, 200, 14));
    const widgets = [text, sig];
    const blanks: Field[] = [];
    const [field] = signFields(widgets, false, blanks);
    expect(field).toMatchObject({ kind: 'signature', page: 0, rect: sig.rect, label: 'Signature' });
    expect(signFields(widgets, false, blanks)).toBe(signFields(widgets, false, blanks));
    expect(signFields(widgets, true, blanks)).toEqual([]);
    expect(signFields(widgets, false, [printed('p0-s', rect(60, 610, 150, 14), 'signature')])).toEqual([]);
    expect(signFields([text], false, [])).toEqual([]);
  });

  it('takes a tap on a field to its step: the smallest field under it, not a signature field', () => {
    const big = widget('Notes', 'text', rect(50, 50, 300, 100));
    const small = widget('Code', 'text', rect(60, 60, 40, 14));
    const sig = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
    const widgets = [big, small, sig];
    // The small field's middle is higher up, so it comes first in reading order.
    const [code, notes] = widgetSteps(widgets);
    expect(widgetStepAt(widgets, 0, 70, 65, 3)).toEqual({ id: code.id, area: 40 * 14 });
    expect(widgetStepAt(widgets, 0, 300, 120, 3)?.id).toBe(notes.id);
    expect(widgetStepAt(widgets, 0, 100, 610, 3)).toBeNull();
    expect(widgetStepAt(widgets, 1, 70, 65, 3)).toBeNull();
  });

  it('keeps a form field\'s boxes out of printed Yes / No pairs', () => {
    const yes = printed('p0-y', rect(100, 200, 9, 9), 'check', 'Yes');
    const no = printed('p0-n', rect(140, 200, 9, 9), 'check', 'No');
    const [own] = widgetSteps([widget('No', 'checkbox', rect(120, 200, 9, 9))]);
    expect(own.field.label).toBe('No');
    expect(yesNoPartner(yes, [yes, no, own.field])).toBe(no);
    expect(yesNoPartner(own.field, [yes, no, own.field])).toBeNull();
  });
});

describe('counts with form fields', () => {
  const doc = (widgets: FormWidget[], fields: Field[] = [], sealed = false) => ({ fields, blocks: [], widgets, sealed });

  it('counts empty typed fields, lists and signature fields among the printed blanks, in page order', () => {
    const blank = printed('p0-a', rect(60, 300, 200, 14));
    const name = widget('Name', 'text', rect(60, 100, 200, 14), { label: 'Enter your full name.' });
    const box = widget('Agree', 'checkbox', rect(60, 140, 10, 10));
    const sig = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
    const d = doc([name, box, sig], [blank]);
    const [step, , signature] = widgetSteps(d.widgets);
    expect(blanksLeft(d, { items: [], formValues: {} }, EMPTY_PROFILE).map((b) => [b.id, b.label])).toEqual([
      [step.id, 'Full name'],
      ['p0-a', 'Blank'],
      [signature.id, 'Signature'],
    ]);
    expect(blanksLeft(d, { items: [], formValues: { Name: 'Pat' }, skipped: [signature.id] }, EMPTY_PROFILE).map((b) => b.id)).toEqual(['p0-a']);
    expect(myBlanks(d, EMPTY_PROFILE).map((f) => f.id)).toEqual(['p0-a', step.id, signature.id]);
    expect(myBlanks(doc([name, box, sig], [blank], true), EMPTY_PROFILE)).toHaveLength(2);
  });

  it('leaves a document without form fields as it was', () => {
    const blank = printed('p0-a', rect(60, 300, 200, 14));
    expect(blanksLeft(doc([], [blank]), { items: [] }, EMPTY_PROFILE).map((b) => b.id)).toEqual(['p0-a']);
    expect(myBlanks(doc([], [blank]), EMPTY_PROFILE)).toEqual([blank]);
  });

  it('focuses a form field by its first input, a signature field and a printed blank by their slots', () => {
    const parts = ssnFields('s', 300, 100);
    const sig = widget('Sig', 'signature', rect(60, 600, 200, 24), { kind: 'signature' });
    const widgets = [...parts, sig];
    const [ssn, signature] = widgetSteps(widgets);
    expect(blankElementId(widgets, ssn.id)).toBe(`widget-${parts[0].id}`);
    expect(blankElementId(widgets, signature.id)).toBe(`slot-${signature.id}`);
    expect(blankElementId(widgets, 'p0-a')).toBe('slot-p0-a');
  });
});
