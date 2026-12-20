/**
 * Text set on its side: a table's column headings turned a quarter turn to fit a narrow column
 * ("WORKER LAST NAME" reading upward over a payroll column). Such text is never a blank someone types
 * on, so the text model leaves it out, but it names the cells under it; tableCells.ts reads it as a
 * cell's words.
 */
import type { Rect, SidewaysText } from './types';

/**
 * The run's box on the page and how it reads, from its transform in page units (pdf.js's
 * `Util.transform(viewport, item.transform)`), its text and its advance width. Null for upright,
 * upside-down or slanted text: only a quarter turn either way counts.
 */
export function sidewaysRun(m: readonly number[], str: string, width: number): SidewaysText | null {
  const text = str.replace(/\s+/g, ' ').trim();
  if (!text || width <= 0 || Math.abs(m[0]) > 0.01 || Math.abs(m[3]) > 0.01) return null;
  const size = Math.hypot(m[2], m[3]);
  if (size < 3) return null;
  // The baseline runs up the page (y falls as the text goes on) with the letters' tops to the left, or
  // down the page with their tops to the right.
  const up = m[1] < 0 && m[2] < 0;
  const down = m[1] > 0 && m[2] > 0;
  if (!up && !down) return null;
  const rect: Rect = up
    ? { x: m[4] - size * 0.8, y: m[5] - width, w: size, h: width }
    : { x: m[4] - size * 0.2, y: m[5], w: size, h: width };
  return { text, rect, fontSize: size, up };
}
