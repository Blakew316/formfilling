/**
 * Pages whose text runs sideways or upside down (a form scanned or saved turned, a page set to /Rotate the
 * wrong way) are shown turned so their text reads upright; otherwise no blank on them can be found.
 *
 * The turn lives in the view only. Every place that draws or reads a page asks for the same viewport
 * (viewportOf), so rendering, detection, blank and widget positions, typing and export all agree, and the
 * file is never rewritten: sealed and password-protected files turn too. Export maps answers back through
 * the turned view, so they land on the original page the right way round.
 * No pdf.js runtime here (only its types), so the choice is tested directly.
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import { multiply } from '../engine/geometry';
import type { Turn } from '../engine/pages';
import type { Matrix } from '../engine/types';

/** Characters by the clockwise turn that makes them read upright: 0 is text already upright. */
export type TurnCounts = Record<Turn, number>;

/** Fewer characters than this say too little about which way a page reads. */
export const MIN_TURN_CHARS = 40;

/** A page turns when more than this share of its text is not upright. */
const NOT_UPRIGHT_SHARE = 0.6;

/** Text further than this (degrees) from a quarter turn is slanted on purpose (a stamp, a watermark) and says nothing. */
const SLACK = 15;

/** The page as the app shows it: the file's own rotation plus the turn chosen for its text. */
export function viewportOf(page: PDFPageProxy, scale: number, turn = 0) {
  return page.getViewport({ scale, rotation: (page.rotate + turn) % 360 });
}

interface TextRun {
  str?: string;
  transform?: number[];
}

/**
 * Counts each run's characters by the turn that would make it upright. `view` maps PDF user space to the page
 * as the file shows it (the default viewport's transform). Tiny text (under 3 points) is ignored, as it is for
 * telling scans apart.
 */
export function turnCounts(items: readonly unknown[], view: Matrix): TurnCounts {
  const counts: TurnCounts = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (const raw of items) {
    const it = raw as TextRun;
    if (!it.str || !it.transform) continue;
    const m = multiply(view, it.transform as Matrix);
    if (Math.hypot(m[2], m[3]) < 3) continue;
    // Direction of the baseline on screen, clockwise from rightward (y grows downward).
    const angle = ((Math.atan2(m[1], m[0]) * 180) / Math.PI + 360) % 360;
    const quarter = (Math.round(angle / 90) * 90) % 360;
    const off = Math.abs(angle - quarter);
    if (Math.min(off, 360 - off) > SLACK) continue;
    const turn = ((360 - quarter) % 360) as Turn;
    counts[turn] += it.str.replace(/\s+/g, '').length;
  }
  return counts;
}

/**
 * The clockwise turn that makes a page read upright: 0 unless there is text enough, more than 60% of it is not
 * upright, and one direction holds more of it than upright does (a sideways caption in a margin turns nothing).
 */
export function chooseTurn(counts: TurnCounts): Turn {
  const total = counts[0] + counts[90] + counts[180] + counts[270];
  if (total < MIN_TURN_CHARS || total - counts[0] <= total * NOT_UPRIGHT_SHARE) return 0;
  let best: Turn = 90;
  for (const t of [180, 270] as const) if (counts[t] > counts[best]) best = t;
  return counts[best] > counts[0] ? best : 0;
}
