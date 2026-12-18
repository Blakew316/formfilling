/**
 * A synthetic form with every kind of printed template the filler honours, plus where each
 * template was drawn, so tests can check that answers land centred in their spaces:
 * - grid cells with "(   )", "/   /", "-   -" and "$   ." printed in them;
 * - comb boxes: an SSN (3-2-4 with printed dashes between groups), a ZIP (5 squares), a date
 *   with "/" pre-printed in two of its boxes, ticks standing on a line, a box split by dividers,
 *   boxes inside a captioned grid cell, and boxes after a "Zip:" label;
 * - underscore templates: "(____) ____-______", "___/___/______" and spaced "_ _ _ - _ _ - _ _ _ _";
 * - an interactive comb field (9 cells).
 * Coordinates returned are page units: points from the top-left corner.
 */
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

export interface Span {
  x0: number;
  x1: number;
}

export interface TemplateForm {
  bytes: Uint8Array;
  /** Glyph extents of the separators printed in each grid cell template, left to right. */
  marks: Record<'phone' | 'birth' | 'ssn' | 'rent', Span[]>;
  /** Fillable comb boxes, left to right, separator boxes left out. */
  boxes: Record<'ssn' | 'zip' | 'date' | 'account' | 'policy' | 'routing' | 'zipLabel', Span[]>;
  /** Underscore runs of each underscore template, left to right. */
  runs: Record<'phone' | 'birth' | 'ssn', Span[]>;
  /** The interactive comb field: left edge, width and cell count. */
  combField: { name: string; x: number; w: number; cells: number };
}

export async function buildTemplateForm(): Promise<TemplateForm> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  const H = 792;
  const black = rgb(0, 0, 0);
  // Advance widths without kerning, the way drawText positions glyphs.
  const width = (t: string, size: number) => [...t].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  const text = (t: string, x: number, top: number, size = 7, f = font) => page.drawText(t, { x, y: H - top, size, font: f });
  const hline = (x1: number, x2: number, top: number) => page.drawRectangle({ x: x1, y: H - top - 0.25, width: x2 - x1, height: 0.5, color: black });
  const vline = (x: number, top: number, bottom: number) => page.drawRectangle({ x: x - 0.25, y: H - bottom, width: 0.5, height: bottom - top, color: black });
  const box = (x: number, top: number, w: number, h: number) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, borderColor: black, borderWidth: 0.5 });
  const mark = (ch: string, x: number, top: number, size = 9): Span => {
    text(ch, x, top, size);
    return { x0: x, x1: x + width(ch, size) };
  };
  const row = (top: number, captions: [string, number][], ruled: number[]) => {
    hline(36, 540, top);
    hline(36, 540, top + 22);
    for (const x of [36, ...ruled, 540]) vline(x, top, top + 22);
    for (const [c, x] of captions) text(c, x + 5, top + 8);
  };

  // Grid cells with templates printed under their captions.
  text('APPLICANT INFORMATION', 41, 70, 11, bold);
  row(76, [['LAST NAME', 36], ['FIRST NAME', 186], ['EMAIL', 336]], [186, 336]);
  row(98, [['HOME PHONE', 36], ['BIRTH DATE', 186], ['SSN', 336]], [186, 336]);
  const marks = {
    phone: [mark('(', 39, 117), mark(')', 59, 117)],
    birth: [mark('/', 206, 117), mark('/', 226, 117)],
    ssn: [mark('-', 364, 117), mark('-', 384, 117)],
    rent: [] as Span[],
  };
  row(120, [['STREET ADDRESS', 36], ['CITY', 186], ['MONTHLY RENT', 336]], [186, 336]);
  mark('$', 339, 139);
  marks.rent = [mark('.', 380, 139)];

  // Comb boxes.
  const combRow = (x: number, top: number, w: number, h: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      box(x + i * w, top, w, h);
      return { x0: x + i * w, x1: x + (i + 1) * w };
    });
  row(142, [['ROUTING NUMBER', 36], ['EMPLOYER', 186], ['STATE', 336]], [186, 336]);
  const routing = combRow(41, 152, 10, 9.5, 9);
  text('Social Security Number', 41, 181, 9);
  const ssn = [...combRow(160, 170, 12, 16, 3), ...combRow(206, 170, 12, 16, 2), ...combRow(240, 170, 12, 16, 4)];
  mark('-', 196 + (10 - width('-', 9)) / 2, 181);
  mark('-', 230 + (10 - width('-', 9)) / 2, 181);

  text('ZIP Code', 41, 211, 9);
  const zip = combRow(160, 200, 12, 12, 5);

  text('Date', 41, 243, 9);
  const dateAll = combRow(160, 228, 14, 18, 10);
  for (const i of [2, 5]) mark('/', dateAll[i].x0 + (14 - width('/', 11)) / 2, 242, 11);
  const date = dateAll.filter((_, i) => i !== 2 && i !== 5);

  // Ticks standing on a line: eight cells 14pt wide, ticks 5pt tall.
  text('Account Number', 41, 284, 9);
  page.drawLine({ start: { x: 160, y: H - 285 }, end: { x: 160 + 8 * 14, y: H - 285 }, thickness: 0.5, color: black });
  for (let i = 0; i <= 8; i++) page.drawLine({ start: { x: 160 + i * 14, y: H - 285 }, end: { x: 160 + i * 14, y: H - 280 }, thickness: 0.5, color: black });
  const account = Array.from({ length: 8 }, (_, i) => ({ x0: 160 + i * 14, x1: 160 + (i + 1) * 14 }));

  // One long box split by dividers into six cells.
  text('Policy Number', 41, 313, 9);
  box(160, 300, 96, 16);
  for (let i = 1; i < 6; i++) vline(160 + i * 16, 300, 316);
  const policy = Array.from({ length: 6 }, (_, i) => ({ x0: 160 + i * 16, x1: 160 + (i + 1) * 16 }));

  // Underscore templates.
  const runsOf = (line: string, x: number, top: number, size: number) => {
    text(line, x, top, size);
    const out: Span[] = [];
    // A run of underscores is one space; spaced single underscores are one box each.
    for (const m of line.matchAll(/_+/g)) {
      const x0 = x + width(line.slice(0, m.index), size);
      out.push({ x0, x1: x0 + width(m[0], size) });
    }
    return out;
  };
  const runs = {
    phone: runsOf('Phone: (____) ____-______', 41, 350, 10),
    birth: runsOf('Date of birth: ___/___/______', 41, 372, 10),
    ssn: runsOf('SSN: _ _ _ - _ _ - _ _ _ _', 41, 394, 10),
  };

  text('Zip:', 41, 474, 9);
  const zipLabel = combRow(70, 463, 12, 15, 5);

  // An interactive comb field.
  text('Tax ID', 41, 444, 9);
  const form = doc.getForm();
  const field = form.createTextField('taxId');
  field.setMaxLength(9);
  field.enableCombing();
  field.addToPage(page, { x: 160, y: H - 450, width: 162, height: 20 });

  return {
    bytes: await doc.save(),
    marks,
    boxes: { ssn, zip, date, account, policy, routing, zipLabel },
    runs,
    combField: { name: 'taxId', x: 160, w: 162, cells: 9 },
  };
}
