/**
 * The check before export (src/engine/blanks.ts): which of the person's detected blanks are still
 * empty, how they are named in the list, and how skipped blanks follow page edits.
 */
import { describe, expect, it } from 'vitest';
import { isOthersFor } from '../src/engine/autofill';
import { blankLabel, filledIds, openBlanks, remapSkipped, widgetCounts } from '../src/engine/blanks';
import { EMPTY_PROFILE } from '../src/engine/profile';
import type { Field, FieldKind, FormWidget, Item, SignatureBlock } from '../src/engine/types';

function field(id: string, page: number, y: number, kind: FieldKind = 'unknown', extra: Partial<Field> = {}): Field {
  return { id, page, rect: { x: 72, y, w: 160, h: 14 }, baseline: y + 12, fontSize: 11, kind, label: '', confidence: 'auto', source: 'underscore', ...extra };
}

const text = (fieldId: string, value: string): Item => ({ id: `t-${fieldId}`, type: 'text', page: 0, x: 0, y: 0, fontSize: 11, text: value, fieldId });
const ink = (fieldId: string): Item => ({ id: `i-${fieldId}`, type: 'image', page: 0, x: 0, y: 0, w: 90, h: 30, role: 'signature', src: 'data:', fieldId });
const nobody = () => false;

describe('blank check', () => {
  it('lists empty blanks and leaves out filled ones', () => {
    const fields = [field('p0-f0', 0, 100, 'fullName', { label: 'Name' }), field('p0-f1', 0, 140, 'signature'), field('p0-f2', 0, 180, 'date', { label: 'Date' })];
    const left = openBlanks({ fields, items: [text('p0-f0', 'Avery Stone'), ink('p0-f1')], isOthers: nobody });
    expect(left.map((b) => b.id)).toEqual(['p0-f2']);
    expect(left[0]).toMatchObject({ page: 0, label: 'Date' });
  });

  it('counts a text box left empty as not filled', () => {
    const fields = [field('p0-f0', 0, 100)];
    expect(filledIds([text('p0-f0', '   ')]).size).toBe(0);
    expect(openBlanks({ fields, items: [text('p0-f0', '  ')], isOthers: nobody })).toHaveLength(1);
  });

  it('leaves out check boxes, skipped blanks and the other party’s blanks', () => {
    const blocks: SignatureBlock[] = [
      { id: 'b-me', page: 1, facts: { name: 'Avery Stone' } },
      { id: 'b-them', page: 1, facts: { name: 'Jordan Pike', title: 'CEO' } },
    ];
    const fields = [
      field('p0-c0', 0, 90, 'check'),
      field('p0-f0', 0, 100),
      field('p0-f1', 0, 120),
      field('p1-f0', 1, 400, 'signature', { blockId: 'b-me' }),
      field('p1-f1', 1, 400, 'signature', { blockId: 'b-them', rect: { x: 320, y: 400, w: 160, h: 14 } }),
    ];
    const isOthers = isOthersFor(blocks, { ...EMPTY_PROFILE, fullName: 'Avery Stone' });
    const left = openBlanks({ fields, items: [], skipped: ['p0-f1'], isOthers });
    expect(left.map((b) => b.id)).toEqual(['p0-f0', 'p1-f0']);
  });

  it('leaves out blanks under a redaction or whiteout, but not under a highlight', () => {
    const fields = [field('p0-f0', 0, 100), field('p0-f1', 0, 140), field('p0-f2', 0, 180), field('p1-f0', 1, 100)];
    const items: Item[] = [
      { id: 'r', type: 'box', page: 0, x: 60, y: 95, w: 200, h: 24, style: 'redact' },
      { id: 'w', type: 'box', page: 0, x: 60, y: 135, w: 200, h: 24, style: 'whiteout' },
      { id: 'h', type: 'box', page: 0, x: 60, y: 175, w: 200, h: 24, style: 'highlight' },
      // Same spot on another page covers nothing there.
      { id: 'o', type: 'box', page: 2, x: 60, y: 95, w: 200, h: 24, style: 'redact' },
    ];
    expect(openBlanks({ fields, items, isOthers: nobody }).map((b) => b.id)).toEqual(['p0-f2', 'p1-f0']);
  });

  it('lists blanks in reading order: page, then top to bottom, then left to right', () => {
    const fields = [
      field('p2-f0', 2, 50),
      field('p0-f1', 0, 300, 'unknown', { rect: { x: 300, y: 300, w: 80, h: 14 } }),
      field('p0-f0', 0, 300, 'unknown', { rect: { x: 72, y: 300, w: 80, h: 14 } }),
      field('p0-f2', 0, 100),
    ];
    expect(openBlanks({ fields, items: [], isOthers: nobody }).map((b) => b.id)).toEqual(['p0-f2', 'p0-f0', 'p0-f1', 'p2-f0']);
  });

  it('names a blank by its caption, and signatures and initials by kind', () => {
    expect(blankLabel({ kind: 'company', label: 'Reseller' })).toBe('Reseller');
    expect(blankLabel({ kind: 'company', label: ' ' })).toBe('Company');
    expect(blankLabel({ kind: 'unknown', label: '' })).toBe('Blank');
    expect(blankLabel({ kind: 'signature', label: 'By' })).toBe('Signature');
    expect(blankLabel({ kind: 'initials', label: '' })).toBe('Initials');
  });

  it('works out each signature block’s owner once', () => {
    let lookups = 0;
    const blocks = new Proxy([{ id: 'b', page: 0, facts: { name: 'Jordan Pike' } }] as SignatureBlock[], {
      get(target, key, receiver) {
        if (key === 'find') lookups++;
        return Reflect.get(target, key, receiver);
      },
    });
    const isOthers = isOthersFor(blocks, EMPTY_PROFILE);
    const fields = Array.from({ length: 50 }, (_, i) => field(`p0-f${i}`, 0, i * 10, 'unknown', { blockId: 'b' }));
    expect(openBlanks({ fields, items: [], isOthers })).toEqual([]);
    expect(lookups).toBe(1);
  });

  it('stays quick on a long document', () => {
    const fields = Array.from({ length: 20_000 }, (_, i) => field(`p${i % 400}-f${i}`, i % 400, (i * 37) % 700));
    const items = fields.filter((_, i) => i % 2).map((f) => text(f.id, 'x'));
    const start = performance.now();
    const left = openBlanks({ fields, items, skipped: fields.slice(0, 100).map((f) => f.id), isOthers: nobody });
    expect(performance.now() - start).toBeLessThan(250);
    expect(left).toHaveLength(9_950);
  });
});

describe('skipped blanks after a page edit', () => {
  it('follows pages that moved and drops skips on deleted or turned pages', () => {
    const plan = [
      { from: 'doc' as const, index: 2, turn: 0 as const },
      { from: 'blank' as const, width: 612, height: 792 },
      { from: 'doc' as const, index: 0, turn: 0 as const },
      { from: 'doc' as const, index: 1, turn: 90 as const },
    ];
    expect(remapSkipped(['p0-f3', 'p1-f0', 'p2-g1', 'p9-f0'], plan)).toEqual(['p2-f3', 'p0-g1']);
    expect(remapSkipped([], plan)).toEqual([]);
    expect(remapSkipped(undefined, plan)).toBeUndefined();
  });
});

describe('the PDF’s own fields still empty', () => {
  const widget = (name: string, extra: Partial<FormWidget> = {}): FormWidget => ({
    id: `w-${name}-${extra.page ?? 0}`,
    page: 0,
    rect: { x: 72, y: 100, w: 160, h: 18 },
    name,
    type: 'text',
    kind: 'unknown',
    label: name,
    value: '',
    ...extra,
  });

  it('counts each empty text or choice field once, answers given here included', () => {
    const widgets = [
      widget('Name'),
      widget('Name', { page: 1 }),
      widget('City', { value: 'Austin' }),
      widget('State', { type: 'select', options: [{ value: 'TX', label: 'Texas' }] }),
      widget('Note', { value: '   ' }),
    ];
    expect(widgetCounts(widgets, {})).toEqual({ widgets: 4, widgetsLeft: 3 });
    expect(widgetCounts(widgets, { Name: 'Avery Stone', State: 'TX' })).toEqual({ widgets: 4, widgetsLeft: 1 });
    // Clearing a field the file had filled empties it.
    expect(widgetCounts(widgets, { Name: 'Avery Stone', State: 'TX', Note: 'ok', City: '' })).toEqual({ widgets: 4, widgetsLeft: 1 });
  });

  it('leaves out read-only fields and boxes (an unticked box is an answer too)', () => {
    const widgets = [widget('Ref', { readOnly: true }), widget('Agree', { type: 'checkbox' }), widget('Plan', { type: 'radio' })];
    expect(widgetCounts(widgets, {})).toEqual({ widgets: 0, widgetsLeft: 0 });
  });
});
