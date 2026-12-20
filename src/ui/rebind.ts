/**
 * Saved answers bound again to the blanks they sit on, when a stored document is opened.
 *
 * Blank ids count blanks in the order detection finds them on a page, so an update that finds one blank more
 * or one fewer gives the blanks after it other ids. Answers, ticks and signatures carry the id of the blank
 * they were written into, and everything keyed by it (Step by step, the check before export, copying to
 * repeating blanks, laying an edited answer out again, the blanks left empty on purpose) would follow the old
 * id to whatever blank holds it now. Here each saved item is bound to the blank it sits on, by where it is on
 * its page: a written answer by where its first line starts, a signature by where its line crosses it, a tick
 * by its middle. The places stored with the content (src/state/places.ts) settle which blank an answer moved by
 * hand belongs to; older content falls back on what the other answers show (src/ui/blankIds.ts). An item on no
 * blank keeps no id. Items are never moved or rewritten: only `fieldId` changes. Pure.
 */
import { filledIds } from '../engine/blanks';
import type { CheckItem, Field, ImageItem, Item, Rect, TextItem } from '../engine/types';
import type { BlankPlace, Content } from '../state/editor';
import { idMover, parseBlankId } from './blankIds';
import { blankAt, hasPlaces, likeness, readPlaces, skippedAt } from '../state/places';

type Answer = TextItem | ImageItem | CheckItem;

/** A stored item that names a detected blank. */
interface Saved {
  index: number;
  item: Answer;
  /** The blank id it was stored with. */
  old: string;
  /** Where that blank was when the content was stored, when the content says. */
  place?: BlankPlace;
  /** Moved or sized by hand: where it sits says less than the blank it was written into. */
  moved: boolean;
  /** The point that says which blank it is on (anchorOf). */
  at: { x: number; y: number };
}

const isAnswer = (it: Item): it is Answer => it.type === 'text' || it.type === 'image' || it.type === 'check';

/** Where a written answer's first line starts on its baseline, where a signature's line crosses it (a fifth up from its foot), a tick's middle. */
function anchorOf(item: Answer, ratio: number): { x: number; y: number } {
  if (item.type === 'text') return { x: item.x, y: item.y + item.fontSize * ratio };
  if (item.type === 'image') return { x: item.x, y: item.y + item.h * 0.8 };
  return { x: item.x + item.size / 2, y: item.y + item.size / 2 };
}

/** A blank the item can be written into: on its page, a checkbox for a tick and a blank for writing or ink. */
const sorts = (item: Answer, f: Field) => f.page === item.page && (f.kind === 'check') === (item.type === 'check');

/**
 * Where the anchor of an item written into `f` lies: around where src/ui/fill.ts puts it, a little wider for
 * layouts of earlier versions and small nudges. A tick's middle is in the box.
 */
function region(item: Answer, f: Field): Rect {
  const r = f.rect;
  const right = r.x + Math.max(r.w - 4, 2);
  if (item.type === 'check') return { x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h + 4 };
  const left = item.type === 'image' ? r.x - 10 : Math.min(r.x, f.slots?.[0]?.x ?? Infinity) - 6;
  const top = item.type === 'image' ? r.y - 6 : r.y - 1;
  const bottom = f.baseline + (item.type === 'image' ? 8 : 4);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** How far a point lies outside a box; 0 inside it. */
function gap(r: Rect, p: { x: number; y: number }): number {
  if (r.w < 0 || r.h < 0) return Infinity;
  return Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), Math.max(r.y - p.y, 0, p.y - (r.y + r.h)));
}

/** How far the item's anchor is from where the app writes into `f` (src/ui/fill.ts); smaller is closer. */
function offset(s: Saved, f: Field): number {
  const r = f.rect;
  const { x, y } = s.at;
  if (s.item.type === 'check') {
    const size = Math.max(r.w, r.h) * 1.1;
    return Math.hypot(x - (r.x + 0.45 * size), y - (r.y + 0.4 * size));
  }
  if (s.item.type === 'image') return Math.abs(y - f.baseline) + Math.abs(x - (r.x + 2)) / 4;
  const last = f.slots?.[f.slots.length - 1];
  const start = last?.open ? last.x : r.x + 2;
  const left = Math.min(r.x, f.slots?.[0]?.x ?? Infinity);
  return Math.abs(y - (f.baseline - 1)) + Math.max(0, left - x, x - start) / 4;
}

/**
 * What an old blank id names now, for content stored before places were kept, from the ids the answers' places
 * and positions show (`moves`): what idMover can tell for certain, and otherwise the id itself when every answer
 * kept its id, since then nothing shows the document's blanks were numbered differently. Null when unknown.
 */
function namer(moves: readonly (readonly [string, string])[]): (old: string) => string | null {
  const mover = idMover(moves);
  const steady = moves.length > 0 && moves.every(([old, now]) => old === now);
  return (old) => mover(old) ?? (steady && parseBlankId(old) ? old : null);
}

/** How far from the blank an item that sits on none may be and still be its answer: a hand-moved one may have strayed further. */
const REACH = { placed: 6, moved: 24 };

/**
 * The content with every item that names a detected blank bound to the blank it sits on now, and the blanks
 * left empty on purpose following theirs (skipsFor). The stored places are left out: the editor works without
 * them and they are written again with every save (withPlaces). Returns `content` itself when nothing changes.
 * `ratio` is the text baseline's depth in a line of type (src/ui/textMetrics.ts baselineRatio).
 */
export function rebind(content: Content, fields: readonly Field[], ratio: () => number = () => 0.9): Content {
  const places = readPlaces(content);
  const saved: Saved[] = [];
  let depth: number | undefined;
  content.items.forEach((item, index) => {
    if (!isAnswer(item) || !item.fieldId || !parseBlankId(item.fieldId)) return;
    depth ??= ratio();
    saved.push({ index, item, old: item.fieldId, place: places.get(item.fieldId), moved: item.type !== 'check' && item.placed === 'user', at: anchorOf(item, depth) });
  });

  const pages = new Map<number, Field[]>();
  for (const f of fields) {
    const list = pages.get(f.page);
    if (list) list.push(f);
    else pages.set(f.page, [f]);
  }
  const on = (s: Saved) => pages.get(s.item.page) ?? [];
  const bound = new Map<number, Field | null>();
  /** Blank id → the old id whose answers took it: answers stored under one id may share a blank, others may not. */
  const owner = new Map<string, string>();
  /** Old id → new id, where an item's place or position shows it. */
  const moves: [string, string][] = [];
  const free = (s: Saved) => (f: Field) => sorts(s.item, f) && (owner.get(f.id) ?? s.old) === s.old;
  const bind = (s: Saved, f: Field | null, shown: boolean) => {
    bound.set(s.index, f);
    if (!f) return;
    owner.set(f.id, s.old);
    if (shown) moves.push([s.old, f.id]);
  };

  // Moved by hand, with a stored place: the blank at that place, wherever the person left the item.
  for (const s of saved) if (s.moved && s.place) bind(s, blankAt(s.place, on(s), free(s)), true);

  // On a blank: each to the blank it sits on, the closest fits first. Where blanks now overlap, the one at the
  // stored place goes first.
  const fits: { s: Saved; f: Field; d: number }[] = [];
  for (const s of saved) {
    if (s.moved) continue;
    for (const f of on(s)) {
      if (!sorts(s.item, f) || gap(region(s.item, f), s.at) > 0) continue;
      fits.push({ s, f, d: offset(s, f) - (s.place && likeness(s.place, f) !== null ? 1000 : 0) });
    }
  }
  fits.sort((a, b) => a.d - b.d || a.s.index - b.s.index);
  for (const { s, f } of fits) if (!bound.has(s.index) && free(s)(f)) bind(s, f, true);

  // Off every blank, with a stored place: the blank at that place, if one is still there.
  for (const s of saved) if (!bound.has(s.index) && s.place) bind(s, blankAt(s.place, on(s), free(s)), true);

  // Stored without a place (before places were kept). Moved by hand: the blank its id names, when the answers
  // around it show that id still names the same blank. Otherwise the free blank it sits on or is closest to.
  const named = namer(moves);
  const byId = new Map(fields.map((f) => [f.id, f]));
  for (const s of saved) {
    if (bound.has(s.index)) continue;
    const ok = free(s);
    const own = s.moved ? byId.get(named(s.old) ?? '') : undefined;
    if (own && ok(own)) {
      bind(s, own, false);
      continue;
    }
    let best: Field | null = null;
    let score = Infinity;
    for (const f of on(s)) {
      if (!ok(f)) continue;
      const g = gap(region(s.item, f), s.at);
      if (g > (s.moved ? REACH.moved : REACH.placed)) continue;
      // Inside a blank before beside one; a tie goes to the blank the stored id names.
      const d = g * 1000 + offset(s, f) - (f.id === s.old ? 0.5 : 0);
      if (d < score) [best, score] = [f, d];
    }
    bind(s, best, false);
  }

  let changed = false;
  const items = content.items.map((item, index) => {
    if (!bound.has(index)) return item;
    const f = bound.get(index)!;
    if (f?.id === item.fieldId) return item;
    changed = true;
    if (f) return { ...item, fieldId: f.id } as Item;
    const { fieldId: _gone, ...rest } = item as Answer;
    return rest as Item;
  });
  const skipped = skipsFor(content, places, fields, filledIds(items), named);
  if (!changed && skipped === content.skipped && !('places' in content)) return content;
  const { places: _stored, skipped: _old, ...rest } = content;
  return { ...rest, items: changed ? items : content.items, ...(skipped && { skipped }) };
}

/**
 * The blanks left empty on purpose, by their ids now. A blank with a stored place is found again by it: what
 * blanks the places left empty cover now (skippedAt), so one now read as two stays left empty in both halves.
 * Content stored before places were kept has only what its answers show (namer); a blank whose id cannot be
 * told is dropped, so it is asked for again rather than a different blank being hidden from the check before
 * export. A blank now holding an answer is no longer left empty. Ids that are not detected
 * blanks' (form fields' steps) stay as they are. Returns `content.skipped` itself when nothing changes.
 */
function skipsFor(content: Content, places: Map<string, BlankPlace>, fields: readonly Field[], filled: Set<string>, named: (old: string) => string | null): string[] | undefined {
  const { skipped } = content;
  if (!skipped) return skipped;
  const stamped = hasPlaces(content);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const all = skipped.flatMap((id) => places.get(id) ?? []);
  const out: string[] = [];
  const add = (id: string, blank = true) => {
    if (!(blank && filled.has(id)) && !out.includes(id)) out.push(id);
  };
  for (const id of skipped) {
    const place = places.get(id);
    if (place) for (const f of skippedAt(place, all, fields)) add(f.id);
    else if (!parseBlankId(id)) add(id, false);
    // Content stored with places placed every blank it named: a blank id without one named no blank even then.
    else if (!stamped) {
      const now = named(id);
      if (now && byId.has(now)) add(now);
    }
  }
  return out.length === skipped.length && out.every((id, i) => id === skipped[i]) ? skipped : out;
}
