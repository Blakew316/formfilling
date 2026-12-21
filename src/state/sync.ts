/**
 * iCloud sync of the library and signer profiles between the owner's devices, web side.
 *
 * Only the native app syncs (src/native/useSync.ts wires this in); the plain website never does.
 * IndexedDB stays the source of truth on each device. The app mirrors it into its iCloud Drive
 * container (native/SuitUp/Platform/CloudSync.swift): one JSON record per document, each PDF once
 * under its SHA-256, a tombstone per deleted document, and one profiles file. It hands back what
 * other devices changed. Every merge decision is made here:
 * - per document, a three-way merge against the base: the last copy this device and iCloud agreed on
 *   (mergeDocs). Items merge by id, form values by field name, the name and the file as single values.
 *   A change made on one side only is kept; a deletion wins over an unchanged item and loses to an edit;
 *   when both sides changed the same thing, the copy saved later wins. The base is kept per document on
 *   this device only, as fingerprints (loadBase, kept in IndexedDB), and never synced;
 * - each uploaded record lists the copies it includes (`seen`), so the receiver can merge against a copy
 *   it knows both sides have, including one it uploaded itself;
 * - a tombstone at least as new as a copy deletes it, so a deleted document never comes back from a
 *   device that still had an older copy; an edit made after the deletion wins over it;
 * - profiles merge per profile, the copy changed most recently winning, with removed profiles kept as
 *   tombstones too.
 *
 * Page → app messages: syncHello, syncDocs {docs: JSON text[]}, syncPdf {sha} with the bytes sent
 * through the local server (bridge.ts postBytes), syncTombstones {tombstones}, syncProfiles {json, base},
 * syncWant {pdfs}.
 * App → page calls: syncApply(json), syncPdf(sha, token), syncNeed(json), syncStop().
 *
 * Everything above the client is pure and unit tested; the client takes its storage and bridge as
 * arguments so the whole exchange can be tested without a browser.
 */
import type { Item } from '../engine/types';
import type { Content } from './editor';
import { summarize, type LibraryChange, type SavedDoc, type SavedDocMeta } from './library';
import { mergedPlaces, mergeNames, readPlaces, hasPlaces, samePlace, type Named } from './places';
import { fingerprint } from './print';
import { emptyEntry, isBlank, normalizeStore, type ProfileStore, type SignerProfile } from './profiles';

export { fingerprint };

/** A document as iCloud stores it (Sync/docs/<id>.json): everything but the PDF itself. */
export interface SyncDoc extends SavedDocMeta {
  /** SHA-256 (hex) of the PDF bytes as stored now, after any page edits. iCloud keeps them once, as pdf/<pdf>.pdf. */
  pdf: string;
  content: Content;
  /** updatedAt of earlier copies of this document that this one includes: the writer's base and its own recent uploads. */
  seen?: number[];
}

export interface Tombstone {
  id: string;
  deletedAt: number;
}

/** Sync/profiles.json. */
export interface SyncProfiles {
  /** The writer's active profile. A device with no details of its own starts on it. */
  activeId?: string;
  /** Profiles with details, by id. Blank profiles are never synced. */
  profiles: SignerProfile[];
  /** Removed profiles: id → when. */
  removed: Record<string, number>;
}

/** What this device remembers between visits (localStorage). */
export interface SyncMemory {
  /** Documents deleted here: id → when. */
  docs: Record<string, number>;
  /** Profiles removed here or on another device: id → when. */
  profiles: Record<string, number>;
}

/** What the app sends with syncApply. A full payload is everything iCloud holds. */
export interface SyncPayload {
  full: boolean;
  docs: SyncDoc[];
  tombstones: Tombstone[];
  /** Documents iCloud has that are still downloading: not missing, just not readable yet. */
  pending: string[];
  /** The profiles file: its current text and any conflicting copies, and a fingerprint of the current text. */
  profiles?: { base: string; versions: SyncProfiles[] };
}

/**
 * A copy of a document as fingerprints: enough to tell what changed since, nothing to rebuild it from.
 * A merge only compares against its base, so a few bytes per item do.
 */
export interface SyncBase {
  updatedAt: number;
  name: string;
  pdf: string;
  /** Item id → fingerprint. */
  items: Record<string, string>;
  /** Form field name → fingerprint of its value. */
  form: Record<string, string>;
  /** Blanks left empty on purpose (Content.skipped). Absent in bases saved before skips synced. */
  skipped?: string[];
}

/** What this device keeps per document (IndexedDB, see loadBase; never synced). */
export interface SyncBaseEntry {
  /** The last copy from iCloud this device took in. */
  base?: SyncBase;
  /** Copies uploaded from here, oldest first; one becomes the base when another device's record includes it. */
  sent: SyncBase[];
}

const HASH = /^[0-9a-f]{64}$/;
/** Ids become file names in iCloud, so only these characters (UUIDs) are synced. */
const ID = /^[A-Za-z0-9-]{1,64}$/;
/** Uploads remembered per document. */
const SENT = 4;

export const isSyncId = (id: unknown): id is string => typeof id === 'string' && ID.test(id);
export const isPdfHash = (sha: unknown): sha is string => typeof sha === 'string' && HASH.test(sha);

function parse(raw: unknown): Record<string, unknown> | null {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

function isContent(c: unknown): c is Content {
  const v = c as Content | null;
  return (
    !!v &&
    typeof v === 'object' &&
    Array.isArray(v.items) &&
    !!v.formValues &&
    typeof v.formValues === 'object' &&
    (v.skipped === undefined || isStrings(v.skipped))
  );
}

const isTime = (t: unknown): t is number => typeof t === 'number' && Number.isFinite(t);

/** A document record from iCloud (JSON text or object), or null when it is not one. */
export function readSyncDoc(raw: unknown): SyncDoc | null {
  const v = parse(raw);
  if (!v || !isSyncId(v.id) || typeof v.name !== 'string' || !isPdfHash(v.pdf) || !isContent(v.content)) return null;
  const doc: SyncDoc = {
    id: v.id,
    name: v.name,
    pages: Number(v.pages) || 0,
    createdAt: Number(v.createdAt) || 0,
    updatedAt: Number(v.updatedAt) || 0,
    filled: Number(v.filled) || 0,
    signed: v.signed === true,
    pdf: v.pdf,
    content: v.content,
  };
  if (typeof v.thumb === 'string' && v.thumb.startsWith('data:image/')) doc.thumb = v.thumb;
  if (typeof v.sha === 'string') doc.sha = v.sha;
  if (v.locked === true) doc.locked = true;
  // Blanks left empty when the writer last counted (the library tile's "12 left"): only a count is kept.
  if (typeof v.left === 'number' && Number.isInteger(v.left) && v.left >= 0) doc.left = v.left;
  // The PDF's own fields, and those left empty, counted the same way.
  if (typeof v.widgetsLeft === 'number' && Number.isInteger(v.widgetsLeft) && v.widgetsLeft >= 0) doc.widgetsLeft = v.widgetsLeft;
  if (typeof v.widgets === 'number' && Number.isInteger(v.widgets) && v.widgets >= 0) doc.widgets = v.widgets;
  // Whether the PDF arrived signed (a sealed copy): only true or false, and how that was decided only as a number.
  if (typeof v.sealed === 'boolean') doc.sealed = v.sealed;
  if (typeof v.sealCheck === 'number' && Number.isInteger(v.sealCheck)) doc.sealCheck = v.sealCheck;
  if (Array.isArray(v.seen)) {
    const seen = v.seen.filter(isTime).slice(0, SENT + 1);
    if (seen.length) doc.seen = seen;
  }
  return doc;
}

function readTimes(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, at] of Object.entries(raw as Record<string, unknown>)) if (isTime(at)) out[id] = at;
  return out;
}

export function readTombstone(raw: unknown): Tombstone | null {
  const v = parse(raw);
  return v && isSyncId(v.id) && isTime(v.deletedAt) ? { id: v.id, deletedAt: v.deletedAt } : null;
}

/** The profiles file (JSON text or object), cleaned like a stored profile store, or null. */
export function readSyncProfiles(raw: unknown): SyncProfiles | null {
  const v = parse(raw);
  if (!v || !Array.isArray(v.profiles)) return null;
  // Entries without an id get '' (never a random one, which would differ per device) and are dropped.
  const store = normalizeStore({ activeId: v.activeId, profiles: v.profiles }, () => '');
  const profiles = (store?.profiles ?? []).filter((p) => isSyncId(p.id) && !isBlank(p));
  const out: SyncProfiles = { profiles, removed: readTimes(v.removed) };
  if (typeof v.activeId === 'string' && profiles.some((p) => p.id === v.activeId)) out.activeId = v.activeId;
  return out;
}

/** The record iCloud stores for a saved document, given the fingerprint of its bytes and the copies it includes. */
export function toSyncDoc(doc: SavedDoc, pdf: string, seen: number[] = []): SyncDoc {
  const { bytes: _bytes, ...meta } = doc;
  const record: SyncDoc = { ...meta, pdf };
  if (seen.length) record.seen = seen;
  return record;
}

export function fromSyncDoc(doc: SyncDoc, bytes: Uint8Array): SavedDoc {
  const { pdf: _pdf, seen: _seen, ...rest } = doc;
  return { ...rest, bytes };
}

// Merge

/** JSON with object keys sorted, so equal values read the same whatever order their keys were written in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonical(v))).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => (value as Record<string, unknown>)[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const itemPrint = (item: Item) => fingerprint(canonical(item));
const own = (record: Record<string, string>, key: string) => (Object.hasOwn(record, key) ? record[key] : undefined);

/** The base to keep for a copy of a document. */
export function baseOf(doc: Pick<SyncDoc, 'updatedAt' | 'name' | 'pdf' | 'content'>): SyncBase {
  return {
    updatedAt: doc.updatedAt,
    name: doc.name,
    pdf: doc.pdf,
    items: Object.fromEntries(doc.content.items.map((it) => [it.id, itemPrint(it)])),
    form: Object.fromEntries(Object.entries(doc.content.formValues).map(([k, v]) => [k, fingerprint(String(v))])),
    skipped: [...(doc.content.skipped ?? [])],
  };
}

type Side = 'same' | 'local' | 'remote';

/**
 * Which side's value a three-way merge keeps, given fingerprints (undefined: absent, so deleted or never there).
 * Changed on one side only: that side. Deleted on one side, edited on the other: the edit. Changed on both: the later.
 */
function pick(base: string | undefined, local: string | undefined, remote: string | undefined, localLater: boolean): Side {
  if (local === remote) return 'same';
  if (local === base) return 'remote';
  if (remote === base) return 'local';
  if (local === undefined) return 'remote';
  if (remote === undefined) return 'local';
  return localLater ? 'local' : 'remote';
}

/** Same name, file and content. */
export function sameDoc(a: Pick<SyncDoc, 'name' | 'pdf' | 'content'>, b: Pick<SyncDoc, 'name' | 'pdf' | 'content'>): boolean {
  return a.name === b.name && a.pdf === b.pdf && canonical(a.content) === canonical(b.content);
}

/**
 * Merges the copy here with iCloud's, against `base` (null: no copy both are known to share, so nothing counts as
 * deleted and everything either side has is kept). Per item id, per form field and for the name:
 * - a change made on one side only is kept, including a deletion of something the other side left alone;
 * - deleted on one side and edited on the other keeps the edit;
 * - changed on both sides, the copy saved later wins (ties go the same way on every device);
 * - the same blank filled on both sides keeps the later side's answer only. A blank is told by the place each copy
 *   stores for its id, else by its id: each device numbers the blanks it reads, so one id can name two blanks, and
 *   the blank named by it second then takes an id no copy uses (src/state/places.ts mergeNames).
 * The file (pages) is one value: changed on one side, it comes with its page count and preview. Changed on both
 * sides, or different with no base, items would land on the wrong pages, so the later copy wins whole.
 * Items keep iCloud's order, with ones only here after them. The caller sets updatedAt.
 */
export function mergeDocs(base: SyncBase | null, local: SyncDoc, remote: SyncDoc): SyncDoc {
  const localLater = local.updatedAt > remote.updatedAt || (local.updatedAt === remote.updatedAt && canonical(local) > canonical(remote));
  const file = pick(base?.pdf, local.pdf, remote.pdf, localLater);
  if (file !== 'same' && local.pdf !== base?.pdf && remote.pdf !== base?.pdf) {
    const { seen: _seen, ...winner } = localLater ? local : remote;
    return { ...winner, id: remote.id };
  }

  const mine = new Map(local.content.items.map((it) => [it.id, it]));
  const theirs = new Map(remote.content.items.map((it) => [it.id, it]));
  const picked: { item: Item; side: Side }[] = [];
  for (const id of [...theirs.keys(), ...[...mine.keys()].filter((k) => !theirs.has(k))]) {
    const l = mine.get(id);
    const r = theirs.get(id);
    const side = pick(base ? own(base.items, id) : undefined, l && itemPrint(l), r && itemPrint(r), localLater);
    const item = side === 'local' ? l : side === 'remote' ? r : (r ?? l);
    if (item) picked.push({ item, side });
  }
  // Which blank an answer names, by the place its own copy stores for its id. Each device numbers the blanks it
  // reads (src/ui/rebind.ts), so the copies can give one blank two ids and one id to two blanks.
  const source = file === 'local' ? local : remote;
  // A place is told on one file: where the copies' files differ, only the copy whose file is kept has places for
  // the merged content, whose ids number that file's blanks.
  const told = (doc: SyncDoc): Content => {
    if (local.pdf === remote.pdf || doc === source) return doc.content;
    const { places: _places, placesFor: _for, parked: _parked, ...bare } = doc.content;
    return bare;
  };
  const [placesHere, placesThere] = [readPlaces(told(local)), readPlaces(told(remote))];
  const named = (side: Side, id: string): Named => ({ id, place: side === 'local' ? placesHere.get(id) : side === 'remote' ? placesThere.get(id) : (placesThere.get(id) ?? placesHere.get(id)) });
  const one = (a: Named, b: Named) => (a.place && b.place ? samePlace(a.place, b.place) : a.id === b.id);
  const winner: Side = localLater ? 'local' : 'remote';
  const loser: Side = localLater ? 'remote' : 'local';
  const answered = picked.flatMap(({ item, side }) => (side === winner && item.fieldId ? [named(side, item.fieldId)] : []));
  const kept = picked.filter(({ item, side }) => !(side === loser && item.fieldId && answered.some((a) => one(a, named(side, item.fieldId!)))));
  const formValues: Record<string, string> = {};
  const lv = local.content.formValues;
  const rv = remote.content.formValues;
  for (const key of new Set([...Object.keys(rv), ...Object.keys(lv)])) {
    const l = Object.hasOwn(lv, key) ? lv[key] : undefined;
    const r = Object.hasOwn(rv, key) ? rv[key] : undefined;
    const side = pick(base ? own(base.form, key) : undefined, l === undefined ? undefined : fingerprint(String(l)), r === undefined ? undefined : fingerprint(String(r)), localLater);
    const value = side === 'local' ? l : side === 'remote' ? r : (r ?? l);
    if (value !== undefined) Object.defineProperty(formValues, key, { value, enumerable: true, writable: true, configurable: true });
  }

  // Skips are a set: a blank skipped or un-skipped on one side only follows that side.
  const ls = new Set(local.content.skipped ?? []);
  const rs = new Set(remote.content.skipped ?? []);
  const bs = base?.skipped ? new Set(base.skipped) : null;
  const mark = (set: Set<string> | null, id: string) => (set?.has(id) ? '1' : undefined);
  const skipped = [...new Set([...rs, ...ls])].filter((id) => {
    const side = pick(mark(bs, id), mark(ls, id), mark(rs, id), localLater);
    return side === 'local' ? ls.has(id) : side === 'remote' ? rs.has(id) : true;
  });

  // Each id names one blank in the merged content: the blanks shared, then the later copy's, then the other's.
  const ids = mergeNames([...local.content.items, ...remote.content.items].flatMap((it) => (it.fieldId ? [it.fieldId] : [])).concat([...ls, ...rs, ...placesHere.keys(), ...placesThere.keys()]));
  const marks = skipped.flatMap((id): { side: Side; blank: Named }[] => {
    const here = ls.has(id) ? named('local', id) : null;
    const there = rs.has(id) ? named('remote', id) : null;
    if (here && there && one(here, there)) return [{ side: 'same', blank: named('same', id) }];
    return [...(here ? [{ side: 'local' as const, blank: here }] : []), ...(there ? [{ side: 'remote' as const, blank: there }] : [])];
  });
  const fieldIds = new Map<number, string>();
  const marked: string[] = [];
  for (const side of ['same', winner, loser] as const) {
    kept.forEach(({ item, side: from }, index) => {
      if (from === side && item.fieldId) fieldIds.set(index, ids.name(named(from, item.fieldId)));
    });
    for (const { side: from, blank } of marks) if (from === side) marked.push(ids.name(blank));
  }
  const items = kept.map(({ item }, index) => {
    const id = fieldIds.get(index);
    return id === undefined || id === item.fieldId ? item : ({ ...item, fieldId: id } as Item);
  });
  const skips = [...new Set(marked)];

  const name = pick(base?.name, local.name, remote.name, localLater) === 'local' ? local.name : remote.name;
  // How the pages were turned in the view when items were placed (Content.turns) is a fact about the file, so it follows the file kept.
  const turns = source.content.turns;
  const merged: Content = { items, formValues, ...(skips.length > 0 && { skipped: skips }), ...(turns && { turns }) };
  // Each blank keeps the place stored by the copy its answer or skip came from (src/state/places.ts).
  const content = mergedPlaces(merged, ids.placeOf, hasPlaces(told(local)) || hasPlaces(told(remote)));
  const out: SyncDoc = {
    id: remote.id,
    name,
    pages: source.pages,
    createdAt: Math.min(local.createdAt, remote.createdAt),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    ...summarize(content),
    pdf: source.pdf,
    content,
  };
  const thumb = source.thumb ?? (file === 'same' ? local.thumb : undefined);
  if (thumb) out.thumb = thumb;
  if (source.sha) out.sha = source.sha;
  if (source.locked) out.locked = true;
  // A fact about the file, so it follows the file kept.
  if (typeof source.sealed === 'boolean') out.sealed = source.sealed;
  if (typeof source.sealCheck === 'number') out.sealCheck = source.sealCheck;
  return out;
}

/**
 * The copy to merge `record` against: the newest one known here that the record includes (its own updatedAt or
 * one it lists as seen), else the last copy taken in from iCloud, else none.
 */
export function baseFor(entry: SyncBaseEntry | null, record: Pick<SyncDoc, 'updatedAt' | 'seen'>): SyncBase | null {
  if (!entry) return null;
  const includes = new Set([record.updatedAt, ...(record.seen ?? [])]);
  let best: SyncBase | null = null;
  for (const copy of [entry.base, ...entry.sent]) {
    if (copy && includes.has(copy.updatedAt) && (!best || copy.updatedAt > best.updatedAt)) best = copy;
  }
  return best ?? entry.base ?? null;
}

// Documents

export interface LocalDoc {
  id: string;
  name: string;
  updatedAt: number;
}

export interface SyncPlan {
  /** Records to store here as they are (each needs its PDF): new here, or unchanged here since the base. */
  imports: SyncDoc[];
  /** Records changed since the base, of documents also changed here: to merge with the copy here. */
  merges: SyncDoc[];
  /** Records iCloud holds that match a copy this device has or sent: the new base. */
  agreed: SyncDoc[];
  /** Documents here that a tombstone at least as new deletes. */
  deletes: string[];
  /** Documents here changed since the base while iCloud's copy was not, or that iCloud lacks. */
  uploads: string[];
  /** Deletions made here that iCloud does not know yet. */
  tombstones: Tombstone[];
}

export type BaseLookup = (id: string) => SyncBaseEntry | null;

/**
 * Decides what one syncApply changes, per document:
 * - a tombstone (from iCloud or from a deletion here) at least as new as a copy wins over it: an
 *   incoming record is ignored, a copy here is deleted;
 * - otherwise each side is compared with the base (baseFor): changed in iCloud only, the record is imported;
 *   here only, the copy here is uploaded; on both sides, the two are merged (mergeDocs); a record with the
 *   same updatedAt as the copy here is that copy. With no base at all, the two are merged;
 * - in a full pass, documents iCloud lacks entirely are uploaded, unless iCloud lists them as still downloading.
 * Device clocks only order changes made to the same thing on both sides.
 * Documents opened separately on two devices are two documents here (different ids), unlike backup restore:
 * skipping "twins" would leave each device with a different library.
 */
export function planSync(
  local: LocalDoc[],
  deletedHere: Record<string, number>,
  deletedInCloud: Record<string, number>,
  payload: Pick<SyncPayload, 'docs' | 'full' | 'pending'>,
  known: BaseLookup = () => null,
): SyncPlan {
  const deletedAt = (id: string) => Math.max(deletedHere[id] ?? -Infinity, deletedInCloud[id] ?? -Infinity);
  const records = new Map<string, SyncDoc>();
  for (const d of [...payload.docs].sort((a, b) => b.updatedAt - a.updatedAt)) if (!records.has(d.id)) records.set(d.id, d);
  const pending = new Set(payload.pending);
  const plan: SyncPlan = { imports: [], merges: [], agreed: [], deletes: [], uploads: [], tombstones: [] };
  const alive = new Set<string>();
  for (const d of local) {
    if (deletedAt(d.id) >= d.updatedAt) {
      plan.deletes.push(d.id);
      continue;
    }
    alive.add(d.id);
    const remote = records.get(d.id);
    if (!remote) {
      if (payload.full && !pending.has(d.id)) plan.uploads.push(d.id);
      continue;
    }
    // iCloud's copy is deleted, and this one was changed after the deletion: it comes back.
    if (remote.updatedAt <= deletedAt(d.id)) {
      plan.uploads.push(d.id);
      continue;
    }
    const entry = known(d.id);
    if (remote.updatedAt === d.updatedAt || entry?.sent.some((s) => s.updatedAt === remote.updatedAt)) plan.agreed.push(remote);
    if (remote.updatedAt === d.updatedAt) continue;
    const stored = entry?.base;
    if (stored && stored.updatedAt >= remote.updatedAt) {
      // Nothing new in iCloud (the base itself, or an older copy arriving late).
      if (d.updatedAt !== stored.updatedAt) plan.uploads.push(d.id);
      continue;
    }
    const base = baseFor(entry, remote);
    if (!base) {
      plan.merges.push(remote);
      continue;
    }
    const changedHere = d.updatedAt !== base.updatedAt;
    if (remote.updatedAt <= base.updatedAt) {
      if (changedHere) plan.uploads.push(d.id);
    } else if (changedHere) plan.merges.push(remote);
    else plan.imports.push(remote);
  }
  for (const r of records.values()) if (r.updatedAt > deletedAt(r.id) && !alive.has(r.id)) plan.imports.push(r);
  plan.tombstones = Object.entries(deletedHere)
    .filter(([id, at]) => isSyncId(id) && at > (deletedInCloud[id] ?? -Infinity))
    .map(([id, deletedAt]) => ({ id, deletedAt }));
  return plan;
}

// Profiles

function maxTimes(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...a };
  for (const [id, at] of Object.entries(b)) out[id] = Math.max(out[id] ?? -Infinity, at);
  return out;
}

/** Details and ink: two profiles with the same key are the same person typed in twice. */
function contentKey(p: SignerProfile): string {
  return JSON.stringify([p.profile, p.signature?.src ?? null, p.initials?.src ?? null]);
}

const gone = (removed: Record<string, number>, p: SignerProfile) => (removed[p.id] ?? -Infinity) >= p.updatedAt;
const byId = (a: SignerProfile, b: SignerProfile) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Combines two profile sets. The same on every device whatever the order, so devices converge:
 * per id the copy changed most recently wins; a removal at least as new as a copy wins over it; and
 * profiles with identical details and ink under different ids (typed in on two devices before sync)
 * keep the smaller id, the other counting as removed. `activeId` is taken from `a`, else `b`.
 */
export function joinProfiles(a: SyncProfiles, b: SyncProfiles): SyncProfiles {
  const removed = maxTimes(a.removed, b.removed);
  const latest = new Map<string, SignerProfile>();
  for (const p of [...a.profiles, ...b.profiles]) {
    const cur = latest.get(p.id);
    if (!cur || p.updatedAt > cur.updatedAt || (p.updatedAt === cur.updatedAt && JSON.stringify(p) > JSON.stringify(cur))) latest.set(p.id, p);
  }
  const live = [...latest.values()].filter((p) => !gone(removed, p)).sort(byId);
  const seen = new Set<string>();
  for (const p of live) {
    if (isBlank(p)) continue;
    const key = contentKey(p);
    if (seen.has(key)) removed[p.id] = Math.max(removed[p.id] ?? -Infinity, p.updatedAt);
    else seen.add(key);
  }
  const out: SyncProfiles = { profiles: live.filter((p) => !gone(removed, p)), removed };
  const activeId = a.activeId ?? b.activeId;
  if (activeId) out.activeId = activeId;
  return out;
}

/** Compares profile sets, ignoring which one is active. */
export function profilesKey(p: SyncProfiles): string {
  return JSON.stringify([[...p.profiles].sort(byId), Object.entries(p.removed).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))]);
}

export const NO_PROFILES: SyncProfiles = { profiles: [], removed: {} };

/** What this device contributes to the profiles file: its profiles with details, and the removals it knows. */
export function ownProfiles(store: ProfileStore, removed: Record<string, number>): SyncProfiles {
  const profiles = store.profiles.filter((p) => !isBlank(p));
  const out: SyncProfiles = { profiles, removed };
  if (profiles.some((p) => p.id === store.activeId)) out.activeId = store.activeId;
  return out;
}

export interface ProfilesMerge {
  store: ProfileStore;
  removed: Record<string, number>;
  changed: boolean;
}

/**
 * Brings the profiles file into this device's store. Profiles keep their order here; new ones go last.
 * Blank profiles here stay (a profile just added, or details cleared on this device only), except on a
 * device with no details at all, which simply takes the synced profiles and their active one.
 * The active profile stays unless it was removed; one merged into its twin follows the twin.
 */
export function mergeProfilesFromCloud(local: ProfileStore, removedHere: Record<string, number>, cloud: SyncProfiles): ProfilesMerge {
  const joined = joinProfiles({ profiles: local.profiles, removed: removedHere }, { profiles: cloud.profiles, removed: cloud.removed });
  const fresh = local.profiles.every(isBlank) && joined.profiles.some((p) => !isBlank(p));
  const keep = new Map(joined.profiles.filter((p) => !(fresh && isBlank(p))).map((p) => [p.id, p]));
  const profiles: SignerProfile[] = [];
  for (const p of local.profiles) {
    const next = keep.get(p.id);
    if (!next) continue;
    profiles.push(next);
    keep.delete(p.id);
  }
  profiles.push(...keep.values());
  if (!profiles.length) profiles.push(emptyEntry());

  const has = (id: string | undefined): id is string => !!id && profiles.some((p) => p.id === id);
  const was = local.profiles.find((p) => p.id === local.activeId);
  let activeId = local.activeId;
  if (fresh && has(cloud.activeId)) activeId = cloud.activeId;
  else if (!has(activeId) && was) activeId = profiles.find((p) => !isBlank(p) && contentKey(p) === contentKey(was))?.id ?? activeId;
  if (!has(activeId)) activeId = (profiles.find((p) => !isBlank(p)) ?? profiles[0]).id;

  const store: ProfileStore = { activeId, profiles };
  const changed = JSON.stringify(store) !== JSON.stringify(local);
  return { store: changed ? store : local, removed: joined.removed, changed };
}

/** Profiles present in `before` and gone from `after`, as removals made `now`. */
export function removedProfiles(before: ProfileStore, after: ProfileStore, now: number): Record<string, number> {
  const ids = new Set(after.profiles.map((p) => p.id));
  const out: Record<string, number> = {};
  for (const p of before.profiles) if (!ids.has(p.id)) out[p.id] = now;
  return out;
}

/** Parses a syncApply argument. Anything malformed is dropped, never thrown. */
export function readPayload(json: string): SyncPayload {
  const v = parse(json) ?? {};
  const list = (x: unknown) => (Array.isArray(x) ? x : []);
  const payload: SyncPayload = {
    full: v.full === true,
    docs: list(v.docs).flatMap((d) => readSyncDoc(d) ?? []),
    tombstones: list(v.tombstones).flatMap((t) => readTombstone(t) ?? []),
    pending: list(v.pending).filter(isSyncId),
  };
  const profiles = parse(v.profiles);
  if (profiles && typeof profiles.base === 'string') {
    payload.profiles = { base: profiles.base, versions: list(profiles.versions).flatMap((p) => readSyncProfiles(p) ?? []) };
  }
  return payload;
}

// Memory. Reads and writes never throw: blocked storage only means deletions are not remembered.

const MEMORY_KEY = 'suitup.sync';

export function loadMemory(): SyncMemory {
  try {
    const raw = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? 'null') as Partial<SyncMemory> | null;
    return { docs: readTimes(raw?.docs), profiles: readTimes(raw?.profiles) };
  } catch {
    return { docs: {}, profiles: {} };
  }
}

export function storeMemory(memory: SyncMemory): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Storage full or blocked.
  }
}

// Bases. Without one, a merge keeps everything either side has.
//
// Kept in IndexedDB (database 'suitup-sync') and read into memory once, so the client reads and writes them
// without waiting; the client waits for that first read (basesReady, passed as bases.ready) before its first
// pass. They used to be in localStorage, one key per document: there a large library filled the 5 MB a site
// gets, which the saved signatures share, and saving a signature failed. Those keys are moved over on first
// use, and the ones that cannot be read are removed. Where IndexedDB cannot be opened they stay in
// localStorage, as before.

const BASE_KEY = 'suitup.sync.base.';
const BASE_DB = 'suitup-sync';
const BASE_STORE = 'bases';

function readPrints(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  return entries.every(([, v]) => typeof v === 'string') ? Object.fromEntries(entries as [string, string][]) : null;
}

function readBase(raw: unknown): SyncBase | null {
  const v = parse(raw);
  if (!v || !isTime(v.updatedAt) || typeof v.name !== 'string' || typeof v.pdf !== 'string') return null;
  const items = readPrints(v.items);
  const form = readPrints(v.form);
  if (!items || !form) return null;
  const base: SyncBase = { updatedAt: v.updatedAt, name: v.name, pdf: v.pdf, items, form };
  if (isStrings(v.skipped)) base.skipped = v.skipped;
  return base;
}

/** A stored base entry (JSON text or object), cleaned, or null. */
export function readBaseEntry(raw: unknown): SyncBaseEntry | null {
  const v = parse(raw);
  if (!v) return null;
  const entry: SyncBaseEntry = { sent: (Array.isArray(v.sent) ? v.sent : []).flatMap((s) => readBase(s) ?? []).slice(-SENT) };
  const base = readBase(v.base);
  if (base) entry.base = base;
  return entry.base || entry.sent.length ? entry : null;
}

/** Every base, once read from IndexedDB; null before then, or when it cannot be used. */
let held: Map<string, SyncBaseEntry> | null = null;
/** Writes made before the first read finished: id → entry, or null to forget it. */
const early = new Map<string, SyncBaseEntry | null>();
let ready: Promise<void> | null = null;
/** The first read is over, whichever way it went. */
let settled = false;
/** IndexedDB writes, in order. */
let writes: Promise<void> = Promise.resolve();
let basesDb: Promise<IDBDatabase> | null = null;

function openBases(): Promise<IDBDatabase> {
  basesDb ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(BASE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(BASE_STORE);
    req.onsuccess = () => {
      const database = req.result;
      // Closed from outside, as iOS does for an app left in the background: open again next time.
      database.onclose = () => void (basesDb = null);
      resolve(database);
    };
    req.onerror = () => reject(req.error);
  }).catch((cause: unknown) => {
    basesDb = null;
    throw cause;
  });
  return basesDb;
}

async function basesTx(mode: IDBTransactionMode): Promise<IDBTransaction> {
  try {
    return (await openBases()).transaction(BASE_STORE, mode);
  } catch (cause) {
    if ((cause as DOMException | null)?.name !== 'InvalidStateError') throw cause;
    basesDb = null;
    return (await openBases()).transaction(BASE_STORE, mode);
  }
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

function readLocal(id: string): SyncBaseEntry | null {
  try {
    return readBaseEntry(localStorage.getItem(BASE_KEY + id));
  } catch {
    return null;
  }
}

function storeLocal(id: string, entry: SyncBaseEntry | null): void {
  try {
    if (entry) localStorage.setItem(BASE_KEY + id, JSON.stringify(entry));
    else localStorage.removeItem(BASE_KEY + id);
  } catch {
    // Storage full or blocked: the next merge has an older base or none, and keeps more rather than less.
  }
}

/** Bases still in localStorage, by document id, and the ids of keys there that cannot be read. */
function localBases(): { readable: Map<string, SyncBaseEntry>; unreadable: string[] } {
  const readable = new Map<string, SyncBaseEntry>();
  const unreadable: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(BASE_KEY)) continue;
      const entry = readBaseEntry(localStorage.getItem(key));
      if (entry) readable.set(key.slice(BASE_KEY.length), entry);
      else unreadable.push(key.slice(BASE_KEY.length));
    }
  } catch {
    // Storage blocked: nothing to move.
  }
  return { readable, unreadable };
}

async function readBases(): Promise<void> {
  const tx = await basesTx('readonly');
  const store = tx.objectStore(BASE_STORE);
  const [keys, values] = await Promise.all([idbRequest(store.getAllKeys()), idbRequest(store.getAll())]);
  const all = new Map<string, SyncBaseEntry>();
  keys.forEach((key, i) => {
    const entry = readBaseEntry(values[i]);
    if (entry) all.set(String(key), entry);
  });
  // Moved from localStorage, and removed there once safely written. A key left there was written after the
  // copy in IndexedDB (in a session where it could not be opened), so it wins.
  const { readable: moving, unreadable } = localBases();
  if (moving.size) {
    const move = await basesTx('readwrite');
    for (const [id, entry] of moving) move.objectStore(BASE_STORE).put(entry, id);
    await idbDone(move);
    for (const [id, entry] of moving) {
      all.set(id, entry);
      storeLocal(id, null);
    }
  }
  // Torn or from an older build: no merge can use them, and they would sit in the 5 MB for good.
  for (const id of unreadable) storeLocal(id, null);
  held = all;
  for (const [id, entry] of early) storeBase(id, entry);
}

/** Resolves once the bases are read into memory (or found to stay in localStorage). Never rejects. */
export function basesReady(): Promise<void> {
  ready ??= readBases()
    .catch(() => {
      held = null;
      for (const [id, entry] of early) storeLocal(id, entry);
    })
    .finally(() => {
      early.clear();
      settled = true;
    });
  return ready;
}

/** Resolves once every base stored so far is written. Never rejects. */
export function basesSaved(): Promise<void> {
  return basesReady().then(() => writes);
}

export function loadBase(id: string): SyncBaseEntry | null {
  void basesReady();
  const entry = held ? held.get(id) : early.has(id) ? early.get(id) : readLocal(id);
  return entry ? structuredClone(entry) : null;
}

/** Stores the entry for a document, or forgets it (null). */
export function storeBase(id: string, entry: SyncBaseEntry | null): void {
  void basesReady();
  const copy = entry && structuredClone(entry);
  if (!held) {
    if (settled) storeLocal(id, copy);
    else early.set(id, copy);
    return;
  }
  if (copy) held.set(id, copy);
  else held.delete(id);
  writes = writes
    .then(async () => {
      const tx = await basesTx('readwrite');
      if (copy) tx.objectStore(BASE_STORE).put(copy, id);
      else tx.objectStore(BASE_STORE).delete(id);
      await idbDone(tx);
    })
    // Not written: the next merge has an older base or none, and keeps more rather than less.
    .catch(() => undefined);
}

// Client

export interface SyncLibrary {
  list(): Promise<SavedDocMeta[]>;
  load(id: string): Promise<SavedDoc | null>;
  /** Writes a document without reporting it as a change made here. */
  put(doc: SavedDoc): Promise<void>;
  /** Deletes a document without reporting it as a change made here. */
  remove(id: string): Promise<void>;
}

export interface SyncDeps {
  library: SyncLibrary;
  post(type: string, payload?: object): void;
  /** Sends a message with PDF bytes (bridge.ts postBytes). Resolves once the app has them. */
  postBytes(type: string, payload: object, bytes: Uint8Array): Promise<void>;
  hash(bytes: Uint8Array): Promise<string>;
  memory: { load(): SyncMemory; store(memory: SyncMemory): void };
  /** Merge bases per document (loadBase / storeBase / basesReady). */
  bases: {
    load(id: string): SyncBaseEntry | null;
    store(id: string, entry: SyncBaseEntry | null): void;
    /** Resolves once load() answers for every document. The first pass waits for it: before then, a base
     * kept from an earlier session reads as missing and the merge keeps what iCloud has deleted. */
    ready(): Promise<unknown>;
  };
  profiles: { get(): ProfileStore; set(store: ProfileStore): void };
  /** The document open in the editor. Changes to it from other devices wait until it is closed. */
  openId(): string | null;
  /** Documents were added, replaced or deleted from iCloud: reload the list. */
  changed(): void;
  now?: () => number;
  /** Quiet time after a change here before it is sent, in ms. */
  delay?: number;
}

export interface SyncClient {
  /** syncApply: records and tombstones from iCloud, all of them when `full`. */
  apply(json: string): Promise<void>;
  /** syncPdf: bytes asked for with syncWant, or null when they could not be fetched (asked for again later). */
  pdf(sha: string, bytes: Uint8Array | null): Promise<void>;
  /** syncNeed: iCloud lacks these PDFs; send them if this device has them. */
  need(json: string): Promise<void>;
  /** syncStop: sync was turned off or became unavailable. */
  stop(): void;
  /** A write to the library made here. */
  local(change: LibraryChange): void;
  /** The profile store changed (from the editor or the profile switcher). */
  profiles(store: ProfileStore): void;
  /** The document that was open in the editor was closed. */
  closed(id: string): Promise<void>;
  /** Sends waiting changes now. */
  flush(): Promise<void>;
  /** Resolves once everything queued so far is done. */
  idle(): Promise<void>;
}

/** Records per syncDocs message, so a first sync of a large library is not one huge message. */
const BATCH = 20;

interface Outcome {
  /** The library here changed. */
  changed: boolean;
  /** The copy here now holds changes iCloud lacks. */
  upload: boolean;
  /** Waiting for this PDF. */
  want?: string;
}

export function createSyncClient(deps: SyncDeps): SyncClient {
  const now = deps.now ?? Date.now;
  const delay = deps.delay ?? 1500;
  const { library, post, bases } = deps;

  /** True once a full payload arrived, until syncStop. Nothing is sent before that. */
  let active = false;
  /** Tombstones iCloud holds, as far as this device has heard. */
  const deletedInCloud: Record<string, number> = {};
  /** updatedAt of the newest record iCloud has sent for each document since the last full payload. */
  const cloudStamps = new Map<string, number>();
  /** The profiles file as last read or written, and the fingerprint the app checks before writing over it. */
  let cloudProfiles: SyncProfiles | null = null;
  let profilesBase = '';
  /** The store as last seen, to tell removals made here. */
  let lastStore = deps.profiles.get();
  /** Fingerprint of each document's bytes now; dropped when its file changes. */
  const hashes = new Map<string, string>();
  /** Records waiting for their PDF, by fingerprint. */
  const waiting = new Map<string, Map<string, SyncDoc>>();
  /** PDFs already asked for. */
  const asked = new Set<string>();
  /** Changes to the open document held until it closes. */
  const heldDocs = new Map<string, SyncDoc>();
  const heldDeletes = new Set<string>();
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  let chain: Promise<unknown> = Promise.resolve()
    .then(() => bases.ready())
    .catch(() => undefined);
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  }

  async function hashOf(id: string, bytes: Uint8Array): Promise<string> {
    let sha = hashes.get(id);
    if (!sha) {
      sha = await deps.hash(bytes);
      hashes.set(id, sha);
    }
    return sha;
  }

  /** Bytes with fingerprint `sha` from a document here: the same id first, then likely copies, then (thorough) any. */
  async function findBytes(sha: string, metas: SavedDocMeta[], prefer?: string, thorough = false): Promise<Uint8Array | null> {
    const known = [...hashes].filter(([, h]) => h === sha).map(([id]) => id);
    const likely = metas.filter((m) => m.sha === sha).map((m) => m.id);
    const rest = thorough ? metas.map((m) => m.id) : [];
    const tried = new Set<string>();
    for (const id of [...known, ...(prefer ? [prefer] : []), ...likely, ...rest]) {
      if (tried.has(id) || !metas.some((m) => m.id === id)) continue;
      tried.add(id);
      const doc = await library.load(id);
      if (doc && (await hashOf(id, doc.bytes)) === sha) return doc.bytes;
    }
    return null;
  }

  /** iCloud's copy `record` is now part of the copy here: it becomes the base. */
  function remember(record: SyncDoc): void {
    const entry = bases.load(record.id) ?? { sent: [] };
    if (entry.base?.updatedAt === record.updatedAt) return;
    bases.store(record.id, { ...entry, base: baseOf(record) });
  }

  function wait(record: SyncDoc): Outcome {
    const queue = waiting.get(record.pdf) ?? new Map<string, SyncDoc>();
    queue.set(record.id, record);
    waiting.set(record.pdf, queue);
    return { changed: false, upload: false, want: record.pdf };
  }

  /**
   * Brings one record into the library: stored as it is, or merged with the copy here and then uploaded.
   * Queues it when a PDF it needs is not here yet. `arrived` is a PDF that just came from iCloud.
   */
  async function integrate(record: SyncDoc, merge: boolean, metas: SavedDocMeta[], arrived?: { sha: string; bytes: Uint8Array }): Promise<Outcome> {
    const bytesFor = async (sha: string) => (arrived?.sha === sha ? arrived.bytes : await findBytes(sha, metas, record.id));
    const here = merge ? await library.load(record.id) : null;
    const mine = here && toSyncDoc(here, await hashOf(here.id, here.bytes));
    const merged = here && mine ? mergeDocs(baseFor(bases.load(record.id), record), mine, record) : null;
    if (!here || !mine || !merged || sameDoc(merged, record)) {
      const bytes = here && mine?.pdf === record.pdf ? here.bytes : await bytesFor(record.pdf);
      if (!bytes) return wait(record);
      await library.put(fromSyncDoc(record, bytes));
      hashes.set(record.id, record.pdf);
      remember(record);
      return { changed: true, upload: false };
    }
    const bytes = merged.pdf === mine.pdf ? here.bytes : await bytesFor(merged.pdf);
    if (!bytes) return wait(record);
    const unchanged = sameDoc(merged, mine);
    // The merged copy must read as newer than iCloud's, or the app would keep iCloud's.
    if (!unchanged || mine.updatedAt <= record.updatedAt) {
      await library.put(fromSyncDoc({ ...merged, updatedAt: Math.max(now(), record.updatedAt + 1, mine.updatedAt + 1) }, bytes));
      hashes.set(record.id, merged.pdf);
    }
    remember(record);
    return { changed: !unchanged, upload: true };
  }

  /** Carries out a plan's deletions and records; returns what to upload and which PDFs to ask for. */
  async function carryOut(plan: SyncPlan, metas: SavedDocMeta[], arrived?: { sha: string; bytes: Uint8Array }) {
    const open = deps.openId();
    let changed = false;
    const uploads = [...plan.uploads];
    const want = new Set<string>();
    // One document that cannot be written here (storage full, a damaged record) must not hold up the rest, the
    // profiles or the uploads. Nothing is remembered for it, so the next full pass tries it again.
    for (const id of plan.deletes) {
      if (id === open) {
        heldDocs.delete(id);
        heldDeletes.add(id);
        continue;
      }
      try {
        await library.remove(id);
      } catch {
        continue;
      }
      forget(id);
      changed = true;
    }
    for (const record of plan.agreed) remember(record);
    const records: [SyncDoc, boolean][] = [...plan.imports.map((r) => [r, false] as [SyncDoc, boolean]), ...plan.merges.map((r) => [r, true] as [SyncDoc, boolean])];
    for (const [record, merge] of records) {
      if (record.id === open) {
        heldDocs.set(record.id, record);
        continue;
      }
      let result: Outcome;
      try {
        result = await integrate(record, merge, metas, arrived);
      } catch {
        continue;
      }
      if (result.changed) changed = true;
      if (result.upload) uploads.push(record.id);
      if (result.want) want.add(result.want);
    }
    return { changed, uploads, want };
  }

  function ask(pdfs: Iterable<string>): void {
    const fresh = [...pdfs].filter((sha) => !asked.has(sha));
    if (!fresh.length) return;
    for (const sha of fresh) asked.add(sha);
    post('syncWant', { pdfs: fresh });
  }

  async function upload(ids: string[]): Promise<void> {
    if (!active) return;
    const memory = deps.memory.load();
    let batch: string[] = [];
    for (const id of new Set(ids)) {
      if (!isSyncId(id)) continue;
      const record = await recordFor(id, memory).catch(() => null);
      if (!record) continue;
      batch.push(JSON.stringify(record));
      if (batch.length >= BATCH) {
        post('syncDocs', { docs: batch });
        batch = [];
      }
    }
    if (batch.length) post('syncDocs', { docs: batch });
  }

  /** The record to upload for a document here, noted as sent; null when iCloud already has this copy or it is gone. */
  async function recordFor(id: string, memory: SyncMemory): Promise<SyncDoc | null> {
    let doc = await library.load(id);
    if (!doc) return null;
    const stamp = cloudStamps.get(id);
    // iCloud has this very copy.
    if (doc.updatedAt === stamp) return null;
    const entry = bases.load(id) ?? { sent: [] };
    const agreed = entry.base?.updatedAt ?? -Infinity;
    const floor = Math.max(deletedInCloud[id] ?? -Infinity, memory.docs[id] ?? -Infinity, stamp ?? -Infinity);
    if (doc.updatedAt <= floor || doc.updatedAt < agreed) {
      // Changed here but stamped older than what iCloud holds: put back after a deletion (a backup restore), or this
      // device's clock is behind the one that saved iCloud's copy. It is still the newest change, so it must win.
      doc = { ...doc, updatedAt: Math.max(now(), floor + 1, agreed + 1) };
      await library.put(doc);
    }
    const updatedAt = doc.updatedAt;
    const seen = [...new Set([entry.base?.updatedAt, ...entry.sent.map((s) => s.updatedAt)])].filter((t): t is number => t !== undefined && t !== updatedAt);
    const record = toSyncDoc(doc, await hashOf(id, doc.bytes), seen);
    bases.store(id, { ...entry, sent: [...entry.sent.filter((s) => s.updatedAt !== updatedAt), baseOf(record)].slice(-SENT) });
    return record;
  }

  function pushProfiles(store: ProfileStore, removed: Record<string, number>): void {
    if (!active || !cloudProfiles) return;
    const mine = ownProfiles(store, removed);
    const next = joinProfiles(mine, cloudProfiles);
    if (profilesKey(next) === profilesKey(cloudProfiles)) return;
    cloudProfiles = next;
    post('syncProfiles', { json: JSON.stringify(next), base: profilesBase });
  }

  function applyProfiles({ base, versions }: { base: string; versions: SyncProfiles[] }): void {
    const cloud = versions.reduce((all, v) => joinProfiles(all, v), versions[0] ?? NO_PROFILES);
    cloudProfiles = cloud;
    profilesBase = base;
    const memory = deps.memory.load();
    const local = deps.profiles.get();
    const merged = mergeProfilesFromCloud(local, memory.profiles, cloud);
    deps.memory.store({ ...memory, profiles: merged.removed });
    if (merged.changed) {
      lastStore = merged.store;
      deps.profiles.set(merged.store);
    }
    pushProfiles(merged.store, merged.removed);
  }

  function forget(id: string): void {
    hashes.delete(id);
    heldDocs.delete(id);
    heldDeletes.delete(id);
    dirty.delete(id);
    cloudStamps.delete(id);
    bases.store(id, null);
  }

  const apply = (json: string) =>
    serial(async () => {
      const payload = readPayload(json);
      if (payload.full) {
        active = true;
        cloudStamps.clear();
      }
      for (const t of payload.tombstones) deletedInCloud[t.id] = Math.max(deletedInCloud[t.id] ?? -Infinity, t.deletedAt);
      for (const d of payload.docs) cloudStamps.set(d.id, Math.max(cloudStamps.get(d.id) ?? -Infinity, d.updatedAt));
      const memory = deps.memory.load();
      const metas = await library.list();
      const plan = planSync(metas, memory.docs, deletedInCloud, payload, bases.load);
      const result = await carryOut(plan, metas);
      if (active && plan.tombstones.length) {
        post('syncTombstones', { tombstones: plan.tombstones });
        for (const t of plan.tombstones) deletedInCloud[t.id] = Math.max(deletedInCloud[t.id] ?? -Infinity, t.deletedAt);
      }
      await upload(result.uploads);
      ask(result.want);
      if (payload.profiles) applyProfiles(payload.profiles);
      if (result.changed) deps.changed();
    });

  const pdf = (sha: string, bytes: Uint8Array | null) =>
    serial(async () => {
      if (!bytes) {
        asked.delete(sha);
        return;
      }
      const queue = waiting.get(sha);
      if (!queue) return;
      if ((await deps.hash(bytes)) !== sha) return;
      waiting.delete(sha);
      asked.delete(sha);
      const metas = await library.list();
      // Things may have moved on while the PDF was on its way: decide again.
      const plan = planSync(metas, deps.memory.load().docs, deletedInCloud, { docs: [...queue.values()], full: false, pending: [] }, bases.load);
      const result = await carryOut({ ...plan, deletes: [] }, metas, { sha, bytes });
      await upload(result.uploads);
      ask(result.want);
      if (result.changed) deps.changed();
    });

  const need = (json: string) =>
    serial(async () => {
      const v = parse(json);
      const pdfs = (Array.isArray(v?.pdfs) ? v.pdfs : []).filter(isPdfHash);
      if (!pdfs.length) return;
      const metas = await library.list();
      for (const sha of pdfs) {
        const bytes = await findBytes(sha, metas, undefined, true).catch(() => null);
        // One at a time, so a large library never holds more than one PDF in flight. A failed send is asked for again.
        if (bytes) await deps.postBytes('syncPdf', { sha }, bytes).catch(() => undefined);
      }
    });

  function stop(): void {
    active = false;
    cloudProfiles = null;
    profilesBase = '';
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    dirty.clear();
    waiting.clear();
    asked.clear();
    cloudStamps.clear();
  }

  function local(change: LibraryChange): void {
    const { id } = change;
    if (change.file || change.deleted) hashes.delete(id);
    const memory = deps.memory.load();
    if (change.deleted) {
      forget(id);
      const deletedAt = now();
      deps.memory.store({ ...memory, docs: { ...memory.docs, [id]: deletedAt } });
      if (active && isSyncId(id)) {
        post('syncTombstones', { tombstones: [{ id, deletedAt }] });
        deletedInCloud[id] = Math.max(deletedInCloud[id] ?? -Infinity, deletedAt);
      }
      return;
    }
    if (id in memory.docs) {
      // Put back after being deleted here (a backup restore): no longer deleted as far as this device goes.
      const { [id]: _was, ...docs } = memory.docs;
      deps.memory.store({ ...memory, docs });
    }
    if (!active) return;
    dirty.add(id);
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  }

  function flush(): Promise<void> {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const ids = [...dirty];
    dirty.clear();
    return ids.length ? serial(() => upload(ids)) : chain.then(() => undefined);
  }

  function profiles(store: ProfileStore): void {
    if (store === lastStore) return;
    const removals = removedProfiles(lastStore, store, now());
    lastStore = store;
    const memory = deps.memory.load();
    const removed = Object.keys(removals).length ? maxTimes(memory.profiles, removals) : memory.profiles;
    if (removed !== memory.profiles) deps.memory.store({ ...memory, profiles: removed });
    pushProfiles(store, removed);
  }

  const closed = (id: string) =>
    serial(async () => {
      const doc = heldDocs.get(id);
      const deleting = heldDeletes.has(id);
      heldDocs.delete(id);
      heldDeletes.delete(id);
      if (!doc && !deleting) return;
      const metas = await library.list();
      const plan = planSync(metas, deps.memory.load().docs, deletedInCloud, { docs: doc ? [doc] : [], full: false, pending: [] }, bases.load);
      const result = await carryOut({ ...plan, deletes: plan.deletes.filter((d) => d === id) }, metas);
      await upload(result.uploads);
      ask(result.want);
      if (result.changed) deps.changed();
    });

  return { apply, pdf, need, stop, local, profiles, closed, flush, idle: () => chain.then(() => undefined) };
}
