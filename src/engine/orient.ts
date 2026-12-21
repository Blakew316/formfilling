/**
 * Which way up a scanned page's content sits, from the shapes of its letters, so a page scanned or
 * photographed sideways or upside down can be turned upright before its words are read.
 *
 * Two cues, both from letter-sized blobs of ink: neighbouring letters of a line sit side by side along
 * the line, so the nearest neighbour of most letters lies along the reading direction; and across a
 * run of letters the ink is densest in the x-height band, with more beyond it on the side ascenders
 * and capitals rise to than on the side descenders drop to, so that side is up. No text recognition
 * and nothing to download. Pixel coordinates, y grows downward.
 */
import type { Turn } from './pages';
import type { Raster } from './raster';
import { blobs } from './rasterBoxes';

interface Letter {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  /** The blob's ink as runs: row, first column, last column. */
  runs: number[];
}

/** What the cues counted, for tests and tuning. */
export interface TurnVotes {
  letters: number;
  /** Nearest neighbours side by side, and one above the other. */
  across: number;
  down: number;
  /** Runs of letters with clearly more ink beyond their dense core on one side, by side: above, below, left, right. */
  above: number;
  below: number;
  left: number;
  right: number;
  /** Ink beyond the cores in all runs, before (above or left of) and after (below or right of) them. */
  beforeInk: number;
  afterInk: number;
}

/** A turn read from the counts, how sure it is, and the turn to check it against when it is not. */
export interface TurnGuess {
  turn: Turn;
  sure: boolean;
  other: Turn;
}

/**
 * How far the page's content is turned clockwise on the page as shown: 90 when its lines run down
 * the page with their tops to the right, 180 upside down. Upright unless the evidence is clear, since
 * turning an upright page would ruin its reading. `scale` is pixels per point.
 */
export function contentTurn(ink: Raster, scale: number): Turn {
  return guessTurn(turnVotes(ink, scale)).turn;
}

/**
 * The decision from the counts. Which way the lines run is near certain; which side is up is weaker
 * (pages set in capitals give little, and ink packed under the lines of some forms points the wrong
 * way), so an unsure answer names the other candidate, for the scan reader to settle by reading a
 * sample both ways. Only a clear cue is taken as it is: a sideways page turned the wrong way round
 * ends up upside down. Upside down is never taken without that reading, since turning an upright
 * page would ruin it.
 */
export function guessTurn(v: TurnVotes): TurnGuess {
  const upright: TurnGuess = { turn: 0, sure: true, other: 0 };
  if (v.letters < 40) return upright;
  // Ink beyond the letters' core after (below, or right of) it against before it: above 1 means the
  // ascender side is after, so the tops of the letters point down or to the right.
  const r = v.afterInk / Math.max(1, v.beforeInk);
  if (v.down >= 2 * v.across && v.down >= 30) {
    const turn: Turn = r >= 1 ? 90 : 270;
    // The ink alone can come from underlines or box edges beside lines set in capitals, so it is
    // taken only when the runs that stick out on one side clearly agree with it.
    const [agree, against] = turn === 90 ? [v.right, v.left] : [v.left, v.right];
    const sure = (r >= 1.5 || r <= 1 / 1.5) && agree >= 2 * against && agree - against >= 5;
    return { turn, sure, other: turn === 90 ? 270 : 90 };
  }
  if (v.across < 2 * v.down) return upright;
  // Upright ink with hardly any run sticking out on a side (a form set in capitals, upside down
  // perhaps) says little, so a reading settles it.
  if (r <= 0.7) return v.above + v.below >= v.letters / 100 ? upright : { turn: 0, sure: false, other: 180 };
  if (r >= 1.5 && v.below >= v.above) return { turn: 180, sure: false, other: 0 };
  return { turn: 0, sure: false, other: 180 };
}

/** Blobs of ink the size and shape of letters (1.2 to 16pt, not long and thin like a rule or a dash run). */
function lettersOf(ink: Raster, scale: number): Letter[] {
  const lo = 1.2 * scale;
  const hi = 16 * scale;
  const letters: Letter[] = [];
  for (const b of blobs(ink)) {
    const w = b.x1 - b.x0 + 1;
    const h = b.y1 - b.y0 + 1;
    if (w > hi || h > hi || Math.max(w, h) < lo || Math.max(w, h) > 8 * Math.min(w, h)) continue;
    letters.push({ x0: b.x0, y0: b.y0, x1: b.x1 + 1, y1: b.y1 + 1, cx: (b.x0 + b.x1 + 1) / 2, cy: (b.y0 + b.y1 + 1) / 2, runs: b.runs });
  }
  return letters;
}

/**
 * The stretch of the page, across its lines, holding the most letters: rows `from` to `to` when its
 * lines run across, columns when they run down. A sample of text for reading a page both ways up.
 */
export function textBand(ink: Raster, scale: number, down: boolean): { from: number; to: number } {
  const extent = down ? ink.width : ink.height;
  const span = Math.min(extent, Math.max(Math.round(40 * scale), Math.round(extent / 8)));
  const count = new Float64Array(extent + 1);
  for (const l of lettersOf(ink, scale)) count[Math.min(extent - 1, Math.floor(down ? l.cx : l.cy)) + 1]++;
  for (let i = 1; i <= extent; i++) count[i] += count[i - 1];
  let from = 0;
  for (let i = 0; i + span <= extent; i++) if (count[i + span] - count[i] > count[from + span] - count[from]) from = i;
  return { from, to: from + span };
}

/** The counts behind contentTurn. */
export function turnVotes(ink: Raster, scale: number): TurnVotes {
  const letters = lettersOf(ink, scale);
  const votes: TurnVotes = { letters: letters.length, across: 0, down: 0, above: 0, below: 0, left: 0, right: 0, beforeInk: 0, afterInk: 0 };
  if (letters.length < 40) return votes;
  const sizes = letters.map((l) => Math.max(l.x1 - l.x0, l.y1 - l.y0)).sort((a, b) => a - b);
  const size = sizes[sizes.length >> 1];
  // Letters bucketed on a grid two letter sizes wide, so neighbours are found without comparing all pairs.
  const cell = Math.max(4, 2 * size);
  const cols = Math.ceil(ink.width / cell) + 1;
  const grid = new Map<number, number[]>();
  letters.forEach((l, i) => {
    const k = Math.floor(l.cy / cell) * cols + Math.floor(l.cx / cell);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  // Each letter joins its nearest neighbour's run when they sit side by side (or one above the other).
  const parent = letters.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const pairs: [number, number, boolean][] = [];
  const reach = 1.6 * size;
  for (let i = 0; i < letters.length; i++) {
    const a = letters[i];
    const gx = Math.floor(a.cx / cell);
    const gy = Math.floor(a.cy / cell);
    let best = -1;
    let bestD = reach * reach;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const j of grid.get((gy + dy) * cols + gx + dx) ?? []) {
          if (j === i) continue;
          const b = letters[j];
          const d = (a.cx - b.cx) ** 2 + (a.cy - b.cy) ** 2;
          if (d < bestD) (bestD = d), (best = j);
        }
    if (best < 0) continue;
    const b = letters[best];
    const ddx = Math.abs(a.cx - b.cx);
    const ddy = Math.abs(a.cy - b.cy);
    const rows = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    const columns = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    if (ddx > 1.5 * ddy && rows > 0.4 * Math.min(a.y1 - a.y0, b.y1 - b.y0)) (votes.across++, pairs.push([i, best, true]));
    else if (ddy > 1.5 * ddx && columns > 0.4 * Math.min(a.x1 - a.x0, b.x1 - b.x0)) (votes.down++, pairs.push([i, best, false]));
  }
  const vertical = votes.down > votes.across;
  for (const [i, j, across] of pairs) if (across !== vertical) parent[find(i)] = find(j);
  const runs = new Map<number, Letter[]>();
  letters.forEach((l, i) => {
    const r = find(i);
    const list = runs.get(r);
    if (list) list.push(l);
    else runs.set(r, [l]);
  });
  // Each run's letters' ink, counted row by row across the line (an underline beneath is not a
  // letter, so it does not count): the dense core is the x-height band (or the capitals); ink beyond it
  // on one side is ascenders and capitals, on the other descenders.
  for (const run of runs.values()) {
    if (run.length < 3) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of run) (x0 = Math.min(x0, l.x0)), (y0 = Math.min(y0, l.y0)), (x1 = Math.max(x1, l.x1)), (y1 = Math.max(y1, l.y1));
    const n = vertical ? x1 - x0 : y1 - y0;
    if (n < 4) continue;
    const profile = new Float64Array(n);
    for (const l of run)
      for (let k = 0; k < l.runs.length; k += 3) {
        const [y, from, to] = [l.runs[k], l.runs[k + 1], l.runs[k + 2]];
        if (!vertical) profile[y - y0] += to - from + 1;
        else for (let x = from; x <= to; x++) profile[x - x0]++;
      }
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, profile[i]);
    let first = 0;
    while (profile[first] < 0.4 * max) first++;
    let last = n - 1;
    while (profile[last] < 0.4 * max) last--;
    let before = 0;
    let after = 0;
    for (let i = 0; i < first; i++) before += profile[i];
    for (let i = last + 1; i < n; i++) after += profile[i];
    votes.beforeInk += before;
    votes.afterInk += after;
    // Only runs that clearly stick out more on one side count, so lines in capitals stay out of it.
    if (before > 1.5 * after && before > 0.05 * (before + after + max * (last - first + 1))) vertical ? votes.left++ : votes.above++;
    else if (after > 1.5 * before && after > 0.05 * (before + after + max * (last - first + 1))) vertical ? votes.right++ : votes.below++;
  }
  return votes;
}

/**
 * The raster turned counter-clockwise by `turn` degrees: content turned clockwise by that much on the
 * page as shown comes out upright. A quarter turn swaps width and height.
 */
export function turnUpright(r: Raster, turn: Turn): Raster {
  const { width: w, height: h, data } = r;
  if (turn === 0) return r;
  const out = new Uint8Array(w * h);
  if (turn === 180) {
    for (let i = 0, n = w * h; i < n; i++) out[n - 1 - i] = data[i];
    return { width: w, height: h, data: out };
  }
  // Upright (x', y') of a page h wide and w tall, from (x, y) as shown.
  for (let y2 = 0; y2 < w; y2++) {
    const row = y2 * h;
    if (turn === 90) for (let x2 = 0; x2 < h; x2++) out[row + x2] = data[x2 * w + (w - 1 - y2)];
    else for (let x2 = 0; x2 < h; x2++) out[row + x2] = data[(h - 1 - x2) * w + y2];
  }
  return { width: h, height: w, data: out };
}
