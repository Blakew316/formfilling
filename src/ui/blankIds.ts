/**
 * Blank ids as detection writes them, and what an old id names now when only a document's answers can say.
 * Detection numbers each sort of blank on a page in reading order ("p1-g13": page 2, grid blank 13), so a blank
 * found or lost shifts the numbers of the blanks after it. Content stored before blank places were kept
 * (src/state/places.ts) has nothing else to go on: the answers bound again by where they sit (src/ui/rebind.ts)
 * show how the numbers moved, and an id between two of them is told only when as many blanks are left
 * unaccounted for between them as before. Pure.
 */

/** A detected blank's id taken apart: page, sort of blank ("f", "g", "r", "c") and number. */
export interface BlankId {
  page: number;
  sort: string;
  n: number;
}

const ID = /^p(\d+)-([a-z]+)(\d+)$/;

/**
 * The parts of a detected blank's id; null for anything else, so form fields ("p0-w3"), their steps
 * ("widget-…") and send-flow blanks ("w:…") are never taken for blanks whose numbers can move.
 */
export function parseBlankId(id: string): BlankId | null {
  const m = ID.exec(id);
  return m && m[2] !== 'w' ? { page: Number(m[1]), sort: m[2], n: Number(m[3]) } : null;
}

/**
 * The sort of an id that stands for a blank no session has found since: its answer or mark was stored under an
 * id that another blank carries now, so it is kept under one of these with the blank's place (src/ui/rebind.ts).
 * Detection gives no blank this sort, so such an id names none and says nothing of how blanks are numbered.
 */
export const PARKED = 'x';

const groupOf = (id: { page: number; sort: string }) => `${id.page}-${id.sort}`;

/** An answered blank that kept its sort: its old number and its number now. */
interface Stay {
  n: number;
  now: number;
}

/** The numbers in (lo, hi) that none of `known` accounts for, in order. */
function unknownBetween(lo: number, hi: number, known: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let k = lo + 1; k < hi; k++) if (!known.has(k)) out.push(k);
  return out;
}

/**
 * Where old blank ids went, from `moves` (old id and new id, as the answers on those blanks show; an old id
 * whose answers now sit on two blanks says nothing). Returns the new id an old one names when that is certain:
 * an id that has answers of its own; one between two answered ids that kept their sort, when as many blanks
 * of that sort are left unaccounted for between them as before (an answered blank now of another sort, a
 * signature line read as a drawn line, say, takes its old number with it and no new one), each then keeping
 * its order; one before the first answered id of its sort when that id kept its number and nothing before it
 * changed sort. Null otherwise: past the last answered id a blank may have been found that the answers cannot
 * show. Null for anything that is not a blank id.
 */
export function idMover(moves: Iterable<readonly [string, string]>): (old: string) => string | null {
  const to = new Map<string, string | null>();
  for (const [old, now] of moves) to.set(old, to.has(old) && to.get(old) !== now ? null : now);
  /** Per page and sort: answered blanks that kept the sort, the old numbers gone to another sort, the new numbers come from one. */
  const stays = new Map<string, Stay[]>();
  const left = new Map<string, Set<number>>();
  const joined = new Map<string, Set<number>>();
  const add = (map: Map<string, Set<number>>, key: string, n: number) => map.set(key, (map.get(key) ?? new Set<number>()).add(n));
  for (const [old, now] of to) {
    const o = parseBlankId(old);
    const t = now ? parseBlankId(now) : null;
    if (!o || !t || t.page !== o.page) continue;
    if (t.sort === o.sort) {
      const list = stays.get(groupOf(o)) ?? [];
      list.push({ n: o.n, now: t.n });
      stays.set(groupOf(o), list);
    } else {
      add(left, groupOf(o), o.n);
      add(joined, groupOf(t), t.n);
    }
  }
  for (const list of stays.values()) list.sort((a, b) => a.n - b.n);
  const none = new Set<number>();

  return (old) => {
    if (to.has(old)) return to.get(old)!;
    const o = parseBlankId(old);
    const list = o && stays.get(groupOf(o));
    if (!o || !list) return null;
    const i = list.findIndex((a) => a.n > o.n);
    if (i < 0) return null;
    const above = list[i];
    const gone = left.get(groupOf(o)) ?? none;
    const come = joined.get(groupOf(o)) ?? none;
    if (i === 0) {
      const changed = [...gone].some((k) => k < above.n) || [...come].some((k) => k < above.now);
      return above.now === above.n && !changed ? old : null;
    }
    const below = list[i - 1];
    const was = unknownBetween(below.n, above.n, new Set([...gone, ...list.map((a) => a.n)]));
    const now = unknownBetween(below.now, above.now, new Set([...come, ...list.map((a) => a.now)]));
    const at = was.indexOf(o.n);
    return was.length === now.length && at >= 0 ? `p${o.page}-${o.sort}${now[at]}` : null;
  };
}
