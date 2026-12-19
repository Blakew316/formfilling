/**
 * A blank's caption is always printed on the form, never someone's answer. On a copy that already
 * carries answers (typed under a cell's caption, or written over an underscore blank), the empty
 * writing rows keep the caption the blank form gives them, in the slot and in the check before export.
 */
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { openBlanks } from '../src/engine/blanks';
import { detectFields } from '../src/engine/detect';
import { extractDocument } from '../src/pdf/extract';

const ANSWERS = ['Alex Example 01/02/2003', 'One cat', 'Blue hatchback'];

/**
 * An application page: an applicant row of captioned cells, then two caption cells each followed by
 * an empty ruled writing row ("list all occupants", "pets"), then a "Make & Model: ____" line under a
 * section caption with a writing row after it. With `filled`, answers are typed in: on the bottom line
 * of each caption cell, as rental applications are filled in, and just over the underscores.
 */
async function application(filled: boolean): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  const Y = (top: number) => 792 - top;
  const rule = (top: number) => page.drawLine({ start: { x: 36, y: Y(top) }, end: { x: 576, y: Y(top) }, thickness: 0.6 });
  const side = (x: number, top: number, bottom: number) => page.drawLine({ start: { x, y: Y(top) }, end: { x, y: Y(bottom) }, thickness: 0.6 });
  const caption = (text: string, x: number, baseline: number) => page.drawText(text, { x, y: Y(baseline), size: 7, font: bold });
  const answer = (text: string, x: number, baseline: number) => page.drawText(text, { x, y: Y(baseline), size: 8.75, font });

  // Applicant row: four captioned cells, empty.
  rule(100);
  rule(130);
  for (const x of [36, 180, 330, 430, 576]) side(x, 100, 130);
  [['LAST NAME', 40], ['FIRST NAME', 184], ['PHONE', 334], ['EMAIL', 434]].forEach(([t, x]) => caption(t as string, x as number, 109));

  // Caption cell, then an empty writing row under it.
  for (const [text, top, said] of [['LIST NAMES AND BIRTH DATES OF ALL OCCUPANTS', 180, ANSWERS[0]], ['PETS?', 280, ANSWERS[1]]] as const) {
    rule(top);
    rule(top + 21);
    rule(top + 41.5);
    side(36, top, top + 41.5);
    side(576, top, top + 41.5);
    caption(text, 40, top + 7.5);
    if (filled) answer(said, 40, top + 18);
  }

  // A section caption, an underscore line, then a writing row.
  caption('OTHER VEHICLES', 40, 360);
  page.drawText('Make & Model: ______________________________', { x: 40, y: Y(375), size: 9, font });
  if (filled) answer(ANSWERS[2], 110, 372);
  rule(385);
  rule(405.5);
  return doc.save();
}

async function detect(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return detectFields((await extractDocument(pdfjs as never, pdf as never, bytes)).texts);
}

/** The empty writing rows under each caption, by the rule they start at. */
const writingRows = (fields: { rect: { y: number; h: number }; label: string; source: string }[]) =>
  fields.filter((f) => f.source === 'cell' && [201, 301, 385].some((top) => Math.abs(f.rect.y - (top + 1)) < 1.5));

describe('captions on a copy that already carries answers', () => {
  it('come from the printed form: the blank copy and the filled copy name each empty row alike', async () => {
    const blank = writingRows((await detect(await application(false))).fields);
    const filled = await detect(await application(true));
    const rows = writingRows(filled.fields);
    expect(blank.map((f) => f.label)).toEqual(['List Names and Birth Date…', 'Pets?', 'Other Vehicles']);
    expect(rows.map((f) => f.label)).toEqual(blank.map((f) => f.label));
  });

  it('never name a slot or a row of the check before export with an answer', async () => {
    const { fields } = await detect(await application(true));
    const said = (label: string) => ANSWERS.some((a) => label.toLowerCase().includes(a.slice(0, 7).toLowerCase()));
    expect(fields.filter((f) => said(f.label))).toEqual([]);
    expect(openBlanks({ fields, items: [], isOthers: () => false }).filter((b) => said(b.label))).toEqual([]);
  });
});
