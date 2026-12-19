/**
 * iCloud sync of the library and signer profiles between the owner's devices, web side.
 *
 * Only the native app syncs (src/native/useSync.ts wires this in); the plain website never does.
 * IndexedDB stays the source of truth on each device. The app mirrors it into its iCloud Drive
 * container (native/SuitUp/Platform/CloudSync.swift): one JSON record per document, each PDF once
 * under its SHA-256, a tombstone per deleted document, and one profiles file. It hands back what
 * other devices changed. Every merge decision is made here:
 * - per document, the copy changed most recently wins (planDocMerge, as in backup restore);
 * - a tombstone at least as new as a copy deletes it, so a deleted document never comes back from a
 *   device that still had an older copy; an edit made after the deletion wins over it;
 * - profiles merge per profile the same way, with removed profiles kept as tombstones too.
 *
 * Page → app messages: syncHello, syncDocs {docs: JSON text[]}, syncPdf {sha, base64},
 * syncTombstones {tombstones}, syncProfiles {json, base}, syncWant {pdfs}.
 * App → page calls: syncApply(json), syncPdf(sha, base64), syncNeed(json), syncStop().
 *
 * Everything above the client is pure and unit tested; the client takes its storage and bridge as
 * arguments so the whole exchange can be tested without a browser.
 */
import { planDocMerge } from './backup';
import type { Content } from './editor';
import type { LibraryChange, SavedDoc, SavedDocMeta } from './library';
import { emptyEntry, isBlank, normalizeStore, type ProfileStore, type SignerProfile } from './profiles';

/** A document as iCloud stores it (Sync/docs/<id>.json): everything but the PDF itself. */
export interface SyncDoc extends SavedDocMeta {
  /** SHA-256 (hex) of the PDF bytes as stored now, after any page edits. iCloud keeps them once, as pdf/<pdf>.pdf. */
  pdf: string;
  content: Content;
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

const HASH = /^[0-9a-f]{64}$/;
/** Ids become file names in iCloud, so only these characters (UUIDs) are synced. */
const ID = /^[A-Za-z0-9-]{1,64}$/;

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

function isContent(c: unknown): c is Content {
  const v = c as Content | null;
  return !!v && typeof v === 'object' && Array.isArray(v.items) && !!v.formValues && typeof v.formValues === 'object';
}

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
  return doc;
}

function readTimes(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, at] of Object.entries(raw as Record<string, unknown>)) if (typeof at === 'number' && Number.isFinite(at)) out[id] = at;
  return out;
}

export function readTombstone(raw: unknown): Tombstone | null {
  const v = parse(raw);
  return v && isSyncId(v.id) && typeof v.deletedAt === 'number' && Number.isFinite(v.deletedAt) ? { id: v.id, deletedAt: v.deletedAt } : null;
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

/** The record iCloud stores for a saved document, given the fingerprint of its bytes. */
export function toSyncDoc(doc: SavedDoc, pdf: string): SyncDoc {
  const { bytes: _bytes, ...meta } = doc;
  return { ...meta, pdf };
}

export function fromSyncDoc(doc: SyncDoc, bytes: Uint8Array): SavedDoc {
  const { pdf: _pdf, ...rest } = doc;
  return { ...rest, bytes };
}

// Documents

export interface LocalDoc {
  id: string;
  name: string;
  updatedAt: number;
}

export interface SyncPlan {
  /** Records to store here (each needs its PDF). */
  imports: SyncDoc[];
  /** Documents here that a tombstone at least as new deletes. */
  deletes: string[];
  /** Documents here that iCloud lacks or holds an older copy of. */
  uploads: string[];
  /** Deletions made here that iCloud does not know yet. */
  tombstones: Tombstone[];
}

/**
 * Decides what one syncApply changes, per document:
 * - a tombstone (from iCloud or from a deletion here) at least as new as a copy wins over it: an
 *   incoming record is ignored, a copy here is deleted;
 * - otherwise the copy changed most recently wins (planDocMerge): incoming newer is imported, the copy
 *   here newer is uploaded, equal is left alone;
 * - in a full pass, documents iCloud lacks entirely are uploaded, unless iCloud lists them as still downloading.
 * Documents opened separately on two devices are two documents here (different ids), unlike backup restore:
 * skipping "twins" would leave each device with a different library.
 */
export function planSync(
  local: LocalDoc[],
  deletedHere: Record<string, number>,
  deletedInCloud: Record<string, number>,
  payload: Pick<SyncPayload, 'docs' | 'full' | 'pending'>,
): SyncPlan {
  const deletedAt = (id: string) => Math.max(deletedHere[id] ?? -Infinity, deletedInCloud[id] ?? -Infinity);
  const records = new Map<string, SyncDoc>();
  for (const d of [...payload.docs].sort((a, b) => b.updatedAt - a.updatedAt)) if (!records.has(d.id)) records.set(d.id, d);
  const live = [...records.values()].filter((d) => d.updatedAt > deletedAt(d.id));
  const decisions = planDocMerge(
    local.map((d) => ({ id: d.id, name: d.name, updatedAt: d.updatedAt })),
    live.map((d) => ({ id: d.id, name: d.name, updatedAt: d.updatedAt })),
  );
  const pending = new Set(payload.pending);
  const deletes: string[] = [];
  const uploads: string[] = [];
  for (const d of local) {
    if (deletedAt(d.id) >= d.updatedAt) {
      deletes.push(d.id);
      continue;
    }
    const remote = records.get(d.id);
    if (remote ? d.updatedAt > remote.updatedAt : payload.full && !pending.has(d.id)) uploads.push(d.id);
  }
  const tombstones = Object.entries(deletedHere)
    .filter(([id, at]) => isSyncId(id) && at > (deletedInCloud[id] ?? -Infinity))
    .map(([id, deletedAt]) => ({ id, deletedAt }));
  return {
    imports: live.filter((d) => decisions.get(d.id) === 'add' || decisions.get(d.id) === 'replace'),
    deletes,
    uploads,
    tombstones,
  };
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
  hash(bytes: Uint8Array): Promise<string>;
  toBase64(bytes: Uint8Array): string;
  fromBase64(base64: string): Uint8Array;
  memory: { load(): SyncMemory; store(memory: SyncMemory): void };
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
  /** syncPdf: bytes asked for with syncWant. */
  pdf(sha: string, base64: string): Promise<void>;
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

export function createSyncClient(deps: SyncDeps): SyncClient {
  const now = deps.now ?? Date.now;
  const delay = deps.delay ?? 1500;
  const { library, post } = deps;

  /** True once a full payload arrived, until syncStop. Nothing is sent before that. */
  let active = false;
  /** Tombstones iCloud holds, as far as this device has heard. */
  const deletedInCloud: Record<string, number> = {};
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

  let chain: Promise<unknown> = Promise.resolve();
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

  /** Stores a record if its bytes are here; otherwise queues it and returns the fingerprint to ask for. */
  async function importDoc(doc: SyncDoc, metas: SavedDocMeta[]): Promise<'done' | string> {
    const bytes = await findBytes(doc.pdf, metas, doc.id);
    if (!bytes) {
      const queue = waiting.get(doc.pdf) ?? new Map<string, SyncDoc>();
      queue.set(doc.id, doc);
      waiting.set(doc.pdf, queue);
      return doc.pdf;
    }
    await library.put(fromSyncDoc(doc, bytes));
    hashes.set(doc.id, doc.pdf);
    return 'done';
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
    for (const id of ids) {
      if (!isSyncId(id)) continue;
      let doc = await library.load(id);
      if (!doc) continue;
      const deletedAt = Math.max(deletedInCloud[id] ?? -Infinity, memory.docs[id] ?? -Infinity);
      if (doc.updatedAt <= deletedAt) {
        // Put back here after it was deleted (a backup restore): that is the newest change, so it wins.
        doc = { ...doc, updatedAt: Math.max(now(), deletedAt + 1) };
        await library.put(doc);
      }
      batch.push(JSON.stringify(toSyncDoc(doc, await hashOf(id, doc.bytes))));
      if (batch.length >= BATCH) {
        post('syncDocs', { docs: batch });
        batch = [];
      }
    }
    if (batch.length) post('syncDocs', { docs: batch });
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
  }

  const apply = (json: string) =>
    serial(async () => {
      const payload = readPayload(json);
      if (payload.full) active = true;
      for (const t of payload.tombstones) deletedInCloud[t.id] = Math.max(deletedInCloud[t.id] ?? -Infinity, t.deletedAt);
      const memory = deps.memory.load();
      const metas = await library.list();
      const plan = planSync(metas, memory.docs, deletedInCloud, payload);
      const open = deps.openId();
      let changed = false;
      for (const id of plan.deletes) {
        if (id === open) {
          heldDocs.delete(id);
          heldDeletes.add(id);
          continue;
        }
        await library.remove(id);
        forget(id);
        changed = true;
      }
      const want = new Set<string>();
      for (const doc of plan.imports) {
        if (doc.id === open) {
          heldDocs.set(doc.id, doc);
          continue;
        }
        const result = await importDoc(doc, metas);
        if (result === 'done') changed = true;
        else want.add(result);
      }
      if (active && plan.tombstones.length) {
        post('syncTombstones', { tombstones: plan.tombstones });
        for (const t of plan.tombstones) deletedInCloud[t.id] = Math.max(deletedInCloud[t.id] ?? -Infinity, t.deletedAt);
      }
      await upload(plan.uploads);
      ask(want);
      if (payload.profiles) applyProfiles(payload.profiles);
      if (changed) deps.changed();
    });

  const pdf = (sha: string, base64: string) =>
    serial(async () => {
      const queue = waiting.get(sha);
      if (!queue) return;
      const bytes = deps.fromBase64(base64);
      if ((await deps.hash(bytes)) !== sha) return;
      waiting.delete(sha);
      asked.delete(sha);
      const metas = await library.list();
      // Things may have moved on while the PDF was on its way: decide again.
      const plan = planSync(metas, deps.memory.load().docs, deletedInCloud, { docs: [...queue.values()], full: false, pending: [] });
      const open = deps.openId();
      let changed = false;
      for (const doc of plan.imports) {
        if (doc.id === open) {
          heldDocs.set(doc.id, doc);
          continue;
        }
        await library.put(fromSyncDoc(doc, bytes));
        hashes.set(doc.id, doc.pdf);
        changed = true;
      }
      if (changed) deps.changed();
    });

  const need = (json: string) =>
    serial(async () => {
      const v = parse(json);
      const pdfs = (Array.isArray(v?.pdfs) ? v.pdfs : []).filter(isPdfHash);
      if (!pdfs.length) return;
      const metas = await library.list();
      for (const sha of pdfs) {
        const bytes = await findBytes(sha, metas, undefined, true);
        if (bytes) post('syncPdf', { sha, base64: deps.toBase64(bytes) });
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
      const plan = planSync(metas, deps.memory.load().docs, deletedInCloud, { docs: doc ? [doc] : [], full: false, pending: [] });
      let changed = false;
      if (plan.deletes.includes(id)) {
        await library.remove(id);
        forget(id);
        changed = true;
      }
      const want = new Set<string>();
      for (const d of plan.imports) {
        const result = await importDoc(d, metas);
        if (result === 'done') changed = true;
        else want.add(result);
      }
      ask(want);
      if (changed) deps.changed();
    });

  return { apply, pdf, need, stop, local, profiles, closed, flush, idle: () => chain.then(() => undefined) };
}
