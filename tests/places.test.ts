/**
 * The places of the blanks stored with a document's content (src/state/places.ts): what is stored, how a stored
 * place finds its blank again after detection changed, which blanks stay left empty, and the places kept when two
 * stored copies are merged. Also what an old blank id names when only the answers can say (src/ui/blankIds.ts).
 */
import { describe, expect, it } from 'vitest';
import type { Field, FieldKind, Item } from '../src/engine/types';
import type { BlankPlace, Content } from '../src/state/editor';
import { blankAt, hasPlaces, likeness, placeOf, readPlaces, skippedAt, withPlaces } from '../src/state/places';
import { baseOf, mergeDocs, type SyncDoc } from '../src/state/sync';
import { idMover, parseBlankId } from '../src/ui/blankIds';

/** A blank as detection reports it: a line `w` long under a 12-point band, or a checkbox. */
function blank(id: string, x: number, y: number, w = 120, kind: FieldKind = 'unknown'): Field {
  const h = kind === 'check' ? 8 : 12;
  return { id, page: 0, rect: { x, y, w: kind === 'check' ? 8 : w, h }, baseline: y + h - 2, fontSize: 10, kind, label: '', confidence: 'none', source: kind === 'check' ? 'box' : 'line' };
}

const text = (id: string, fieldId?: string): Item => ({ id, type: 'text', page: 0, x: 10, y: 10, fontSize: 10, text: id, ...(fieldId && { fieldId }) });

describe('the places stored with content', () => {
  const name = blank('p0-r0', 70.24, 90.51);
  const yes = blank('p0-g1', 88, 182, 8, 'check');
  const content: Content = { items: [text('a', 'p0-r0'), text('b', 'widget-p0-w3'), text('loose')], formValues: { Name: 'x' }, skipped: ['p0-g1', 'p0-w2'] };

  it('keeps the place of each detected blank the content names, to a tenth of a point, and marks checkboxes', () => {
    const stored = withPlaces(content, [name, yes]);
    expect(stored.places).toEqual({ 'p0-r0': { page: 0, x: 70.2, y: 90.5, w: 120, h: 12 }, 'p0-g1': { page: 0, x: 88, y: 182, w: 8, h: 8, check: true } });
    expect(stored.items).toBe(content.items);
    expect(placeOf(name)).toEqual(stored.places!['p0-r0']);
  });

  it('says it was stored with places even when it names no blank', () => {
    const stored = withPlaces({ items: [], formValues: {} }, [name]);
    expect(stored.places).toEqual({});
    expect(hasPlaces(stored)).toBe(true);
    expect(hasPlaces({ items: [], formValues: {} })).toBe(false);
  });

  it('keeps a place it already has for a blank not among those given', () => {
    const stored = withPlaces(withPlaces(content, [name, yes]), [yes]);
    expect(Object.keys(stored.places!).sort()).toEqual(['p0-g1', 'p0-r0']);
  });

  it('reads only well-formed places', () => {
    const odd = { ...content, places: { good: { page: 0, x: 1, y: 2, w: 3, h: 4 }, page: { page: -1, x: 1, y: 2, w: 3, h: 4 }, text: { page: 0, x: 'a', y: 2, w: 3, h: 4 }, none: null } } as unknown as Content;
    expect([...readPlaces(odd).keys()]).toEqual(['good']);
    expect(readPlaces({ ...content, places: [] as unknown as Record<string, BlankPlace> }).size).toBe(0);
  });
});

describe('a stored place finds its blank again', () => {
  const was = placeOf(blank('p0-r1', 70, 120, 230));
  const free = () => true;

  it('in the same box, or a few points off, under any id', () => {
    expect(blankAt(was, [blank('p0-r0', 70, 90, 230), blank('p0-r7', 70, 120, 230)], free)?.id).toBe('p0-r7');
    expect(blankAt(was, [blank('p0-r2', 73, 121, 226)], free)?.id).toBe('p0-r2');
  });

  it('in either half when it is read as two, the larger first', () => {
    const left = blank('p0-r1', 70, 120, 90);
    const right = blank('p0-r2', 164, 120, 136);
    expect(likeness(was, left)).not.toBeNull();
    expect(likeness(was, right)).not.toBeNull();
    expect(blankAt(was, [left, right], free)?.id).toBe('p0-r2');
    expect(blankAt(was, [left, right], (f) => f !== right)?.id).toBe('p0-r1');
  });

  it('nowhere when no blank of its sort is there any more', () => {
    expect(blankAt(was, [blank('p0-r1', 70, 150, 230), blank('p0-r2', 310, 120, 100)], free)).toBeNull();
    expect(blankAt(was, [blank('p0-c0', 100, 122, 8, 'check')], free)).toBeNull();
    expect(blankAt({ ...was, page: 1 }, [blank('p0-r1', 70, 120, 230)], free)).toBeNull();
  });

  it('as a checkbox by its middle', () => {
    const box = placeOf(blank('p0-g5', 88, 182, 8, 'check'));
    expect(blankAt(box, [blank('p0-g6', 89, 183, 8, 'check'), blank('p0-g5', 138, 182, 8, 'check')], free)?.id).toBe('p0-g6');
  });
});

describe('blanks left empty on purpose, found again by their places', () => {
  const email = placeOf(blank('p0-r2', 70, 150, 230));

  it('stay left empty in both halves of a blank read as two', () => {
    const halves = [blank('p0-r2', 70, 150, 90), blank('p0-r3', 164, 150, 136)];
    expect(skippedAt(email, [email], halves).map((f) => f.id)).toEqual(['p0-r2', 'p0-r3']);
  });

  it('are asked for again when read together with a blank that was not left empty', () => {
    const together = [blank('p0-r2', 70, 150, 490)];
    expect(skippedAt(email, [email], together)).toEqual([]);
    // Both parts left empty: still left empty.
    const next = placeOf(blank('p0-r3', 300, 150, 260));
    expect(skippedAt(email, [email, next], together).map((f) => f.id)).toEqual(['p0-r2']);
  });
});

describe('what an old blank id names, as the answers show', () => {
  // Grid blanks 3 and 7 now carry the numbers 4 and 8: a blank was found before them, nothing between them.
  const mover = idMover([
    ['p0-g3', 'p0-g4'],
    ['p0-g7', 'p0-g8'],
    ['p1-r2', 'p1-r2'],
    ['p1-r9', 'p1-r12'],
    ['p2-f1', 'p2-f1'],
    ['p2-f1', 'p2-f2'],
  ]);

  it('an answered id, and one between two that moved alike', () => {
    expect(mover('p0-g3')).toBe('p0-g4');
    expect(mover('p0-g5')).toBe('p0-g6');
  });

  it('nothing where blanks were found between two answers, or past the last one', () => {
    expect(mover('p1-r5')).toBeNull();
    expect(mover('p0-g9')).toBeNull();
    expect(mover('p0-g1')).toBeNull();
  });

  it('the same id before the first answer when that one kept its number', () => {
    expect(mover('p1-r0')).toBe('p1-r0');
  });

  it('an id beside answered blanks now of another sort, when as many blanks are left between as before', () => {
    // Grid blanks 11 and 12 (a signature line and its date) are now read as drawn lines; the grid blanks after
    // them took numbers two lower. Grid blank 10 is the one grid blank between 9 and 13 both before and now.
    const moved = idMover([
      ['p1-g9', 'p1-g9'],
      ['p1-g11', 'p1-r0'],
      ['p1-g12', 'p1-r1'],
      ['p1-g13', 'p1-g11'],
      ['p1-g16', 'p1-g14'],
      ['p1-g18', 'p1-g16'],
    ]);
    expect(moved('p1-g10')).toBe('p1-g10');
    expect(moved('p1-g17')).toBe('p1-g15');
    // Two old blanks between 13 and 16 and two numbers between 11 and 14: in order.
    expect(moved('p1-g15')).toBe('p1-g13');
    expect(moved('p1-g20')).toBeNull();
    // A line now read as a grid blank takes a number: between 3 and 6 two blanks before, one number left now.
    const joined = idMover([
      ['p0-g3', 'p0-g3'],
      ['p0-r1', 'p0-g4'],
      ['p0-g6', 'p0-g6'],
    ]);
    expect(joined('p0-g4')).toBeNull();
    expect(joined('p0-g5')).toBeNull();
    // Before the first answered blank, a blank that changed sort leaves the numbers in doubt.
    const before = idMover([
      ['p0-g2', 'p0-r0'],
      ['p0-g7', 'p0-g7'],
    ]);
    expect(before('p0-g5')).toBeNull();
  });

  it('nothing for an id whose answers now sit on two blanks', () => {
    expect(mover('p2-f1')).toBeNull();
    expect(mover('p2-f0')).toBeNull();
  });

  it('nothing for ids that are not detected blanks’', () => {
    expect(parseBlankId('p0-w3')).toBeNull();
    expect(parseBlankId('widget-p0-w3')).toBeNull();
    expect(parseBlankId('w:p0-w3')).toBeNull();
    expect(parseBlankId('p12-c40')).toEqual({ page: 12, sort: 'c', n: 40 });
    expect(mover('p0-w3')).toBeNull();
  });
});

describe('two stored copies merged', () => {
  const doc = (updatedAt: number, content: Content): SyncDoc => ({ id: 'd', name: 'D.pdf', pages: 1, createdAt: 1, updatedAt, filled: 0, signed: false, pdf: 'a'.repeat(64), content });
  const here = { page: 0, x: 70, y: 90, w: 230, h: 12 };
  const there = { page: 0, x: 70, y: 120, w: 230, h: 12 };

  it('keep the place each blank had in the copy its answer came from', () => {
    const base = baseOf(doc(1, { items: [], formValues: {} }));
    const local = doc(3, { items: [text('a', 'p0-r0')], formValues: {}, places: { 'p0-r0': here } });
    const remote = doc(2, { items: [text('b', 'p0-r1')], formValues: {}, skipped: ['p0-r2'], places: { 'p0-r1': there, 'p0-r2': there, 'p0-r9': there } });
    const merged = mergeDocs(base, local, remote).content;
    expect(merged.places).toEqual({ 'p0-r1': there, 'p0-r0': here, 'p0-r2': there });
  });

  it('stay without places when neither copy has them', () => {
    const merged = mergeDocs(null, doc(3, { items: [text('a', 'p0-r0')], formValues: {} }), doc(2, { items: [], formValues: {} })).content;
    expect(merged).not.toHaveProperty('places');
  });
});
