/**
 * Content placed on pages the view turns upright (src/engine/pages.ts alignContent, src/ui/relayout.ts): content
 * records the turns it was placed under, and content saved before turns were recorded, placed on a sideways page as
 * the file showed it, moves onto the page as shown now without leaving its spot on the sheet.
 */
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportPdf } from '../src/engine/exportPdf';
import { alignContent, itemBox, turnsOf, withTurns } from '../src/engine/pages';
import type { Item, Matrix, PageInfo } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { buildSampleContract } from '../src/sample/sampleContract';
import type { Content } from '../src/state/editor';
import { relayout } from '../src/ui/relayout';
import { textWidth } from '../src/ui/textMetrics';

// Placement measures text with the browser canvas; here it measures with the export font's own metrics.
vi.mock('../src/ui/textMetrics', async () => {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  return { DOC_FONT: 'Helvetica', DOC_LINE_HEIGHT: 1.2, MIN_FIT_SIZE: 8, baselineRatio: () => 0.9, textWidth, fitFontSize: (_t: string, _w: number, p: number) => p, overflows: () => false };
});

const box = (it: Item) => itemBox(it, (text, size) => text.length * size * 0.5);
const letter = { width: 612, height: 792 };
const sideways = { width: 792, height: 612 };
const name: Item = { id: 'n', type: 'text', page: 0, x: 600, y: 50, fontSize: 11, text: 'Avery Stone', fieldId: 'p0-f2' };
const mark: Item = { id: 'm', type: 'box', page: 0, x: 100, y: 40, w: 200, h: 20, style: 'highlight' };
const other: Item = { id: 'o', type: 'text', page: 1, x: 72, y: 72, fontSize: 11, text: 'Austin', fieldId: 'p1-f0' };

describe('turns recorded with content', () => {
  it('records nothing while every page is shown as its file says', () => {
    expect(turnsOf([{}, {}])).toBeUndefined();
    expect(turnsOf([{ turn: 270 }, {}])).toEqual([270, 0]);
    const content: Content = { items: [], formValues: {} };
    expect(withTurns(content, [{}, {}])).toBe(content);
    expect(withTurns(content, [{ turn: 90 }])).toEqual({ items: [], formValues: {}, turns: [90] });
    expect(withTurns({ ...content, turns: [90] }, [{}])).toEqual(content);
  });

  it('moves content saved before turns were recorded onto a page now shown turned, keeping its spot on the sheet', () => {
    // Placed on a page the file shows sideways (792 x 612); the view now turns it a quarter clockwise (612 x 792).
    const saved: Content = { items: [name, mark, other], formValues: { City: 'Austin' }, skipped: ['p0-f1', 'p1-f3'] };
    const out = alignContent(saved, [{ ...letter, turn: 90 }, letter], box);
    const [n, m, o] = out.items as [Extract<Item, { type: 'text' }>, Extract<Item, { type: 'box' }>, Item];
    // The name's centre (630.25, 56.6) lands at (612 - 56.6, 630.25), upright, without its link to a blank found sideways.
    expect(n.x + box(n).w / 2).toBeCloseTo(612 - 56.6, 6);
    expect(n.y + box(n).h / 2).toBeCloseTo(630.25, 6);
    expect(n.fieldId).toBeUndefined();
    // A highlight turns with the print it covers.
    expect(m).toMatchObject({ x: 612 - 60, y: 100, w: 20, h: 200 });
    // Another page, and the skips on it, stay as they are.
    expect(o).toBe(other);
    expect(out.skipped).toEqual(['p1-f3']);
    expect(out.formValues).toBe(saved.formValues);
    expect(out.turns).toEqual([90, 0]);
    // Once recorded, the same content is already where it belongs.
    expect(alignContent(out, [{ ...letter, turn: 90 }, letter], box)).toBe(out);
  });

  it('moves content back when a page it was placed on turned is shown as its file says', () => {
    const placed = alignContent<Content>({ items: [name], formValues: {} }, [{ ...letter, turn: 90 }], box);
    const back = alignContent(placed, [sideways], box);
    expect(back.turns).toBeUndefined();
    expect(back.items[0].x).toBeCloseTo(name.x, 6);
    expect(back.items[0].y).toBeCloseTo(name.y, 6);
  });
});

/** The inverse of an affine view transform, so a point on the page as shown maps back to PDF user space. */
function toUser(m: Matrix, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det];
}

describe('a document saved before sideways pages were turned', () => {
  it('keeps text placed on the sideways page on the same spot of the print, at its size, when reopened and downloaded', async () => {
    const source = await buildSampleContract({ rotate: 90 });
    const task = pdfjs.getDocument({ data: source.slice() });
    const doc = await task.promise;
    try {
      const { pages } = await extractDocument(pdfjs as never, doc as never, source);
      expect(pages[0].turn).toBe(270);
      // How the page was shown before: as the file says, sideways.
      const before = (await doc.getPage(1)).getViewport({ scale: 1 });
      expect([before.width, before.height]).toEqual([792, 612]);
      const typed: Item = { id: 't', type: 'text', page: 0, x: 650, y: 55, fontSize: 11, text: 'Avery Stone' };
      const stored: Content = { items: [typed], formValues: {} };

      const reopened = relayout(stored, [], pages);
      expect(reopened.turns).toEqual([270, 270]);
      const [moved] = reopened.items as [Extract<Item, { type: 'text' }>];
      const width = (it: Extract<Item, { type: 'text' }>) => itemBox(it, textWidth).w;
      const centre = (it: Extract<Item, { type: 'text' }>, m: Matrix) => toUser(m, it.x + width(it) / 2, it.y + it.fontSize * 0.6);
      const [bx, by] = centre(typed, before.transform as Matrix);
      const [nx, ny] = centre(moved, pages[0].viewTransform);
      expect(nx).toBeCloseTo(bx, 0);
      expect(ny).toBeCloseTo(by, 0);
      expect(moved.fontSize).toBe(11);

      // Downloaded: written at its size where it now sits, upright on the page as shown.
      const out = await exportPdf({ bytes: source, pages, items: reopened.items, formValues: {}, baselineRatio: 0.9 });
      const check = pdfjs.getDocument({ data: out.slice() });
      try {
        const runs = (await (await (await check.promise).getPage(1)).getTextContent()).items as { str: string; transform: number[] }[];
        const run = runs.find((r) => r.str === 'Avery Stone')!;
        expect(Math.hypot(run.transform[0], run.transform[1])).toBeCloseTo(11, 1);
        const [ex, ey] = toUser(pages[0].viewTransform, moved.x, moved.y + 0.9 * moved.fontSize);
        expect(run.transform[4]).toBeCloseTo(ex, 0);
        expect(run.transform[5]).toBeCloseTo(ey, 0);
      } finally {
        await check.destroy();
      }
    } finally {
      await task.destroy();
    }
  });

  it('leaves content as it is on a document whose pages are all shown as the file says', async () => {
    const pages: PageInfo[] = [{ index: 0, ...letter, viewTransform: [1, 0, 0, -1, 0, 792] }];
    const stored: Content = { items: [{ ...name, fieldId: undefined }], formValues: {} };
    expect(relayout(stored, [], pages)).toBe(stored);
  });
});
