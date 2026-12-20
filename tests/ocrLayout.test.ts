/**
 * What composeScanPage keeps of the recogniser's lines: text set down the margin of a scan is
 * left out, as the PDF reader leaves out text that is not upright on a real page.
 */
import { describe, expect, it } from 'vitest';
import { composeScanPage, type OcrWord } from '../src/engine/ocrLayout';

const SCALE = 300 / 72;
const NO_LINES = { h: [], v: [], boxes: [], cells: [] };

/** A word in pixels on line `line`, with its baseline at the box bottom. */
function word(text: string, x0: number, y0: number, x1: number, y1: number, line: number): OcrWord {
  return { text, conf: 90, x0, y0, x1, y1, baseline: y1, line };
}

describe('composeScanPage', () => {
  it('leaves out a line of words set down the page and keeps the lines across it', () => {
    const page = composeScanPage(
      [
        word('Name', 100, 100, 260, 140, 0),
        word('Date', 400, 100, 540, 140, 0),
        // A form number printed up the left margin: two words, each far taller than wide.
        word('Form', 20, 600, 60, 760, 1),
        word('2024-03', 20, 380, 60, 590, 1),
      ],
      NO_LINES,
      SCALE,
      612,
    );
    const text = page.items.map((i) => i.str).join(' ');
    expect(text).toContain('Name');
    expect(text).toContain('Date');
    expect(text).not.toContain('Form');
    expect(text).not.toContain('2024');
  });

  it('keeps a short word that is merely tall, such as a lone digit', () => {
    // Alone on its line, and taller than twice its width.
    const page = composeScanPage([word('1.', 100, 100, 118, 140, 0), word('Name', 160, 100, 320, 140, 1)], NO_LINES, SCALE, 612);
    expect(page.items.map((i) => i.str).join(' ')).toContain('1.');
  });
});
