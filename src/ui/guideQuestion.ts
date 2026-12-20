/**
 * The question a checkbox answers, read from the printed words round it. A checkbox's own caption is the
 * word beside it ("Yes"), which says nothing on its own; Step by step asks the question the form prints
 * ("Been evicted from a tenancy or left owing money?") and offers the answers as buttons.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Rect } from '../engine/types';
import { viewportOf } from '../pdf/orient';

/** A run of printed words on one line, in page points from the top left, as fields are. */
export interface TextLine {
  x: number;
  right: number;
  baseline: number;
  text: string;
}

/** How far above a checkbox its question may be printed, in points: the line or two over it. */
const ABOVE = 30;

/** The text up to and including its first question mark ("Pets? If yes, describe" asks "Pets?"). */
function cut(text: string): string {
  const i = text.indexOf('?');
  return text.slice(0, i + 1).replace(/\s+/g, ' ').trim();
}

/**
 * The question printed for a checkbox `box`: before it on its own line, else on the nearest line just over
 * it across the same column, as a line ending in a question mark. Empty when the form prints none.
 */
export function questionFor(box: Rect, lines: readonly TextLine[]): string {
  const bottom = box.y + box.h;
  const before = lines
    .filter((l) => Math.abs(l.baseline - bottom) <= 3 && l.right <= box.x + 2 && l.text.includes('?'))
    .sort((a, b) => b.right - a.right)[0];
  if (before) return cut(before.text);
  const over = lines
    .filter((l) => l.baseline < box.y + 1 && box.y - l.baseline <= ABOVE && l.x <= box.x + box.w + 40 && l.right >= box.x - 40 && l.text.includes('?'))
    .sort((a, b) => b.baseline - a.baseline)[0];
  return over ? cut(over.text) : '';
}

interface Run {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/**
 * The page's printed words, joined into lines: runs within 2pt of one baseline are one row, read left to
 * right (a run printed a hair higher still reads after the word before it), and runs on a row close enough
 * to read as one phrase are one line.
 */
export function linesOf(runs: readonly { x: number; baseline: number; width: number; size: number; text: string }[]): TextLine[] {
  const rows: { x: number; baseline: number; width: number; size: number; text: string }[][] = [];
  for (const r of runs.filter((r) => r.text.trim()).sort((a, b) => a.baseline - b.baseline)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(r.baseline - row[0].baseline) <= 2) row.push(r);
    else rows.push([r]);
  }
  const out: TextLine[] = [];
  for (const row of rows) {
    let line: (TextLine & { size: number }) | null = null;
    for (const r of row.sort((a, b) => a.x - b.x)) {
      const gap = line ? r.x - line.right : Infinity;
      if (line && gap < Math.max(6, r.size * 1.2)) {
        line.text += (gap > r.size * 0.15 && !line.text.endsWith(' ') ? ' ' : '') + r.text;
        line.right = Math.max(line.right, r.x + r.width);
      } else {
        if (line) out.push(line);
        line = { x: r.x, right: r.x + r.width, baseline: r.baseline, text: r.text, size: r.size };
      }
    }
    if (line) out.push(line);
  }
  return out.map(({ x, right, baseline, text }) => ({ x, right, baseline, text }));
}

/**
 * Reads a page's lines from the PDF (pdf.js text content, turned to the page's top-left points). `turn` is the
 * page's turn in the view (PageInfo), so lines and fields share one set of points.
 */
export async function pageLines(proxy: PDFDocumentProxy, pageIndex: number, turn?: number): Promise<TextLine[]> {
  const page = await proxy.getPage(pageIndex + 1);
  const view = viewportOf(page, 1, turn);
  const content = await page.getTextContent();
  const runs = (content.items as Run[])
    .filter((it) => typeof it.str === 'string')
    .map((it) => {
      const [x, baseline] = view.convertToViewportPoint(it.transform[4], it.transform[5]);
      const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
      return { x, baseline, width: it.width, size, text: it.str };
    });
  return linesOf(runs);
}
