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
 * hand belongs to; older content falls back on what the other answers show (src/ui/blankIds.ts).
 *
 * An answer or mark whose blank this session does not find is kept for a session that does: under an id that
 * names no blank here, so it is out of this session's steps, with the blank's stored place (Content.parked). One
 * with no stored place keeps its id while no other blank carries it, and loses it otherwise. Items are never
 * moved or rewritten: only `fieldId` changes. Pure.
 */
import { filledIds } from '../engine/blanks';
import type { CheckItem, Field, ImageItem, Item, Rect, TextItem } from '../engine/types';
import type { BlankPlace, Content } from '../state/editor';
import { idMover, PARKED, parseBlankId } from './blankIds';
import { blankAt, likeness, readPlaces, sameBlank, skippedAt } from '../state/places';
import { DOC_LINE_HEIGHT } from './textMetrics';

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

/** How far the item's anchor is, up or down, from the line the app writes it on in `f` (src/ui/fill.ts). */
function rise(s: Saved, f: Field): number {
  if (s.item.type === 'check') return Math.abs(s.at.y - (f.rect.y + 0.4 * Math.max(f.rect.w, f.rect.h) * 1.1));
  return Math.abs(s.at.y - (s.item.type === 'image' ? f.baseline : f.baseline - 1));
}

/**
 * True while an answer placed by hand still lies over the line the app writes on in `f`: that line passes through
 * its first line of type, which starts across the blank. Ink holds the blank's printed line and reaches across
 * the blank.
 */
function covers(s: Saved, f: Field): boolean {
  const it = s.item;
  if (it.type === 'check') return false;
  if (it.type === 'image') return f.baseline >= it.y && f.baseline <= it.y + it.h && it.x < f.rect.x + f.rect.w && it.x + it.w > f.rect.x;
  const r = region(it, f);
  const line = f.baseline - 1;
  return line >= it.y - 1 && line <= it.y + it.fontSize * DOC_LINE_HEIGHT + 1 && s.at.x >= r.x && s.at.x <= r.x + r.w;
}

/** What an old blank id names now, where no stored place says. */
interface Namer {
  /** The id it names for certain, from the ids the answers' places and positions show (idMover). Null when unknown. */
  sure: (old: string) => string | null;
  /**
   * That, or else the id itself while every answer that shows anything kept its id: nothing then shows the
   * document's blanks were numbered differently, though a blank found or lost past the last such answer would
   * not show. Null when unknown.
   */
  any: (old: string) => string | null;
}

function namer(moves: readonly (readonly [string, string])[]): Namer {
  const sure = idMover(moves);
  const steady = moves.every(([old, now]) => old === now);
  return { sure, any: (old) => sure(old) ?? (steady && parseBlankId(old) ? old : null) };
}

/** How far from the blank an item that sits on none may be and still be its answer: a hand-moved one may have strayed further. */
const REACH = { placed: 6, moved: 24 };

/** An anchor this close, up or down, to where the app writes into a blank is on that blank's own printed line. */
const ON_LINE = 3;

/**
 * Ink the app drew crosses its blank's line where its anchor is. A blank whose line lies further than this from the
 * anchor is another line's, though its box reaches up to the ink: forms set their lines further apart.
 */
const INK_LINE = 6;

/**
 * The content with every item that names a detected blank bound to the blank it sits on now, and the blanks
 * left empty on purpose following theirs (skipsFor). The stored places are left out: the editor works without
 * them and they are written again with every save (withPlaces); only those of blanks not found now stay, as
 * `parked`. Returns `content` itself when nothing changes. `ratio` is the text baseline's depth in a line of
 * type (src/ui/textMetrics.ts baselineRatio).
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
    // An id that only stands for a blank not found before is no blank's number.
    if (shown && parseBlankId(s.old)?.sort !== PARKED) moves.push([s.old, f.id]);
  };
  /** The free blank closest to the item among those `fits` lets through: inside a blank before beside one; a tie goes to the blank the stored id names. */
  const nearest = (s: Saved, fits: (f: Field, g: number) => boolean): Field | null => {
    const ok = free(s);
    let best: Field | null = null;
    let score = Infinity;
    for (const f of on(s)) {
      if (!ok(f)) continue;
      const g = gap(region(s.item, f), s.at);
      if (!fits(f, g)) continue;
      const d = g * 1000 + offset(s, f) - (f.id === s.old ? 0.5 : 0);
      if (d < score) [best, score] = [f, d];
    }
    return best;
  };

  // Moved by hand, with a stored place: the blank at that place, wherever the person left the item. While that
  // blank is found where it was, it is that one, though the item now lies on another blank across it. Where it
  // is now read as more than one, the part the item sits on.
  for (const s of saved) {
    const { place } = s;
    if (!s.moved || !place) continue;
    const ok = free(s);
    const like = on(s).filter((f) => ok(f) && likeness(place, f) !== null);
    const same = blankAt(place, like, (f) => sameBlank(place, f));
    const under = like.filter((f) => gap(region(s.item, f), s.at) === 0).sort((a, b) => offset(s, a) - offset(s, b))[0];
    bind(s, same ?? under ?? blankAt(place, like, () => true), true);
  }

  // On a blank: each to the blank it sits on, the closest fits first. Where blanks now overlap, the one at the
  // stored place goes first. Ink is on a blank only where it crosses that blank's line: the box of the line under
  // it, which reaches up to it, is not where it was drawn.
  const fits: { s: Saved; f: Field; d: number }[] = [];
  for (const s of saved) {
    if (s.moved) continue;
    for (const f of on(s)) {
      if (!sorts(s.item, f) || gap(region(s.item, f), s.at) > 0) continue;
      if (s.item.type === 'image' && rise(s, f) > INK_LINE) continue;
      fits.push({ s, f, d: offset(s, f) - (s.place && likeness(s.place, f) !== null ? 1000 : 0) });
    }
  }
  fits.sort((a, b) => a.d - b.d || a.s.index - b.s.index);
  for (const { s, f } of fits) if (!bound.has(s.index) && free(s)(f)) bind(s, f, true);

  // Off every blank, with a stored place: the blank at that place, if one is still there.
  for (const s of saved) if (!bound.has(s.index) && s.place) bind(s, blankAt(s.place, on(s), free(s)), true);

  // Stored without a place (before places were kept).
  const named = namer(moves);
  const byId = new Map(fields.map((f) => [f.id, f]));
  for (const s of saved) {
    if (bound.has(s.index)) continue;
    if (!s.moved) {
      // Written in place: a blank on the answer's own printed line, found a little to the side of where it was.
      // A blank a line up or down is another blank, however close: its own is no longer found. A tick has no
      // printed line, and one dragged or grown by hand is never marked so: the box it lies near.
      bind(
        s,
        nearest(s, (f, g) => g <= REACH.placed && (s.item.type === 'check' || rise(s, f) <= ON_LINE)),
        false,
      );
      continue;
    }
    const ok = free(s);
    // Moved by hand: the blank its id names, when the answers around it show for certain which that is.
    const sure = byId.get(named.sure(s.old) ?? '');
    if (sure && ok(sure)) {
      bind(s, sure, false);
      continue;
    }
    // Otherwise the id is taken at its word only while nothing shows the blanks were numbered differently, and
    // a blank found or lost before it would not show. So where it sits goes first: the blank its id names while
    // the answer sits on it or still lies over its line (a nudge or a larger size leaves it there), else another
    // blank's own line; then the blank its id names if that is near, else a blank it lies in; then the blank its
    // id names, however far it was dragged.
    const told = byId.get(named.any(s.old) ?? '');
    const own = told && ok(told) ? told : null;
    const far = own ? gap(region(s.item, own), s.at) : Infinity;
    bind(
      s,
      (own && (far === 0 || covers(s, own)) ? own : null) ??
        nearest(s, (f, g) => g === 0 && rise(s, f) <= ON_LINE) ??
        (far <= REACH.moved ? own : null) ??
        nearest(s, (_f, g) => g === 0) ??
        own ??
        nearest(s, (_f, g) => g <= REACH.moved),
      false,
    );
  }

  // A blank not found in this session: its answers and marks keep a name for it that no blank here carries.
  const taken = new Set(byId.keys());
  for (const it of content.items) if (it.fieldId) taken.add(it.fieldId);
  for (const id of content.skipped ?? []) taken.add(id);
  const parked: Record<string, BlankPlace> = {};
  const stands = new Map<string, string>();
  const park = (old: string): string | null => {
    const place = places.get(old);
    // With no place to find the blank by again, its id stays only while no other blank carries it.
    if (!place) return byId.has(old) ? null : old;
    let id = stands.get(old);
    if (!id) {
      id = old;
      for (let n = 0; byId.has(id) || (id !== old && taken.has(id)); n++) id = `p${place.page}-${PARKED}${n}`;
      taken.add(id);
      stands.set(old, id);
    }
    parked[id] = place;
    return id;
  };

  let changed = false;
  const items = content.items.map((item, index) => {
    if (!bound.has(index)) return item;
    const id = bound.get(index)?.id ?? park(item.fieldId!);
    if (id === item.fieldId) return item;
    changed = true;
    if (id) return { ...item, fieldId: id } as Item;
    const { fieldId: _gone, ...rest } = item as Answer;
    return rest as Item;
  });
  const skipped = skipsFor(content, places, fields, filledIds(items), named, park);
  const carried = Object.keys(parked).length > 0;
  if (!changed && skipped === content.skipped && !carried && !('places' in content) && !('placesFor' in content) && !('parked' in content)) return content;
  const { places: _stored, placesFor: _for, parked: _was, skipped: _old, ...rest } = content;
  return { ...rest, items: changed ? items : content.items, ...(skipped && { skipped }), ...(carried && { parked }) };
}

/**
 * The blanks left empty on purpose, by their ids now. A blank with a stored place is found again by it: what
 * blanks the places left empty cover now (skippedAt), so one now read as two stays left empty in both halves;
 * where no blank is there in this session, the mark waits with its place for one that finds it (`park`). A blank
 * without a stored place (stored before places were kept, or left empty since by a build that keeps none) has
 * only what the answers show (Namer): where they show for certain what its id names now, that blank; otherwise
 * its id is taken at its word while no answer shows the blanks were numbered differently, as before places were
 * kept, and dropped when one does, so the blank is asked for again rather than a different one hidden from the
 * check before export. A blank now holding an answer is no longer left empty. Ids that are not detected blanks'
 * (form fields' steps) stay as they are. Returns `content.skipped` itself when nothing changes.
 */
function skipsFor(content: Content, places: Map<string, BlankPlace>, fields: readonly Field[], filled: Set<string>, named: Namer, park: (old: string) => string | null): string[] | undefined {
  const { skipped } = content;
  if (!skipped) return skipped;
  const byId = new Map(fields.map((f) => [f.id, f]));
  const all = skipped.flatMap((id) => places.get(id) ?? []);
  const out: string[] = [];
  const add = (id: string | null, blank = true) => {
    if (id !== null && !(blank && filled.has(id)) && !out.includes(id)) out.push(id);
  };
  for (const id of skipped) {
    const place = places.get(id);
    if (place) {
      const at = skippedAt(place, all, fields);
      for (const f of at) add(f.id);
      if (!at.length) add(park(id), false);
    } else if (!parseBlankId(id)) add(id, false);
    else {
      const now = named.any(id);
      if (now && byId.has(now)) add(now);
      // Its own id, and no blank carries it in this session: kept for one that finds the blank.
      else if (now === id) add(id, false);
    }
  }
  return out.length === skipped.length && out.every((id, i) => id === skipped[i]) ? skipped : out;
}
