/**
 * Boxes and table cells on synthetic page text: an empty cell named by its column's heading and its row's
 * label, rows numbered when the heading repeats, a box named by the caption in the cell before it or by the
 * words printed over or under it, and the empty cells that are not blanks (a table's corner, the space
 * left at the end of a row, a table of printed facts, the office's part, a band painted dark).
 */
import { describe, expect, it } from 'vitest';
import { detectFields, type PageText } from '../src/engine/detect';
import type { Field, Fill, RawTextItem, Rect, Rules } from '../src/engine/types';
import { stepTitle } from '../src/ui/guideSteps';
import { rule, word } from './fixtures/pageText';

type V = Rules['v'][number];

/** A ruled table: a rule along every row boundary and down every column boundary. */
function table(cols: number[], rows: number[]): { h: Rules['h']; v: V[] } {
  return {
    h: rows.map((y) => rule(cols[0], cols[cols.length - 1], y)),
    v: cols.map((x) => ({ x, y1: rows[0], y2: rows[rows.length - 1] })),
  };
}

/** A box: its four sides as rules. */
function outline(r: Rect): { h: Rules['h']; v: V[] } {
  return {
    h: [rule(r.x, r.x + r.w, r.y), rule(r.x, r.x + r.w, r.y + r.h)],
    v: [
      { x: r.x, y1: r.y, y2: r.y + r.h },
      { x: r.x + r.w, y1: r.y, y2: r.y + r.h },
    ],
  };
}

/** A letter-size page of words and drawn rules. */
function page(items: RawTextItem[], parts: { h: Rules['h']; v: V[] }[], fills?: Fill[]): PageText {
  return {
    width: 612,
    height: 792,
    items,
    rules: { h: parts.flatMap((p) => p.h), v: parts.flatMap((p) => p.v), boxes: [], ...(fills ? { fills } : {}) },
  };
}

const detect = (p: PageText) => detectFields([p]).fields;
const titles = (fields: Field[]) => fields.map((f) => stepTitle(f, fields));
const byPlace = (fields: Field[]) => [...fields].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

describe('a table of empty rows under column headings', () => {
  const cols = [40, 200, 330, 450, 570];
  const rows = [100, 120, 140, 160, 180, 200];
  const heads = ['Full name', 'Relationship', 'Date of birth', 'SSN'].map((t, i) => word(t, cols[i] + 3, 113, 8));

  it('finds each empty cell once, where it is, named by its heading and numbered by its row', () => {
    const fields = byPlace(detect(page(heads, [table(cols, rows)])));
    expect(fields).toHaveLength(16);
    // Every cell's blank sits inside its own cell.
    for (const f of fields) {
      const col = cols.findIndex((x, i) => f.rect.x >= x && f.rect.x + f.rect.w <= cols[i + 1]);
      const row = rows.findIndex((y, i) => f.rect.y >= y && f.rect.y + f.rect.h <= rows[i + 1]);
      expect(col).toBeGreaterThanOrEqual(0);
      expect(row).toBeGreaterThanOrEqual(1);
    }
    expect(titles(fields).slice(0, 4)).toEqual(['Full name · 1', 'Relationship · 1', 'Date of birth · 1', 'SSN · 1']);
    expect(titles(fields).slice(12)).toEqual(['Full name · 4', 'Relationship · 4', 'Date of birth · 4', 'SSN · 4']);
    // The caption is the heading's whole words, and points at where they are printed.
    const first = fields[0];
    expect(first.caption).toBe('Full name');
    expect(first.captionRect!.y).toBeLessThan(120);
    expect(first.captionRect!.x).toBeCloseTo(43, 0);
  });

  it('takes the kind from the heading', () => {
    const fields = byPlace(detect(page(heads, [table(cols, rows)])));
    expect(fields[2].kind).toBe('date');
    expect(fields[3].kind).toBe('ssn');
  });

  it('leaves a table of printed facts alone', () => {
    const facts = [40, 200, 330].flatMap((x, i) => [100, 120, 140].map((y) => word(`Term ${i}${y}`, x + 3, y + 13, 8)));
    const cells = facts.filter((w) => w.str !== 'Term 2140');
    expect(detect(page(cells, [table([40, 200, 330, 450], [100, 120, 140, 160])]))).toHaveLength(0);
  });
});

describe('a table of people down the side and parts across the top', () => {
  const cols = [40, 140, 300, 460];
  const rows = [100, 120, 140, 160];
  const items = [
    word('Applicant', 143, 113, 8),
    word('Co-applicant', 303, 113, 8),
    word('Email', 43, 133, 8),
    word('Phone', 43, 153, 8),
  ];

  it('names each cell by its column, with its row’s label as its section, and its kind from the label', () => {
    const fields = byPlace(detect(page(items, [table(cols, rows)])));
    expect(fields.map((f) => [f.caption, f.section])).toEqual([
      ['Applicant', 'Email'],
      ['Co-applicant', 'Email'],
      ['Applicant', 'Phone'],
      ['Co-applicant', 'Phone'],
    ]);
    expect(fields.map((f) => f.kind)).toEqual(['email', 'email', 'phone', 'phone']);
    expect(titles(fields)).toEqual(['Applicant · Email', 'Co-applicant · Email', 'Applicant · Phone', 'Co-applicant · Phone']);
  });

  it('leaves the empty corner over the row labels', () => {
    const fields = detect(page(items, [table(cols, rows)]));
    expect(fields.some((f) => f.rect.x < 140 && f.rect.y < 120)).toBe(false);
  });
});

describe('a box named by the caption beside, over or under it', () => {
  it('takes the label in the cell before it', () => {
    const cols = [40, 120, 400];
    const rows = [100, 120, 140, 160, 180, 200];
    const labels = ['Employer', 'Position', 'Supervisor', 'Start date', 'Salary'].map((t, i) => word(t, 43, rows[i] + 13, 8));
    const fields = byPlace(detect(page(labels, [table(cols, rows)])));
    expect(fields.map((f) => f.caption)).toEqual(['Employer', 'Position', 'Supervisor', 'Start date', 'Salary']);
    expect(fields.every((f) => f.rect.x >= 120)).toBe(true);
    expect(fields[3].kind).toBe('date');
  });

  it('takes the words printed just over a box, or just under it', () => {
    const boxes = [
      { x: 40, y: 100, w: 150, h: 18 },
      { x: 220, y: 100, w: 150, h: 18 },
      { x: 400, y: 100, w: 150, h: 18 },
      { x: 40, y: 160, w: 150, h: 18 },
      { x: 220, y: 160, w: 150, h: 18 },
      { x: 400, y: 160, w: 150, h: 18 },
    ];
    const items = [
      word('Business name', 40, 97, 8),
      word('Tax ID', 220, 97, 8),
      word('Phone number', 400, 97, 8),
      word('City', 40, 185, 8),
      word('State', 220, 185, 8),
      word('Zip code', 400, 185, 8),
    ];
    const fields = byPlace(detect(page(items, boxes.map(outline))));
    expect(fields.map((f) => f.caption)).toEqual(['Business name', 'Tax ID', 'Phone number', 'City', 'State', 'Zip code']);
    expect(fields.slice(2).map((f) => f.kind)).toEqual(['phone', 'city', 'state', 'zip']);
    // Each blank lies inside its own box.
    fields.forEach((f, i) => {
      expect(f.rect.x).toBeGreaterThanOrEqual(boxes[i].x);
      expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(boxes[i].x + boxes[i].w);
      expect(f.rect.y).toBeGreaterThanOrEqual(boxes[i].y);
    });
  });

  it('names a box under a paragraph ending in a colon by what it asks for, not by the heading under the box', () => {
    const box = { x: 36, y: 501, w: 540, h: 45 };
    const items = [
      word('Landlord makes no express or implied warranties as to the condition. Applicant requests Landlord', 36, 483.5, 11),
      word('consider the following repairs or treatments should Applicant and Landlord enter into a lease:', 36, 496.2, 11),
      word('C. Representation and Marketing:', 36, 559.4, 11),
    ];
    // Blank, and filled in: an answer typed in another font far up the page, under a rule across it, leaves
    // the paragraph printed words.
    const typed: RawTextItem = { ...word('12 Example Lane', 40, 158, 9), fontName: 'Courier' };
    for (const filled of [false, true]) {
      const parts = [outline(box), ...(filled ? [{ h: [rule(36, 576, 141)], v: [] }] : [])];
      const fields = detect(page(filled ? [typed, ...items] : items, parts));
      const f = fields.find((x) => x.rect.y > box.y && x.rect.y < box.y + 4);
      expect(f?.caption).toBe('repairs or treatments');
      expect(f!.captionRect!.y + f!.captionRect!.h).toBeLessThanOrEqual(box.y);
      expect(titles(fields)).not.toContain('C. Representation and Marketing');
    }
  });

  it('never names a box "or", but lets "to" join a box to the one before it', () => {
    const boxes = [
      { x: 40, y: 100, w: 100, h: 18 },
      { x: 160, y: 100, w: 100, h: 18 },
      { x: 40, y: 160, w: 100, h: 18 },
      { x: 160, y: 160, w: 100, h: 18 },
    ];
    const items = [word('Phone', 40, 97, 8), word('or', 145, 112, 8), word('Dates from', 40, 157, 8), word('to', 147, 172, 8)];
    const fields = byPlace(detect(page(items, boxes.map(outline))));
    expect(fields.map((f) => f.caption)).not.toContain('or');
    expect(fields.map((f) => f.caption)).toEqual(['Phone', 'Dates from', 'to']);
  });

  it('starts a signature past its printed X', () => {
    const cols = [40, 120, 300];
    const rows = [100, 124, 148, 172, 196];
    const items = [
      word('Name', 43, 115, 8),
      word('Title', 43, 139, 8),
      word('Signature', 43, 163, 8),
      word('X', 124, 166, 10),
      word('Date', 43, 187, 8),
    ];
    const fields = byPlace(detect(page(items, [table(cols, rows)])));
    const sign = fields.find((f) => f.caption === 'Signature')!;
    expect(sign.rect.x).toBeGreaterThan(130);
    expect(fields.map((f) => f.caption)).toEqual(['Name', 'Title', 'Signature', 'Date']);
  });
});

describe('captions read from the cells they are printed in', () => {
  it('names a square too big for a check box by the option printed after it', () => {
    const squares = [
      { x: 40, y: 100, w: 18, h: 18 },
      { x: 200, y: 100, w: 18, h: 18 },
    ];
    const items = [word('S Corporation', 62, 113, 9), word('Partnership', 222, 113, 9)];
    const fields = byPlace(detect(page(items, squares.map(outline))));
    expect(fields.map((f) => [f.kind, f.caption])).toEqual([
      ['check', 'S Corporation'],
      ['check', 'Partnership'],
    ]);
    expect(fields[0].rect).toEqual(squares[0]);
  });

  it('cuts a caption run on into the next cell at the rule between them', () => {
    const cols = [40, 200, 230, 400, 470, 560];
    const items = [
      word('CITY', 43, 107, 6),
      word('STATE      8. RESERVED FOR NUCC USE', 203, 107, 6),
      word('ZIP CODE', 403, 107, 6),
      word('TELEPHONE', 473, 107, 6),
    ];
    const fields = byPlace(detect(page(items, [table(cols, [100, 124])])));
    expect(fields.map((f) => f.caption)).toEqual(['CITY', 'STATE', 'ZIP CODE', 'TELEPHONE']);
    expect(fields[1].kind).toBe('state');
  });

  it('keeps a cell with its caption at its top for its own answer, not as the label of the cell after it', () => {
    const cols = [40, 160, 280, 400, 480, 570];
    const items = [
      word('Name of school', 43, 107, 7),
      word('Type certificate?', 163, 107, 7),
      word('Location', 403, 107, 7),
      word('Major', 483, 107, 7),
    ];
    const fields = byPlace(detect(page(items, [table(cols, [100, 126])])));
    const named = fields.filter((f) => f.caption === 'Type certificate?');
    expect(named).toHaveLength(1);
    expect(named[0].rect.x).toBeLessThan(280);
    expect(named[0].rect.y).toBeGreaterThan(107);
  });

  it('names a column by its heading, not the note under it in other type, and a row by its label', () => {
    const cols = [40, 200, 400];
    const rows = [100, 137, 162, 187, 212, 237];
    const labels = ['Walls', 'Floors', 'Doors', 'Windows'];
    const items = [
      { ...word('Condition on arrival', 203, 110, 9), fontName: 'Helvetica-Bold' },
      word('Note any damage, wear and tear, and stains', 203, 122, 8),
      word('found on the day you move in.', 203, 132, 8),
      word('Item', 43, 132, 9),
      ...labels.map((t, i) => word(t, 43, rows[i + 1] + 13, 9)),
    ];
    const fields = byPlace(detect(page(items, [table(cols, rows)])));
    // One blank a row, in the condition column: the thin strip left under each label is not one.
    expect(titles(fields)).toEqual(labels.map((t) => `Condition on arrival · ${t}`));
    expect(fields.every((f) => f.rect.x >= 200)).toBe(true);
  });

  it('keeps the room under a row’s label for an answer when there is room to write', () => {
    const cols = [40, 200, 400];
    const rows = [100, 120, 155, 190, 225, 260];
    const labels = ['High school', 'College', 'Trade school', 'Other training'];
    const items = [word('Name of school', 43, 113, 8), word('Location', 203, 113, 8), ...labels.map((t, i) => word(t, 43, rows[i + 1] + 9, 8))];
    const fields = byPlace(detect(page(items, [table(cols, rows)])));
    expect(fields.filter((f) => f.rect.x < 200).map((f) => f.caption)).toEqual(labels);
    expect(fields.filter((f) => f.rect.x >= 200)).toHaveLength(4);
  });

  it('names a column by a heading set on its side', () => {
    const cols = [40, 200, 230, 260];
    const rows = [100, 160, 180, 200];
    const t = table(cols, rows);
    const p = page([word('Employee name', 43, 150, 8)], [t]);
    p.rules!.sideways = [
      { text: 'HOURS MON', rect: { x: 210, y: 104, w: 8, h: 50 }, fontSize: 8, up: true },
      { text: 'HOURS TUE', rect: { x: 240, y: 104, w: 8, h: 50 }, fontSize: 8, up: true },
    ];
    const fields = byPlace(detect(p));
    expect(fields.filter((f) => f.rect.x >= 200).map((f) => f.caption)).toEqual(['HOURS MON', 'HOURS TUE', 'HOURS MON', 'HOURS TUE']);
  });
});

describe('a payroll grid: a week of days and dates over hours worked by each worker', () => {
  // Columns: the worker rows' ST/OT labels under a heading set on its side, then seven days 12pt wide.
  const days = Array.from({ length: 8 }, (_, i) => 70 + i * 12);
  /** A row of the week's boxes, each drawn on its own. */
  const boxes = (y: number) => days.slice(0, 7).map((x) => outline({ x, y, w: 12, h: 14 }));
  const items = [
    // The grid's heading and the hours' heading, each with its lines boxed one by one.
    word('(TOP) DAYS OF WORK WEEK', 76, 112, 6),
    word('(BOTTOM) DATES', 86, 120.5, 6),
    word('HOURS WORKED', 82, 166, 7),
    word('EACH DAY', 92, 177, 7),
    ...['ST', 'OT', 'ST', 'OT'].map((t, i) => word(t, 44, 190 + i * 14, 8)),
  ];
  const parts = [
    table([40, 70, 154], [100, 180]),
    outline({ x: 70, y: 100, w: 84, h: 22 }),
    outline({ x: 74.4, y: 105, w: 75.2, h: 8.5 }),
    outline({ x: 74.4, y: 113.5, w: 75.2, h: 8.5 }),
    ...boxes(122),
    ...boxes(136),
    outline({ x: 70, y: 150, w: 84, h: 30 }),
    outline({ x: 74.4, y: 158, w: 75.2, h: 11 }),
    outline({ x: 74.4, y: 169, w: 75.2, h: 11 }),
    table([40, 70], [180, 194, 208, 222, 236]),
    table(days, [180, 194, 208, 222, 236]),
    // The first worker's "OT" has an outline of its own, drawn a little apart from its cell's.
    outline({ x: 44.3, y: 192.2, w: 20.4, h: 13.3 }),
  ];
  const at = (fields: Field[], y: number) => byPlace(fields).filter((f) => f.rect.y > y && f.rect.y < y + 12);

  it('names the days and dates by the halves of their heading and the hours by theirs, with the worker’s entry', () => {
    const p = page(items, parts);
    p.rules!.sideways = [{ text: 'ST = STRAIGHT TIME OT = OVERTIME', rect: { x: 50, y: 104, w: 8, h: 70 }, fontSize: 7, up: true }];
    // The week's boxes are drawn as rectangles too, the days' with a fill laid in each (so they read as no
    // comb), the dates' a comb with a sliver of fill in its end boxes, laid in from their top edge.
    p.rules!.boxes = [122, 136].flatMap((y) => days.slice(0, 7).map((x) => ({ x, y, w: 12, h: 14 })));
    p.rules!.cells = [...days.slice(0, 7).map((x) => ({ x: x + 4, y: 122, w: 8, h: 14 })), { x: 74, y: 136, w: 5.6, h: 10.9 }, { x: 146, y: 136, w: 4.6, h: 10.9 }];
    const fields = detect(p);
    const n = [1, 2, 3, 4, 5, 6, 7];
    expect(titles(at(fields, 122))).toEqual(n.map((i) => `Days of work week · ${i}`));
    expect(titles(at(fields, 136))).toEqual(n.map((i) => `Dates · ${i}`));
    expect(titles(at(fields, 180))).toEqual(n.map((i) => `Hours worked each day · 1 · ST · ${i}`));
    expect(titles(at(fields, 194))).toEqual(n.map((i) => `Hours worked each day · 1 · OT · ${i}`));
    expect(titles(at(fields, 222))).toEqual(n.map((i) => `Hours worked each day · 2 · OT · ${i}`));
    // "ST" on every worker's first row says which entry it is, not that a state is written there.
    expect(at(fields, 180).every((f) => f.kind !== 'state')).toBe(true);
    expect(fields.filter((f) => f.rect.x < 70)).toEqual([]);
  });
});

describe('cells that are not blanks', () => {
  it('leaves the office’s table alone', () => {
    const cols = [40, 200, 360, 520];
    const items = [
      word('OFFICE USE ONLY', 240, 108, 9),
      word('Received by', 43, 120, 6),
      word('Date', 203, 120, 6),
      word('Batch', 363, 120, 6),
      word('Approved by', 43, 140, 6),
      word('Code', 203, 140, 6),
      word('Fee', 363, 140, 6),
    ];
    const band = outline({ x: 40, y: 100, w: 480, h: 11 });
    const fields = detect(page(items, [band, table(cols, [111, 131, 151])]));
    expect(fields).toHaveLength(0);
  });

  it('leaves the space a short cell of a table of printed text leaves beside a long one', () => {
    // A form's captioned cells, then an "if… then…" chart of printed text on the same page.
    const form = table([40, 300, 570], [60, 90, 120]);
    const captions = ['Name', 'Phone', 'Address', 'City'].map((t, i) => word(t, i % 2 ? 303 : 43, i < 2 ? 68 : 98, 8));
    const chart = table([40, 200, 570], [300, 340, 380]);
    const text = [
      word('• Interest and dividend payments', 43, 310, 9),
      word('All exempt payees except', 203, 310, 9),
      word('for 7 and those listed below in this row.', 203, 322, 9),
      word('Payees that are exempt.', 203, 334, 9),
      word('• Broker transactions', 43, 350, 9),
      word('Exempt payees 1 through 4 and 6 through 11', 203, 350, 9),
      word('and all C corporations.', 203, 362, 9),
      word('S corporations must not enter a code.', 203, 374, 9),
    ];
    const fields = detect(page([...captions, ...text], [form, chart]));
    expect(fields.map((f) => f.caption).sort()).toEqual(['Address', 'City', 'Name', 'Phone']);
    expect(fields.every((f) => f.rect.y < 120)).toBe(true);
  });

  it('leaves a cell painted dark, and the space left at the end of a row', () => {
    const cols = [40, 140, 400, 420];
    const rows = [100, 120, 140, 160, 180];
    const labels = ['Name', 'Address', 'City', 'Phone'].map((t, i) => word(t, 43, rows[i] + 13, 8));
    const dark: Fill[] = [{ rect: { x: 140, y: 140, w: 260, h: 20 }, dark: true }];
    const fields = detect(page(labels, [table(cols, rows)], dark));
    expect(fields.map((f) => f.caption).sort()).toEqual(['Address', 'Name', 'Phone']);
    expect(fields.every((f) => f.rect.x + f.rect.w <= 400)).toBe(true);
  });
});
