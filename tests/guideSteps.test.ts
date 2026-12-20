/**
 * Step by step (src/ui/guideSteps.ts): which blanks it asks for and in what order, where a pass stands as
 * steps are answered, skipped and gone back to, what a step's box starts with, the keyboard each blank
 * gets, and how much of the page a close-up shows.
 */
import { describe, expect, it, vi } from 'vitest';
import { isOthersFor } from '../src/engine/autofill';
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field, FieldKind, Item, SignatureBlock } from '../src/engine/types';
import { formatContext, textsForField } from '../src/ui/fill';
import { spills } from '../src/ui/fit';
import { datePatternOf } from '../src/ui/format';
import { relayout } from '../src/ui/relayout';
import { MAX_CHECK_SCALE, MAX_CROP_SCALE, answerWord, cropRegion, guideSpot, guideSteps, isTyped, keyboardFor, prefill, skippedSteps, stepLabel, yesNoPartner } from '../src/ui/guideSteps';

function field(id: string, page: number, y: number, kind: FieldKind = 'unknown', extra: Partial<Field> = {}): Field {
  return { id, page, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore', ...extra };
}

const text = (fieldId: string, value: string): Item => ({ id: `t-${fieldId}`, type: 'text', page: 0, x: 0, y: 0, fontSize: 11, text: value, fieldId });
const tick = (fieldId: string): Item => ({ id: `c-${fieldId}`, type: 'check', page: 0, x: 0, y: 0, size: 10, fieldId });
const nobody = () => false;

// Measured as the export writes it (Helvetica), as tests/printedFormats.test.ts does: no canvas here.
vi.mock('../src/ui/textMetrics', async () => {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const textWidth = (s: string, size: number) => [...s].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  return {
    DOC_FONT: 'Helvetica',
    DOC_LINE_HEIGHT: 1.2,
    MIN_FIT_SIZE: 8,
    baselineRatio: () => 0.9,
    textWidth,
    fitFontSize: (s: string, maxWidth: number, preferred: number) => {
      const natural = textWidth(s, preferred);
      return natural <= maxWidth ? preferred : Math.max(8, Math.floor(((preferred * maxWidth) / natural) * 10) / 10);
    },
    overflows: (s: string, width: number) => textWidth(s, 8) > width + 2,
  };
});
const ids = (fields: Field[]) => fields.map((f) => f.id);

describe('guide steps', () => {
  it('asks page by page, top to bottom, left to right, checkboxes and signatures included', () => {
    const fields = [
      field('p1-a', 1, 100),
      field('p0-right', 0, 200, 'unknown', { rect: { x: 320, y: 200, w: 120, h: 14 } }),
      field('p0-sig', 0, 500, 'signature'),
      field('p0-left', 0, 201, 'unknown', { rect: { x: 72, y: 201, w: 120, h: 14 } }),
      field('p0-top', 0, 90, 'check', { rect: { x: 72, y: 90, w: 10, h: 10 } }),
    ];
    expect(ids(guideSteps({ fields, items: [], isOthers: nobody }))).toEqual(['p0-top', 'p0-left', 'p0-right', 'p0-sig', 'p1-a']);
  });

  it('leaves out answered, skipped, already written, covered and the other party’s blanks', () => {
    const blocks: SignatureBlock[] = [
      { id: 'b-me', page: 0, facts: { name: 'Avery Stone' } },
      { id: 'b-them', page: 0, facts: { name: 'Jordan Pike', title: 'CEO' } },
    ];
    const fields = [
      field('answered', 0, 100),
      field('ticked', 0, 120, 'check'),
      field('skipped', 0, 140),
      field('printed', 0, 160, 'unknown', { filled: true }),
      field('covered', 0, 180),
      field('blank-text', 0, 200),
      field('theirs', 0, 400, 'signature', { blockId: 'b-them', rect: { x: 320, y: 400, w: 160, h: 14 } }),
      field('mine', 0, 400, 'signature', { blockId: 'b-me' }),
    ];
    const items: Item[] = [
      text('answered', 'Stone'),
      tick('ticked'),
      text('blank-text', '   '),
      { id: 'w', type: 'box', page: 0, x: 60, y: 175, w: 200, h: 24, style: 'whiteout' },
    ];
    const isOthers = isOthersFor(blocks, { ...EMPTY_PROFILE, fullName: 'Avery Stone' });
    expect(ids(guideSteps({ fields, items, skipped: ['skipped'], isOthers }))).toEqual(['blank-text', 'mine']);
  });

  it('goes through skipped blanks again, but only those still empty', () => {
    const fields = [field('a', 0, 100), field('b', 0, 140), field('c', 0, 180)];
    const only = new Set(['a', 'c']);
    // Skipped earlier, so in the document's skipped list; c has been answered since.
    const steps = guideSteps({ fields, items: [text('c', 'x')], skipped: ['a', 'c'], isOthers: nobody, only });
    expect(ids(steps)).toEqual(['a']);
  });

  it('comes back to blanks skipped before, but not to a checkbox left empty', () => {
    const fields = [field('a', 0, 100), field('box', 0, 120, 'check'), field('b', 0, 140), field('c', 0, 180)];
    const input = { fields, items: [text('b', 'done')], skipped: ['a', 'box', 'b'], isOthers: nobody };
    expect(ids(guideSteps(input))).toEqual(['c']);
    expect(ids(skippedSteps(input))).toEqual(['a']);
  });

  it('drops a blank once an answer is copied into it', () => {
    const fields = [field('name', 0, 100, 'fullName'), field('name-again', 1, 100, 'fullName')];
    expect(ids(guideSteps({ fields, items: [text('name', 'Avery Stone')], isOthers: nobody }))).toEqual(['name-again']);
    expect(guideSteps({ fields, items: [text('name', 'Avery Stone'), text('name-again', 'Avery Stone')], isOthers: nobody })).toEqual([]);
  });

  it('types into text blanks and answers the rest with a button', () => {
    expect(isTyped('lastName')).toBe(true);
    expect(isTyped('unknown')).toBe(true);
    expect(isTyped('check')).toBe(false);
    expect(isTyped('signature')).toBe(false);
    expect(isTyped('initials')).toBe(false);
  });

  it('names a step by its caption, or by its kind when it has none', () => {
    expect(stepLabel({ kind: 'lastName', label: 'Last Name' })).toBe('Last Name');
    expect(stepLabel({ kind: 'signature', label: 'Applicant' })).toBe('Signature');
    expect(stepLabel({ kind: 'date', label: ' ' })).toBe('Date');
  });
});

describe('guide position', () => {
  it('starts at the first blank ahead and counts every step of the pass', () => {
    expect(guideSpot(['a', 'b', 'c'], [], 0)).toEqual({ id: 'a', position: 1, total: 3 });
  });

  it('moves on as steps are done, and back over them', () => {
    // a answered, b skipped: c is next.
    expect(guideSpot(['c'], ['a', 'b'], 2)).toEqual({ id: 'c', position: 3, total: 3 });
    expect(guideSpot(['c'], ['a', 'b'], 1)).toEqual({ id: 'b', position: 2, total: 3 });
    expect(guideSpot(['c'], ['a', 'b'], 0)).toEqual({ id: 'a', position: 1, total: 3 });
  });

  it('shrinks the total when a later blank is filled by a copied answer', () => {
    expect(guideSpot(['d'], ['a', 'b'], 2)).toEqual({ id: 'd', position: 3, total: 3 });
  });

  it('ends when nothing is left ahead', () => {
    expect(guideSpot([], ['a', 'b'], 2)).toEqual({ id: null, position: 3, total: 2 });
    expect(guideSpot([], [], 0)).toEqual({ id: null, position: 1, total: 0 });
    // A position past the end is held at it.
    expect(guideSpot([], ['a'], 9).id).toBeNull();
  });
});

describe('guide prefill', () => {
  const profile = { ...EMPTY_PROFILE, fullName: 'Avery Q Stone', email: 'avery@example.com', dateFormat: 'us' as const };
  const today = new Date(2026, 11, 20);

  it('starts with the answer already on the blank', () => {
    const f = field('last', 0, 100, 'lastName');
    expect(prefill(f, [text('last', 'Pike')], profile, today)).toBe('Pike');
  });

  it('otherwise starts with what Auto-fill would write', () => {
    expect(prefill(field('last', 0, 100, 'lastName', { rect: { x: 72, y: 100, w: 200, h: 14 } }), [], profile, today)).toBe('Stone');
    expect(prefill(field('mail', 0, 100, 'email', { rect: { x: 72, y: 100, w: 300, h: 14 } }), [], profile, today)).toBe('avery@example.com');
    expect(prefill(field('when', 0, 100, 'date'), [], profile, today)).toBe('12/20/2026');
  });

  it('starts empty where nothing is saved for the blank', () => {
    expect(prefill(field('pet', 0, 100, 'unknown', { label: 'Pets' }), [], profile, today)).toBe('');
    expect(prefill(field('tel', 0, 100, 'phone'), [], EMPTY_PROFILE, today)).toBe('');
  });
});

describe('a prefilled date fits its blank', () => {
  const long = { ...EMPTY_PROFILE, dateFormat: 'long' as const };
  const today = new Date(2026, 11, 20);
  // An 11-point date line starting at x 72. "December 20, 2026" needs 70 points even at the smallest size.
  const date = (w: number, extra: Partial<Field> = {}) => field('when', 0, 100, 'date', { rect: { x: 72, y: 100, w, h: 14 }, ...extra });
  /** What Next does with the box as it starts (useAnswer): measured with the document's date style, the answer included. */
  const accepted = (f: Field, value: string, items: Item[] = []) =>
    !textsForField(f, value, formatContext([...items, text(f.id, value)], [f], () => 612)).some((p) => spills(f, p, 612));

  it('keeps the date written out wherever it fits, shrunk if need be', () => {
    expect(prefill(date(160), [], long, today)).toBe('December 20, 2026');
    expect(prefill(date(76), [], long, today)).toBe('December 20, 2026');
  });

  it('writes it as numbers where written out it would be too long, the longest that fits, so Next accepts it', () => {
    expect(prefill(date(62), [], long, today)).toBe('12/20/2026');
    expect(prefill(date(34), [], long, today)).toBe('12/20/26');
    for (const w of [160, 76, 62, 34]) expect(accepted(date(w), prefill(date(w), [], long, today)), `${w} points`).toBe(true);
  });

  it('keeps day and month in the order the person and the document write them', () => {
    expect(prefill(date(62), [], { ...long, dateFormat: 'iso' }, today)).toBe('2026-12-20');
    expect(prefill(date(34), [], { ...long, dateFormat: 'iso' }, today)).toBe('12/20/26');
    expect(prefill(date(34), [], { ...long, dateFormat: 'us' }, today)).toBe('12/20/26');
    const dayFirst = [text('start', '18/11/2026')];
    const ctx = { datePattern: datePatternOf(dayFirst) };
    expect(prefill(date(62), dayFirst, long, today, ctx)).toBe('20/12/2026');
    expect(prefill(date(34), dayFirst, long, today, ctx)).toBe('20/12/26');
    expect(accepted(date(34), '20/12/26', dayFirst)).toBe(true);
  });

  it('never takes a date it shortened for want of room as the date style of the document', () => {
    const short = date(65);
    const wide = field('wide', 0, 140, 'date', { rect: { x: 72, y: 140, w: 180, h: 14 } });
    const fields = [short, wide];
    const shortened = prefill(short, [], long, today);
    expect(shortened).toBe('12/20/2026');
    // Written as numbers because the date written out does not fit: no style, so the wide blank keeps it written out.
    const cramped = [text(short.id, shortened)];
    const ctx = formatContext(cramped, fields, () => 612);
    expect(datePatternOf(cramped)).toBe('MM/DD/YYYY');
    expect(ctx.datePattern).toBeUndefined();
    expect(prefill(wide, cramped, long, today, ctx)).toBe('December 20, 2026');
    // Reopening the document does not rewrite the written-out date either.
    const items = [...textsForField(short, shortened, ctx), ...textsForField(wide, 'December 20, 2026', ctx)];
    const reopened = relayout({ items, formValues: {} }, fields).items.map((it) => (it.type === 'text' ? it.text : ''));
    expect(reopened).toEqual(['12/20/2026', 'December 20, 2026']);
    // Typed as numbers where written out it would fit: the person's style, and the other dates follow it.
    const typed = [text(wide.id, '12/20/2026')];
    expect(formatContext(typed, fields).datePattern).toBe('MM/DD/YYYY');
    expect(prefill(short, typed, long, today, formatContext(typed, fields))).toBe('12/20/2026');
  });

  it('writes a date the way its blank prints it, even where that is too long', () => {
    expect(prefill(date(34, { dateHint: 'MM/DD/YYYY' }), [], long, today)).toBe('12/20/2026');
    const slashes = date(60, { slots: [{ x: 74, w: 12 }, { x: 92, w: 12 }, { x: 110, w: 22, open: true }], marks: '//' });
    expect(prefill(slashes, [], long, today)).toBe('12/20/2026');
  });

  it('writes the state as its code where the name will not fit, as one-click filling and Auto-fill do', () => {
    const state = (w: number) => field('st', 0, 100, 'state', { rect: { x: 72, y: 100, w, h: 14 } });
    expect(prefill(state(120), [], { ...long, state: 'Massachusetts' }, today)).toBe('Massachusetts');
    expect(prefill(state(40), [], { ...long, state: 'Massachusetts' }, today)).toBe('MA');
  });
});

describe('guide keyboard', () => {
  it('gives detected kinds their keyboard and autofill', () => {
    expect(keyboardFor(field('a', 0, 0, 'phone'))).toMatchObject({ inputMode: 'tel', autoComplete: 'tel' });
    expect(keyboardFor(field('a', 0, 0, 'email'))).toMatchObject({ inputMode: 'email', autoComplete: 'email', autoCapitalize: 'none' });
    expect(keyboardFor(field('a', 0, 0, 'zip'))).toMatchObject({ inputMode: 'numeric', autoComplete: 'postal-code' });
    expect(keyboardFor(field('a', 0, 0, 'lastName'))).toMatchObject({ inputMode: 'text', autoComplete: 'family-name', autoCapitalize: 'words' });
    expect(keyboardFor(field('a', 0, 0, 'middleInitial'))).toMatchObject({ autoCapitalize: 'characters' });
  });

  it('types a date as digits only where a printed template takes them', () => {
    expect(keyboardFor(field('a', 0, 0, 'date')).inputMode).toBe('text');
    expect(keyboardFor(field('a', 0, 0, 'date', { slots: [{ x: 80, w: 20 }, { x: 110, w: 20 }, { x: 140, w: 30 }], marks: '//' })).inputMode).toBe('numeric');
  });

  it('goes by the caption for a blank of no known kind, with autofill off', () => {
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Work Phone' }))).toMatchObject({ inputMode: 'tel', autoComplete: 'off' });
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Landlord E-mail' })).inputMode).toBe('email');
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Monthly Rent' })).inputMode).toBe('decimal');
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Year' })).inputMode).toBe('numeric');
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Employer' }))).toMatchObject({ inputMode: 'text', autoComplete: 'off' });
    // A printed "(   )" makes it a phone number whatever the caption says.
    expect(keyboardFor(field('a', 0, 0, 'unknown', { label: 'Emergency contact', marks: '()-' })).inputMode).toBe('tel');
  });
});

describe('guide close-up', () => {
  const page = { width: 612, height: 792 };
  const inside = (outer: { x: number; y: number; w: number; h: number }, inner: { x: number; y: number; w: number; h: number }) =>
    inner.x >= outer.x - 1e-6 && inner.y >= outer.y - 1e-6 && inner.x + inner.w <= outer.x + outer.w + 1e-6 && inner.y + inner.h <= outer.y + outer.h + 1e-6;

  it('shows a short blank whole with its caption, magnified no more than the limit', () => {
    const f = field('a', 0, 300, 'unknown', { rect: { x: 200, y: 300, w: 60, h: 12 }, source: 'box' });
    const { region, scale } = cropRegion(f, page, { w: 358, h: 168 });
    expect(scale).toBe(MAX_CROP_SCALE);
    expect(inside(region, f.rect)).toBe(true);
    expect(region.w * scale).toBeCloseTo(358);
    expect(region.h * scale).toBeCloseTo(168);
  });

  it('magnifies a checkbox less, so the question beside it shows', () => {
    const f = field('a', 0, 300, 'check', { rect: { x: 160, y: 300, w: 5, h: 5 }, source: 'box', fontSize: 5.3 });
    const { region, scale } = cropRegion(f, page, { w: 358, h: 168 });
    expect(scale).toBe(MAX_CHECK_SCALE);
    expect(region.w).toBeGreaterThan(140);
    expect(inside(region, f.rect)).toBe(true);
  });

  it('keeps room to the left of a line for the caption printed before it', () => {
    const f = field('a', 0, 300, 'unknown', { rect: { x: 200, y: 300, w: 120, h: 14 }, source: 'underscore' });
    const { region } = cropRegion(f, page, { w: 358, h: 168 });
    expect(region.x).toBeLessThanOrEqual(200 - 72 + 1e-6);
    expect(inside(region, f.rect)).toBe(true);
  });

  it('shows a blank too wide to read whole from its left, at a readable size', () => {
    const f = field('a', 0, 300, 'unknown', { rect: { x: 40, y: 300, w: 530, h: 14 }, source: 'box', fontSize: 10 });
    const { region, scale } = cropRegion(f, page, { w: 358, h: 168 });
    expect(scale * 10).toBeGreaterThanOrEqual(14 - 1e-6);
    expect(region.x).toBeCloseTo(40 - 14);
  });

  it('stays on the page at its corners', () => {
    const corner = field('a', 0, 2, 'unknown', { rect: { x: 2, y: 2, w: 30, h: 10 }, source: 'box' });
    const end = field('b', 0, 780, 'unknown', { rect: { x: 580, y: 780, w: 30, h: 10 }, source: 'box' });
    for (const f of [corner, end]) {
      const { region } = cropRegion(f, page, { w: 358, h: 168 });
      expect(region.x).toBeGreaterThanOrEqual(0);
      expect(region.y).toBeGreaterThanOrEqual(0);
      expect(region.x + region.w).toBeLessThanOrEqual(page.width + 1e-6);
      expect(region.y + region.h).toBeLessThanOrEqual(page.height + 1e-6);
      expect(inside(region, f.rect)).toBe(true);
    }
  });
});

describe('yes / no questions', () => {
  // A checkbox printed beside a word, as the detector labels it.
  const box = (id: string, x: number, label: string, y = 300, page = 0) => field(id, page, y, 'check', { label, rect: { x, y, w: 10, h: 10 }, baseline: y + 9 });

  it('reads yes and no only on checkboxes', () => {
    expect(answerWord(box('y', 100, ' Yes '))).toBe('yes');
    expect(answerWord(box('n', 140, 'NO'))).toBe('no');
    expect(answerWord(box('m', 180, 'Maybe'))).toBeNull();
    expect(answerWord(field('t', 0, 300, 'unknown', { label: 'Yes' }))).toBeNull();
  });

  it('pairs a Yes box with the No box beside it on its line', () => {
    const yes = box('y', 100, 'Yes');
    const no = box('n', 140, 'No');
    const fields = [yes, no, box('y2', 100, 'Yes', 340), box('n2', 140, 'No', 340)];
    expect(yesNoPartner(yes, fields)).toBe(no);
    expect(yesNoPartner(no, fields)).toBe(yes);
  });

  it('leaves alone boxes on other lines or pages, too far apart, with the same word, or in a list of options', () => {
    expect(yesNoPartner(box('y', 100, 'Yes'), [box('y', 100, 'Yes'), box('n', 140, 'No', 320)])).toBeNull();
    expect(yesNoPartner(box('y', 100, 'Yes'), [box('y', 100, 'Yes'), box('n', 140, 'No', 300, 1)])).toBeNull();
    expect(yesNoPartner(box('y', 100, 'Yes'), [box('y', 100, 'Yes'), box('n', 300, 'No')])).toBeNull();
    expect(yesNoPartner(box('a', 100, 'Yes'), [box('a', 100, 'Yes'), box('b', 140, 'Yes')])).toBeNull();
    // Another option between them: Yes's nearest box is not a No.
    const options = [box('y', 100, 'Yes'), box('m', 120, 'Maybe'), box('n', 140, 'No')];
    expect(yesNoPartner(options[0], options)).toBeNull();
  });

  it('pairs only boxes that are each other’s nearest', () => {
    const fields = [box('y1', 100, 'Yes'), box('n', 150, 'No'), box('y2', 170, 'Yes')];
    expect(yesNoPartner(fields[0], fields)).toBeNull();
    expect(yesNoPartner(fields[2], fields)).toBe(fields[1]);
  });

  it('asks a pair once, at its first box, and not at all once either box is ticked or both are skipped', () => {
    const fields = [field('name', 0, 200), box('y', 100, 'Yes'), box('n', 140, 'No'), box('pet', 100, 'Dog', 360)];
    expect(ids(guideSteps({ fields, items: [], isOthers: nobody }))).toEqual(['name', 'y', 'pet']);
    expect(ids(guideSteps({ fields, items: [tick('n')], isOthers: nobody }))).toEqual(['name', 'pet']);
    expect(ids(guideSteps({ fields, items: [tick('y')], isOthers: nobody }))).toEqual(['name', 'pet']);
    expect(ids(guideSteps({ fields, items: [], skipped: ['y', 'n'], isOthers: nobody }))).toEqual(['name', 'pet']);
    // Gone through again for the skipped: the question is asked at the box that was skipped.
    expect(ids(guideSteps({ fields, items: [], skipped: ['y', 'n'], isOthers: nobody, only: new Set(['y']) }))).toEqual(['y']);
  });
});

