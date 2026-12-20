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
 * signer's. The lines stacked with it, beside it or row under row, are the other signers'; one further down
 * the page is offered, as is the date beside any signature line that is not the signer's.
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
import type { FieldKind, Rules } from './types';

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
/** How far under one signature line the next line of its stack may sit, in points: the signers of one role sign row under row. */
const STACK = 72;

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
  // One role's lines: the first is the signer's, the rest are the other signers'.
  const roles = new Map<string, Candidate[]>();
  for (const f of read.filter((o) => (o.kind === 'signature' || o.kind === 'initials') && o.confidence === 'auto' && o.caption)) {
    const key = `${f.kind}|${f.caption!.toLowerCase()}`;
    roles.set(key, [...(roles.get(key) ?? []), f]);
  }
  for (const group of roles.values()) {
    group.sort((a, b) => a.baseline - b.baseline || a.rect.x - b.rect.x);
    group.slice(1).forEach((f, i) => {
      f.confidence = 'suggest';
      // Set beside the line before it or on the row under it ("Tenant ____ / Tenant ____"), it is printed for
      // another signer. One further down the page may be the signer's again (a second consent): only offered.
      if (f.baseline - group[i].baseline <= STACK) f.otherParty = f.coSigner = true;
    });
  }
  // The date on a signature line goes with that signature.
  for (const d of read.filter((o) => o.kind === 'date')) {
    const sig = read.find((s) => (s.kind === 'signature' || s.kind === 'initials') && Math.abs(s.baseline - d.baseline) < 1.5 && s.rect.x < d.rect.x && d.rect.x - (s.rect.x + s.rect.w) < 12);
    if (sig?.otherParty) d.otherParty = true;
    if (sig?.coSigner) d.coSigner = true;
    if (sig && d.confidence === 'auto' && sig.confidence !== 'auto') {
      d.confidence = 'suggest';
      if (sig.others) d.others = true;
    }
  }
  setAside(fields, rows, lines, width);
  for (const f of fields) if (f.otherParty) theirs(f);
  return last;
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
