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
 * signer's and the others are offered, as is the date beside any signature line that is not the signer's.
 * Called by detect.ts for each page in order, before signature blocks are built.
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
/** A row that asks how someone is related to the applicant is about that someone. */
const RELATION = /\brelationship\b/i;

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

/** Who the blank's group of rows is about, read upward from its own row. */
function partyAt(f: Candidate, rows: Row[], fields: Candidate[], lines: HLine[], width: number, carry: Party): Party {
  const x = Math.min(f.rect.x, f.captionRect?.x ?? Infinity);
  let ifYes = false;
  const own = rows.find((r) => Math.abs(r.baseline - f.baseline) < 2.5);
  if (own) {
    if (own.pieces.some((p) => RELATION.test(p.text))) return 'others';
    const lead = own.pieces.find((p) => p.x1 <= f.rect.x + 2);
    if (lead) {
      const party = says(lead.text, false);
      if (party) return party;
      ifYes = IF_YES.test(lead.text);
    }
  }
  let prev = f.baseline;
  let size = f.fontSize;
  for (const r of rows.filter((o) => o.baseline < f.baseline - 2.5).reverse()) {
    // A gap or a rule drawn across the page ends the group.
    if (prev - r.baseline > 2.1 * Math.max(size, r.fontSize)) return undefined;
    if (lines.some((l) => l.y > r.baseline + 1 && l.y < prev - 1 && l.x2 - l.x1 >= width * 0.6 && l.x1 <= x + 2 && l.x2 >= f.rect.x + f.rect.w - 2)) return undefined;
    prev = r.baseline;
    size = r.fontSize;
    // The row's lead where the blank's column starts; a heading set alone on its row wherever it sits.
    const lead = r.pieces.find((p) => p.x0 <= x + 4) ?? (r.pieces.length === 1 ? r.pieces[0] : undefined);
    if (!lead) continue;
    const party = says(lead.text, ifYes);
    if (party) return party;
    if (IF_YES.test(lead.text)) ifYes = true;
    const blank = fields.some((o) => o.kind !== 'check' && Math.abs(o.baseline - r.baseline) < 3);
    if (!blank && /:\s*$/.test(lead.text) && !lead.text.includes('?')) return undefined;
  }
  return carry;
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
  for (const f of read) {
    const party = partyAt(f, rows, fields, lines, width, carry);
    if (f.baseline > lastAt) [last, lastAt] = [party, f.baseline];
    if (party === 'others') theirs(f);
  }
  // One role's lines: the first is the signer's, the rest are the other signers'.
  const roles = new Map<string, Candidate[]>();
  for (const f of read.filter((o) => (o.kind === 'signature' || o.kind === 'initials') && o.confidence === 'auto' && o.caption)) {
    const key = `${f.kind}|${f.caption!.toLowerCase()}`;
    roles.set(key, [...(roles.get(key) ?? []), f]);
  }
  for (const group of roles.values()) {
    group.sort((a, b) => a.baseline - b.baseline || a.rect.x - b.rect.x);
    for (const f of group.slice(1)) f.confidence = 'suggest';
  }
  // The date on a signature line goes with that signature.
  for (const d of read.filter((o) => o.kind === 'date' && o.confidence === 'auto')) {
    const sig = read.find((s) => (s.kind === 'signature' || s.kind === 'initials') && Math.abs(s.baseline - d.baseline) < 1.5 && s.rect.x < d.rect.x && d.rect.x - (s.rect.x + s.rect.w) < 12);
    if (sig && sig.confidence !== 'auto') {
      d.confidence = 'suggest';
      if (sig.others) d.others = true;
    }
  }
  return last;
}
