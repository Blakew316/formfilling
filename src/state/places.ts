/**
 * The places of the blanks a document's content names, kept with the content when it is stored. Blank ids
 * count blanks in the order detection finds them on a page, so a later detection can give an id to another
 * blank; a stored place still says which blank the id meant, and reopening finds that blank again by it
 * (src/ui/rebind.ts). Pure, so all of it is tested without a browser.
 */
import type { PageSource } from '../engine/pages';
import type { Field, Rect } from '../engine/types';
import { PARKED } from '../ui/blankIds';
import type { BlankPlace, Content } from './editor';
import { fingerprint } from './print';

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A blank's place as stored: its page and box to a tenth of a point, and whether it is a checkbox. */
export function placeOf(field: Field): BlankPlace {
  const { x, y, w, h } = field.rect;
  return { page: field.page, x: r1(x), y: r1(y), w: r1(w), h: r1(h), ...(field.kind === 'check' && { check: true as const }) };
}

/** The ids the content names, by an item's fieldId or in `skipped`, each once, in that order. */
function namedIds(content: Content): string[] {
  const ids = new Set<string>();
  for (const it of content.items) if (it.fieldId) ids.add(it.fieldId);
  for (const id of content.skipped ?? []) ids.add(id);
  return [...ids];
}

/**
 * What stored places were told for: the blank each item names and the blanks left empty, in their order. A build
 * that keeps no places hands them on as they were while it gives blanks other ids (a page deleted or moved there
 * numbers the pages after it anew) or leaves another blank empty. The places then no longer say where the blanks
 * the content names were, and this no longer matches what was stored with them (hasPlaces).
 */
export function stampOf(content: Content): string {
  const named = content.items.flatMap((it) => (it.fieldId ? [[it.id, it.fieldId]] : []));
  return fingerprint(JSON.stringify([named, content.skipped ?? []]));
}

/**
 * The content as it is stored: with the place of every detected blank it names, by an item's fieldId or in
 * `skipped`, and with what the places were told for (stampOf). An id that names none of `fields` keeps the place
 * the content carries for it, if any: a blank this session did not find (Content.parked), or, where only some of
 * the blanks are given (a signed copy's, see src/sign/useSends.ts), one placed when `from`, the stored content
 * this one adds to, was stored. A form field's id gets none. Set even when there is nothing to place: it also
 * says the content was stored by an editor that keeps places, which writes none of the shapes reopening mends
 * (src/ui/relayout.ts).
 */
export function withPlaces(content: Content, fields: readonly Field[], from: Content = content): Content {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const kept = new Map([...readPlaces(from), ...readPlaces(content)]);
  const places: Record<string, BlankPlace> = {};
  for (const id of namedIds(content)) {
    const f = byId.get(id);
    const place = f ? placeOf(f) : kept.get(id);
    if (place) places[id] = place;
  }
  const { parked: _carried, ...rest } = content;
  return { ...rest, places, placesFor: stampOf(rest) };
}

/**
 * True for content stored with its blanks' places (withPlaces), however many there are, while they stand for
 * the blanks it names now (stampOf). Content changed since by a build that keeps no places is taken as stored
 * before places were kept, which is what such a build writes.
 */
export function hasPlaces(content: Content): boolean {
  const places = content.places as unknown;
  return !!places && typeof places === 'object' && !Array.isArray(places) && content.placesFor === stampOf(content);
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The well-formed places of a record, by id. Anything else (a damaged or foreign record) is left out. */
function wellFormed(record: unknown): Map<string, BlankPlace> {
  const out = new Map<string, BlankPlace>();
  if (!record || typeof record !== 'object' || Array.isArray(record)) return out;
  for (const [id, raw] of Object.entries(record as Record<string, unknown>)) {
    const p = raw as Partial<BlankPlace> | null;
    if (!p || typeof p !== 'object' || !Number.isInteger(p.page) || (p.page as number) < 0) continue;
    if (!finite(p.x) || !finite(p.y) || !finite(p.w) || !finite(p.h) || p.w < 0 || p.h < 0) continue;
    out.set(id, { page: p.page as number, x: p.x, y: p.y, w: p.w, h: p.h, ...(p.check === true && { check: true as const }) });
  }
  return out;
}

/**
 * The places `content` carries, by id: those stored with it while they stand for it (hasPlaces), and in the
 * editor those of blanks a session did not find (Content.parked).
 */
export function readPlaces(content: Content): Map<string, BlankPlace> {
  const out = wellFormed(hasPlaces(content) ? content.places : undefined);
  for (const [id, place] of wellFormed(content.parked)) if (!out.has(id)) out.set(id, place);
  return out;
}

/**
 * The places an editor carries for blanks its session did not find (Content.parked) after a page edit: each
 * moves with its page under the id the items on it take (src/engine/pages.ts remapItems), and goes with a page
 * that is deleted or turned, where blanks are found anew. Undefined when none is left.
 */
export function remapParked(parked: Record<string, BlankPlace> | undefined, plan: readonly PageSource[]): Record<string, BlankPlace> | undefined {
  if (!parked) return undefined;
  const target = new Map<number, number>();
  plan.forEach((p, index) => {
    if (p.from === 'doc' && p.turn === 0) target.set(p.index, index);
  });
  const out: Record<string, BlankPlace> = {};
  for (const [id, place] of wellFormed(parked)) {
    const m = /^p(\d+)-(.*)$/s.exec(id);
    const to = m ? target.get(Number(m[1])) : undefined;
    if (m && to !== undefined) out[`p${to}-${m[2]}`] = { ...place, page: to };
  }
  return Object.keys(out).length ? out : undefined;
}

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);

/** What matching a stored place to a blank reads of the blank. */
type Blank = Pick<Field, 'page' | 'kind' | 'rect'>;

/** The area two boxes share. */
function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const middle = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** True when `p` lies in `r`, or within `pad` of it. */
const holds = (r: Rect, p: { x: number; y: number }, pad = 0) => p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/** Checkboxes and boxes with no area are matched by their middles: a square a few points off shares little area with its old self. */
function sameBox(place: BlankPlace, field: Blank): boolean {
  return holds(place, middle(field.rect), 2) || holds(field.rect, middle(place), 2);
}

/** A blank of the stored place's sort (checkbox or not) on its page. */
const sameSort = (place: BlankPlace, field: Blank) => field.page === place.page && (field.kind === 'check') === !!place.check;

/**
 * How much `field` is the blank stored at `place`, higher for more alike; null when it is not that blank at all.
 * It is when it is of the same sort, on the same page, and the two boxes share at least half of the smaller one
 * (a checkbox: one's middle lies in the other). So a blank read since as two is either half, and one read since
 * together with its neighbour is the whole.
 */
export function likeness(place: BlankPlace, field: Blank): number | null {
  if (!sameSort(place, field)) return null;
  if (place.check || !area(place) || !area(field.rect)) {
    if (!sameBox(place, field)) return null;
    const a = middle(place);
    const b = middle(field.rect);
    return -Math.hypot(a.x - b.x, a.y - b.y);
  }
  const shared = overlap(place, field.rect);
  if (shared < 0.5 * Math.min(area(place), area(field.rect))) return null;
  return shared / (area(place) + area(field.rect) - shared);
}

/** How far each edge of a blank may lie from the stored place's and the blank still be the one stored there, found where it was. */
const SAME = 3;

/**
 * True when `field` is the very blank stored at `place`, found where it was: not a part of it, nor it read
 * together with a neighbour, nor another blank that lies across it.
 */
export function sameBlank(place: BlankPlace, field: Field): boolean {
  if (!sameSort(place, field)) return false;
  const r = field.rect;
  return Math.max(Math.abs(r.x - place.x), Math.abs(r.y - place.y), Math.abs(r.x + r.w - (place.x + place.w)), Math.abs(r.y + r.h - (place.y + place.h))) <= SAME;
}

/** The blank at a stored place now: of those `free` lets through, the one most like it (likeness). Null when none is there any more. */
export function blankAt(place: BlankPlace, fields: readonly Field[], free: (f: Field) => boolean): Field | null {
  let best: Field | null = null;
  let score = -Infinity;
  for (const f of fields) {
    const s = free(f) ? likeness(place, f) : null;
    if (s !== null && s > score) [best, score] = [f, s];
  }
  return best;
}

/** How much of a blank stored places of blanks left empty must cover for it to stay left empty. */
const COVERED = 0.6;

/** How much of the smaller of two blanks they may share and still be two blanks side by side, not one lying over the other. */
const BESIDE = 0.25;

/** The area of `r` that `boxes` cover between them, each part counted once. */
function coveredArea(r: Rect, boxes: readonly Rect[]): number {
  const clips = boxes.flatMap((b) => {
    const x0 = Math.max(r.x, b.x);
    const x1 = Math.min(r.x + r.w, b.x + b.w);
    const y0 = Math.max(r.y, b.y);
    const y1 = Math.min(r.y + r.h, b.y + b.h);
    return x1 > x0 && y1 > y0 ? [{ x0, x1, y0, y1 }] : [];
  });
  const xs = [...new Set(clips.flatMap((c) => [c.x0, c.x1]))].sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const spans = clips.filter((c) => c.x0 <= xs[i] && c.x1 >= xs[i + 1]).sort((a, b) => a.y0 - b.y0);
    let end = -Infinity;
    let height = 0;
    for (const c of spans) {
      if (c.y1 <= end) continue;
      height += c.y1 - Math.max(c.y0, end);
      end = c.y1;
    }
    total += height * (xs[i + 1] - xs[i]);
  }
  return total;
}

/**
 * Which of `fields` the stored place `place` keeps left empty, given every place left empty (`all`). The blank
 * still at the place (blankAt) is the one that was left empty: another blank lying over it or inside it, an
 * "explain" line under the next one or a line inside a tall box, has a place of its own if it was left empty too.
 * Besides it, blanks of its sort the place overlaps: so one blank now read as two keeps both halves left empty.
 * Each must be covered for three fifths or more by the places left empty, so a blank now read together with one
 * that was not left empty is asked for again. A checkbox is the one box nearest the place. In reading order.
 */
export function skippedAt(place: BlankPlace, all: readonly BlankPlace[], fields: readonly Field[]): Field[] {
  const own = blankAt(place, fields, () => true);
  if (place.check || !area(place)) return own ? [own] : [];
  const out = fields.filter((f) => {
    if (!sameSort(place, f) || !overlap(place, f.rect)) return false;
    if (own && f !== own && overlap(f.rect, own.rect) > BESIDE * Math.min(area(f.rect), area(own.rect))) return false;
    return (
      coveredArea(
        f.rect,
        all.filter((p) => sameSort(p, f)),
      ) >=
      COVERED * area(f.rect)
    );
  });
  return out.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

/** True when two stored places are one blank: read alike, or read since as two or together with a neighbour (likeness). */
export function samePlace(a: BlankPlace, b: BlankPlace): boolean {
  return likeness(a, { page: b.page, kind: b.check ? 'check' : 'unknown', rect: b }) !== null;
}

/** A blank as one copy of a document names it: its id there, and its place where the copy stores one. */
export interface Named {
  id: string;
  place?: BlankPlace;
}

/**
 * The ids a merge of two copies gives the blanks they name (src/state/sync.ts mergeDocs), each blank told by
 * its place. Each device numbers the blanks it reads, so two copies can give one id to two blanks: the first
 * blank named by an id keeps it, and another named by it after takes one no copy uses (`taken`), of the sort no
 * blank is found as (src/ui/blankIds.ts PARKED). Without a place to tell, an id is one blank. `placeOf` gives
 * the place of each id given.
 */
export function mergeNames(taken: Iterable<string>): { name: (blank: Named) => string; placeOf: (id: string) => BlankPlace | undefined } {
  const given = new Map<string, BlankPlace | undefined>();
  const used = new Set(taken);
  const name = ({ id, place }: Named): string => {
    const held = given.get(id);
    if (!place || !held || samePlace(held, place)) {
      if (!held) given.set(id, place);
      return id;
    }
    let n = 0;
    while (used.has(`p${place.page}-${PARKED}${n}`) || given.has(`p${place.page}-${PARKED}${n}`)) n++;
    const fresh = `p${place.page}-${PARKED}${n}`;
    given.set(fresh, place);
    return fresh;
  };
  return { name, placeOf: (id) => given.get(id) };
}

/**
 * A merge of two copies with the places it keeps (src/state/sync.ts mergeDocs): each id the merged content
 * names keeps the place `placeOf` gives it. Stored copies keep them as stored places where either copy had them
 * (`stored`): content stored before places were kept stays without. Two copies as the editor holds them
 * (src/ui/useOtherWindow.ts takeStored) keep the places they carry for blanks their session did not find
 * (Content.parked).
 */
export function mergedPlaces(merged: Content, placeOf: (id: string) => BlankPlace | undefined, stored: boolean): Content {
  const places: Record<string, BlankPlace> = {};
  for (const id of namedIds(merged)) {
    const place = placeOf(id);
    if (place) places[id] = place;
  }
  if (stored) return { ...merged, places, placesFor: stampOf(merged) };
  return Object.keys(places).length ? { ...merged, parked: places } : merged;
}
