/**
 * The parts table cells are read from: closed cells found from a page's rules, words joined back into
 * captions, text set on its side, the parts of a page set aside (painted dark, or the office's), which earlier
 * finds give way to cells, and the drawing read from a real PDF (filled areas and sideways headings).
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { askedFor } from '../src/engine/boxCaptions';
import { gridRows, splitMerged } from '../src/engine/cellFit';
import { phrase, runs, type Word } from '../src/engine/cellWords';
import { findCells, mergeH, mergeV, within } from '../src/engine/cells';
import type { Candidate } from '../src/engine/detect';
import { inArea, OFFICE, officeAreas, shaded } from '../src/engine/setAside';
import { sidewaysRun } from '../src/engine/sideways';
import { pageWords, tableCells, type CellBlank } from '../src/engine/tableCells';
import { buildSegments } from '../src/engine/textModel';
import { word } from './fixtures/pageText';
import type { Rect } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';

/** A word at x on a baseline, about as wide as its letters. */
const w = (text: string, x: number, baseline: number, size = 8): Word => ({
  text,
  x0: x,
  x1: x + text.length * size * 0.5,
  y0: baseline - size * 0.8,
  y1: baseline + size * 0.2,
  baseline,
  fontSize: size,
  answer: false,
});

describe('closed cells', () => {
  it('finds each cell of a ruled table, however the rules were drawn', () => {
    // A two-by-two table drawn as long rules crossing, with one rule in two pieces.
    const hs = mergeH([
      { x1: 0, x2: 50, y: 0 },
      { x1: 50, x2: 100, y: 0 },
      { x1: 0, x2: 100, y: 20 },
      { x1: 0, x2: 100, y: 40 },
    ]);
    const vs = mergeV([
      { x: 0, y1: 0, y2: 40 },
      { x: 60, y1: 0, y2: 40 },
      { x: 100, y1: 0, y2: 40 },
    ]);
    expect(hs).toHaveLength(3);
    expect(findCells(hs, vs)).toEqual([
      { x: 0, y: 0, w: 60, h: 20 },
      { x: 60, y: 0, w: 40, h: 20 },
      { x: 0, y: 20, w: 60, h: 20 },
      { x: 60, y: 20, w: 40, h: 20 },
    ]);
  });

  it('does not split a cell at a rule that stops part way across it', () => {
    const hs = [
      { x1: 0, x2: 100, y: 0 },
      { x1: 10, x2: 50, y: 10 },
      { x1: 0, x2: 100, y: 30 },
    ];
    const vs = [
      { x: 0, y1: 0, y2: 30 },
      { x: 100, y1: 0, y2: 30 },
    ];
    expect(findCells(hs, vs)).toEqual([{ x: 0, y: 0, w: 100, h: 30 }]);
  });

  it('sees a box drawn just inside its cell as inside it', () => {
    const cell = { x: 0, y: 0, w: 100, h: 20 };
    expect(within({ x: 0.5, y: 0.5, w: 99, h: 19 }, cell)).toBe(true);
    expect(within({ x: 2, y: 2, w: 40, h: 16 }, cell)).toBe(true);
    expect(within(cell, cell)).toBe(false);
    expect(within({ x: 50, y: 0, w: 60, h: 20 }, cell)).toBe(false);
  });
});

describe('words joined into captions', () => {
  it('reads lines top to bottom and parts a line at a wide gap', () => {
    const ws = [w('birth', 30, 20), w('Date', 0, 10), w('of', 20, 10), w('Zip', 120, 10)];
    expect(phrase(ws)).toBe('Date of Zip birth');
    expect(runs(ws).map((r) => r.map((x) => x.text).join(' '))).toEqual(['Date of', 'Zip', 'birth']);
  });

  it('drops leader dots and a closing colon', () => {
    expect(phrase([w('Name', 0, 10), w('.......:', 30, 10)])).toBe('Name');
  });

  it('reads what a paragraph ending in a colon asks for from its last sentence', () => {
    const line = (text: string, baseline: number) => {
      let x = 0;
      return text.split(' ').map((t) => {
        const word = w(t, x, baseline);
        x = word.x1 + 3;
        return word;
      });
    };
    const asks = [...line('No warranties are made. Applicant requests Landlord consider', 10), ...line('the following repairs or treatments should we sign a lease:', 20)];
    expect(askedFor(asks)?.map((x) => x.text)).toEqual(['repairs', 'or', 'treatments']);
    expect(askedFor(line('Soc. Sec. No. Describe other income wanted:', 10))?.map((x) => x.text).join(' ')).toBe('Soc. Sec. No. Describe other income wanted:');
    // A paragraph that does not end in a colon asks for nothing.
    expect(askedFor(line('The deposit is refundable as the lease provides.', 10))).toBeNull();
  });
});

describe('text set on its side', () => {
  it('reads a run turned up the page and one turned down it', () => {
    const up = sidewaysRun([0, -8, -8, 0, 100, 300], ' WORKER  NAME ', 60)!;
    expect(up.up).toBe(true);
    expect(up.text).toBe('WORKER NAME');
    expect(up.rect).toEqual({ x: 93.6, y: 240, w: 8, h: 60 });
    const down = sidewaysRun([0, 8, 8, 0, 100, 300], 'HOURS', 30)!;
    expect(down.up).toBe(false);
    expect(down.rect).toEqual({ x: 98.4, y: 300, w: 8, h: 30 });
  });

  it('leaves upright, upside-down and slanted text alone', () => {
    expect(sidewaysRun([8, 0, 0, 8, 0, 0], 'Name', 20)).toBeNull();
    expect(sidewaysRun([-8, 0, 0, -8, 0, 0], 'Name', 20)).toBeNull();
    expect(sidewaysRun([0, -8, 8, 0, 0, 0], 'Name', 20)).toBeNull();
  });
});

describe('parts of a page set aside', () => {
  it('takes the last fill over most of a box as what it is painted', () => {
    const fills = [
      { rect: { x: 0, y: 0, w: 300, h: 40 }, dark: true },
      { rect: { x: 100, y: 10, w: 150, h: 20 }, dark: false },
    ];
    // On the dark band; in the white box painted over it; across the box's edge (no fill covers most of it).
    expect(shaded({ x: 10, y: 10, w: 60, h: 20 }, fills)).toBe(true);
    expect(shaded({ x: 105, y: 12, w: 140, h: 16 }, fills)).toBe(false);
    expect(shaded({ x: 260, y: 30, w: 100, h: 40 }, fills)).toBe(false);
    expect(shaded({ x: 10, y: 10, w: 60, h: 20 })).toBe(false);
  });

  it('knows the office’s words, but not a box reserved for local use', () => {
    expect(OFFICE.test('FOR OFFICE USE ONLY')).toBe(true);
    expect(OFFICE.test('8. RESERVED FOR NUCC USE')).toBe(true);
    expect(OFFICE.test('10d. RESERVED FOR LOCAL USE')).toBe(false);
    expect(OFFICE.test('Office address')).toBe(false);
  });

  it('sets aside the table under an office band, down to the next band titled otherwise', () => {
    const band = { x: 0, y: 0, w: 300, h: 12 };
    const office = [band, { x: 0, y: 12, w: 150, h: 20 }, { x: 150, y: 12, w: 150, h: 20 }, { x: 0, y: 32, w: 300, h: 20 }];
    const next = [{ x: 0, y: 52, w: 300, h: 12 }, { x: 0, y: 64, w: 300, h: 20 }];
    const line = (text: string, x: number, baseline: number) => ({ text, left: x, right: x + text.length * 4, baseline, fontSize: 8 });
    const areas = officeAreas([...office, ...next], [line('OFFICE USE ONLY', 110, 9), line('SECTION 2', 120, 61)]);
    expect(areas).toEqual([{ x: 0, y: 0, w: 300, h: 52 }]);
    expect(inArea({ x: 160, y: 14, w: 100, h: 16 }, areas)).toBe(true);
    expect(inArea({ x: 10, y: 66, w: 100, h: 16 }, areas)).toBe(false);
  });

  it('sets aside the whole box an office heading is printed in among other words', () => {
    const box = { x: 400, y: 20, w: 180, h: 120 };
    const kid = { x: 520, y: 30, w: 50, h: 30 };
    const line = (text: string, x: number, baseline: number) => ({ text, left: x, right: x + text.length * 4, baseline, fontSize: 8 });
    const areas = officeAreas([box, kid], [line('Office Use Only', 440, 32), line('Batch', 410, 60)]);
    expect(areas).toEqual([box]);
    expect(inArea(kid, areas)).toBe(true);
  });
});

describe('finds that give way to cells', () => {
  const cell = (box: Rect, from: CellBlank['from'] = 'header', captionRect: Rect = { x: 0, y: 0, w: 1, h: 1 }): CellBlank => ({
    box,
    start: box.x + 2,
    caption: 'x',
    captionRect,
    section: '',
    repeated: false,
    from,
    inside: [],
  });
  const found = (rect: Rect, source: Candidate['source'], extra: Partial<Candidate> = {}) => ({ rect, source, ...extra }) as Candidate;

  it('drops a writing line run across two cells, and one found in an empty box', () => {
    const cells = [cell({ x: 0, y: 0, w: 100, h: 20 }), cell({ x: 100, y: 0, w: 100, h: 20 })];
    const existing = [found({ x: 10, y: 4, w: 180, h: 14 }, 'line'), found({ x: 300, y: 4, w: 80, h: 14 }, 'line')];
    const out = [found({ x: 5, y: 5, w: 80, h: 12 }, 'label')];
    splitMerged(existing, out, cells);
    expect(existing.map((f) => f.rect.x)).toEqual([300]);
    expect(out).toHaveLength(0);
  });

  it('keeps a blank that already holds an answer or a comb', () => {
    const cells = [cell({ x: 0, y: 0, w: 100, h: 20 }), cell({ x: 100, y: 0, w: 100, h: 20 })];
    const existing = [found({ x: 10, y: 4, w: 180, h: 14 }, 'line', { filled: true }), found({ x: 10, y: 4, w: 180, h: 14 }, 'cell', { slots: [] })];
    splitMerged(existing, [], cells);
    expect(existing).toHaveLength(2);
  });

  it('drops the strip under a caption that names the empty cell beside it', () => {
    const caption = { x: 5, y: 3, w: 40, h: 8 };
    const cells = [cell({ x: 100, y: 0, w: 100, h: 20 }, 'label', caption)];
    const existing = [found({ x: 5, y: 12, w: 90, h: 7 }, 'cell', { captionRect: caption })];
    splitMerged(existing, [], cells);
    expect(existing).toHaveLength(0);
  });

  const comb = (y: number, n: number, x = 0) => {
    const boxes = Array.from({ length: n }, (_, i) => ({ x: x + i * 10, w: 10 }));
    return { rect: { x, y, w: n * 10, h: 10 }, slots: [{ x, w: n * 10, boxes }] };
  };

  it('reads rows of small boxes stacked into a grid as a table, and a lone row as a comb', () => {
    const a = comb(0, 7);
    const b = comb(10, 7);
    const lone = comb(100, 7);
    const long = comb(200, 9);
    const longUnder = comb(210, 9);
    const set = gridRows([a, b, lone, long, longUnder]);
    expect([...set]).toEqual([a, b]);
  });

  it('reads a row of boxes with a row of drawn boxes right over it, box for box, as a table', () => {
    const dates = comb(110, 7, 300);
    const days = Array.from({ length: 7 }, (_, i) => ({ x: 300 + i * 10, y: 100, w: 10, h: 10 }));
    expect([...gridRows([dates], days)]).toEqual([dates]);
    // Boxes over only some of its boxes, or set apart from it, leave it a comb.
    expect(gridRows([dates], days.slice(0, 5)).size).toBe(0);
    expect(gridRows([dates], days.map((d) => ({ ...d, y: 80 }))).size).toBe(0);
  });
});

describe('a row label drawn in an outline of its own', () => {
  it('labels its row past the empty outline of the row it is drawn over, which is no blank of its own', () => {
    // "Hours" heads two columns; "ST" labels the first row; "OT" has an outline of its own, a little apart
    // from the cell of the second row it sits in, which is left empty.
    const segments = buildSegments([word('Hours', 118, 112, 8), word('ST', 44, 127, 8), word('OT', 46, 140, 8)]);
    const cells: Rect[] = [
      { x: 70, y: 100, w: 120, h: 16 },
      { x: 40, y: 116, w: 30, h: 14 },
      { x: 70, y: 116, w: 60, h: 14 },
      { x: 130, y: 116, w: 60, h: 14 },
      { x: 40, y: 130, w: 30, h: 14 },
      { x: 44.3, y: 128.4, w: 20.4, h: 13.3 },
      { x: 70, y: 130, w: 60, h: 14 },
      { x: 130, y: 130, w: 60, h: 14 },
    ];
    const out = tableCells({ cells, squares: [], combs: [], words: pageWords(segments), segments, form: true });
    expect(out.map((c) => [c.box.x, c.box.y, c.caption, c.section])).toEqual([
      [70, 116, 'Hours', 'ST · 1'],
      [130, 116, 'Hours', 'ST · 2'],
      [70, 130, 'Hours', 'OT · 1'],
      [130, 130, 'Hours', 'OT · 2'],
    ]);
  });
});

describe('the drawing of a real page', () => {
  async function extract(draw: (page: import('@cantoo/pdf-lib').PDFPage, lib: typeof import('@cantoo/pdf-lib')) => Promise<void> | void) {
    const lib = await import('@cantoo/pdf-lib');
    const doc = await lib.PDFDocument.create();
    const page = doc.addPage([612, 792]);
    await draw(page, lib);
    const bytes = await doc.save();
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    return (await extractDocument(pdfjs as never, pdf as never, bytes)).texts[0];
  }

  it('records a dark band and the white box painted over it, in drawing order', async () => {
    const t = await extract((page, { rgb }) => {
      page.drawRectangle({ x: 40, y: 692, width: 300, height: 40, color: rgb(0.2, 0.2, 0.2) });
      page.drawRectangle({ x: 140, y: 700, width: 150, height: 20, color: rgb(1, 1, 1) });
    });
    const fills = t.rules!.fills!;
    expect(fills.map((f) => f.dark)).toEqual([true, false]);
    expect(fills[0].rect.x).toBeCloseTo(40, 0);
    expect(fills[0].rect.y).toBeCloseTo(60, 0);
    expect(shaded({ x: 50, y: 70, w: 60, h: 20 }, fills)).toBe(true);
    expect(shaded({ x: 145, y: 74, w: 140, h: 14 }, fills)).toBe(false);
  });

  it('records no fills on a page with no dark paint, and reads a heading set on its side', async () => {
    const t = await extract(async (page, { rgb, degrees, StandardFonts }) => {
      page.drawRectangle({ x: 40, y: 692, width: 300, height: 40, color: rgb(0.95, 0.95, 0.95) });
      const font = await page.doc.embedFont(StandardFonts.Helvetica);
      page.drawText('HOURS', { x: 100, y: 500, size: 8, font, rotate: degrees(90) });
    });
    expect(t.rules!.fills).toBeUndefined();
    const side = t.rules!.sideways!;
    expect(side.map((s) => [s.text, s.up])).toEqual([['HOURS', true]]);
    expect(side[0].rect.y).toBeLessThan(792 - 500);
    expect(t.items.some((i) => i.str.includes('HOURS'))).toBe(false);
  });
});
