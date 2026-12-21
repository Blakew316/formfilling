/**
 * Which way up a scanned page's content sits (src/engine/orient.ts): a page of letter shapes, drawn
 * here and put through a simulated scan, must read upright as drawn and as turned by each quarter
 * turn, and the decision must stay upright whenever the counts leave doubt, since turning an upright
 * page would ruin its reading.
 */
import { describe, expect, it } from 'vitest';
import { contentTurn, guessTurn, textBand, turnUpright, turnVotes, type TurnVotes } from '../src/engine/orient';
import type { Turn } from '../src/engine/pages';
import { flatten, inkOf, type Raster } from '../src/engine/raster';
import type { OcrWord } from '../src/engine/ocrLayout';
import { lookAt, readLines, settleTurn, type MakeCanvas, type Recognize, type RenderedPage } from '../src/pdf/scan';
import { rect, scan, type Shape } from './fixtures/scanSim';

/** A coarse resolution, so a whole page scans quickly; letters are still several pixels across. */
const SCALE = 2;

/**
 * Lines of letter shapes as a typeface sets them: an x-height body for every letter, some rising
 * above it (ascenders and capitals), fewer dropping below (descenders), gaps between words.
 */
function textPage(lines: number, top = 20): Shape[] {
  const shapes: Shape[] = [];
  for (let line = 0; line < lines; line++) {
    const base = top + 14 * line + 8;
    let x = 20;
    for (let wordAt = 0; wordAt < 8; wordAt++) {
      for (let k = 0; k < 5; k++) {
        const n = (k * 7 + wordAt * 3 + line * 5) % 10;
        const y0 = n < 4 ? base - 7.5 : base - 5;
        const y1 = n === 9 ? base + 2.2 : base;
        shapes.push(rect(x, y0, x + 3.5, y1));
        x += 4.5;
      }
      x += 3;
    }
  }
  return shapes;
}

/** The ink the reader sees on a scanned page. */
function inkOfScan(gray: Raster): Raster {
  const { image, threshold } = flatten(gray);
  return inkOf(image, threshold);
}

/** The page as shown when its content is turned clockwise by `turn`: the upright raster turned that way. */
const shownTurned = (upright: Raster, turn: Turn) => turnUpright(upright, ((360 - turn) % 360) as Turn);

describe('turning a raster upright', () => {
  // 3 wide, 2 tall: 1 2 3 / 4 5 6.
  const upright: Raster = { width: 3, height: 2, data: Uint8Array.from([1, 2, 3, 4, 5, 6]) };

  it('reads content turned a quarter clockwise back upright', () => {
    // Turned clockwise, the first row runs down the right side: 4 1 / 5 2 / 6 3.
    const shown: Raster = { width: 2, height: 3, data: Uint8Array.from([4, 1, 5, 2, 6, 3]) };
    expect(turnUpright(shown, 90)).toEqual(upright);
  });

  it('reads content upside down and turned the other way back upright', () => {
    expect(turnUpright({ width: 3, height: 2, data: Uint8Array.from([6, 5, 4, 3, 2, 1]) }, 180)).toEqual(upright);
    expect(turnUpright({ width: 2, height: 3, data: Uint8Array.from([3, 6, 2, 5, 1, 4]) }, 270)).toEqual(upright);
  });

  it('leaves an upright raster as it is and undoes every turn', () => {
    expect(turnUpright(upright, 0)).toBe(upright);
    for (const turn of [90, 180, 270] as Turn[]) expect(turnUpright(shownTurned(upright, turn), turn)).toEqual(upright);
  });
});

describe('which way up a page of text sits', () => {
  const upright = inkOfScan(scan(260, 190, textPage(12), { angle: 0.3, blur: 0.8, scale: SCALE }));

  it.each([0, 90, 180, 270] as Turn[])('reads content turned %i degrees', (turn) => {
    expect(contentTurn(shownTurned(upright, turn), SCALE)).toBe(turn);
  });

  it('is sure of the turn on a page of mixed text, and leaves upside down to a reading', () => {
    for (const turn of [0, 90, 270] as Turn[]) expect(guessTurn(turnVotes(shownTurned(upright, turn), SCALE))).toMatchObject({ turn, sure: true });
    expect(guessTurn(turnVotes(shownTurned(upright, 180), SCALE))).toEqual({ turn: 180, sure: false, other: 0 });
  });

  it('leaves a page with only a few letters upright', () => {
    const sparse = inkOfScan(scan(260, 190, textPage(12).slice(0, 25), { angle: 0, blur: 0.8, scale: SCALE }));
    expect(contentTurn(turnUpright(sparse, 180), SCALE)).toBe(0);
  });

  it('finds the strip with the most text', () => {
    // Text only in the lower half of the page: the band picked lies there, across the lines.
    const lower = inkOfScan(scan(260, 300, textPage(6, 180), { angle: 0, blur: 0.8, scale: SCALE }));
    const band = textBand(lower, SCALE, false);
    expect(band.from / SCALE).toBeGreaterThan(150);
    expect(band.to / SCALE).toBeLessThan(300);
  });
});

describe('the decision from the counts', () => {
  const votes = (v: Partial<TurnVotes>): TurnVotes => ({ letters: 500, across: 400, down: 20, above: 30, below: 5, left: 0, right: 0, beforeInk: 1000, afterInk: 400, ...v });
  /** Lines running down the page; runs sticking out on the left or right as given. */
  const sideways = (v: Partial<TurnVotes>) => votes({ across: 20, down: 400, above: 0, below: 0, ...v });

  it('stays upright when ascenders rise above the lines, or when letters are too few', () => {
    expect(guessTurn(votes({}))).toEqual({ turn: 0, sure: true, other: 0 });
    expect(guessTurn(votes({ letters: 30, afterInk: 5000 }))).toMatchObject({ turn: 0, sure: true });
  });

  it('names upside down when ascenders hang below the lines, and doubts it and any close call', () => {
    expect(guessTurn(votes({ afterInk: 2000, below: 30, above: 2 }))).toEqual({ turn: 180, sure: false, other: 0 });
    expect(guessTurn(votes({ afterInk: 1200 }))).toEqual({ turn: 0, sure: false, other: 180 });
    expect(guessTurn(votes({ afterInk: 800 }))).toEqual({ turn: 0, sure: false, other: 180 });
  });

  it('doubts upright ink when hardly any line sticks out on a side', () => {
    // A credit form set in capitals, shown upside down: underlines put more ink above the letters.
    expect(guessTurn({ letters: 463, across: 383, down: 64, above: 1, below: 0, left: 0, right: 0, beforeInk: 417, afterInk: 149 })).toEqual({ turn: 0, sure: false, other: 180 });
    // A rental form upside down whose lines mostly stick out below, against the ink.
    expect(guessTurn({ letters: 2282, across: 2068, down: 115, above: 3, below: 5, left: 0, right: 0, beforeInk: 1447, afterInk: 997 })).toEqual({ turn: 0, sure: false, other: 180 });
  });

  it('turns a page whose lines run down it, toward the side its ascenders point to', () => {
    expect(guessTurn(sideways({ afterInk: 2000, right: 30, left: 4 }))).toEqual({ turn: 90, sure: true, other: 270 });
    expect(guessTurn(sideways({ afterInk: 300, left: 30, right: 4 }))).toEqual({ turn: 270, sure: true, other: 90 });
    expect(guessTurn(sideways({ afterInk: 1100, right: 30 }))).toEqual({ turn: 90, sure: false, other: 270 });
    expect(guessTurn(sideways({ afterInk: 1300, right: 30 }))).toEqual({ turn: 90, sure: false, other: 270 });
    // A sideways application form: clear ink and clearly agreeing lines.
    expect(guessTurn({ letters: 1270, across: 99, down: 1140, above: 0, below: 0, left: 15, right: 51, beforeInk: 3145, afterInk: 8079 })).toEqual({ turn: 90, sure: true, other: 270 });
  });

  it('leaves a sideways page to a reading when the lines do not clearly agree with the ink', () => {
    expect(guessTurn(sideways({ afterInk: 2000, right: 4, left: 3 }))).toEqual({ turn: 90, sure: false, other: 270 });
    expect(guessTurn(sideways({ afterInk: 300, left: 9, right: 5 }))).toEqual({ turn: 270, sure: false, other: 90 });
    // The capitals credit form turned a quarter: strong ink one way, a single line agreeing.
    expect(guessTurn({ letters: 463, across: 64, down: 383, above: 0, below: 0, left: 1, right: 0, beforeInk: 417, afterInk: 149 })).toEqual({ turn: 270, sure: false, other: 90 });
    // The rental form turned a quarter: its lines point the other way from the ink.
    expect(guessTurn({ letters: 2282, across: 115, down: 2068, above: 0, below: 0, left: 3, right: 5, beforeInk: 1313, afterInk: 814 })).toEqual({ turn: 270, sure: false, other: 90 });
  });

  it('stays upright when neither direction of the lines clearly wins', () => {
    expect(guessTurn(votes({ across: 200, down: 150, afterInk: 3000 }))).toMatchObject({ turn: 0, sure: true });
  });
});

describe('settling a doubtful turn by reading', () => {
  const gray = scan(260, 190, textPage(12), { angle: 0, blur: 0.8, scale: SCALE });
  const page = (g: Raster): RenderedPage => ({ canvas: { canvas: { width: g.width, height: g.height }, context: {} as never }, gray: g, scale: SCALE, pageWidth: g.width / SCALE, pageHeight: g.height / SCALE });
  const words = (conf: number, n: number): OcrWord[] => Array.from({ length: n }, (_, i) => ({ text: 'word', conf, x0: i * 10, y0: 0, x1: i * 10 + 8, y1: 8, baseline: 8, line: 0 }));
  /** A recogniser that reads the first sample it is given as `first` and the second, turned half round, as `second`. */
  const reads = (first: OcrWord[], second: OcrWord[]) => {
    const sizes: string[] = [];
    const recognize: Recognize = async (pgm) => {
      sizes.push(new TextDecoder().decode(pgm.subarray(0, 20)).split('\n')[1]);
      return sizes.length === 1 ? first : second;
    };
    return { recognize, sizes };
  };

  it('turns an upside-down page over when the turned reading is clearly better', async () => {
    const shown = lookAt(page(turnUpright(gray, 180)));
    const { recognize, sizes } = reads(words(30, 3), words(90, 12));
    expect(await settleTurn({ ...shown, guess: { turn: 0, sure: false, other: 180 } }, SCALE, recognize)).toBe(180);
    // Both samples are the same strip across the lines of text, as wide as the page.
    expect(sizes).toHaveLength(2);
    expect(sizes[0]).toBe(sizes[1]);
    expect(Number(sizes[0].split(' ')[0])).toBe(gray.width);
  });

  it('keeps a page upright unless a turn reads clearly better', async () => {
    const shown = lookAt(page(gray));
    expect(await settleTurn({ ...shown, guess: { turn: 180, sure: false, other: 0 } }, SCALE, reads([], []).recognize)).toBe(0);
    expect(await settleTurn({ ...shown, guess: { turn: 180, sure: false, other: 0 } }, SCALE, reads(words(90, 11), words(90, 10)).recognize)).toBe(0);
    expect(await settleTurn({ ...shown, guess: { turn: 0, sure: false, other: 180 } }, SCALE, reads(words(90, 10), words(90, 11)).recognize)).toBe(0);
    expect(await settleTurn({ ...shown, guess: { turn: 180, sure: false, other: 0 } }, SCALE, reads(words(90, 12), words(20, 3)).recognize)).toBe(180);
  });

  it('reads a sideways strip upright, and keeps the guessed side when the other reads no better', async () => {
    const shown = lookAt(page(turnUpright(gray, 270)));
    const { recognize, sizes } = reads(words(90, 10), words(90, 10));
    expect(await settleTurn({ ...shown, guess: { turn: 90, sure: false, other: 270 } }, SCALE, recognize)).toBe(90);
    // The strip runs down the page as shown; read upright it is as wide as the page is tall.
    expect(Number(sizes[0].split(' ')[0])).toBe(shown.ink.height);
    expect(await settleTurn({ ...shown, guess: { turn: 90, sure: false, other: 270 } }, SCALE, reads(words(40, 4), words(90, 12)).recognize)).toBe(270);
  });
});

describe('reading a page shown turned', () => {
  // A text page with a long rule under its text, as the reader renders it (no slant, so no canvas is needed).
  const page = scan(260, 230, [...textPage(12), rect(20, 200, 240, 200.8)], { angle: 0, blur: 0.8, scale: SCALE });
  const rendered = (gray: Raster): RenderedPage => ({ canvas: { canvas: { width: gray.width, height: gray.height }, context: {} as never }, gray, scale: SCALE, pageWidth: gray.width / SCALE, pageHeight: gray.height / SCALE });
  const noCanvas: MakeCanvas = () => {
    throw new Error('straightened an unslanted page');
  };

  it.each([90, 180, 270] as Turn[])('turns it upright before finding its lines (%i degrees)', (turn) => {
    const read = readLines(rendered(shownTurned(page, turn)), noCanvas);
    expect(read.turn).toBe(turn);
    expect(read.ink).toMatchObject({ width: page.width, height: page.height });
    // The rule under the text comes out where it is on the upright page: across, near the foot.
    const rule = read.lines.h.find((l) => Math.abs(l.at / SCALE - 200.4) < 1.5);
    expect(rule).toBeDefined();
    expect(Math.abs(rule!.from / SCALE - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs(rule!.to / SCALE - 240)).toBeLessThanOrEqual(1);
  });
});
