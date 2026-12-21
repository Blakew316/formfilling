/**
 * The places of the blanks stored with a document's content (src/state/places.ts): what is stored, how a stored
 * place finds its blank again after detection changed, which blanks stay left empty, and the places kept when two
 * stored copies are merged. Also what an old blank id names when only the answers can say (src/ui/blankIds.ts).
 */
import { describe, expect, it } from 'vitest';
import type { Field, FieldKind, Item, TextItem } from '../src/engine/types';
import type { BlankPlace, Content } from '../src/state/editor';
import { planFor } from '../src/engine/pages';
import { blankAt, hasPlaces, likeness, placeOf, readPlaces, remapParked, sameBlank, skippedAt, stampOf, withPlaces } from '../src/state/places';
import { signedCopy } from '../src/sign/flow';
import type { SendBlank } from '../src/sign/package';
import { baseOf, mergeDocs, type SyncDoc } from '../src/state/sync';
import { idMover, parseBlankId } from '../src/ui/blankIds';

/** A blank as detection reports it: a line `w` long under a 12-point band, or a checkbox. */
function blank(id: string, x: number, y: number, w = 120, kind: FieldKind = 'unknown'): Field {
  const h = kind === 'check' ? 8 : 12;
  return { id, page: 0, rect: { x, y, w: kind === 'check' ? 8 : w, h }, baseline: y + h - 2, fontSize: 10, kind, label: '', confidence: 'none', source: kind === 'check' ? 'box' : 'line' };
}

const text = (id: string, fieldId?: string): Item => ({ id, type: 'text', page: 0, x: 10, y: 10, fontSize: 10, text: id, ...(fieldId && { fieldId }) });

/** Content with places written out here, as the editor stores it: with what the places were told for. */
const stored = (content: Content): Content => ({ ...content, placesFor: stampOf(content) });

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
    const odd = stored({ ...content, places: { good: { page: 0, x: 1, y: 2, w: 3, h: 4 }, page: { page: -1, x: 1, y: 2, w: 3, h: 4 }, text: { page: 0, x: 'a', y: 2, w: 3, h: 4 }, none: null } } as unknown as Content);
    expect([...readPlaces(odd).keys()]).toEqual(['good']);
    expect(readPlaces(stored({ ...content, places: [] as unknown as Record<string, BlankPlace> })).size).toBe(0);
  });

  it('stand only for the blanks the content named when it was stored', () => {
    const kept = withPlaces(content, [name, yes]);
    expect(readPlaces(kept).size).toBe(2);
    // A build that keeps no places leaves another blank empty, or gives an answer's blank another id (a page
    // deleted there numbers the pages after it anew), and hands the places on as they were.
    expect(hasPlaces({ ...kept, skipped: [...kept.skipped!, 'p0-r5'] })).toBe(false);
    const renamed = { ...kept, items: kept.items.map((it) => (it.fieldId === 'p0-r0' ? { ...it, fieldId: 'p1-r0' } : it)) };
    expect(hasPlaces(renamed)).toBe(false);
    expect(readPlaces(renamed).size).toBe(0);
    // Stored again by an editor that keeps places, they stand for the content as it is now.
    expect(readPlaces(withPlaces(renamed, [name, yes])).has('p0-g1')).toBe(true);
    expect(readPlaces(withPlaces(renamed, [name, yes])).has('p1-r0')).toBe(false);
    // An answer moved or a form field typed in changes no blank's name.
    expect(hasPlaces({ ...kept, formValues: {}, items: kept.items.map((it) => ({ ...it, x: 99 }) as Item) })).toBe(true);
    // Places with nothing to say what they were told for are not read.
    const { placesFor: _none, ...bare } = kept;
    expect(hasPlaces(bare)).toBe(false);
  });

  it('keeps the place of a blank the session did not find, carried by the editor, and stores it as any other', () => {
    const gone = { page: 0, x: 70, y: 150, w: 230, h: 12 };
    const editing: Content = { ...content, skipped: [...content.skipped!, 'p0-r7'], parked: { 'p0-r7': gone, 'p0-r8': gone } };
    expect(readPlaces(editing).get('p0-r7')).toEqual(gone);
    const kept = withPlaces(editing, [name, yes]);
    expect(kept.places).toEqual({ 'p0-r0': placeOf(name), 'p0-g1': placeOf(yes), 'p0-r7': gone });
    expect(kept).not.toHaveProperty('parked');
    expect(hasPlaces(kept)).toBe(true);
  });

  it('keeps for a signed copy the places stored with the content it adds to', () => {
    const sent = withPlaces(content, [name, yes]);
    // The partner's entry adds an answer on one of the blanks sent to them.
    const date = blank('p0-r4', 330, 230, 200);
    const signed: Content = { ...sent, items: [...sent.items, text('d', 'p0-r4')] };
    expect(hasPlaces(signed)).toBe(false);
    const kept = withPlaces(signed, [date], sent);
    expect(Object.keys(kept.places!).sort()).toEqual(['p0-g1', 'p0-r0', 'p0-r4']);
    expect(hasPlaces(kept)).toBe(true);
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

  it('as the very blank stored there while every edge lies within 3 points of where it was', () => {
    const boxed = (x: number, y: number, w: number, h: number): Field => ({ ...blank('p0-r7', x, y, w), rect: { x, y, w, h } });
    expect(sameBlank(was, blank('p0-r7', 70, 120, 230))).toBe(true);
    expect(sameBlank(was, boxed(73, 117, 224, 18))).toBe(true);
    // One edge further off: a part of it, it read together with what is beside it, or a blank lying across it.
    expect(sameBlank(was, boxed(73.5, 120, 226.5, 12))).toBe(false);
    expect(sameBlank(was, boxed(70, 120, 226.5, 12))).toBe(false);
    expect(sameBlank(was, boxed(70, 116.5, 230, 15.5))).toBe(false);
    expect(sameBlank(was, boxed(70, 120, 230, 15.5))).toBe(false);
    // A box of the other sort, or on another page, is never it.
    expect(sameBlank(placeOf(blank('p0-g1', 88, 182, 8, 'check')), { ...blank('p0-r1', 88, 182), rect: { x: 88, y: 182, w: 8, h: 8 } })).toBe(false);
    expect(sameBlank({ ...was, page: 1 }, blank('p0-r7', 70, 120, 230))).toBe(false);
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

  it('down to half of the smaller box shared, and not under it', () => {
    const place = placeOf(blank('p0-r0', 100, 90, 100));
    expect(likeness(place, blank('p0-r0', 145, 90, 100))).not.toBeNull();
    expect(likeness(place, blank('p0-r0', 155, 90, 100))).toBeNull();
  });

  it('as a checkbox while its middle lies within 2 points of the other box, and not beyond', () => {
    const place = placeOf(blank('p0-g1', 88, 182, 8, 'check'));
    expect(likeness(place, blank('p0-g1', 93.5, 182, 8, 'check'))).not.toBeNull();
    expect(likeness(place, blank('p0-g1', 95, 182, 8, 'check'))).toBeNull();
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

  it('stay with the blank at the place where another blank lies over it or inside it', () => {
    // A tall box with a short line inside, as a worksheet prints an amount box beside its lines.
    const tall: Field = { ...blank('p0-r3', 400, 100, 100), rect: { x: 400, y: 100, w: 100, h: 40 }, baseline: 138 };
    const inside = blank('p0-r4', 410, 104, 80);
    // Two lines whose boxes lie over each other for three quarters.
    const upper = blank('p0-r5', 70, 300, 500);
    const lower = blank('p0-r6', 70, 303, 500);
    const fields = [tall, inside, upper, lower];
    const one = (f: Field) => skippedAt(placeOf(f), [placeOf(f)], fields).map((x) => x.id);
    expect(one(tall)).toEqual(['p0-r3']);
    expect(one(inside)).toEqual(['p0-r4']);
    expect(one(upper)).toEqual(['p0-r5']);
    expect(one(lower)).toEqual(['p0-r6']);
    // Both left empty: both stay.
    expect(skippedAt(placeOf(upper), [placeOf(upper), placeOf(lower)], fields).map((x) => x.id)).toEqual(['p0-r5']);
    expect(skippedAt(placeOf(lower), [placeOf(upper), placeOf(lower)], fields).map((x) => x.id)).toEqual(['p0-r6']);
  });

  it('count once what two places lying over each other cover of a blank', () => {
    // Neither line left empty is found any more. The blank found there now is covered for a third by one and for
    // half by the other, the same strip: half of it in all, so it is asked for.
    const a = placeOf(blank('p0-r1', 70, 100, 200));
    const b = placeOf(blank('p0-r2', 70, 102, 200));
    expect(skippedAt(a, [a, b], [blank('p0-r5', 70, 108, 200)])).toEqual([]);
    // Covered for three quarters by the two together, it stays left empty.
    expect(skippedAt(a, [a, b], [blank('p0-r5', 70, 105, 200)]).map((f) => f.id)).toEqual(['p0-r5']);
  });

  it('stay left empty when the places left empty cover three fifths of the blank, and are asked for under that', () => {
    const place: BlankPlace = { page: 0, x: 100, y: 90, w: 100, h: 12 };
    expect(skippedAt(place, [place], [blank('p0-r3', 100, 90, 160)]).map((f) => f.id)).toEqual(['p0-r3']);
    expect(skippedAt(place, [place], [blank('p0-r3', 100, 90, 180)])).toEqual([]);
  });

  it('are one checkbox each: the one nearest the place', () => {
    const box = placeOf(blank('p0-g5', 88, 182, 8, 'check'));
    const boxes = [blank('p0-g5', 89, 183, 8, 'check'), blank('p0-g6', 91, 182, 8, 'check')];
    expect(skippedAt(box, [box], boxes).map((f) => f.id)).toEqual(['p0-g5']);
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

  it('nothing about a page’s numbering from an answer now bound on another page', () => {
    expect(idMover([['p0-r1', 'p1-r5'], ['p0-r3', 'p0-r3']])('p0-r0')).toBe('p0-r0');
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
    const local = doc(3, stored({ items: [text('a', 'p0-r0')], formValues: {}, places: { 'p0-r0': here } }));
    const remote = doc(2, stored({ items: [text('b', 'p0-r1')], formValues: {}, skipped: ['p0-r2'], places: { 'p0-r1': there, 'p0-r2': there, 'p0-r9': there } }));
    const merged = mergeDocs(base, local, remote).content;
    expect(merged.places).toEqual({ 'p0-r1': there, 'p0-r0': here, 'p0-r2': there });
    // What they stand for is the merged content, so they are read when it is opened.
    expect(hasPlaces(merged)).toBe(true);
  });

  it('take a blank both copies placed from the copy its answer or skip came from', () => {
    // Two devices whose detection numbered the blanks differently: each id means another blank in each copy.
    const says = (id: string, fieldId: string, words: string): Item => ({ ...text(id, fieldId), text: words }) as Item;
    const base = baseOf(doc(1, { items: [text('a', 'p0-r0'), text('b', 'p0-r1')], formValues: {} }));
    // Here: answer a changed and p0-r2 left empty. There: answer b changed.
    const local = doc(3, stored({ items: [says('a', 'p0-r0', 'changed here'), text('b', 'p0-r1')], formValues: {}, skipped: ['p0-r2'], places: { 'p0-r0': here, 'p0-r1': here, 'p0-r2': here } }));
    const remote = doc(2, stored({ items: [text('a', 'p0-r0'), says('b', 'p0-r1', 'changed there')], formValues: {}, places: { 'p0-r0': there, 'p0-r1': there, 'p0-r2': there } }));
    const merged = mergeDocs(base, local, remote).content;
    expect(merged.items.map((it) => (it as TextItem).text)).toEqual(['changed here', 'changed there']);
    expect(merged.skipped).toEqual(['p0-r2']);
    expect(merged.places).toEqual({ 'p0-r0': here, 'p0-r1': there, 'p0-r2': here });
  });

  it('take no place from a copy whose places no longer stand for it', () => {
    const base = baseOf(doc(1, { items: [], formValues: {} }));
    const local = doc(3, stored({ items: [text('a', 'p0-r0')], formValues: {}, places: { 'p0-r0': here } }));
    // Stored with places, then changed by a build that keeps none: the blank its answer names has another id.
    const was = stored({ items: [text('b', 'p1-r1')], formValues: {}, places: { 'p1-r1': there } });
    const remote = doc(2, { ...was, items: [text('b', 'p0-r1')] });
    const merged = mergeDocs(base, local, remote).content;
    expect(merged.places).toEqual({ 'p0-r0': here });
    expect(hasPlaces(merged)).toBe(true);
  });

  it('take no place from the copy whose file is not kept: its ids number another file’s blanks', () => {
    const on = (updatedAt: number, pdf: string, content: Content): SyncDoc => ({ ...doc(updatedAt, content), pdf: pdf.repeat(64) });
    const base = baseOf(on(1, 'a', { items: [text('a', 'p0-r0')], formValues: {} }));
    // Here, on the file as it was: stored with the blank's place. There: a page deleted, so another file, stored by a build that keeps no places.
    const local = on(2, 'a', stored({ items: [text('a', 'p0-r0')], formValues: {}, places: { 'p0-r0': here } }));
    const remote = on(3, 'b', { items: [text('a', 'p0-r0')], formValues: {} });
    const merged = mergeDocs(base, local, remote);
    expect(merged.pdf).toBe(remote.pdf);
    expect(merged.content).not.toHaveProperty('places');
    // Nor a place the editor here carries for a blank its session did not find.
    const held = on(2, 'a', { items: [text('a', 'p0-x0')], formValues: {}, parked: { 'p0-x0': here } });
    const kept = mergeDocs(baseOf(on(1, 'a', { items: [text('a', 'p0-x0')], formValues: {} })), held, on(3, 'b', { items: [text('a', 'p0-x0')], formValues: {} }));
    expect(kept.content).not.toHaveProperty('parked');
    // The same copies of one file keep both.
    expect(mergeDocs(base, local, on(3, 'a', { items: [text('a', 'p0-r0')], formValues: {} })).content.places).toEqual({ 'p0-r0': here });
    expect(mergeDocs(null, held, on(3, 'a', { items: [text('a', 'p0-x0')], formValues: {} })).content.parked).toEqual({ 'p0-x0': here });
  });

  it('stay without places when neither copy has them', () => {
    const merged = mergeDocs(null, doc(3, { items: [text('a', 'p0-r0')], formValues: {} }), doc(2, { items: [], formValues: {} })).content;
    expect(merged).not.toHaveProperty('places');
  });
});

describe('a signed copy as it is stored', () => {
  const name = blank('p0-r0', 70, 90, 230);
  const date = blank('p0-r4', 330, 230, 200, 'date');
  const blanks: SendBlank[] = [{ id: date.id, page: 0, rect: date.rect, kind: 'date', label: 'Date', field: date }];
  const own: Content = { items: [text('a', 'p0-r0')], formValues: {}, skipped: ['p0-r2'] };
  /** What was sent with the partner's entry laid on, as src/sign/apply.ts applyEntries returns it. */
  const applied = (sent: Content): Content => ({ ...sent, items: [...sent.items, text('d', date.id)] });

  it('keeps the places it was sent with and adds those of the partner’s blanks', () => {
    const sent = withPlaces(own, [name, blank('p0-r2', 70, 150, 230), date]);
    const signed = signedCopy({ content: sent, blanks }, applied(sent));
    expect(hasPlaces(signed)).toBe(true);
    expect([...readPlaces(signed).keys()].sort()).toEqual(['p0-r0', 'p0-r2', 'p0-r4']);
    expect(signed.items.map((it) => it.fieldId)).toEqual(['p0-r0', 'p0-r4']);
  });

  it('stays without places when it was sent before places were kept', () => {
    const signed = signedCopy({ content: own, blanks }, applied(own));
    expect(signed).not.toHaveProperty('places');
    expect(signed.items).toHaveLength(2);
  });
});

describe('places carried for blanks a session did not find, when its pages are edited', () => {
  const at = (page: number) => ({ page, x: 70, y: 150, w: 230, h: 12 });
  const parked = { 'p0-x0': at(0), 'p1-x0': at(1), 'p2-r7': at(2) };

  it('move with their pages, under the ids the answers on them take', () => {
    expect(remapParked(parked, planFor({ type: 'move', from: 2, to: 0 }, 3))).toEqual({ 'p0-r7': at(0), 'p1-x0': at(1), 'p2-x0': at(2) });
    expect(remapParked(parked, planFor({ type: 'blank', at: 1, width: 612, height: 792 }, 3))).toEqual({ 'p0-x0': at(0), 'p2-x0': at(2), 'p3-r7': at(3) });
  });

  it('go with a page that is deleted or turned', () => {
    // The answer on the second page takes the first page's number: it must not take the deleted page's place with it.
    expect(remapParked(parked, planFor({ type: 'delete', pages: [0] }, 3))).toEqual({ 'p0-x0': at(0), 'p1-r7': at(1) });
    expect(remapParked(parked, planFor({ type: 'rotate', page: 1, by: 90 }, 3))).toEqual({ 'p0-x0': at(0), 'p2-r7': at(2) });
    expect(remapParked({ 'p0-x0': at(0) }, planFor({ type: 'delete', pages: [0] }, 2))).toBeUndefined();
    expect(remapParked(undefined, planFor({ type: 'delete', pages: [0] }, 2))).toBeUndefined();
  });
});
