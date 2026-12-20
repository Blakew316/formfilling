/**
 * Tells apart blanks whose printed words repeat, so each step of the guide says which one it is (the
 * guide's title, src/ui/guideSteps.ts stepTitle, shows a blank's section when its caption repeats):
 *  - rows printed again and again with the same captions ("Name: ___ Relationship: ___ Age: ___" four
 *    times, or a block of three rows twice) are numbered after what they list ("Person 1", "Pet 2");
 *  - a Yes / No box in a table is named by its row and the column heading over it ("Pet 1 · Neutered?"),
 *    and a pair on a row of its own by the question printed just over it;
 *  - a blank captioned only "to" or "on" takes the caption of the blank before it ("Employed from");
 *  - a caption that repeats under different headings carries the heading its rows are set in under
 *    ("Applicant's Previous Address:"), over a page break too, or else the words that lead its row;
 *  - twins left in different parts of the document say the part ("Representation and Marketing").
 * Only `section` changes, and only to tell blanks apart: nothing here moves a blank or changes its kind.
 */
import { blankLabel } from './blanks';
import type { Candidate } from './detect';
import { upperFirst, type Piece } from './rowText';
import { nounOf } from './ruleWords';
import { headingText, headings, norm, parts } from './titleParts';

/** One page's blanks and printed words (answers already written in left out: they never name a blank). */
export interface TitlePage {
  fields: Candidate[];
  pieces: Piece[];
}

interface Row {
  y: number;
  fields: Candidate[];
}

/** The words a step is named by before its section, as stepTitle reads them. */
const nameOf = (f: Candidate) => norm(f.caption?.trim() || (!f.label.trim() && f.kind !== 'signature' && f.kind !== 'initials' ? f.section : '') || blankLabel(f));
/** A checkbox printed beside a bare Yes or No. */
const ANSWER = /^(?:y|n|yes|no)$/i;
const answer = (f: Candidate) => (f.kind === 'check' && ANSWER.test((f.caption ?? f.label).trim()) ? (f.caption ?? f.label).trim()[0].toLowerCase() : '');
/** Captions that only join a blank to the one before it ("from ___ to ___"). */
export const JOINER = /^(?:to|on|at|from|through|thru|until|and)$/i;
/** Most room between two copies of a repeated row; a block of rows may take 24pt a row more. */
const ROW_GAP = 48;
/**
 * Someone else's to fill, so no twin of the signer's blanks. A co-signer's line in the signer's own stack still
 * counts: the rows of the stack are numbered as they stand, and what is left to fill on each keeps its name.
 */
const theirs = (f: Candidate) => !!f.otherParty && !f.coSigner;

/** Sets the sections that tell repeated blanks apart, across the whole document. */
export function tellApart(pages: TitlePage[]): void {
  for (const page of pages) numberRows(page);
  for (const page of pages) tableChecks(page);
  for (const page of pages) questionsOver(page);
  for (const page of pages) joiners(page);
  const groups = headings(pages);
  for (const page of pages) for (const [f, q] of answersAbove(page)) groups.set(f, { text: q, over: true });
  const all = pages.flatMap((p) => p.fields).filter((f) => !theirs(f));
  const byName = new Map<string, Candidate[]>();
  for (const f of all) byName.set(nameOf(f), [...(byName.get(nameOf(f)) ?? []), f]);
  const add = new Map<Candidate, string>();
  for (const members of byName.values()) {
    if (members.length < 2) continue;
    for (const f of members) {
      const g = groups.get(f);
      if (!g || norm(f.section).includes(norm(g.text))) continue;
      // Said when a twin under the same section sits elsewhere; a heading is also said for a blank with no
      // section at all, whose caption is shared, but the words of its own row only to tell twins apart.
      const twins = members.filter((o) => o !== f && norm(o.section) === norm(f.section));
      const apart = twins.some((o) => norm(groups.get(o)?.text) !== norm(g.text));
      if (apart || (g.over && !f.section?.trim())) add.set(f, g.text);
    }
  }
  for (const [f, g] of add) f.section = f.section?.trim() ? `${f.section} · ${g}` : g;
  // Twins still named alike in different parts of the document (the application's signature and the
  // release form's) say the part's heading.
  const part = parts(pages);
  const byTitle = new Map<string, Candidate[]>();
  for (const f of all) byTitle.set(title(f), [...(byTitle.get(title(f)) ?? []), f]);
  for (const twins of byTitle.values()) {
    if (new Set(twins.map((f) => part.get(f) ?? '')).size < 2) continue;
    for (const f of twins) {
      const p = part.get(f);
      if (p && !norm(f.section).includes(norm(p))) f.section = f.section?.trim() ? `${f.section} · ${p}` : p;
    }
  }
}

/** Blanks grouped into rows by their baseline, top to bottom, each row left to right. */
function rowsOf(fields: Candidate[]): Row[] {
  const rows: Row[] = [];
  for (const f of [...fields].sort((p, q) => p.baseline - q.baseline)) {
    const row = rows[rows.length - 1];
    if (row && f.baseline - row.y < 2.5) row.fields.push(f);
    else rows.push({ y: f.baseline, fields: [f] });
  }
  for (const row of rows) row.fields.sort((p, q) => p.rect.x - q.rect.x);
  return rows;
}

const title = (f: Candidate) => `${nameOf(f)}|${norm(f.section)}`;

/** Two rows set out alike: as many blanks, at about the same places (a line may start a little later after a longer caption). */
function sameShape(a: Row, b: Row): boolean {
  return a.fields.length === b.fields.length && a.fields.every((f, i) => Math.abs(f.rect.x - b.fields[i].rect.x) < 12);
}

/** Two rows whose blanks have the same captions, or the same captions and sections (`whole`). */
function sameRow(a: Row, b: Row, whole: boolean): boolean {
  return sameShape(a, b) && a.fields.every((f, i) => (whole ? title(f) === title(b.fields[i]) : nameOf(f) === nameOf(b.fields[i])));
}

/**
 * Rows printed again and again: a run of rows, or of blocks of up to eight rows, that read the same and
 * repeat at an even step. When each block opens with its own words ("Applicant's Current Address:", then
 * "Applicant's Previous Address:" over the same rows, the last row free to differ: "Start Date" against
 * "Employed from … to"), those words name its rows; otherwise each copy is
 * numbered after what the rows list, but only where nothing tells the copies apart yet. A section the
 * copies shared (a heading over them all) gives way; one printed on the row itself ("Neutered?") stays
 * after the name.
 */
function numberRows({ fields, pieces }: TitlePage): void {
  const rows = rowsOf(fields.filter((f) => !theirs(f) && !f.repeatKey));
  for (let i = 0; i < rows.length; i++) {
    for (let p = 1; p <= 8 && i + 2 * p <= rows.length; p++) {
      const step = rows[i + p].y - rows[i].y;
      if (step > Math.max(ROW_GAP, p * 24)) continue;
      // Blocks named by their own opening words may differ in that row and, three rows or more, in their last.
      const loose = (r: number, whole: boolean) => !whole && (r === 0 || (r === p - 1 && p >= 3));
      const alike = (a: number, b: number, whole: boolean) =>
        Array.from({ length: p }, (_, r) => r).every(
          (r) =>
            (loose(r, whole) ? r > 0 || sameShape(rows[a + r], rows[b + r]) : sameRow(rows[a + r], rows[b + r], whole)) &&
            Math.abs(rows[b + r].y - rows[a + r].y - step) < Math.max(3, step * 0.25),
        );
      const run = (whole: boolean) => {
        let n = 1;
        while (i + (n + 1) * p <= rows.length && alike(i + (n - 1) * p, i + n * p, whole)) n++;
        return n;
      };
      // Blocks that each open with their own words, else copies that read the same throughout.
      let copies = p > 1 ? run(false) : 1;
      const starts = Array.from({ length: copies }, (_, c) => rows[i + c * p]);
      const named = starts.map((r) => headingText(r.fields[0].caption ?? ''));
      const own = copies > 1 && named.every((n) => n) && new Set(named.map(norm)).size === copies;
      if (!own) copies = run(true);
      // Rows of nothing but boxes are a list of questions, each printed by its own row, not copies.
      if (copies < 2 || rows.slice(i, i + p).every((r) => r.fields.every((f) => f.kind === 'check'))) continue;
      const noun = own ? '' : nounFor(rows[i], pieces);
      for (let c = 0; c < copies; c++) {
        const name = own ? named[c] : `${noun} ${c + 1}`;
        for (const row of rows.slice(i + c * p, i + (c + 1) * p)) {
          for (const f of row.fields) {
            if (own && f === starts[c].fields[0]) continue;
            const kept = f.section?.trim() && printedOn(f.section, row.y, pieces) ? f.section.trim() : '';
            f.section = kept ? `${name} · ${kept}` : name;
          }
        }
      }
      i += copies * p - 1;
      break;
    }
  }
}

/** True when the words are printed on the row at baseline y. */
function printedOn(words: string, y: number, pieces: Piece[]): boolean {
  const want = norm(words);
  return !!want && pieces.some((p) => Math.abs(p.baseline - y) < 3.5 && norm(p.text).includes(want));
}

/**
 * What repeated rows list: whose caption it is ("Co-applicant's name" gives "Co-applicant"), the signer a
 * signature line names ("Tenant"), the thing the lead-in printed just above lists ("Name all other
 * persons…" gives "Person"), or the heading just above them set larger than their words ("PERSONAL
 * REFERENCES" gives "Personal reference", "VEHICLE INFORMATION" "Vehicle"); "Row" when nothing says.
 */
function nounFor(row: Row, pieces: Piece[]): string {
  const first = row.fields[0];
  const caption = (first.caption ?? first.label).trim();
  const owner = /^(.+?)['’]s\b/.exec(caption)?.[1];
  if (owner && owner.split(/\s+/).length <= 3) return upperFirst(owner);
  const role = (first.kind === 'signature' || first.kind === 'initials') && /^[\p{L}-]+(?: [\p{L}-]+)?$/u.test(caption) && !/^(?:signature|initials?|sign here)$/i.test(caption);
  if (role) return upperFirst(caption);
  const above = pieces.filter((p) => p.baseline < row.y - 4 && row.y - p.baseline < p.fontSize * 3.2).sort((p, q) => q.baseline - p.baseline);
  for (const p of above) {
    const noun = nounOf(p.text);
    if (noun !== 'Row') return noun;
  }
  // Larger than the text around it: the row's own captions and the words just above.
  const small = Math.min(...[...pieces.filter((p) => Math.abs(p.baseline - row.y) < 3.5), ...above].map((p) => p.fontSize));
  const heading = above.find((p) => p.fontSize >= small * 1.2)?.text.split(/\s*(?:&|\band\b|\/)\s*/i)[0];
  const words = heading?.replace(/\s+(?:information|details|history|data)$/i, '').trim().split(/\s+/) ?? [];
  if (!words.length || words.length > 3 || !words.every((w) => /^\p{L}+$/u.test(w))) return 'Row';
  const last = words[words.length - 1].toLowerCase();
  words[words.length - 1] = /ies$/.test(last) ? `${last.slice(0, -3)}y` : /[^s]s$/.test(last) ? last.slice(0, -1) : last;
  return upperFirst(words.join(' ').toLowerCase());
}

/**
 * A Yes / No box in a table, with nothing on its row saying what it answers: named by the column heading
 * printed over its pair of boxes (a heading set on two lines read whole) and by its row's number, taken
 * from the blank that starts the row ("Pet 1 · Neutered?").
 */
function tableChecks({ fields, pieces }: TitlePage): void {
  for (const box of fields) {
    const word = answer(box);
    // Only on a numbered row of a table, and only when no words printed on the row name it already (a
    // lead-in over the whole table does not).
    const row = fields.find((o) => o.kind !== 'check' && Math.abs(o.baseline - box.baseline) < 3 && o.rect.x < box.rect.x && /\s\d+$/.test(o.section ?? ''))?.section?.trim();
    if (!word || !row || (box.section?.trim() && printedOn(box.section, box.baseline, pieces))) continue;
    const mate = fields
      .filter((o) => o !== box && answer(o) && answer(o) !== word && Math.abs(o.baseline - box.baseline) < 3 && Math.abs(o.rect.x - box.rect.x) < 90)
      .sort((p, q) => Math.abs(p.rect.x - box.rect.x) - Math.abs(q.rect.x - box.rect.x))[0];
    const pair = mate ? [box, mate] : [box];
    const x0 = Math.min(...pair.map((f) => f.rect.x)) - 8;
    const x1 = Math.max(...pair.map((f) => f.rect.x + f.rect.w)) + 8;
    const head = headingOver(fields, pieces, x0, x1, box.baseline);
    if (head) box.section = `${row} · ${head}`;
  }
}

/**
 * The words printed over a column: on the nearest row above with words there and no blank or box of its
 * own there (rows of the table itself are passed over), and on the row just over that one when the
 * heading takes two lines. Bare Yes / No labels are not a heading.
 */
function headingOver(fields: Candidate[], pieces: Piece[], x0: number, x1: number, y: number): string {
  const inColumn = (p: Piece) =>
    words(p).filter((w) => (w.x0 + w.x1) / 2 >= x0 && (w.x0 + w.x1) / 2 <= x1 && !ANSWER.test(w.text) && /\p{L}/u.test(w.text));
  const ruled = (b: number) => fields.some((f) => Math.abs(f.baseline - b) < 3 && f.rect.x < x1 && f.rect.x + f.rect.w > x0);
  const above = pieces.filter((p) => p.baseline < y - 4 && y - p.baseline < 100).sort((p, q) => q.baseline - p.baseline);
  for (const p of above) {
    if (ruled(p.baseline) || !inColumn(p).length) continue;
    const row = (b: number) => above.filter((q) => Math.abs(q.baseline - b) < 2).flatMap(inColumn);
    // A heading's first line sits within its column ("Rabies" over "Shots Current?"); a lead-in runs on past it.
    const over = above.find(
      (q) => q.baseline < p.baseline - 4 && p.baseline - q.baseline < p.fontSize * 1.6 && !ruled(q.baseline) && q.x0 >= x0 - 20 && q.x1 <= x1 + 20 && inColumn(q).length,
    );
    return [...(over ? row(over.baseline) : []), ...row(p.baseline)].map((w) => w.text).join(' ');
  }
  return '';
}

/**
 * A Yes / No box on a row of its own under the question it answers ("Been evicted…? If yes, explain" over
 * "☐ Yes ☐ No"), alone or with its pair: named by that question, read up to its question mark, when
 * nothing named it by one. The question starts over the boxes; a row of column headings that only runs
 * over them ("Neutered? Bite History?") does not ask it.
 */
function questionsOver({ fields, pieces }: TitlePage): void {
  for (const box of fields) {
    const word = answer(box);
    if (!word || /\?\s*$/.test(box.section ?? '')) continue;
    const mate = fields.find((o) => o !== box && answer(o) && answer(o) !== word && Math.abs(o.baseline - box.baseline) < 3 && Math.abs(o.rect.x - box.rect.x) < 90);
    const left = Math.min(box.rect.x, mate?.rect.x ?? box.rect.x);
    const asked = pieces
      .filter((p) => p.baseline < box.baseline - 4 && box.baseline - p.baseline < p.fontSize * 1.8 && p.text.includes('?') && Math.abs(p.x0 - left) <= 12)
      .sort((p, q) => q.baseline - p.baseline)[0];
    if (asked) box.section = asked.text.slice(0, asked.text.indexOf('?') + 1).replace(/\s+/g, ' ').trim();
  }
}

/** A piece's words with where each starts and ends. */
function words(p: Piece): { text: string; x0: number; x1: number }[] {
  const out: { text: string; x0: number; x1: number }[] = [];
  for (const m of p.text.matchAll(/\S+/g)) {
    const a = p.start + m.index;
    const b = a + m[0].length - 1;
    out.push({ text: m[0], x0: p.seg.x0[a] ?? p.x0, x1: p.seg.x1[b] ?? p.x1 });
  }
  return out;
}

/** A blank captioned only "to" or "on" is read with the blank before it on its row: "Employed from … to". */
function joiners({ fields }: TitlePage): void {
  for (const f of fields) {
    if (f.section?.trim() || !JOINER.test((f.caption ?? '').trim())) continue;
    const before = fields
      .filter((o) => o !== f && o.kind !== 'check' && Math.abs(o.baseline - f.baseline) < 3 && o.rect.x < f.rect.x)
      .sort((p, q) => q.rect.x - p.rect.x)[0];
    const lead = before?.caption?.trim() || before?.label.trim();
    if (lead && !JOINER.test(lead)) f.section = lead;
  }
}

/**
 * "If yes, explain" lines go with the Yes / No question just above them: the question its boxes answer,
 * when the boxes are named by one, within three lines over the first line.
 */
function answersAbove({ fields }: TitlePage): Map<Candidate, string> {
  const out = new Map<Candidate, string>();
  for (const f of fields) {
    if (f.kind === 'check' || !/^if (?:yes|so|no)\b/i.test((f.caption ?? '').trim())) continue;
    const box = fields
      .filter((o) => answer(o) && o.section?.trim() && o.baseline < f.baseline - 2 && f.baseline - o.baseline < 40)
      .sort((p, q) => q.baseline - p.baseline)[0];
    if (box) out.set(f, box.section!.trim());
  }
  // Every line of the answer goes with the first line's question.
  for (const f of fields) {
    if (out.has(f) || !/^line \d+$/.test(f.section ?? '')) continue;
    const first = fields.find((o) => out.has(o) && o.caption === f.caption && o.baseline < f.baseline && f.baseline - o.baseline < 60);
    if (first) out.set(f, out.get(first)!);
  }
  return out;
}
