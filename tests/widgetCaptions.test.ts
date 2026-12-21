/**
 * A fillable PDF's fields named from the words printed around them (src/engine/widgetCaptions.ts), and what each
 * text field then asks for (src/engine/widgetKinds.ts). Pages are built by hand from a few words, no PDF.
 */
import { describe, expect, it } from 'vitest';
import { classifyBlank } from '../src/engine/classify';
import type { FieldKind, FormWidget, WidgetType } from '../src/engine/types';
import { captionWidgets } from '../src/engine/widgetCaptions';
import { describes, nameHint } from '../src/engine/widgetKinds';
import { pageOf, word } from './fixtures/pageText';

let n = 0;
/** A widget as the PDF reader makes it: its first kind read from its tooltip or name, as extract.ts does. */
function widget(name: string, x: number, y: number, w: number, h: number, opts: { type?: WidgetType; label?: string } = {}): FormWidget {
  const type = opts.type ?? 'text';
  const hint = opts.label || name.split('.').pop()!.replace(/\[\d+\]/g, '').replace(/[_-]+/g, ' ');
  const c = classifyBlank(hint.replace(/([a-z])([A-Z])/g, '$1 $2'), '');
  const kind: FieldKind = type === 'text' && c.confidence === 'auto' ? c.kind : 'unknown';
  return { id: `w${n++}`, page: 0, rect: { x, y, w, h }, name, type, kind, label: opts.label ?? '', value: '' };
}

describe('captionWidgets', () => {
  it('names a field from its label on the left and settles its kind from it', () => {
    const f = widget('Text1', 80, 90, 160, 14);
    captionWidgets(pageOf([word('Name:', 40, 100)]), [f]);
    expect(f.caption).toBe('Name');
    expect(f.captionRect?.x).toBe(40);
    expect(f.kind).toBe('fullName');
  });

  it('reads a caption printed over the field, whole, without its item number', () => {
    const f = widget('topmostSubform[0].Page1[0].f1_05[0]', 40, 104, 300, 14);
    captionWidgets(pageOf([word('6', 40, 100, 8), word('City, state, and ZIP code', 50, 100, 8)]), [f]);
    expect(f.caption).toBe('City, state, and ZIP code');
    expect(f.kind).toBe('cityStateZip');
  });

  it('keeps the instructions after the first sentence out of the caption', () => {
    const f = widget('f1_01[0]', 40, 104, 400, 14);
    captionWidgets(pageOf([word('1 Name of entity/individual. An entry is required.', 40, 100, 8)]), [f]);
    expect(f.caption).toBe('Name of entity/individual');
  });

  it('takes the caption under the fields on a page that prints them there', () => {
    const fields = [widget('First Name', 40, 100, 150, 14), widget('Last Name', 200, 100, 150, 14), widget('Email', 360, 100, 150, 14), widget('Social Security Number', 40, 130, 150, 14), widget('Phone Number', 200, 130, 150, 14)];
    const page = pageOf([
      word('Applicant', 40, 92, 8),
      word('First Name', 40, 122, 8),
      word('Last Name', 200, 122, 8),
      word('Email', 360, 122, 8),
      word('Social Security Number', 40, 152, 8),
      word('Phone Number', 200, 152, 8),
    ]);
    captionWidgets(page, fields);
    expect(fields.map((f) => f.caption)).toEqual(['First Name', 'Last Name', 'Email', 'Social Security Number', 'Phone Number']);
  });

  it('names checkboxes by their options and gives them the question they answer', () => {
    const yes = widget('Smoker', 150, 92, 8, 8, { type: 'checkbox' });
    const no = widget('Smoker', 190, 92, 8, 8, { type: 'checkbox' });
    captionWidgets(pageOf([word('Do you smoke?', 40, 100), word('Yes', 161, 100), word('No', 201, 100)]), [yes, no]);
    expect([yes.caption, no.caption]).toEqual(['Yes', 'No']);
    expect(yes.section).toBe('Do you smoke?');
  });

  it('tells a table column\'s cells apart by their row and fills none of them on its own', () => {
    const rows = [1, 2, 3].map((r) => widget(`NAME_Row_${r}`, 60, 100 + (r - 1) * 16, 200, 14));
    const page = pageOf([word('NAME', 60, 96, 8), ...[1, 2, 3].map((r) => word(String(r), 45, 111 + (r - 1) * 16, 8))]);
    captionWidgets(page, rows);
    expect(rows.map((f) => f.caption)).toEqual(['NAME', 'NAME', 'NAME']);
    expect(rows.map((f) => f.section)).toEqual(['Row 1', 'Row 2', 'Row 3']);
    expect(rows.map((f) => f.kind)).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('keeps a descriptive name\'s kind over a printed caption that is less exact', () => {
    // A trial date is a date, but not the day the form is filled in.
    const trial = widget('Trial date 1', 60, 104, 100, 14, { label: 'Trial date 1' });
    captionWidgets(pageOf([word('Date', 60, 100, 8)]), [trial]);
    expect(trial.caption).toBe('Date');
    expect(trial.kind).toBe('unknown');
  });

  it('narrows a field named only for its address block to the part printed over it', () => {
    const city = widget('PatientCity', 40, 104, 120, 14, { label: 'Patient’s Address (multiple fields)' });
    expect(city.kind).toBe('address');
    captionWidgets(pageOf([word('CITY', 40, 100, 7)]), [city]);
    expect(city.kind).toBe('city');
  });

  it('leaves someone else\'s details for the person to type', () => {
    const f = widget('f1_10[0]', 40, 104, 300, 28);
    captionWidgets(pageOf([word('Requester’s name and address (optional)', 40, 100, 8)]), [f]);
    expect(f.caption).toBe('Requester’s name and address (optional)');
    expect(f.kind).toBe('unknown');
  });

  it('reads a label set on two lines beside the field', () => {
    const f = widget('Text9', 84, 96, 200, 16);
    captionWidgets(pageOf([word('NAME OF', 40, 103, 7), word('CO-OWNER', 40, 111, 7)]), [f]);
    expect(f.caption).toBe('NAME OF CO-OWNER');
  });

  it('gives a page without words, or without fields, nothing', () => {
    const f = widget('Text1', 80, 90, 160, 14);
    captionWidgets(pageOf([]), [f]);
    expect(f.caption).toBeUndefined();
    expect(() => captionWidgets(pageOf([word('Name:', 40, 100)]), [])).not.toThrow();
  });
});

describe('field names', () => {
  it('reads a name as the PDF reader does, without its copy index', () => {
    expect(nameHint(widget('Date [2]', 0, 0, 1, 1, { label: 'Date [2]' }))).toBe('Date');
    expect(nameHint(widget('form.TaxpayerName[0]', 0, 0, 1, 1))).toBe('Taxpayer Name');
    expect(nameHint(widget('NAME_Row_3', 0, 0, 1, 1))).toBe('NAME Row');
  });

  it('tells a generated name from a description', () => {
    for (const hint of ['Text12', 'Fill Text3', 'f1 01', 'text 2umzd', 'undefined']) expect(describes(hint), hint).toBe(false);
    for (const hint of ['Date', 'Taxpayer Name', 'Enter State as a two-letter abbreviation']) expect(describes(hint), hint).toBe(true);
  });
});
