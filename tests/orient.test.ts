/**
 * Pages whose text runs sideways or upside down: which way to turn them (src/pdf/orient.ts), that a turned page
 * reads and exports like the same page upright with the file left as it was, and that a page the person turned
 * stays as they left it.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { detectFields } from '../src/engine/detect';
import { exportPdf } from '../src/engine/exportPdf';
import { applyPagePlan } from '../src/engine/pageEdit';
import { filePlan, formatTurned, parseTurned, planFor, TURNED_KEY } from '../src/engine/pages';
import type { Item, Matrix } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { chooseTurn, turnCounts, type TurnCounts } from '../src/pdf/orient';
import { buildSampleContract } from '../src/sample/sampleContract';

async function read(bytes: Uint8Array) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    return await extractDocument(pdfjs as never, doc as never, bytes);
  } finally {
    await task.destroy();
  }
}

/** A page's text runs as the file holds them, in PDF user space. */
async function fileRuns(bytes: Uint8Array, page: number) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    const content = await (await doc.getPage(page + 1)).getTextContent();
    return content.items.filter((it) => 'str' in it) as { str: string; transform: number[] }[];
  } finally {
    await task.destroy();
  }
}

async function turnedMark(bytes: Uint8Array): Promise<string | undefined> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const value = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict).lookup(PDFName.of(TURNED_KEY));
  return value instanceof PDFString ? value.decodeText() : undefined;
}

const counts = (c: Partial<TurnCounts>): TurnCounts => ({ 0: 0, 90: 0, 180: 0, 270: 0, ...c });

/** A run of `n` characters whose baseline points `deg` degrees clockwise from rightward on screen. */
function run(n: number, deg: number, size = 10, str = 'x'.repeat(n)) {
  const r = (deg * Math.PI) / 180;
  return { str, transform: [size * Math.cos(r), size * Math.sin(r), -size * Math.sin(r), size * Math.cos(r), 100, 100] };
}
const screen: Matrix = [1, 0, 0, 1, 0, 0];

describe('turnCounts', () => {
  it('counts characters by the turn that makes them upright', () => {
    expect(turnCounts([run(50, 0)], screen)).toEqual(counts({ 0: 50 }));
    // Running down the page: a quarter turn counter-clockwise (270 clockwise) reads it.
    expect(turnCounts([run(50, 90)], screen)).toEqual(counts({ 270: 50 }));
    expect(turnCounts([run(50, 180)], screen)).toEqual(counts({ 180: 50 }));
    expect(turnCounts([run(50, 270)], screen)).toEqual(counts({ 90: 50 }));
  });

  it('ignores slanted, tiny and blank text, and spaces', () => {
    expect(turnCounts([run(50, 45), run(50, 0, 2), { str: '   ', transform: [10, 0, 0, 10, 0, 0] }], screen)).toEqual(counts({}));
    expect(turnCounts([run(0, 0, 10, 'a b\tc')], screen)).toEqual(counts({ 0: 3 }));
    expect(turnCounts([run(20, 10)], screen)).toEqual(counts({ 0: 20 }));
  });

  it('reads user space through the page view (PDF y grows upward)', () => {
    const view: Matrix = [1, 0, 0, -1, 0, 792];
    expect(turnCounts([{ str: 'Upright', transform: [11, 0, 0, 11, 72, 700] }], view)).toEqual(counts({ 0: 7 }));
    expect(turnCounts([{ str: 'Climbing', transform: [0, 11, -11, 0, 72, 100] }], view)).toEqual(counts({ 90: 8 }));
  });
});

describe('chooseTurn', () => {
  it.each([
    ['upright text', counts({ 0: 500 }), 0],
    ['text running down the page', counts({ 0: 10, 270: 90 }), 270],
    ['text running up the page', counts({ 90: 400 }), 90],
    ['upside-down text', counts({ 180: 120 }), 180],
    ['a sideways column beside a full upright form', counts({ 0: 2573, 270: 401 }), 0],
    ['too little text to tell', counts({ 270: 39 }), 0],
    ['exactly 60% sideways', counts({ 0: 40, 90: 60 }), 0],
    ['just over 60% sideways', counts({ 0: 39, 90: 61 }), 90],
    ['no one direction ahead of upright', counts({ 0: 30, 90: 25, 180: 25, 270: 20 }), 0],
  ] as const)('%s', (_, c, turn) => {
    expect(chooseTurn(c)).toBe(turn);
  });
});

describe('turned pages', () => {
  it.each([90, 180, 270] as const)('reads a page set to /Rotate %i° upright, with its blanks where they are upright', async (rotate) => {
    const upright = await read(await buildSampleContract());
    const turned = await read(await buildSampleContract({ rotate }));
    expect(turned.pages.map((p) => p.turn)).toEqual([(360 - rotate) % 360, (360 - rotate) % 360]);
    expect(turned.pages.map((p) => [p.width, p.height])).toEqual([[612, 792], [612, 792]]);
    const rects = (ex: typeof upright) => detectFields(ex.texts).fields.map((f) => [f.page, f.kind, ...[f.rect.x, f.rect.y, f.rect.w, f.rect.h].map(Math.round)]);
    expect(rects(turned)).toEqual(rects(upright));
    expect(rects(turned).length).toBeGreaterThan(5);
  });

  it('leaves an upright page as it is', async () => {
    expect((await read(await buildSampleContract())).pages.every((p) => p.turn === undefined)).toBe(true);
  });

  it('writes an answer on a turned page where it goes on the page upright, and keeps the file’s rotation', async () => {
    const items: Item[] = [{ id: 't', type: 'text', page: 1, x: 120, y: 300 - 11 * 0.9, fontSize: 11, text: 'Managing Member' }];
    const written = async (rotate: 0 | 90 | 180 | 270) => {
      const source = await buildSampleContract({ rotate });
      const out = await exportPdf({ bytes: source, pages: (await read(source)).pages, items, formValues: {}, baselineRatio: 0.9 });
      expect((await PDFDocument.load(out)).getPage(1).getRotation().angle).toBe(rotate);
      return (await fileRuns(out, 1)).find((it) => it.str === 'Managing Member')!.transform;
    };
    const upright = await written(0);
    expect(upright.map((v) => Math.round(v))).toEqual([11, 0, 0, 11, 120, 492]);
    for (const rotate of [90, 180, 270] as const) {
      (await written(rotate)).forEach((v, i) => expect(v).toBeCloseTo(upright[i], 1));
    }
  });
});

describe('pages turned by hand', () => {
  it('lists and reads the pages marked as turned by hand', () => {
    expect(formatTurned([2, 0, 2])).toBe('1 3');
    expect([...parseTurned('1 3')]).toEqual([0, 2]);
    expect([...parseTurned('1, 0 x -2 4.5 1000000 2')]).toEqual([0, 1]);
    expect(parseTurned(undefined).size).toBe(0);
    expect(parseTurned(7).size).toBe(0);
  });

  it('writes a turn on a page the view turned from how the person saw it', () => {
    const pages = [{ turn: 270 as const }, {}];
    expect(filePlan(planFor({ type: 'rotate', page: 0, by: 90 }, 2), pages)).toEqual([
      { from: 'doc', index: 0, turn: 0, byHand: true },
      { from: 'doc', index: 1, turn: 0 },
    ]);
    expect(filePlan(planFor({ type: 'rotate', page: 1, by: 180 }, 2), pages)[1]).toEqual({ from: 'doc', index: 1, turn: 180, byHand: true });
    // Moving or deleting pages turns none of them and marks none.
    expect(filePlan(planFor({ type: 'move', from: 0, to: 1 }, 2), pages)).toEqual(planFor({ type: 'move', from: 0, to: 1 }, 2));
  });

  it('keeps a page the person turned sideways as they turned it, wherever it moves', async () => {
    const source = await buildSampleContract();
    const first = filePlan(planFor({ type: 'rotate', page: 0, by: 90 }, 2), (await read(source)).pages);
    const turned = await applyPagePlan(source, first);
    expect(await turnedMark(turned)).toBe('1');
    const once = await read(turned);
    expect(once.pages.map((p) => [p.turn, p.width, p.height])).toEqual([[undefined, 792, 612], [undefined, 612, 792]]);

    const moved = await applyPagePlan(turned, filePlan(planFor({ type: 'move', from: 0, to: 1 }, 2), once.pages));
    expect(await turnedMark(moved)).toBe('2');
    expect((await read(moved)).pages.map((p) => [p.turn, p.width])).toEqual([[undefined, 612], [undefined, 792]]);

    const deleted = await applyPagePlan(moved, planFor({ type: 'delete', pages: [1] }, 2));
    expect(await turnedMark(deleted)).toBeUndefined();
  });

  it('keeps a turned page the person turned back as the file now says', async () => {
    const source = await buildSampleContract({ rotate: 90 });
    const before = await read(source);
    const out = await applyPagePlan(source, filePlan(planFor({ type: 'rotate', page: 0, by: 90 }, 2), before.pages));
    expect(await turnedMark(out)).toBe('1');
    const after = await read(out);
    // Page 1 now shows as the file says (/Rotate 90: a quarter turn from upright); page 2 still reads upright.
    expect(after.pages.map((p) => [p.turn, p.width, p.height])).toEqual([[undefined, 792, 612], [270, 612, 792]]);
  });
});
