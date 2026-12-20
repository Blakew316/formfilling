/**
 * Where a blank sits in the document's outline, for telling twins apart (titles.ts): the heading its row is
 * set in under ("Applicant's Previous Address:" over indented rows), and the part of the document it is in
 * ("C. Representation and Marketing"). Both read printed words only.
 */
import type { Candidate } from './detect';
import { upperFirst, type Piece } from './rowText';

/** One page's blanks and printed words, as titles.ts reads them. */
interface Page {
  fields: Candidate[];
  pieces: Piece[];
}

interface Heading {
  x0: number;
  text: string;
}

/** Words compared without case or punctuation (a question mark kept: "Neutered?" asks). */
export const norm = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}?]+/gu, ' ').trim();

/**
 * The heading each blank's row is set in under: the nearest row above whose start is further left
 * ("Applicant's Previous Address:" over the indented rows of that address). A heading still open at the
 * page's last blank goes on over the page break. Running headers and footers (a blank that recurs on
 * every page) neither open nor close one. A blank on a heading's own row after its first caption
 * ("Apt. No." on the address line) is under that row's words.
 */
export function headings(pages: Page[]): Map<Candidate, { text: string; over: boolean }> {
  const out = new Map<Candidate, { text: string; over: boolean }>();
  let carried: Heading[] = [];
  for (const { fields, pieces } of pages) {
    const marks = new Set(fields.filter((f) => f.repeatKey).map((f) => Math.round(f.baseline)));
    const running = (y: number) => [...marks].some((m) => Math.abs(m - y) < 3);
    const rows: { y: number; x0: number; text: string; fields: Candidate[]; count: number }[] = [];
    for (const p of [...pieces].sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0)) {
      if (!/\p{L}/u.test(p.text)) continue;
      const row = rows.find((r) => Math.abs(r.y - p.baseline) < 2.5);
      if (row) {
        row.count++;
        if (p.x0 < row.x0) [row.x0, row.text] = [p.x0, p.text];
      } else rows.push({ y: p.baseline, x0: p.x0, text: p.text, fields: [], count: 1 });
    }
    // Table cells sit in columns, not under an indented heading: their part of the page names them.
    for (const f of fields.filter((x) => !x.repeatKey && x.source !== 'cell')) {
      const row = rows.find((r) => Math.abs(r.y - f.baseline) < 3.5);
      if (row) {
        row.fields.push(f);
        if (f.rect.x < row.x0 - 1) [row.x0, row.text] = [f.rect.x, ''];
      } else rows.push({ y: f.baseline, x0: f.rect.x, text: '', fields: [f], count: 0 });
    }
    rows.sort((a, b) => a.y - b.y);
    let stack = [...carried];
    let last = carried;
    for (const row of rows) {
      if (running(row.y)) continue;
      while (stack.length && stack[stack.length - 1].x0 >= row.x0 - 8) stack.pop();
      const parent = stack[stack.length - 1];
      const own = headingText(row.text);
      for (const f of row.fields) {
        // The row's words lead it unless they are its own caption ("If yes, Name:" before a name).
        const lead = own && !norm(own).includes(norm(f.caption)) && f.rect.x > row.x0 + 1 ? own : '';
        if (parent) out.set(f, { text: parent.text, over: true });
        else if (lead) out.set(f, { text: lead, over: false });
      }
      // A row of column captions ("CITY  STATE  ZIP") heads the cells under it, not the rows after.
      if (own && (row.fields.length || row.count < 2)) stack.push({ x0: row.x0, text: own });
      if (row.fields.length) last = [...stack];
    }
    carried = last;
  }
  return out;
}

/**
 * The part of the document each blank is in: the last heading above it, lettered ("C. Representation and
 * Marketing", read without its letter) or set alone on its row in other type and closed by a colon
 * ("Acknowledgement & Representation:"), or a title set larger than the page's text ("AUTHORIZATION TO
 * RELEASE INFORMATION" over "RELATED TO…", read as one) that starts a part of its own; carried over page
 * breaks. Rows that hold a blank are never headings, and running headers are not in any part.
 */
export function parts(pages: Page[]): Map<Candidate, string> {
  const out = new Map<Candidate, string>();
  let part = '';
  // Headings over the document's first blank are its own title, which every blank is under alike.
  let seen = false;
  for (const { fields, pieces } of pages) {
    const sizes = pieces.map((p) => p.fontSize).sort((a, b) => a - b);
    const body = sizes[Math.floor(sizes.length / 2)] ?? 0;
    // The type most of the page is set in; a heading in other type stands out from it.
    const chars = new Map<string, number>();
    for (const p of pieces) chars.set(p.seg.fonts[0], (chars.get(p.seg.fonts[0]) ?? 0) + p.text.length);
    const plain = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0];
    const marks: { y: number; text: string; big: boolean }[] = [];
    for (const p of [...pieces].sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0)) {
      if (fields.some((f) => Math.abs(f.baseline - p.baseline) < 3)) continue;
      const text = p.text.replace(/[:\s]+$/, '').trim();
      const count = text.split(/\s+/).length;
      // A lettered heading stands alone on its row; "1. OCCUPATION  EMPLOYER" is a row of numbered captions.
      const alone = !pieces.some((o) => o !== p && Math.abs(o.baseline - p.baseline) < 2.5);
      const lettered = alone && /^(?:[A-Z]|[IVX]{1,4}|\d{1,2})\.\s+\p{Lu}/u.test(text) && count <= 8 && !text.includes('_');
      const big = p.fontSize >= body * 1.2 && count <= 12 && /\p{L}{3}/u.test(text);
      const marked = alone && /:\s*$/.test(p.text) && count <= 6 && p.seg.fonts[0] !== plain && /\p{L}{3}/u.test(text);
      if (!lettered && !big && !marked) continue;
      const prev = marks[marks.length - 1];
      if (big && prev?.big && p.baseline - prev.y < p.fontSize * 1.6) [prev.text, prev.y] = [`${prev.text} ${text}`, p.baseline];
      else marks.push({ y: p.baseline, text: lettered && !big ? text.replace(/^\S+\s+/, '') : text, big });
    }
    for (const f of [...fields].sort((a, b) => a.baseline - b.baseline)) {
      while (marks.length && marks[0].y < f.baseline - 3) {
        const mark = marks.shift()!;
        if (seen) part = mark.text;
      }
      if (part && !f.repeatKey) out.set(f, part);
      seen ||= !f.repeatKey;
    }
    if (marks.length && seen) part = marks[marks.length - 1].text;
  }
  return out;
}

/** A row's leading words read as a heading: short, without its colon or a closing "is". */
export function headingText(text: string): string {
  const t = text
    .replace(/_+/g, ' ')
    .replace(/[:\s]+$/, '')
    .replace(/\s+(?:is|are)$/i, '')
    .replace(/^the\s+/i, '')
    // A heading's letter or number ("A. PET AUTHORIZATION") orders the form; it names nothing.
    .replace(/^(?:[A-Z]|[IVX]{1,4}|\d{1,2})\.\s+(?=\p{Lu}\p{L})/u, '')
    .trim();
  return t && /\p{L}{2}/u.test(t) && t.split(/\s+/).length <= 8 ? upperFirst(t) : '';
}
