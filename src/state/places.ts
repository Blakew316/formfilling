/**
 * The places of the blanks a document's content names, kept with the content when it is stored. Blank ids
 * count blanks in the order detection finds them on a page, so a later detection can give an id to another
 * blank; a stored place still says which blank the id meant, and reopening finds that blank again by it
 * (src/ui/rebind.ts). Pure, so all of it is tested without a browser.
 */
import type { Field, Rect } from '../engine/types';
import type { BlankPlace, Content } from './editor';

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
 * The content as it is stored: with the place of every detected blank it names, by an item's fieldId or in
 * `skipped`. An id that names none of `fields` keeps the place the content already has for it, if any, so
 * stamping with only some of the blanks (a signed copy's, see src/sign/useSends.ts) loses nothing; a form
 * field's id gets none. Set even when there is nothing to place: it also says the content was stored by an
 * editor that keeps places, which writes none of the shapes reopening mends (src/ui/relayout.ts).
 */
export function withPlaces(content: Content, fields: readonly Field[]): Content {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const kept = readPlaces(content);
  const places: Record<string, BlankPlace> = {};
  for (const id of namedIds(content)) {
    const f = byId.get(id);
    const place = f ? placeOf(f) : kept.get(id);
    if (place) places[id] = place;
  }
  return { ...content, places };
}

/** True for content stored with its blanks' places (withPlaces), however many there are. */
export function hasPlaces(content: Content): boolean {
  const places = content.places as unknown;
  return !!places && typeof places === 'object' && !Array.isArray(places);
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The well-formed places stored with `content`, by id. Anything else (a damaged or foreign record) is left out. */
export function readPlaces(content: Content): Map<string, BlankPlace> {
  const out = new Map<string, BlankPlace>();
  if (!hasPlaces(content)) return out;
  for (const [id, raw] of Object.entries(content.places as Record<string, unknown>)) {
    const p = raw as Partial<BlankPlace> | null;
    if (!p || typeof p !== 'object' || !Number.isInteger(p.page) || (p.page as number) < 0) continue;
    if (!finite(p.x) || !finite(p.y) || !finite(p.w) || !finite(p.h) || p.w < 0 || p.h < 0) continue;
    out.set(id, { page: p.page as number, x: p.x, y: p.y, w: p.w, h: p.h, ...(p.check === true && { check: true as const }) });
  }
  return out;
}

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);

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
function sameBox(place: BlankPlace, field: Field): boolean {
  return holds(place, middle(field.rect), 2) || holds(field.rect, middle(place), 2);
}

/** A blank of the stored place's sort (checkbox or not) on its page. */
const sameSort = (place: BlankPlace, field: Field) => field.page === place.page && (field.kind === 'check') === !!place.check;

/**
 * How much `field` is the blank stored at `place`, higher for more alike; null when it is not that blank at all.
 * It is when it is of the same sort, on the same page, and the two boxes share at least half of the smaller one
 * (a checkbox: one's middle lies in the other). So a blank read since as two is either half, and one read since
 * together with its neighbour is the whole.
 */
export function likeness(place: BlankPlace, field: Field): number | null {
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

/**
 * Which of `fields` the stored place `place` keeps left empty, given every place left empty (`all`): blanks of
 * its sort it overlaps that those places cover for three fifths or more. So one blank now read as two keeps
 * both halves left empty, and one now read together with a blank that was not left empty is asked for again.
 * A checkbox is kept by its middle. In reading order.
 */
export function skippedAt(place: BlankPlace, all: readonly BlankPlace[], fields: readonly Field[]): Field[] {
  const out = fields.filter((f) => {
    if (!sameSort(place, f)) return false;
    if (place.check || !area(f.rect)) return sameBox(place, f);
    if (!overlap(place, f.rect)) return false;
    const covered = all.reduce((sum, p) => sum + (sameSort(p, f) ? overlap(p, f.rect) : 0), 0);
    return covered >= COVERED * area(f.rect);
  });
  return out.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

/**
 * The places a merge of two stored copies keeps (src/state/sync.ts mergeDocs): each id the merged content names
 * takes its place from the copy its answer or skip came from (`fromLocal`), else from the other. Undefined when
 * neither copy kept places, so content stored before places were kept stays that way.
 */
export function mergedPlaces(merged: Content, local: Content, remote: Content, fromLocal: (id: string) => boolean): Record<string, BlankPlace> | undefined {
  if (!hasPlaces(local) && !hasPlaces(remote)) return undefined;
  const mine = readPlaces(local);
  const theirs = readPlaces(remote);
  const out: Record<string, BlankPlace> = {};
  for (const id of namedIds(merged)) {
    const place = fromLocal(id) ? (mine.get(id) ?? theirs.get(id)) : (theirs.get(id) ?? mine.get(id));
    if (place) out[id] = place;
  }
  return out;
}
