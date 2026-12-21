/**
 * Printed blanks on a PDF that has its own form fields, on synthetic page text: the form field is the place
 * to write where it covers the printed blank, and the rest of a printed line it covers only in part is still
 * a blank (an employer's signature line the form's author gave no field, the signature before a date field).
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Rect } from '../src/engine/types';
import { pageOf, rule, word } from './fixtures/pageText';

const detect = (page: PageText) => detectFields([page]).fields;
const withFields = (page: PageText, widgets: Rect[]): PageText => ({ ...page, widgets });

describe('a printed blank under the PDF’s own form fields', () => {
  it('keeps a signature line up to the date field that covers its end', () => {
    const page = withFields(pageOf([word('Signature', 36, 300, 10)], [rule(85, 500, 302)]), [{ x: 420, y: 289, w: 80, h: 14 }]);
    const fields = detect(page);
    expect(fields.map((f) => f.kind)).toEqual(['signature']);
    expect(fields[0].rect.x).toBeCloseTo(85, 0);
    expect(fields[0].rect.x + fields[0].rect.w).toBeCloseTo(416, 0);
  });

  it('drops a printed line its form field covers, though the line runs a little past the field', () => {
    const page = withFields(pageOf([word('Date', 290, 300, 10)], [rule(330, 424, 302)]), [{ x: 334, y: 287, w: 41, h: 16 }]);
    expect(detect(page)).toHaveLength(0);
  });

  it('keeps a whole line that form fields on the rows above and below only touch', () => {
    const items = [word('Signature of employer:', 36, 300, 10)];
    const page = withFields(pageOf(items, [rule(150, 450, 302)]), [
      { x: 150, y: 279, w: 300, h: 13.9 },
      { x: 150, y: 304.6, w: 300, h: 12 },
    ]);
    const fields = detect(page);
    expect(fields).toHaveLength(1);
    expect(fields[0].rect.x).toBeCloseTo(150, 0);
    expect(fields[0].rect.w).toBeCloseTo(300, 0);
  });

  it('drops the room after a label when a form field sits in it', () => {
    const items = [word('Phone:', 36, 300, 10), word('Email:', 36, 330, 10)];
    const page = withFields(pageOf(items), [{ x: 75, y: 290, w: 60, h: 12 }]);
    expect(detect(page).map((f) => f.caption)).toEqual(['Email']);
  });
});
