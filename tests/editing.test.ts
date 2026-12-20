/**
 * Editing behaviour that must not regress: an edit is settled once however it ends and an
 * empty box never survives it (or comes back on undo), a scroll is not a tap, things stay on
 * the page, hand adjustments survive reopening, and text in scripts the PDF font lacks
 * prints as drawn text instead of '?' (placed text and the PDF's own form fields).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf, fontCovers } from '../src/engine/exportPdf';
import type { FormWidget, Item, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { editorReducer, initialEditor, withFilled, type Content, type EditorState } from '../src/state/editor';
import { clampToPage } from '../src/ui/fill';
import { isTap, moveItem, placedByHand, shiftInside, TAP_MS, TAP_SLOP } from '../src/ui/markup';
import { relayout } from '../src/ui/relayout';

const PAGE = { width: 612, height: 792 };
const text = (over: Partial<TextItem> = {}): TextItem => ({ id: 't', type: 'text', page: 0, x: 100, y: 100, fontSize: 11, text: '', ...over });

function run(state: EditorState, ...actions: Parameters<typeof editorReducer>[1][]): EditorState {
  return actions.reduce(editorReducer, state);
}

describe('finishing an edit', () => {
  const earlier = run(initialEditor, { type: 'edit', update: (c) => ({ ...c, items: [text({ id: 'a', text: 'Kept' })] }) });
  const opened = run(earlier, {
    type: 'edit',
    select: 't',
    editing: 't',
    coalesce: 'text:t',
    update: (c) => ({ ...c, items: [...c.items, text()] }),
  });

  it('makes a new box and the typing in it one undo step', () => {
    const typed = run(opened, { type: 'edit', coalesce: 'text:t', update: (c) => ({ ...c, items: c.items.map((it) => (it.id === 't' ? { ...it, text: 'Hello' } : it)) }) });
    const undone = run(typed, { type: 'finish', id: 't' }, { type: 'undo' });
    expect(undone.present.items.map((it) => it.id)).toEqual(['a']);
  });

  it('takes back a new box left empty instead of leaving an undo step that brings it back', () => {
    const dropped = run(opened, { type: 'finish', id: 't' }, { type: 'discard', id: 't' });
    expect(dropped.present).toBe(earlier.present);
    expect(dropped.past).toEqual(earlier.past);
    expect(dropped.selectedId).toBeNull();
    // Undo now goes to the step before, never to an empty box.
    const undone = run(dropped, { type: 'undo' });
    expect(undone.present.items).toEqual([]);
  });

  it('removes an existing item emptied by hand as an undoable step', () => {
    const emptied = run(earlier, { type: 'edit', update: (c) => ({ ...c, items: [{ ...(c.items[0] as TextItem), text: '' }] }) });
    const dropped = run(emptied, { type: 'discard', id: 'a' });
    expect(dropped.present.items).toEqual([]);
    expect(run(dropped, { type: 'undo' }).present.items).toHaveLength(1);
  });

  it('leaves the item the person clicked next selected', () => {
    const elsewhere = run(opened, { type: 'select', id: 'a' }, { type: 'discard', id: 't' });
    expect(elsewhere.selectedId).toBe('a');
  });

  it('ends editing only for the item named, and keeps it selected', () => {
    expect(run(opened, { type: 'finish', id: 'other' }).editingId).toBe('t');
    const done = run(opened, { type: 'finish', id: 't' });
    expect(done.editingId).toBeNull();
    expect(done.selectedId).toBe('t');
  });

  it('puts the tool down when what was placed is selected', () => {
    const placing = run(initialEditor, { type: 'tool', tool: 'date' });
    const placed = run(placing, { type: 'edit', select: 'd', update: (c) => ({ ...c, items: [text({ id: 'd', text: 'Today' })] }) });
    expect(placed.tool).toBeNull();
  });
});

describe('an edit keeps what it does not change', () => {
  it('adds what Auto-fill writes and keeps the blanks left empty on purpose and the places carried for blanks not found', () => {
    const before: Content = {
      items: [text({ id: 'a', text: 'Kept' })],
      formValues: { City: 'Austin' },
      skipped: ['p0-r1'],
      parked: { 'p0-x0': { page: 0, x: 70, y: 90, w: 230, h: 12 } },
    };
    const added = text({ id: 'n', text: 'Avery Stone', fieldId: 'p0-r0' });
    const after = run({ ...initialEditor, present: before }, { type: 'edit', select: null, update: (c) => withFilled(c, [...c.items, added], { State: 'TX' }) }).present;
    expect(after).toEqual({ ...before, items: [...before.items, added], formValues: { City: 'Austin', State: 'TX' } });
  });

  // These tests have no DOM, so this reads the edits as they are written: one that builds the content anew
  // has to start from the content it was given, or the blanks left empty and the carried places are lost.
  it('starts every content an edit builds from the content it was given', () => {
    const dir = new URL('../src/ui/', import.meta.url);
    const anew = readdirSync(dir)
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) => [...readFileSync(new URL(file, dir), 'utf8').matchAll(/update: \((\w+)\) => \(\{(?!\s*\.\.\.\1\b)[^\n]{0,60}/g)].map((m) => `${file}: ${m[0]}`));
    expect(anew).toEqual([]);
  });
});

describe('telling a tap from a scroll', () => {
  const down = { x: 100, y: 100, t: 0 };
  it('accepts a press that stays put', () => {
    expect(isTap(down, { x: 103, y: 104, t: 120 }, true)).toBe(true);
  });
  it('rejects a press that travels, as a swipe does', () => {
    expect(isTap(down, { x: 100, y: 100 + TAP_SLOP + 1, t: 80 }, true)).toBe(false);
  });
  it('rejects a long press on a touch screen but not a slow mouse click', () => {
    expect(isTap(down, { x: 100, y: 100, t: TAP_MS + 50 }, true)).toBe(false);
    expect(isTap(down, { x: 100, y: 100, t: TAP_MS + 50 }, false)).toBe(true);
  });
});

describe('keeping things on the page', () => {
  it('clamps a date centred on a click at the left edge', () => {
    const date = text({ x: -45, y: 300, text: 'December 18, 2026' });
    expect(clampToPage(date, 95, 13, PAGE.width, PAGE.height).x).toBe(0);
  });
  it('stops a nudge or drag at the edge', () => {
    const at = text({ x: 2 });
    expect(moveItem(at, -10, 0, { x: 2, y: 100, w: 40, h: 13 }, PAGE).x).toBe(0);
    expect(moveItem(at, 10_000, 0, { x: 2, y: 100, w: 40, h: 13 }, PAGE).x).toBe(PAGE.width - 40);
  });
  it('pulls typed text that runs off the right edge back onto the page', () => {
    expect(shiftInside({ x: 580, y: 10, w: 60, h: 13 }, PAGE)).toEqual([-28, 0]);
    expect(shiftInside({ x: 10, y: 10, w: 60, h: 13 }, PAGE)).toEqual([0, 0]);
  });
});

describe('reopening keeps hand adjustments', () => {
  it('marks text and ink moved or sized by hand', () => {
    expect(placedByHand(text()).placed).toBe('user');
    const box: Item = { id: 'b', type: 'box', page: 0, x: 0, y: 0, w: 10, h: 10, style: 'whiteout' };
    expect(placedByHand(box)).toBe(box);
  });
  it('drops empty text boxes left by an edit that never finished', () => {
    const items: Item[] = [text({ id: 'e', text: '  ', fieldId: 'f1' }), { id: 'b', type: 'box', page: 0, x: 0, y: 0, w: 10, h: 10, style: 'whiteout' }];
    expect(relayout({ items, formValues: {} }, []).items.map((it) => it.id)).toEqual(['b']);
  });
});

/** A 1×1 PNG standing in for text drawn by the browser's canvas. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
const rasterized: string[] = [];
const rasterizeText = async (item: TextItem) => {
  rasterized.push(item.text);
  return { png: PNG, width: item.text.length * item.fontSize * 0.6, height: item.fontSize * 1.2 };
};

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, bytes);
  const ops = await (await doc.getPage(1)).getOperatorList();
  const images = ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length;
  return { ex, images, strings: ex.texts[0].items.map((it) => it.str).join(' ') };
}

describe('text the PDF font cannot encode', () => {
  it('knows which characters Helvetica has', async () => {
    const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const set = new Set(font.getCharacterSet());
    expect(fontCovers(set, 'Zoë Ångström – “ok” €5')).toBe(true);
    expect(fontCovers(set, '李雷')).toBe(false);
    expect(fontCovers(set, 'Łódź')).toBe(false);
    expect(fontCovers(set, 'Иван')).toBe(false);
  });

  it('draws placed text in other scripts as an image and keeps Latin as real text', async () => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const blank = await PDFDocument.create();
    blank.addPage([612, 792]);
    const source = await blank.save();
    const { ex } = await read(source);
    rasterized.length = 0;
    const items: Item[] = [text({ id: 'c', text: '李雷 Unit 4B', y: 200 }), text({ id: 'l', text: 'Zoë Ångström', y: 300 })];
    const out = await exportPdf({ bytes: source, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9, rasterizeText });
    const back = await read(out);
    expect(rasterized).toEqual(['李雷 Unit 4B']);
    expect(back.images).toBe(1);
    expect(back.strings).toContain('Zoë Ångström');
    expect(back.strings).not.toContain('?');
  });

  it('draws a form value in another script over its box instead of printing ?', async () => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const made = await PDFDocument.create();
    const page = made.addPage([612, 792]);
    const form = made.getForm();
    form.createTextField('notes').addToPage(page, { x: 100, y: 600, width: 200, height: 20 });
    form.createTextField('name').addToPage(page, { x: 100, y: 500, width: 200, height: 20 });
    const source = await made.save();
    const { ex } = await read(source);
    const widget = (name: string, y: number): FormWidget => ({ id: name, page: 0, rect: { x: 100, y, w: 200, h: 20 }, name, type: 'text', kind: 'text' as FormWidget['kind'], label: name, value: '' });
    rasterized.length = 0;
    const out = await exportPdf({
      bytes: source,
      pages: ex.pages,
      items: [],
      formValues: { notes: '张伟 notes', name: 'Zoë' },
      widgets: [widget('notes', 792 - 620), widget('name', 792 - 520)],
      baselineRatio: 0.9,
      rasterizeText,
    });
    const back = await read(out);
    expect(rasterized).toEqual(['张伟 notes']);
    expect(back.images).toBe(1);
    expect(back.strings).toContain('Zoë');
    expect(back.strings).not.toContain('?');
  });
});
