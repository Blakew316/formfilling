/**
 * What the printed words round a blank say about it, for Step by step's titles. A checkbox's own caption is
 * the word beside it ("Yes"), which says nothing on its own; Step by step asks the question the form prints
 * ("Been evicted from a tenancy or left owing money?") and offers the answers as buttons. A blank detection
 * found no name for would be titled "Blank"; the words printed with it ("Received on ____ (date)") name it.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Rect } from '../engine/types';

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

/** What a blank's printed words call it, and the words before it when the name came from a bracketed hint. */
export interface PrintedName {
  name: string;
  before: string;
}

/** Underscores typed as a blank: three or more in a row. */
const UNDERSCORES = /_{3,}/g;
/** How far before or after a ruled blank its words may be printed, in points. */
const BEFORE_GAP = 60;
const AFTER_GAP = 30;

/**
 * The name the printed words give a blank: a bracketed hint printed right after it ("____ (date)" is
 * "Date"), else the words printed before it on its line, back to the blank before ("Phone: ____" is
 * "Phone"). A blank typed as underscores is found inside its line by where the underscores sit along it.
 * Null when nothing printed names it.
 */
export function printedName(blank: { rect: Rect; baseline: number }, lines: readonly TextLine[]): PrintedName | null {
  const r = blank.rect;
  const mid = r.x + r.w / 2;
  const row = lines.filter((l) => Math.abs(l.baseline - blank.baseline) <= 3);
  const holder = row.find((l) => l.x <= mid && l.right >= mid && /_{3,}/.test(l.text));
  if (holder) {
    // Where each run of underscores sits, taking every character as wide as the line's average.
    const each = (holder.right - holder.x) / Math.max(1, holder.text.length);
    const groups = [...holder.text.matchAll(UNDERSCORES)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
    const off = (g: { start: number; end: number }) => Math.abs(holder.x + ((g.start + g.end) / 2) * each - mid);
    const at = groups.reduce((best, g, i) => (off(g) < off(groups[best]) ? i : best), 0);
    const before = holder.text.slice(at > 0 ? groups[at - 1].end : 0, groups[at].start);
    const after = holder.text.slice(groups[at].end, groups[at + 1]?.start);
    return named(before, after);
  }
  const before = row.filter((l) => l.right <= r.x + 2 && r.x - l.right <= BEFORE_GAP).sort((a, b) => b.right - a.right)[0];
  const after = row.filter((l) => l.x >= r.x + r.w - 2 && l.x - (r.x + r.w) <= AFTER_GAP).sort((a, b) => a.x - b.x)[0];
  return named(before?.text ?? '', after?.text ?? '');
}

/** The name from the words before a blank and after it; the words before are kept when the name is the hint after. */
function named(before: string, after: string): PrintedName | null {
  const hint = /^\s*\(([^()]{1,40})\)/.exec(after)?.[1].trim() ?? '';
  const lead = lastWords(before);
  const name = /[a-z]{2}/i.test(hint) ? hint : lead;
  if (!name) return null;
  // Words before worth showing over the hint's name: "Received on", not "at".
  const context = name === hint && lead.length >= 4 ? lead : '';
  return { name: name[0].toUpperCase() + name.slice(1), before: context };
}

/** The last few printed words before a blank, without bracketed asides, underscores or the colon that ends them. */
function lastWords(text: string): string {
  const plain = text.replace(/\([^()]*\)/g, ' ').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s:;,.\-–]+$/, '');
  const words = plain.split(' ').filter(Boolean).slice(-6).join(' ');
  return /[a-z]{2}/i.test(words) ? words : '';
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

/** Reads a page's lines from the PDF (pdf.js text content, turned to the page's top-left points). */
export async function pageLines(proxy: PDFDocumentProxy, pageIndex: number): Promise<TextLine[]> {
  const page = await proxy.getPage(pageIndex + 1);
  const view = page.getViewport({ scale: 1 });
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
