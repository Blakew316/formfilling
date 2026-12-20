/**
 * Page edits: the plan for each edit, how placed items follow their pages, the rebuilt file
 * (read back with the viewer library), and where "Initial every page" finds room.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDict, PDFDocument, PDFName, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { Occupancy, candidates, chooseSpots, initialsSize, initialsTargets } from '../src/engine/clearSpot';
import { applyPagePlan } from '../src/engine/pageEdit';
import { focusAfter, isIdentity, itemBox, moveForDrop, planFor, remapItems, turnPoint, type PageSource } from '../src/engine/pages';
import type { Field, Item } from '../src/engine/types';

const letter = { width: 612, height: 792 };
const box = (it: Item) => itemBox(it, (text, size) => text.length * size * 0.5);

describe('page plans', () => {
  it('turns one page', () => {
    expect(planFor({ type: 'rotate', page: 1, by: -90 }, 3)).toEqual([
      { from: 'doc', index: 0, turn: 0 },
      { from: 'doc', index: 1, turn: 270 },
      { from: 'doc', index: 2, turn: 0 },
    ]);
  });

  it('deletes, moves and inserts', () => {
    const order = (plan: PageSource[]) => plan.map((p) => (p.from === 'doc' ? p.index : p.from === 'insert' ? `i${p.index}` : 'blank'));
    expect(order(planFor({ type: 'delete', pages: [0, 2] }, 4))).toEqual([1, 3]);
    expect(order(planFor({ type: 'move', from: 0, to: 2 }, 4))).toEqual([1, 2, 0, 3]);
    expect(order(planFor({ type: 'move', from: 3, to: 0 }, 4))).toEqual([3, 0, 1, 2]);
    expect(order(planFor({ type: 'blank', at: 1, width: 612, height: 792 }, 2))).toEqual([0, 'blank', 1]);
    expect(order(planFor({ type: 'insert', at: 2, count: 2 }, 3))).toEqual([0, 1, 'i0', 'i1', 2]);
    expect(order(planFor({ type: 'insert', at: 99, count: 1 }, 2))).toEqual([0, 1, 'i0']);
  });

  it('converts a drop gap into a move', () => {
    expect(moveForDrop(0, 0)).toBeNull();
    expect(moveForDrop(0, 1)).toBeNull();
    expect(moveForDrop(0, 2)).toEqual({ type: 'move', from: 0, to: 1 });
    expect(moveForDrop(3, 0)).toEqual({ type: 'move', from: 3, to: 0 });
    expect(moveForDrop(1, 4)).toEqual({ type: 'move', from: 1, to: 3 });
  });

  it('knows an edit that changes nothing', () => {
    expect(isIdentity(planFor({ type: 'move', from: 1, to: 1 }, 3), 3)).toBe(true);
    expect(isIdentity(planFor({ type: 'rotate', page: 0, by: 90 }, 3), 3)).toBe(false);
  });

  it('keeps the edited page in view', () => {
    expect(focusAfter({ type: 'delete', pages: [4] }, 4)).toBe(3);
    expect(focusAfter({ type: 'move', from: 0, to: 5 }, 6)).toBe(5);
    expect(focusAfter({ type: 'insert', at: 2, count: 3 }, 8)).toBe(2);
  });
});

describe('items follow their pages', () => {
  const sig: Item = { id: 'a', type: 'image', page: 2, x: 100, y: 600, w: 120, h: 34, src: 'x', role: 'signature', fieldId: 'p2-f3' };
  const name: Item = { id: 'b', type: 'text', page: 0, x: 72, y: 100, fontSize: 10, text: 'Avery', fieldId: 'p0-g1' };
  const tick: Item = { id: 'c', type: 'check', page: 1, x: 50, y: 50, size: 14 };

  it('drops items on deleted pages and renumbers blank links', () => {
    const out = remapItems([sig, name, tick], planFor({ type: 'delete', pages: [1] }, 3), [letter, letter, letter], box);
    expect(out.map((it) => [it.id, it.page, it.fieldId])).toEqual([
      ['a', 1, 'p1-f3'],
      ['b', 0, 'p0-g1'],
    ]);
    expect(out[0]).toMatchObject({ x: 100, y: 600 });
  });

  it('moves items with reordered pages', () => {
    const out = remapItems([sig, name, tick], planFor({ type: 'move', from: 2, to: 0 }, 3), [letter, letter, letter], box);
    expect(out.map((it) => [it.id, it.page, it.fieldId])).toEqual([
      ['a', 0, 'p0-f3'],
      ['b', 1, 'p1-g1'],
      ['c', 2, undefined],
    ]);
  });

  it('shifts items past inserted pages', () => {
    const out = remapItems([sig, name], planFor({ type: 'insert', at: 1, count: 3 }, 3), [letter, letter, letter], box);
    expect(out.map((it) => it.page)).toEqual([5, 0]);
  });

  it('turns points clockwise', () => {
    expect(turnPoint(0, 0, 612, 792, 90)).toEqual([792, 0]);
    expect(turnPoint(612, 792, 612, 792, 90)).toEqual([0, 612]);
    expect(turnPoint(10, 20, 612, 792, 180)).toEqual([602, 772]);
    expect(turnPoint(10, 20, 612, 792, 270)).toEqual([20, 602]);
  });

  it('keeps an item on the same spot of a turned sheet, upright, without its blank link', () => {
    const [turned] = remapItems([sig], planFor({ type: 'rotate', page: 2, by: 90 }, 3), [letter, letter, letter], box);
    // Centre (160, 617) on a 612 x 792 page lands at (792 - 617, 160) on the 792 x 612 turned page.
    expect(turned).toMatchObject({ page: 2, w: 120, h: 34 });
    expect(turned.x + 60).toBeCloseTo(175);
    expect(turned.y + 17).toBeCloseTo(160);
    expect(turned.fieldId).toBeUndefined();
    const [back] = remapItems(remapItems([sig], planFor({ type: 'rotate', page: 2, by: 90 }, 3), [letter, letter, letter], box), planFor({ type: 'rotate', page: 2, by: -90 }, 3), [letter, letter, { width: 792, height: 612 }], box);
    expect(back.x).toBeCloseTo(sig.x);
    expect(back.y).toBeCloseTo(sig.y);
  });

  it('keeps turned items on the page', () => {
    const corner: Item = { id: 'd', type: 'image', page: 0, x: 0, y: 760, w: 200, h: 30, src: 'x', role: 'initials' };
    const [out] = remapItems([corner], planFor({ type: 'rotate', page: 0, by: 90 }, 1), [letter], box) as [Extract<Item, { type: 'image' }>];
    expect(out.x).toBeGreaterThanOrEqual(0);
    expect(out.x + out.w).toBeLessThanOrEqual(792);
    expect(out.y + out.h).toBeLessThanOrEqual(612);
  });
});

async function makeDoc(labels: string[], opts: { rootRotate?: number; fieldOn?: number; fieldName?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const label of labels) {
    const page = doc.addPage([612, 792]);
    page.drawText(label, { x: 72, y: 700, size: 18, font });
  }
  if (opts.fieldOn !== undefined) {
    const field = doc.getForm().createTextField(opts.fieldName ?? 'Notes');
    field.addToPage(doc.getPage(opts.fieldOn), { x: 72, y: 600, width: 200, height: 20 });
  }
  if (opts.rootRotate) doc.catalog.Pages().set(PDFName.of('Rotate'), doc.context.obj(opts.rootRotate));
  return doc.save();
}

async function readBack(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const pages: { text: string; rotate: number; widgets: string[]; width: number }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const text = (await page.getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join('').trim();
    const widgets = (await page.getAnnotations()).filter((a) => a.subtype === 'Widget').map((a) => a.fieldName as string);
    pages.push({ text, rotate: page.rotate, widgets, width: page.getViewport({ scale: 1 }).width });
  }
  await doc.loadingTask.destroy();
  return pages;
}

function pageObjects(doc: PDFDocument): number {
  return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page')).length;
}

describe('rebuilding the file', () => {
  it('reorders, turns, deletes and inserts a blank page', async () => {
    const src = await makeDoc(['ONE', 'TWO', 'THREE', 'FOUR']);
    let bytes = await applyPagePlan(src, planFor({ type: 'move', from: 3, to: 0 }, 4));
    bytes = await applyPagePlan(bytes, planFor({ type: 'rotate', page: 1, by: 90 }, 4));
    bytes = await applyPagePlan(bytes, planFor({ type: 'delete', pages: [2] }, 4));
    bytes = await applyPagePlan(bytes, planFor({ type: 'blank', at: 3, width: 300, height: 400 }, 3));
    const pages = await readBack(bytes);
    expect(pages.map((p) => p.text)).toEqual(['FOUR', 'ONE', 'THREE', '']);
    expect(pages.map((p) => p.rotate)).toEqual([0, 90, 0, 0]);
    expect(pages[1].width).toBe(792);
    expect(pages[3].width).toBe(300);
    // The deleted page is gone from the file, not just from the page list.
    expect(pageObjects(await PDFDocument.load(bytes))).toBe(4);
  });

  it('dates the file when its pages change', async () => {
    const old = await PDFDocument.load(await makeDoc(['ONE', 'TWO']));
    old.setModificationDate(new Date('2001-02-03T04:05:06Z'));
    const start = Date.now() - 1000;
    const bytes = await applyPagePlan(await old.save(), planFor({ type: 'delete', pages: [1] }, 2));
    const date = (await PDFDocument.load(bytes, { updateMetadata: false })).getModificationDate()!.getTime();
    expect(date).toBeGreaterThanOrEqual(start);
    expect(date).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('pushes inherited rotation down so new pages are not turned with it', async () => {
    const src = await makeDoc(['A', 'B'], { rootRotate: 90 });
    const bytes = await applyPagePlan(src, planFor({ type: 'blank', at: 1, width: 612, height: 792 }, 2));
    expect((await readBack(bytes)).map((p) => p.rotate)).toEqual([90, 0, 90]);
  });

  it('removes form fields that lived on a deleted page', async () => {
    const src = await makeDoc(['A', 'B', 'C'], { fieldOn: 1 });
    const kept = await applyPagePlan(src, planFor({ type: 'move', from: 1, to: 2 }, 3));
    expect((await readBack(kept)).map((p) => p.widgets)).toEqual([[], [], ['Notes']]);
    expect((await PDFDocument.load(kept)).getForm().getFields().map((f) => f.getName())).toEqual(['Notes']);
    const cut = await applyPagePlan(src, planFor({ type: 'delete', pages: [1] }, 3));
    expect((await PDFDocument.load(cut)).getForm().getFields()).toHaveLength(0);
    expect((await readBack(cut)).map((p) => p.text)).toEqual(['A', 'C']);
  });

  it('merges another PDF with its form fields, renaming clashes', async () => {
    const src = await makeDoc(['A', 'B'], { fieldOn: 0 });
    const other = await makeDoc(['X', 'Y'], { fieldOn: 1 });
    const bytes = await applyPagePlan(src, planFor({ type: 'insert', at: 1, count: 2 }, 2), other);
    const pages = await readBack(bytes);
    expect(pages.map((p) => p.text)).toEqual(['A', 'X', 'Y', 'B']);
    expect(pages.map((p) => p.widgets)).toEqual([['Notes'], [], ['Notes_2'], []]);
    const merged = await PDFDocument.load(bytes);
    expect(merged.getForm().getFields().map((f) => f.getName()).sort()).toEqual(['Notes', 'Notes_2']);
    expect(pageObjects(merged)).toBe(4);
    // A filled export of the merged file still works end to end.
    merged.getForm().getTextField('Notes_2').setText('hello');
    merged.getForm().flatten();
    expect((await merged.save()).length).toBeGreaterThan(0);
  });

  it('keeps an existing page rotation when turning further', async () => {
    const doc = await PDFDocument.load(await makeDoc(['A']));
    doc.getPage(0).setRotation(degrees(270));
    const bytes = await applyPagePlan(await doc.save(), planFor({ type: 'rotate', page: 0, by: 180 }, 1));
    expect((await readBack(bytes))[0].rotate).toBe(90);
  });

  it('gives the same bytes for the same file and plan when the dates are kept', async () => {
    // A scan turned upright on import must come out the same each time, or bringing it in again makes a second copy.
    const src = await makeDoc(['A', 'B']);
    const plan = planFor({ type: 'rotate', page: 1, by: 90 }, 2);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      const a = await applyPagePlan(src, plan, undefined, { keepDates: true });
      const byHand = await applyPagePlan(src, plan);
      vi.setSystemTime(new Date('2026-06-01T12:34:56Z'));
      const b = await applyPagePlan(src, plan, undefined, { keepDates: true });
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
      // A page edit made by hand still records when it was made.
      expect(Buffer.from(byHand).equals(Buffer.from(await applyPagePlan(src, plan)))).toBe(false);
      expect((await readBack(b))[1].rotate).toBe(90);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a plan that does not fit the file', async () => {
    const src = await makeDoc(['A']);
    await expect(applyPagePlan(src, [{ from: 'doc', index: 3, turn: 0 }])).rejects.toThrow();
    await expect(applyPagePlan(src, [])).rejects.toThrow('at least one page');
  });
});

describe('room for initials', () => {
  it('marks ink from a render and rectangles', () => {
    const occ = new Occupancy(100, 100, 2);
    expect(occ.isClear({ x: 10, y: 10, w: 20, h: 20 })).toBe(true);
    occ.markRect({ x: 20, y: 20, w: 5, h: 5 });
    expect(occ.isClear({ x: 10, y: 10, w: 20, h: 20 })).toBe(false);
    expect(occ.isClear({ x: 40, y: 40, w: 20, h: 20 })).toBe(true);
    // A 50 x 50 render (scale 0.5) with one dark pixel at (30, 30) marks page point (60, 60).
    const data = new Uint8ClampedArray(50 * 50 * 4).fill(255);
    data.set([20, 20, 20, 255], (30 * 50 + 30) * 4);
    occ.markInk({ data, width: 50, height: 50 }, 0.5);
    expect(occ.isClear({ x: 40, y: 40, w: 15, h: 15 })).toBe(true);
    expect(occ.isClear({ x: 55, y: 55, w: 10, h: 10 })).toBe(false);
    expect(occ.isClear({ x: 90, y: 90, w: 20, h: 20 })).toBe(false);
  });

  it('prefers the bottom-right margin and steps around a footer', () => {
    const { w, h } = initialsSize(2);
    const first = candidates(612, 792, w, h)[0];
    expect(first.x + w).toBeCloseTo(612 - 36);
    expect(first.y + h).toBeCloseTo(792 - 26);
    const page = new Occupancy(612, 792);
    page.markRect({ x: 72, y: 72, w: 468, h: 640 }); // body text
    page.markRect({ x: 540, y: 750, w: 20, h: 14 }); // a page number low in the corner
    const [spot] = chooseSpots([page], w, h);
    expect(spot.covered).toBe(false);
    const placed = { x: spot.x, y: spot.y, w, h };
    expect(page.isClear(placed)).toBe(true);
    expect(placed.y).toBeGreaterThan(712);
    expect(placed.x).toBeGreaterThan(300);
  });

  it('leaves a clear gap between the initials and a page number or logo beside them', () => {
    const { w, h } = initialsSize(2);
    const gap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
      Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
    // Reseller page 16: the page number sits low, inside the right margin.
    const numbered = new Occupancy(612, 792);
    numbered.markRect({ x: 72, y: 72, w: 468, h: 640 });
    const number = { x: 531, y: 738, w: 11, h: 9 };
    numbered.markRect(number);
    // Rental page 1: a logo in the bottom-right corner.
    const branded = new Occupancy(612, 792);
    branded.markRect({ x: 36, y: 40, w: 540, h: 690 });
    const logo = { x: 528, y: 744, w: 48, h: 30 };
    branded.markRect(logo);
    const [a, b] = chooseSpots([numbered, branded], w, h);
    expect(a.covered || b.covered).toBe(false);
    expect(gap({ x: a.x, y: a.y, w, h }, number)).toBeGreaterThanOrEqual(12);
    expect(gap({ x: b.x, y: b.y, w, h }, logo)).toBeGreaterThanOrEqual(12);
  });

  it('lines pages up on one spot and moves only the page that needs it', () => {
    const { w, h } = initialsSize(1.5);
    const pages = [0, 1, 2].map(() => new Occupancy(612, 792));
    pages[1].markRect({ x: 380, y: 700, w: 232, h: 92 }); // a stamp over the corner of page 2
    const spots = chooseSpots(pages, w, h);
    expect(spots[0]).toEqual(spots[2]);
    expect(spots[1]).not.toEqual(spots[0]);
    expect(spots.every((s) => !s.covered)).toBe(true);
    expect(pages[1].isClear({ x: spots[1].x, y: spots[1].y, w, h })).toBe(true);
  });

  it('falls back to the corner when the page is full', () => {
    const full = new Occupancy(612, 792);
    full.markRect({ x: 0, y: 0, w: 612, h: 792 });
    const [spot] = chooseSpots([full], 40, 22);
    expect(spot.covered).toBe(true);
    expect(spot.x + 40).toBeCloseTo(612 - 36);
  });

  it('narrows very wide initials', () => {
    expect(initialsSize(2)).toEqual({ w: 44, h: 22 });
    expect(initialsSize(8)).toEqual({ w: 76, h: 9.5 });
  });

  it('targets pages without initials, using their own initials blanks', () => {
    const field = (id: string, page: number, kind: Field['kind']): Field => ({ id, page, kind, rect: { x: 0, y: 0, w: 30, h: 12 }, baseline: 12, fontSize: 10, label: '', confidence: 'auto', source: 'underscore' });
    const fields = [field('p1-f0', 1, 'initials'), field('p1-f1', 1, 'initials'), field('p2-f0', 2, 'initials'), field('p3-f0', 3, 'signature')];
    const items: Item[] = [{ id: 'x', type: 'image', page: 0, x: 0, y: 0, w: 10, h: 10, src: '', role: 'initials' }];
    const targets = initialsTargets(4, fields, items, (f) => f.id === 'p2-f0');
    expect(targets.map((t) => [t.page, t.fields.map((f) => f.id)])).toEqual([
      [1, ['p1-f0', 'p1-f1']],
      [2, []],
      [3, []],
    ]);
  });
});
