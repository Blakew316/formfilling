/**
 * Whose detail a blank on an application asks for, read from the rows printed above it.
 *
 * Applications ask about several people in turn: the applicant, then a landlord, an employer, an emergency
 * contact, the other occupants. A row such as "Email: ____" belongs to the last person named above it in
 * its group of rows ("Landlord or Property Manager's Name:", "Employment Verification Contact:"), so a blank
 * there is not the signer's however plainly it asks for an email. A group ends at a gap, at a rule drawn
 * across the page or at a heading row; one that runs off the bottom of a page goes on at the top of the next.
 * A blank after "If yes," answers the question above it ("Is Applicant represented by an agent?").
 *
 * Several lines for one role ("Tenant", "Tenant", "Tenant") are the signer's only once: the first stays the
 * signer's and the rest are offered. A signature line among them is another signer's outright where the page
 * shows it: set right under the one before it, or beside it under a caption that names who signs, with
 * nothing printed between the two but their captions. Where words come before, between or after them (a
 * clause, a statement, another party's name or heading) each line closes its own text and stays offered: the
 * same person may sign both. A line already signed counts for no one, so the first still open is the signer's.
 *
 * Some blanks are not the signer's to fill at all (otherParty): another party's signature line, the date
 * beside it and the rows of its block ("Or signed for Landlord …: By ____ Printed Name ____"), another
 * signer's line in the signer's own stack and its date, the rows under a heading that sets them aside
 * ("For Landlord's Use:", "Office Use Only") and a receipt stamp ("Received on ____ at ____"). Called by
 * detect.ts for each page in order, before signature blocks are built.
 */
import { captionLabel } from './classify';
import type { Candidate } from './detect';
import { OWN_KINDS } from './naming';
import type { Piece } from './rowText';
import type { FieldKind, Rect, Rules } from './types';

/** Kinds the signer's saved details answer. */
const PROFILE: FieldKind[] = [...OWN_KINDS, 'company', 'title'];

type HLine = Rules['h'][number];

/** Someone other than the signer: the people an application asks about. */
const OTHER_PARTY = /\b(landlord|property manager|manager|employer|supervisor|emergency|references?|co-?applicants?|spouse|guarantor|occupants?|other persons|relatives?|agent|broker|representative|contact)\b/i;
/** The signer. */
const SELF_PARTY = /\b(applicant|tenant|lessee|borrower)\b/i;
const IF_YES = /^\s*if (yes|so)\b/i;
/** A heading row: words ending in ":", with perhaps an instruction in brackets after it. */
const HEADING = /:\s*(\([^)]*\))?\s*$/;
/** Words that set the rows under them aside for another party or an office to fill in. */
const SET_ASIDE = /\b(?:landlord|lessor|owner|office|official|staff|broker|agent|management|department|agency|irs|administrative|internal|lender|bank)(?:['’]s)?\s+use\b|\buse\s+only\b/i;
/**
 * The other side of the agreement, who signs for themselves: a line captioned for them is theirs. A spouse,
 * co-applicant or guarantor signs beside the signer, so their lines stay offered.
 */
const COUNTERPARTY = /\b(landlord|lessor|property manager|management|broker|agent|employer|seller)\b/i;
/** A lead-in that hands the rows under it to someone signing for another party: "Or signed for Landlord …:". */
const SIGNED_FOR = /\b(?:sign(?:ed|s|ing)?\s+(?:for|on behalf of)|on behalf of)\s+(?:the\s+)?(?:landlord|lessor|owner|broker|agent|management|company|employer|seller)\b/i;
/** A receipt stamp's lead: "Received on", "Received by", "Date received". */
const RECEIVED = /^\s*(?:date\s+)?received\b/i;
/** A row that asks how someone is related to the applicant is about that someone. */
const RELATION = /\brelationship\b/i;
/** How far under one signature line the next signer's may sit, in points: the signers of one role sign row under row. */
const STACK = 72;
/** A caption that names who signs the line ("Tenant", "Applicant/Tenant Signature"), not only that someone does. */
const NAMES_SIGNER = /\b(?:co-?)?(?:applicant|tenant|resident|occupant|lessee|renter|buyer|purchaser|borrower|guarantor|owner|seller|member|partner)s?\b/i;
/** How far past the end of two lines their rows are read for words that are no blank's caption, in points. */
const SPILL = 24;

/** Who a group of rows is about, as far as the rows say. */
export type Party = 'others' | 'self' | undefined;

interface Row {
  baseline: number;
  fontSize: number;
  pieces: Piece[];
}

/** The printed rows of a page, top to bottom. */
function rowsOf(pieces: Piece[]): Row[] {
  const rows: Row[] = [];
  for (const p of [...pieces].sort((a, b) => a.baseline - b.baseline)) {
    const row = rows.find((r) => Math.abs(r.baseline - p.baseline) < 2.5);
    if (row) {
      row.pieces.push(p);
      row.fontSize = Math.max(row.fontSize, p.fontSize);
    } else rows.push({ baseline: p.baseline, fontSize: p.fontSize, pieces: [p] });
  }
  for (const r of rows) r.pieces.sort((a, b) => a.x0 - b.x0);
  return rows;
}

/** What one row says about who the rows under it are about. */
function says(text: string, ifYes: boolean): Party {
  // A question names people without being about them ("Is there a co-applicant?"), unless the blank answers it.
  if (text.includes('?') && !ifYes) return undefined;
  if (OTHER_PARTY.test(text)) return 'others';
  if (SELF_PARTY.test(text)) return 'self';
  return undefined;
}

/** Who a blank's group of rows is about, and the baseline of the row that said so. */
interface Said {
  party: Party;
  at?: number;
  /** The words that named the party. */
  text?: string;
}

/** Who the blank's group of rows is about, read upward from its own row. */
function partyAt(f: Candidate, rows: Row[], fields: Candidate[], lines: HLine[], width: number, carry: Party): Said {
  const x = Math.min(f.rect.x, f.captionRect?.x ?? Infinity);
  let ifYes = false;
  const own = rows.find((r) => Math.abs(r.baseline - f.baseline) < 2.5);
  if (own) {
    if (own.pieces.some((p) => RELATION.test(p.text))) return { party: 'others', at: own.baseline };
    const lead = own.pieces.find((p) => p.x1 <= f.rect.x + 2);
    if (lead) {
      const party = says(lead.text, false);
      if (party) return { party, at: own.baseline };
      ifYes = IF_YES.test(lead.text);
    }
  }
  const blankOn = (r: Row) => fields.some((o) => o.kind !== 'check' && Math.abs(o.baseline - r.baseline) < 3);
  // A writing line of the row above ("Name and Relationship: ________") is no rule between groups.
  const writtenOn = (l: HLine) => fields.some((o) => Math.abs(o.baseline - l.y) < 3 && o.rect.x < l.x2 && o.rect.x + o.rect.w > l.x1);
  let prev = f.baseline;
  let size = f.fontSize;
  for (const r of rows.filter((o) => o.baseline < f.baseline - 2.5).reverse()) {
    // The row's lead where the blank's column starts; a heading set alone on its row wherever it sits.
    const lead = r.pieces.find((p) => p.x0 <= x + 4) ?? (r.pieces.length === 1 ? r.pieces[0] : undefined);
    // A gap or a rule drawn across the page ends the group; a heading may stand a little further off.
    const reach = lead && HEADING.test(lead.text) && !blankOn(r) ? 3.2 : 2.1;
    if (prev - r.baseline > reach * Math.max(size, r.fontSize)) return { party: undefined };
    if (lines.some((l) => l.y > r.baseline + 1 && l.y < prev - 1 && l.x2 - l.x1 >= width * 0.6 && l.x1 <= x + 2 && l.x2 >= f.rect.x + f.rect.w - 2 && !writtenOn(l))) return { party: undefined };
    prev = r.baseline;
    size = r.fontSize;
    if (!lead) continue;
    const party = says(lead.text, ifYes);
    if (party) return { party, at: r.baseline };
    if (IF_YES.test(lead.text)) ifYes = true;
    if (!blankOn(r) && /:\s*$/.test(lead.text) && !lead.text.includes('?')) {
      // A lead-in set on two rows ("Or signed for Landlord under written property management / agreement
      // or power of attorney:") names its party on the first; it heads only the rows under its own words.
      const first = x <= lead.x1 + 2 * lead.fontSize ? wrappedFrom(lead, rows) : undefined;
      const text = first ? `${first.text} ${lead.text}` : '';
      const joined = text ? says(text, ifYes) : undefined;
      return joined ? { party: joined, at: r.baseline, text } : { party: undefined };
    }
  }
  return { party: carry };
}

/** The row a lead-in runs on from: just above it, starting where it starts, not ending a sentence. */
function wrappedFrom(lead: Piece, rows: Row[]): Piece | undefined {
  const above = rows
    .filter((r) => r.baseline < lead.baseline - 2.5 && lead.baseline - r.baseline <= lead.fontSize * 2.2)
    .flatMap((r) => r.pieces.filter((p) => Math.abs(p.x0 - lead.x0) < 4))
    .sort((p, q) => q.baseline - p.baseline)[0];
  return above && !/[.?!:;]\s*$/.test(above.text) ? above : undefined;
}

/** Marks a blank as someone else's: a signature or date there is offered at most, and nothing saved answers the rest. */
function theirs(f: Candidate): void {
  f.others = true;
  if (f.kind === 'signature' || f.kind === 'initials' || f.kind === 'date') {
    if (f.confidence === 'auto') f.confidence = 'suggest';
    return;
  }
  if (!PROFILE.includes(f.kind) || f.confidence === 'none') return;
  f.confidence = 'none';
  f.label = captionLabel(f.caption ?? f.label);
}

/**
 * Settles whose each of the page's blanks is, from the rows above it, and returns who the last group of
 * rows on the page is about, for the page after it.
 */
export function markParties(fields: Candidate[], pieces: Piece[], lines: HLine[], width: number, carry: Party): Party {
  const rows = rowsOf(pieces);
  const read = fields.filter((f) => f.source === 'underscore' || f.source === 'label' || f.source === 'line');
  handBack(read);
  let last: Party = carry;
  let lastAt = -Infinity;
  const groups = new Map<number, Candidate[]>();
  for (const f of read) {
    const { party, at, text } = partyAt(f, rows, fields, lines, width, carry);
    if (f.baseline > lastAt) [last, lastAt] = [party, f.baseline];
    if (party !== 'others') continue;
    theirs(f);
    if (at !== undefined && text && SIGNED_FOR.test(text)) groups.set(at, [...(groups.get(at) ?? []), f]);
  }
  // The rows under a lead-in for someone signing for another party are that party's block to fill in ("Or
  // signed for Landlord …: By ____ Printed Name ____ Firm Name ____"), as is another party's own signature line.
  for (const group of groups.values()) if (group.some((f) => f.kind === 'signature' || f.kind === 'initials')) for (const f of group) f.otherParty = true;
  for (const f of read) if ((f.kind === 'signature' || f.kind === 'initials') && f.others && COUNTERPARTY.test(f.caption ?? '')) f.otherParty = true;
  // One role's lines: the first still open is the signer's, the rest are offered at most. A line already signed
  // counts for no one: it stays as it is, heading its own block (src/engine/layout.ts buildBlocks), its signer's.
  const roles = new Map<string, Candidate[]>();
  for (const f of read.filter((o) => (o.kind === 'signature' || o.kind === 'initials') && o.confidence === 'auto' && o.caption)) {
    const key = `${f.kind}|${f.caption!.toLowerCase()}`;
    roles.set(key, [...(roles.get(key) ?? []), f]);
  }
  /** Lines of a role already signed by someone else while one of its lines is still open for the signer. */
  const signed = new Set<Candidate>();
  for (const group of roles.values()) {
    group.sort((a, b) => a.baseline - b.baseline || a.rect.x - b.rect.x);
    const mine = group.find((f) => !f.filled);
    for (const f of group) {
      if (mine && f.filled) signed.add(f);
      if (f !== mine && !f.filled) f.confidence = 'suggest';
    }
  }
  setAside(fields, rows, lines, width);
  // Among a role's signature lines still open and no one else's already, one printed for the next signer
  // after another ("Tenant ____ / Tenant ____") is that signer's to fill.
  for (const group of roles.values()) {
    const open = group.filter((f) => f.kind === 'signature' && !f.filled && !f.otherParty);
    open.forEach((f, i) => {
      if (open.slice(0, i).some((o) => nextSigner(o, f, fields, pieces))) f.otherParty = f.coSigner = true;
    });
  }
  // The date on a signature line goes with that signature.
  for (const d of read.filter((o) => o.kind === 'date')) {
    const onLine = (s: Candidate) => (s.kind === 'signature' || s.kind === 'initials') && Math.abs(s.baseline - d.baseline) < 1.5 && s.rect.x < d.rect.x;
    const sig = read.find((s) => onLine(s) && d.rect.x - (s.rect.x + s.rect.w) < 12);
    if (sig?.otherParty) d.otherParty = true;
    if (sig?.coSigner) d.coSigner = true;
    // The date on another signer's line already signed is left for them to fill.
    if (sig && signed.has(sig)) d.otherParty = d.coSigner = true;
    if (sig && d.confidence === 'auto' && sig.confidence !== 'auto') {
      d.confidence = 'suggest';
      if (sig.others) d.others = true;
    }
    // Another signer's date set further along their row, after its own caption ("Signature ____ Date ____").
    const between = (s: Candidate) => fields.some((o) => o !== s && o !== d && Math.abs(o.baseline - d.baseline) < 2.5 && o.rect.x > s.rect.x && o.rect.x < d.rect.x);
    if (!sig && read.some((s) => s.coSigner && onLine(s) && !between(s) && onlyCaptions(s, d, fields, pieces))) d.otherParty = d.coSigner = true;
  }
  for (const f of fields) if (f.otherParty) theirs(f);
  return last;
}

/**
 * "by Tenants: ____, ____" where the first is already initialed: the first one still open is the signer's to
 * fill, as the first of the row would be, and only the blanks after that one are the other signers'.
 */
function handBack(read: Candidate[]): void {
  for (const f of read) {
    if (!f.coSigner || !f.joins || f.filled) continue;
    let before: Candidate | undefined = f.joins;
    while (before?.filled) before = before.joins;
    if (before) continue;
    delete f.otherParty;
    delete f.coSigner;
    let first = f.joins;
    while (first.joins) first = first.joins;
    f.confidence = first.confidence;
  }
}

/**
 * True when `f` is printed for the next signer after `o`, an earlier line of the same caption: set right
 * under it in its column, or beside it where the caption names who signs. Two lines captioned only
 * "Signature" on one row may be two parties' ("UNIVERSITY: … VENDOR: …"), so those stay offered.
 */
function nextSigner(o: Candidate, f: Candidate, fields: Candidate[], pieces: Piece[]): boolean {
  const gap = f.baseline - o.baseline;
  const shared = Math.min(o.rect.x + o.rect.w, f.rect.x + f.rect.w) - Math.max(o.rect.x, f.rect.x);
  const under = gap >= 2.5 && gap <= STACK && shared >= 0.5 * Math.min(o.rect.w, f.rect.w);
  const beside = Math.abs(gap) < 2.5 && NAMES_SIGNER.test(f.caption ?? '');
  return (under || beside) && onlyCaptions(o, f, fields, pieces);
}

/**
 * True when nothing is printed from one blank to the other, on their rows or between them, but the captions
 * of the blanks on those rows. Read a little past where the blanks end, where a row names its party
 * ("By: ____ (Seller)"), and back along each blank's own row as far as the blank before it.
 */
function onlyCaptions(a: Candidate, b: Candidate, fields: Candidate[], pieces: Piece[]): boolean {
  const top = Math.min(a.baseline, b.baseline) - 2.5;
  const bottom = Math.max(a.baseline, b.baseline) + 2.5;
  const left = Math.min(a.rect.x, b.rect.x, a.captionRect?.x ?? Infinity, b.captionRect?.x ?? Infinity);
  const right = Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w) + SPILL;
  const captions = fields.filter((o) => Math.abs(o.baseline - a.baseline) < 2.5 || Math.abs(o.baseline - b.baseline) < 2.5).flatMap((o) => (o.captionRect ? [o.captionRect] : []));
  const captioning = (p: Piece, c: Rect) => p.x0 < c.x + c.w + 1 && p.x1 > c.x - 1 && p.baseline > c.y - 1 && p.baseline < c.y + c.h + 1;
  // Words that lead up to one of the two on its own row, with no other blank in between: the party the row
  // names ("LESSOR  By: ____"), the clause the line closes ("1. I agree to …  Signature: ____").
  const leads = (l: Candidate, p: Piece) =>
    Math.abs(p.baseline - l.baseline) < 2.5 && p.x1 <= l.rect.x + 2 && !fields.some((o) => o !== l && Math.abs(o.baseline - l.baseline) < 2.5 && o.rect.x >= p.x1 - 2 && o.rect.x < l.rect.x);
  const within = (p: Piece) => p.baseline > top && p.baseline < bottom && p.x1 > left && p.x0 < right;
  return !pieces.some((p) => (within(p) || leads(a, p) || leads(b, p)) && !captions.some((c) => captioning(p, c)));
}

/**
 * Marks the blanks printed for someone else to fill in: a receipt stamp's row ("Received on ____ (date) at
 * ____ (time)"), and the rows under a heading that sets them aside ("For Landlord's Use:", "Office Use
 * Only"). A heading centred on the page or at its left margin heads every row under it, down to the next
 * heading, a border drawn across the page or the page's foot; one beside the form (a box at the top
 * right) heads only the rows of its own column, until text runs across into it again.
 */
function setAside(fields: Candidate[], rows: Row[], lines: HLine[], width: number): void {
  for (const r of rows) if (RECEIVED.test(r.pieces[0].text)) for (const f of fields) if (Math.abs(f.baseline - r.baseline) < 3) f.otherParty = true;
  const margin = Math.min(...rows.flatMap((r) => r.pieces.map((p) => p.x0)));
  const blankAt = (y: number) => fields.some((f) => Math.abs(f.baseline - y) < 3);
  for (const r of rows) {
    const head = r.pieces.find((p) => SET_ASIDE.test(p.text) && p.text.split(/\s+/).length <= 8 && (HEADING.test(p.text) || r.pieces.length === 1 || p.text === p.text.toUpperCase()));
    if (!head || blankAt(r.baseline)) continue;
    const wide = head.x0 <= margin + 12 || Math.abs((head.x0 + head.x1) / 2 - width / 2) < width * 0.12;
    const from = wide ? -Infinity : head.x0 - 2 * head.fontSize;
    let end = Infinity;
    for (const o of rows.filter((q) => q.baseline > r.baseline + 2)) {
      const mine = o.pieces.filter((p) => p.x1 > from);
      if (!mine.length) continue;
      const alone = mine.length === 1 && !blankAt(o.baseline) && (HEADING.test(mine[0].text) || (/\p{Lu}{3}/u.test(mine[0].text) && mine[0].text === mine[0].text.toUpperCase()));
      if (alone || (!wide && mine.some((p) => p.x0 < from - 4))) {
        end = o.baseline - 2;
        break;
      }
    }
    // A border across the page under the block (one with no blank on it) closes it.
    for (const l of lines) if (wide && l.y > r.baseline + 2 && l.y < end && l.x2 - l.x1 >= width * 0.85 && !fields.some((f) => Math.abs(f.baseline - l.y) < 4 && f.rect.w > 20)) end = l.y;
    for (const f of fields) if (f.baseline > r.baseline + 2 && f.baseline < end && f.rect.x + f.rect.w > from) f.otherParty = true;
  }
}
