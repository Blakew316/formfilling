/**
 * What a blank's place on the page says about it, once every blank on the page is found: unlabelled
 * blanks named by where they sit (a party header over a signature line, a stack of address lines), and
 * the signature blocks that group a signer's rows under their signature line.
 *
 * Called by detect.ts for each page.
 */
import { kindLabel } from './classify';
import type { Candidate } from './detect';
import type { FieldKind, SignatureBlock } from './types';

/** A value printed after a label ("Name: Jordan Lee"), which tells whose signature block it is. */
export interface Fact {
  kind: FieldKind;
  value: string;
  column: number;
  baseline: number;
}

const BLOCK_KINDS: FieldKind[] = ['signature', 'fullName', 'title', 'date', 'email', 'company'];

export function setKind(f: Candidate, kind: FieldKind, confidence: Candidate['confidence']): void {
  f.kind = kind;
  f.label = kindLabel(kind);
  f.confidence = confidence;
}

/** Names the unlabelled blanks whose meaning comes from their position: party headers and address stacks. */
export function inferFromLayout(fields: Candidate[]): void {
  const unknown = fields.filter((f) => f.kind === 'unknown' && !f.others);
  for (const f of unknown) {
    const sigBelow = fields.some(
      (s) =>
        s.kind === 'signature' &&
        Math.abs(s.column - f.rect.x) < 20 &&
        s.baseline > f.baseline &&
        s.baseline - f.baseline < 48,
    );
    if (sigBelow) setKind(f, 'company', 'auto');
  }
  // A labelled row followed by bare blanks directly beneath it is a postal address block.
  for (const first of fields) {
    if (!first.fromRow || first.source !== 'underscore' || first.prose || first.others) continue;
    const stack = [first];
    for (;;) {
      const last = stack[stack.length - 1];
      const below = fields.find(
        (f) =>
          f.kind === 'unknown' &&
          !f.before &&
          Math.abs(f.rect.x - last.rect.x) < 3 &&
          f.baseline > last.baseline &&
          f.baseline - last.baseline < last.fontSize * 2,
      );
      if (!below) break;
      stack.push(below);
    }
    const plan: FieldKind[] | undefined =
      stack.length === 3 ? ['company', 'street', 'cityStateZip'] : stack.length === 2 ? ['company', 'address'] : undefined;
    plan?.forEach((kind, i) => setKind(stack[i], kind, 'auto'));
  }
  // An address line with its own city, state or ZIP blank beside it or on the next row asks for the street only.
  const PARTS: FieldKind[] = ['city', 'state', 'zip', 'cityStateZip'];
  for (const f of fields) {
    if (f.kind !== 'address' || f.others) continue;
    const under = (p: Candidate) => p.baseline > f.baseline + 2 && p.rect.x < f.rect.x + f.rect.w && p.rect.x + p.rect.w > f.rect.x - 80;
    const next = Math.min(...fields.filter(under).map((p) => p.baseline));
    const parted = fields.some(
      (p) =>
        PARTS.includes(p.kind) &&
        (Math.abs(p.baseline - f.baseline) < 2 ? p.rect.x > f.rect.x : under(p) && p.baseline - next < 2 && next - f.baseline < f.fontSize * 4.5),
    );
    if (parted) setKind(f, 'street', f.confidence);
  }
}

/** Groups form-style rows under each signature line and records what is already printed there. */
export function buildBlocks(fields: Candidate[], facts: Fact[], pageIndex: number): SignatureBlock[] {
  const blocks: SignatureBlock[] = [];
  const rows = fields.filter((f) => !f.prose && BLOCK_KINDS.includes(f.kind));
  // A witness's or co-signer's line (only suggested) is someone else's and heads no block of the signer's.
  const signatures = rows.filter((f) => f.kind === 'signature' && f.confidence === 'auto').sort((a, b) => a.baseline - b.baseline);
  signatures.forEach((sig, i) => {
    const sameColumn = (column: number) => Math.abs(column - sig.column) < 24;
    const nextSig = signatures.find((s, j) => j > i && sameColumn(s.column));
    const bottom = Math.min(nextSig ? nextSig.baseline - 30 : Infinity, sig.baseline + 200);
    const inBlock = (baseline: number) => baseline > sig.baseline - 48 && baseline < bottom;
    const id = `p${pageIndex}-b${i}`;
    // A line already signed belongs to whoever signed it; the rest of that block is not the signer's to fill.
    const block: SignatureBlock = { id, page: pageIndex, facts: sig.filled ? { signed: true } : {} };
    for (const row of rows) {
      const column = row.source === 'underscore' && !row.before ? row.rect.x : row.column;
      if (sameColumn(column) && inBlock(row.baseline) && !row.blockId) row.blockId = id;
    }
    // Answers in one block are written at one size: the size most of its lines are printed at.
    const members = rows.filter((r) => r.blockId === id && r.kind !== 'signature');
    const counts = new Map<number, number>();
    for (const r of members) counts.set(r.fontSize, (counts.get(r.fontSize) ?? 0) + 1);
    const common = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
    if (common) for (const r of members) if (Math.abs(r.fontSize - common) <= 2) r.fontSize = common;
    for (const fact of facts) {
      if (!sameColumn(fact.column) || !inBlock(fact.baseline)) continue;
      if (fact.kind === 'fullName') block.facts.name = fact.value;
      if (fact.kind === 'email') block.facts.email = fact.value;
      if (fact.kind === 'title') block.facts.title = fact.value;
    }
    blocks.push(block);
  });
  return blocks;
}
