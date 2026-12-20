/**
 * iCloud sync, web side: the merge rules (documents, tombstones, profiles) and the page's half of the
 * bridge exchange. Devices are simulated with in-memory libraries; FakeCloud stands in for the app's
 * CloudSync.swift and follows the same rules: keep the newer copy of each record, never let a record
 * older than its tombstone back in, ask the page for a PDF only when iCloud lacks that hash, and write
 * the profiles file only over the version the page last merged.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../src/engine/hash';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Content } from '../src/state/editor';
import type { SavedDoc, SavedDocMeta } from '../src/state/library';
import { addProfile, patchActive, removeProfile, type ProfileStore, type SignerProfile } from '../src/state/profiles';
import {
  baseOf,
  createSyncClient,
  joinProfiles,
  mergeDocs,
  readBaseEntry,
  mergeProfilesFromCloud,
  planSync,
  profilesKey,
  readPayload,
  readSyncDoc,
  readSyncProfiles,
  removedProfiles,
  type SyncBaseEntry,
  type SyncClient,
  type SyncDoc,
  type SyncMemory,
  type SyncProfiles,
} from '../src/state/sync';
import { FakeIndexedDB } from './fakeIdb';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pdfBytes = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n%%EOF`);
const content = (text: string): Content => ({
  items: [{ id: `t-${text}`, type: 'text', page: 0, x: 10, y: 10, text, size: 11 } as unknown as Content['items'][number]],
  formValues: {},
});
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
type Item = Content['items'][number];
const txt = (iid: string, text: string, extra: Record<string, unknown> = {}): Item => ({ id: iid, type: 'text', page: 0, x: 10, y: 10, fontSize: 11, text, ...extra }) as Item;
const withItems = (items: Item[], formValues: Record<string, string> = {}): Content => ({ items, formValues });
const textsOf = (c: Content) => c.items.map((it) => [it.id, (it as { text?: string }).text]);

function record(n: number, updatedAt: number, extra: Partial<SyncDoc> = {}): SyncDoc {
  return { id: id(n), name: `Doc ${n}.pdf`, pages: 1, createdAt: 1, updatedAt, filled: 0, signed: false, pdf: HASH_A, content: { items: [], formValues: {} }, ...extra };
}

function person(pid: string, profile: Partial<Profile>, updatedAt: number): SignerProfile {
  return { id: pid, profile: { ...EMPTY_PROFILE, ...profile }, signature: null, initials: null, updatedAt };
}

describe('document merge rules', () => {
  const local = (n: number, updatedAt: number) => ({ id: id(n), name: `Doc ${n}.pdf`, updatedAt });

  it('against the base: imports what changed in iCloud only, uploads what changed here only, leaves equal ones', () => {
    // Bases: doc 1 last agreed at 10 (unchanged here since), doc 2 at 25 (changed here since).
    const bases: Record<string, SyncBaseEntry> = { [id(1)]: { base: baseOf(record(1, 10)), sent: [] }, [id(2)]: { base: baseOf(record(2, 25)), sent: [] } };
    const known = (docId: string) => bases[docId] ?? null;
    const plan = planSync([local(1, 10), local(2, 30), local(3, 20)], {}, {}, { docs: [record(1, 20), record(2, 25), record(3, 20), record(4, 5)], full: false, pending: [] }, known);
    expect(plan.imports.map((d) => d.id)).toEqual([id(1), id(4)]);
    expect(plan.uploads).toEqual([id(2)]);
    expect(plan.merges).toEqual([]);
    expect(plan.deletes).toEqual([]);
    expect(plan.agreed.map((d) => d.id)).toEqual([id(3)]);
  });

  it('changed on both sides since the base, or with no base at all: merged, whatever the clocks say', () => {
    const known = () => ({ base: baseOf(record(1, 10)), sent: [] });
    // iCloud's copy is older by the clock, but both changed since the base.
    const plan = planSync([local(1, 30)], {}, {}, { docs: [record(1, 20)], full: false, pending: [] }, known);
    expect(plan.merges.map((d) => d.id)).toEqual([id(1)]);
    expect(plan.uploads).toEqual([]);
    const none = planSync([local(1, 30)], {}, {}, { docs: [record(1, 20)], full: false, pending: [] });
    expect(none.merges.map((d) => d.id)).toEqual([id(1)]);
  });

  it('merges against a copy sent from here once another device\'s record includes it', () => {
    const sent = baseOf(record(1, 50));
    const known = () => ({ base: baseOf(record(1, 10)), sent: [sent] });
    // Not changed here since the upload at 50: the other device built on it, so its record is taken as is.
    expect(planSync([local(1, 50)], {}, {}, { docs: [record(1, 60, { seen: [50] })], full: false, pending: [] }, known).imports).toHaveLength(1);
    // Without the link, the copy here counts as changed since the base at 10.
    expect(planSync([local(1, 50)], {}, {}, { docs: [record(1, 60)], full: false, pending: [] }, known).merges).toHaveLength(1);
    // iCloud holding the copy sent from here is agreement, and later edits here go up.
    const echo = planSync([local(1, 70)], {}, {}, { docs: [record(1, 50)], full: true, pending: [] }, known);
    expect(echo.agreed.map((d) => d.updatedAt)).toEqual([50]);
    expect(echo.uploads).toEqual([id(1)]);
  });

  it('a full pass uploads what iCloud lacks, except documents still downloading', () => {
    const plan = planSync([local(1, 10), local(2, 10), local(3, 10)], {}, {}, { docs: [record(1, 10)], full: true, pending: [id(3)] });
    expect(plan.uploads).toEqual([id(2)]);
    const partial = planSync([local(1, 10), local(2, 10)], {}, {}, { docs: [record(1, 10)], full: false, pending: [] });
    expect(partial.uploads).toEqual([]);
  });

  it('a tombstone at least as new as a copy deletes it and keeps stale records out', () => {
    const plan = planSync([local(1, 10), local(2, 50)], {}, { [id(1)]: 10, [id(2)]: 40, [id(3)]: 60 }, { docs: [record(3, 55)], full: true, pending: [] });
    expect(plan.deletes).toEqual([id(1)]);
    expect(plan.imports).toEqual([]);
    // Edited after the deletion: the edit wins and goes back up.
    expect(plan.uploads).toEqual([id(2)]);
  });

  it('a deletion made here blocks an older record from coming back and is sent once', () => {
    const plan = planSync([], { [id(1)]: 30, [id(2)]: 30 }, { [id(2)]: 30 }, { docs: [record(1, 20)], full: false, pending: [] });
    expect(plan.imports).toEqual([]);
    expect(plan.tombstones).toEqual([{ id: id(1), deletedAt: 30 }]);
  });

  it('keeps documents opened separately on two devices as two documents', () => {
    const plan = planSync([{ id: id(1), name: 'Same.pdf', updatedAt: 5 }], {}, {}, { docs: [record(2, 5, { name: 'Same.pdf' })], full: true, pending: [] });
    expect(plan.imports.map((d) => d.id)).toEqual([id(2)]);
  });

  it('reads only well-formed records: ids and hashes become file names', () => {
    expect(readSyncDoc(JSON.stringify(record(1, 5)))?.id).toBe(id(1));
    expect(readSyncDoc({ ...record(1, 5), id: '../../escape' })).toBeNull();
    expect(readSyncDoc({ ...record(1, 5), pdf: 'not-a-hash' })).toBeNull();
    expect(readSyncDoc({ ...record(1, 5), content: null })).toBeNull();
    expect(readSyncDoc('{broken')).toBeNull();
    // The library tile's count of blanks left survives the trip; anything but a whole count is dropped.
    expect(readSyncDoc({ ...record(1, 5), left: 12 })?.left).toBe(12);
    expect(readSyncDoc({ ...record(1, 5), left: 0 })?.left).toBe(0);
    expect(readSyncDoc({ ...record(1, 5), left: -1 })).not.toHaveProperty('left');
    expect(readSyncDoc({ ...record(1, 5), left: 2.5 })).not.toHaveProperty('left');
    expect(readSyncDoc({ ...record(1, 5), left: '3' })).not.toHaveProperty('left');
    // Whether the PDF arrived signed survives too; only true or false.
    expect(readSyncDoc({ ...record(1, 5), sealed: true })?.sealed).toBe(true);
    expect(readSyncDoc({ ...record(1, 5), sealed: false })?.sealed).toBe(false);
    expect(readSyncDoc({ ...record(1, 5), sealed: 'yes' })).not.toHaveProperty('sealed');
    const payload = readPayload(JSON.stringify({ full: true, docs: [JSON.stringify(record(1, 5)), 'junk'], tombstones: [{ id: id(2), deletedAt: 3 }, { id: 'a/b', deletedAt: 1 }], pending: [id(3), '..'] }));
    expect(payload.docs).toHaveLength(1);
    expect(payload.tombstones).toEqual([{ id: id(2), deletedAt: 3 }]);
    expect(payload.pending).toEqual([id(3)]);
    expect(payload.profiles).toBeUndefined();
  });
});

describe('item-level merge', () => {
  const doc = (updatedAt: number, items: Item[], extra: Partial<SyncDoc> = {}) => record(1, updatedAt, { content: withItems(items), ...extra });
  const base = baseOf(doc(10, [], { content: withItems([txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')], { title: 'Owner' }) }));

  it('keeps a change made on one side only, on each side', () => {
    const local = doc(30, [txt('a', 'Avery Stone'), txt('b', 'Lakeside'), txt('c', 'Owner'), txt('l', 'added here')]);
    const remote = doc(20, [txt('a', 'Avery'), txt('b', 'Lakeside LLC'), txt('c', 'Owner'), txt('r', 'added there')]);
    const merged = mergeDocs(base, local, remote);
    expect(textsOf(merged.content)).toEqual([
      ['a', 'Avery Stone'],
      ['b', 'Lakeside LLC'],
      ['c', 'Owner'],
      ['r', 'added there'],
      ['l', 'added here'],
    ]);
    expect(merged.filled).toBe(5);
  });

  it('a deletion wins over an unchanged item and loses to an edit, whichever copy is newer', () => {
    // Here: deleted b (unchanged there) and c (edited there). There: deleted a (unchanged here).
    const local = doc(90, [txt('a', 'Avery')]);
    const remote = doc(20, [txt('b', 'Lakeside'), txt('c', 'CEO')]);
    expect(textsOf(mergeDocs(base, local, remote).content)).toEqual([['c', 'CEO']]);
    expect(textsOf(mergeDocs(base, remote, local).content)).toEqual([['c', 'CEO']]);
  });

  it('the same item changed on both sides: the later copy wins, the same way on both devices', () => {
    const local = doc(30, [txt('a', 'Avery (here)'), txt('b', 'Lakeside'), txt('c', 'Owner')]);
    const remote = doc(40, [txt('a', 'Avery (there)'), txt('b', 'Lakeside'), txt('c', 'Owner')]);
    expect(textsOf(mergeDocs(base, local, remote).content)[0]).toEqual(['a', 'Avery (there)']);
    expect(textsOf(mergeDocs(base, remote, local).content)[0]).toEqual(['a', 'Avery (there)']);
    // Saved in the same millisecond: still one answer on both devices.
    const tieL = doc(40, local.content.items);
    expect(canonicalItems(mergeDocs(base, tieL, remote))).toEqual(canonicalItems(mergeDocs(base, remote, tieL)));
  });

  it('merges form values per field and the name as one value', () => {
    const local = doc(30, [], { name: 'Renamed.pdf', content: withItems([txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')], { title: 'Owner', state: 'CA' }) });
    const remote = doc(40, [], { content: withItems([txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')], { zip: '94110' }) });
    const merged = mergeDocs(base, local, remote);
    expect(merged.name).toBe('Renamed.pdf');
    // title: removed there, unchanged here, so removed.
    expect(merged.content.formValues).toEqual({ zip: '94110', state: 'CA' });
  });

  it('with no base nothing counts as deleted: everything either side has is kept', () => {
    const local = doc(30, [txt('a', 'Avery'), txt('l', 'here')]);
    const remote = doc(20, [txt('a', 'Avery B'), txt('r', 'there')]);
    expect(textsOf(mergeDocs(null, local, remote).content)).toEqual([
      ['a', 'Avery'],
      ['r', 'there'],
      ['l', 'here'],
    ]);
  });

  it('the same blank filled on both sides keeps the later answer only', () => {
    const local = doc(30, [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner'), txt('x1', 'Dec 1, 2026', { fieldId: 'p0-f7' })]);
    const remote = doc(40, [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner'), txt('x2', 'Dec 2, 2026', { fieldId: 'p0-f7' })]);
    const merged = mergeDocs(base, local, remote);
    expect(merged.content.items.filter((it) => it.fieldId === 'p0-f7').map((it) => it.id)).toEqual(['x2']);
    expect(mergeDocs(base, remote, local).content.items.filter((it) => it.fieldId === 'p0-f7').map((it) => it.id)).toEqual(['x2']);
  });

  it('pages edited on one side bring their file; edited on both, the later copy wins whole', () => {
    const items = [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')];
    const paged = doc(30, items.slice(0, 2), { pdf: HASH_B, pages: 2, thumb: 'data:image/jpeg;base64,AA' });
    const filled = doc(40, [...items, txt('r', 'there')]);
    const merged = mergeDocs(base, paged, filled);
    expect([merged.pdf, merged.pages, merged.thumb]).toEqual([HASH_B, 2, 'data:image/jpeg;base64,AA']);
    expect(textsOf(merged.content).map(([iid]) => iid)).toEqual(['a', 'b', 'r']);
    const otherPages = doc(40, [...items, txt('r', 'there')], { pdf: 'c'.repeat(64), pages: 4 });
    const whole = mergeDocs(base, paged, otherPages);
    expect([whole.pdf, whole.pages, textsOf(whole.content).length]).toEqual(['c'.repeat(64), 4, 4]);
  });

  it('bases hold fingerprints only, whatever order the keys came in, and read back only when well formed', () => {
    const a = baseOf(doc(5, [{ id: 'k', type: 'check', page: 0, x: 1, y: 2, size: 14 } as Item]));
    const b = baseOf(doc(5, [{ size: 14, y: 2, x: 1, page: 0, type: 'check', id: 'k' } as Item]));
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toContain('check');
    const entry = { base: a, sent: [a, { junk: true }] };
    expect(readBaseEntry(JSON.stringify(entry))).toEqual({ base: a, sent: [a] });
    expect(readBaseEntry('{"base":{"updatedAt":"x"}}')).toBeNull();
    expect(readBaseEntry('nope')).toBeNull();
    expect(readSyncDoc({ ...record(1, 5), seen: [4, 'x', 3] })?.seen).toEqual([4, 3]);
  });

  it('keeps how the view turned the pages (Content.turns) with the file it kept', () => {
    const turned = (updatedAt: number, turns: Content['turns'], extra: Partial<SyncDoc> = {}) =>
      record(1, updatedAt, { content: { ...withItems([txt('a', 'Avery')]), ...(turns ? { turns } : {}) }, ...extra });
    expect(mergeDocs(base, turned(30, [270]), turned(20, [270])).content.turns).toEqual([270]);
    // Pages edited on one side bring that side's file, and the turns its items were placed under.
    expect(mergeDocs(base, turned(30, undefined, { pdf: HASH_B }), turned(20, [270])).content.turns).toBeUndefined();
    expect(mergeDocs(base, turned(30, [90], { pdf: HASH_B }), turned(20, undefined)).content.turns).toEqual([90]);
    expect('turns' in mergeDocs(base, turned(30, undefined), turned(20, undefined)).content).toBe(false);
  });

  it('skipped blanks merge as a set and survive the merge', () => {
    const skips = (updatedAt: number, skipped: string[] | undefined) =>
      record(1, updatedAt, { content: { ...withItems([txt('a', 'Avery')]), ...(skipped ? { skipped } : {}) } });
    const b = baseOf(skips(10, ['f1', 'f2']));
    // Here: skipped f3. There: un-skipped f1. Both kept, f2 untouched.
    const merged = mergeDocs(b, skips(30, ['f1', 'f2', 'f3']), skips(20, ['f2']));
    expect([...(merged.content.skipped ?? [])].sort()).toEqual(['f2', 'f3']);
    expect(mergeDocs(b, skips(20, ['f2']), skips(30, ['f1', 'f2', 'f3'])).content.skipped?.sort()).toEqual(['f2', 'f3']);
    // No base: everything either side skipped is kept.
    expect(mergeDocs(null, skips(30, ['x']), skips(20, ['y'])).content.skipped?.sort()).toEqual(['x', 'y']);
    // Nothing skipped anywhere: no key.
    expect('skipped' in mergeDocs(b, skips(30, []), skips(20, undefined)).content).toBe(false);
    // The base keeps skips and reads them back; junk is refused.
    expect(readBaseEntry(JSON.stringify({ base: b, sent: [] }))?.base?.skipped).toEqual(['f1', 'f2']);
    expect(readSyncDoc({ ...record(1, 5), content: { items: [], formValues: {}, skipped: [1] } })).toBeNull();
  });
});

const canonicalItems = (d: SyncDoc) => JSON.stringify([...d.content.items].sort((x, y) => (x.id < y.id ? -1 : 1)));

describe('profile merge rules', () => {
  const avery = person('a', { fullName: 'Avery Stone' }, 10);
  const blake = person('b', { fullName: 'Blake W' }, 10);

  it('join is the same whatever the order: newest per id, removals win over older copies', () => {
    const x: SyncProfiles = { profiles: [avery, person('b', { fullName: 'Blake old' }, 5)], removed: { c: 9 } };
    const y: SyncProfiles = { profiles: [blake, person('c', { fullName: 'Cleo' }, 8)], removed: {} };
    const xy = joinProfiles(x, y);
    expect(profilesKey(xy)).toBe(profilesKey(joinProfiles(y, x)));
    expect(xy.profiles.map((p) => [p.id, p.profile.fullName])).toEqual([
      ['a', 'Avery Stone'],
      ['b', 'Blake W'],
    ]);
    expect(xy.removed).toEqual({ c: 9 });
  });

  it('identical details under two ids keep the smaller id, on every device', () => {
    const twin = person('z', { fullName: 'Avery Stone' }, 12);
    const joined = joinProfiles({ profiles: [twin], removed: {} }, { profiles: [avery], removed: {} });
    expect(joined.profiles.map((p) => p.id)).toEqual(['a']);
    expect(joined.removed).toEqual({ z: 12 });
    const merged = mergeProfilesFromCloud({ activeId: 'z', profiles: [twin] }, {}, { profiles: [avery], removed: {} });
    expect(merged.store).toEqual({ activeId: 'a', profiles: [avery] });
  });

  it('a device with no details takes the synced profiles and their active one', () => {
    const blank = person('n', {}, 99);
    const merged = mergeProfilesFromCloud({ activeId: 'n', profiles: [blank] }, {}, { activeId: 'b', profiles: [avery, blake], removed: {} });
    expect(merged.store.activeId).toBe('b');
    expect(merged.store.profiles.map((p) => p.id)).toEqual(['a', 'b']);
    expect(merged.changed).toBe(true);
  });

  it('a profile just added stays, blank, and keeps being the active one', () => {
    const fresh = person('n', {}, 99);
    const merged = mergeProfilesFromCloud({ activeId: 'n', profiles: [avery, fresh] }, {}, { profiles: [avery, blake], removed: {} });
    expect(merged.store.activeId).toBe('n');
    expect(merged.store.profiles.map((p) => p.id)).toEqual(['a', 'n', 'b']);
  });

  it('removals made here are found by comparing stores', () => {
    const before: ProfileStore = { activeId: 'a', profiles: [avery, blake] };
    expect(removedProfiles(before, removeProfile(before, 'b'), 50)).toEqual({ b: 50 });
    expect(removedProfiles(before, before, 50)).toEqual({});
  });

  it('reads the profiles file without inventing ids or keeping blank profiles', () => {
    const read = readSyncProfiles(JSON.stringify({ activeId: 'a', profiles: [avery, { profile: { fullName: 'No id' } }, person('e', {}, 1)], removed: { x: 5, y: 'bad' } }));
    expect(read).toEqual({ activeId: 'a', profiles: [avery], removed: { x: 5 } });
    expect(readSyncProfiles('nope')).toBeNull();
  });
});

// Simulated devices and iCloud

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

interface Sent {
  device: string;
  type: string;
  payload: Record<string, unknown>;
}

class Device {
  docs = new Map<string, SavedDoc>();
  memory: SyncMemory = { docs: {}, profiles: {} };
  /** Merge bases, as loadBase / storeBase keep them. */
  bases = new Map<string, SyncBaseEntry>();
  store: ProfileStore;
  open: string | null = null;
  online = false;
  refreshes = 0;
  /** Documents whose writes fail here, as with storage full. */
  failing = new Set<string>();
  client: SyncClient;

  constructor(
    readonly name: string,
    private cloud: FakeCloud,
    private clock: { t: number },
    store: ProfileStore,
    /** The real loadBase / storeBase (and the createSyncClient of the same module), instead of `bases`. */
    real?: { sync: typeof import('../src/state/sync') },
  ) {
    this.store = store;
    this.client = (real?.sync.createSyncClient ?? createSyncClient)({
      library: {
        list: async () => [...this.docs.values()].map(({ bytes: _b, content: _c, ...meta }) => meta as SavedDocMeta).sort((a, b) => b.updatedAt - a.updatedAt),
        load: async (docId) => {
          const doc = this.docs.get(docId);
          return doc ? structuredClone(doc) : null;
        },
        put: async (doc) => {
          if (this.failing.has(doc.id)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
          this.docs.set(doc.id, structuredClone(doc));
        },
        remove: async (docId) => {
          if (this.failing.has(docId)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
          this.docs.delete(docId);
        },
      },
      post: (type, payload = {}) => this.online && cloud.queue.push({ device: name, type, payload: payload as Record<string, unknown> }),
      // As bridge.ts postBytes: the bytes travel beside the message, never inside it as text.
      postBytes: async (type, payload, bytes) => void (this.online && cloud.queue.push({ device: name, type, payload: { ...payload, bytes } })),
      hash: sha256Hex,
      memory: { load: () => structuredClone(this.memory), store: (m) => void (this.memory = structuredClone(m)) },
      bases: real
        ? { load: real.sync.loadBase, store: real.sync.storeBase, ready: real.sync.basesReady }
        : {
            load: (docId) => structuredClone(this.bases.get(docId) ?? null),
            store: (docId, entry) => void (entry ? this.bases.set(docId, structuredClone(entry)) : this.bases.delete(docId)),
            ready: async () => undefined,
          },
      profiles: { get: () => this.store, set: (s) => this.setStore(s) },
      openId: () => this.open,
      changed: () => void this.refreshes++,
      now: () => clock.t,
      delay: 0,
    });
  }

  private setStore(store: ProfileStore): void {
    this.store = store;
    this.client.profiles(store);
  }

  /** The profile switcher or editor changing profiles here. */
  editProfiles(change: (s: ProfileStore) => ProfileStore): void {
    this.setStore(change(this.store));
  }

  // Library writes made here, reported as library.ts reports them.
  create(n: number, tag: string, opts: { name?: string; text?: string; items?: Item[] } = {}): string {
    const docId = id(n);
    const c = opts.items ? withItems(opts.items) : opts.text ? content(opts.text) : { items: [], formValues: {} };
    this.docs.set(docId, { id: docId, name: opts.name ?? `${tag}.pdf`, pages: 1, createdAt: this.clock.t, updatedAt: this.clock.t, filled: c.items.length, signed: false, bytes: pdfBytes(tag), content: c });
    this.client.local({ id: docId, deleted: false, file: true });
    return docId;
  }

  edit(docId: string, text: string): void {
    const doc = this.docs.get(docId)!;
    this.docs.set(docId, { ...doc, content: content(text), filled: 1, updatedAt: this.clock.t });
    this.client.local({ id: docId, deleted: false, file: false });
  }

  remove(docId: string): void {
    this.docs.delete(docId);
    this.client.local({ id: docId, deleted: true, file: false });
  }

  /** Any edit made here: items, form values or name. */
  change(docId: string, fn: (doc: SavedDoc) => Partial<SavedDoc>): void {
    const doc = this.docs.get(docId)!;
    const next = { ...doc, ...fn(structuredClone(doc)), updatedAt: this.clock.t };
    this.docs.set(docId, next);
    this.client.local({ id: docId, deleted: false, file: false });
  }

  text(docId: string): string | undefined {
    const item = this.docs.get(docId)?.content.items[0] as { text?: string } | undefined;
    return item?.text;
  }

  /** Item id → text, in order. */
  texts(docId: string): [string, string | undefined][] {
    return (this.docs.get(docId)?.content.items ?? []).map((it) => [it.id, (it as { text?: string }).text]);
  }

  connect(): void {
    this.online = true;
    this.cloud.queue.push({ device: this.name, type: 'syncHello', payload: {} });
  }

  disconnect(): void {
    this.online = false;
    this.client.stop();
  }
}

/** Stands in for CloudSync.swift and the iCloud container, with the same rules. */
class FakeCloud {
  docs = new Map<string, { updatedAt: number; pdf: string; json: string }>();
  tombs = new Map<string, number>();
  pdfs = new Map<string, Uint8Array>();
  profiles: string | null = null;
  queue: Sent[] = [];
  sent: Sent[] = [];
  devices: Device[] = [];
  /** PDFs a device asked for that iCloud did not have yet. */
  wanted = new Map<string, Set<string>>();

  private base = () => (this.profiles === null ? '' : sha(this.profiles));
  private others = (name: string) => this.devices.filter((d) => d.online && d.name !== name);
  private device = (name: string) => this.devices.find((d) => d.name === name)!;

  private apply(device: Device, payload: object): void {
    if (device.online) void device.client.apply(JSON.stringify(payload));
  }

  private profilesPayload() {
    return { base: this.base(), versions: this.profiles === null ? [] : [this.profiles] };
  }

  async handle({ device: name, type, payload }: Sent): Promise<void> {
    this.sent.push({ device: name, type, payload });
    const device = this.device(name);
    if (!device.online) return;
    switch (type) {
      case 'syncHello':
        this.apply(device, {
          full: true,
          docs: [...this.docs.values()].map((d) => d.json),
          tombstones: [...this.tombs].map(([docId, deletedAt]) => ({ id: docId, deletedAt })),
          pending: [],
          profiles: this.profilesPayload(),
        });
        break;
      case 'syncDocs': {
        const need = new Set<string>();
        for (const json of payload.docs as string[]) {
          const head = JSON.parse(json) as SyncDoc;
          const dead = this.tombs.get(head.id);
          const cached = this.docs.get(head.id);
          if (dead !== undefined && dead >= head.updatedAt) {
            this.apply(device, { tombstones: [{ id: head.id, deletedAt: dead }] });
            continue;
          }
          if (cached && cached.updatedAt >= head.updatedAt) {
            if (cached.updatedAt > head.updatedAt) this.apply(device, { docs: [cached.json] });
            continue;
          }
          this.docs.set(head.id, { updatedAt: head.updatedAt, pdf: head.pdf, json });
          if (!this.pdfs.has(head.pdf)) need.add(head.pdf);
          for (const other of this.others(name)) this.apply(other, { docs: [json] });
        }
        if (need.size) void device.client.need(JSON.stringify({ pdfs: [...need] }));
        break;
      }
      case 'syncPdf': {
        expect(payload).not.toHaveProperty('base64');
        const bytes = payload.bytes as Uint8Array;
        const hash = payload.sha as string;
        if ((await sha256Hex(bytes)) !== hash) break;
        this.pdfs.set(hash, bytes);
        for (const [who, hashes] of this.wanted) {
          if (!hashes.delete(hash)) continue;
          const other = this.device(who);
          if (other.online) void other.client.pdf(hash, bytes);
        }
        break;
      }
      case 'syncTombstones':
        for (const t of payload.tombstones as { id: string; deletedAt: number }[]) {
          if ((this.tombs.get(t.id) ?? -Infinity) >= t.deletedAt) continue;
          this.tombs.set(t.id, t.deletedAt);
          const cached = this.docs.get(t.id);
          if (cached && cached.updatedAt <= t.deletedAt) this.docs.delete(t.id);
          for (const other of this.others(name)) this.apply(other, { tombstones: [t] });
        }
        break;
      case 'syncProfiles':
        if (payload.base !== this.base()) {
          // Changed since the page last merged it: hand the page the current file instead of writing.
          this.apply(device, { profiles: this.profilesPayload() });
          break;
        }
        this.profiles = payload.json as string;
        // As CloudSync.storeProfiles does: the writer learns the new fingerprint, the others get the file.
        this.apply(device, { profiles: this.profilesPayload() });
        for (const other of this.others(name)) this.apply(other, { profiles: this.profilesPayload() });
        break;
      case 'syncWant':
        for (const hash of payload.pdfs as string[]) {
          const bytes = this.pdfs.get(hash);
          if (bytes) void device.client.pdf(hash, bytes);
          else this.wanted.set(name, (this.wanted.get(name) ?? new Set()).add(hash));
        }
        break;
    }
  }

  /** Delivers messages until nothing moves. Fails on endless back-and-forth. */
  async settle(): Promise<void> {
    for (let round = 0; round < 200; round++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.all(this.devices.map((d) => d.client.idle()));
      if (!this.queue.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.all(this.devices.map((d) => d.client.idle()));
        if (!this.queue.length) return;
      }
      for (const message of this.queue.splice(0)) await this.handle(message);
    }
    throw new Error('sync did not settle');
  }

  count(type: string, device?: string): number {
    return this.sent.filter((s) => s.type === type && (!device || s.device === device)).length;
  }
}

function world(stores: Record<string, ProfileStore> = {}) {
  const clock = { t: 1000 };
  const cloud = new FakeCloud();
  /** `own`: a device clock of its own (set wrong on purpose), else the shared one. */
  const make = (name: string, own?: { t: number }) => {
    const store = stores[name] ?? { activeId: `${name}-p`, profiles: [person(`${name}-p`, {}, 1)] };
    const d = new Device(name, cloud, own ?? clock, store);
    cloud.devices.push(d);
    return d;
  };
  return { clock, cloud, make };
}

describe('sync between devices', () => {
  it('first sync uploads each PDF once; a content-only edit sends no PDF', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const doc = mac.create(1, 'reseller');
    mac.connect();
    await cloud.settle();
    const hash = await sha256Hex(pdfBytes('reseller'));
    expect(cloud.docs.get(doc)?.pdf).toBe(hash);
    expect(cloud.pdfs.get(hash)).toEqual(pdfBytes('reseller'));
    expect(cloud.count('syncPdf', 'mac')).toBe(1);

    clock.t = 2000;
    mac.edit(doc, 'Avery');
    await cloud.settle();
    expect(readSyncDoc(cloud.docs.get(doc)!.json)?.updatedAt).toBe(2000);
    expect(cloud.count('syncPdf', 'mac')).toBe(1);
  });

  it('a second device imports everything, asks for a PDF once, and reuses bytes it already has', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'rental', { text: 'first' });
    mac.connect();
    await cloud.settle();

    phone.connect();
    await cloud.settle();
    expect(phone.docs.get(doc)?.bytes).toEqual(pdfBytes('rental'));
    expect(phone.text(doc)).toBe('first');
    expect(cloud.count('syncWant', 'phone')).toBe(1);
    expect(phone.refreshes).toBeGreaterThan(0);

    // Hash hit: an edit, and a copy of the same file ("Fill again"), arrive without asking for the PDF.
    clock.t = 2000;
    mac.edit(doc, 'second');
    const copy = mac.create(2, 'rental', { name: 'rental (2).pdf' });
    await cloud.settle();
    expect(phone.text(doc)).toBe('second');
    expect(phone.docs.get(copy)?.bytes).toEqual(pdfBytes('rental'));
    expect(cloud.count('syncWant', 'phone')).toBe(1);
    expect(cloud.count('syncPdf', 'mac')).toBe(1);
  });

  it('the same document edited on two devices, online and offline, ends with both edits on both', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'addendum');
    mac.connect();
    phone.connect();
    await cloud.settle();
    expect(phone.docs.has(doc)).toBe(true);

    // Both edit before either change gets through (each replaces the items with one of its own).
    clock.t = 3000;
    phone.edit(doc, 'phone edit');
    clock.t = 2000;
    mac.edit(doc, 'mac edit');
    await cloud.settle();
    const both = (d: Device) => d.texts(doc).map(([, text]) => text);
    expect(both(mac).sort()).toEqual(['mac edit', 'phone edit']);
    expect(phone.texts(doc)).toEqual(mac.texts(doc));
    expect(readSyncDoc(cloud.docs.get(doc)!.json)?.content.items).toHaveLength(2);

    // And with the phone offline while both edit again: each removed what was there and added its own.
    phone.disconnect();
    clock.t = 4000;
    phone.edit(doc, 'phone offline');
    clock.t = 5000;
    mac.edit(doc, 'mac later');
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(both(phone)).toEqual(['mac later', 'phone offline']);
    expect(mac.texts(doc)).toEqual(phone.texts(doc));
    expect(mac.docs.get(doc)!.filled).toBe(2);
  });

  it('a deleted document never comes back from a device that still had it', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'schedule');
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.disconnect();
    clock.t = 2000;
    mac.remove(doc);
    await cloud.settle();
    expect(cloud.tombs.get(doc)).toBe(2000);
    expect(cloud.docs.has(doc)).toBe(false);

    // The phone still has its older copy; reconnecting deletes it instead of uploading it.
    phone.connect();
    await cloud.settle();
    expect(phone.docs.has(doc)).toBe(false);
    expect(cloud.docs.has(doc)).toBe(false);
    expect(mac.docs.has(doc)).toBe(false);

    // A stale record sent anyway is refused, and the sender is told about the deletion.
    phone.docs.set(doc, { ...mac.docs.get(doc), id: doc, name: 'schedule.pdf', pages: 1, createdAt: 1, updatedAt: 1500, filled: 0, signed: false, bytes: pdfBytes('schedule'), content: { items: [], formValues: {} } });
    cloud.queue.push({ device: 'phone', type: 'syncDocs', payload: { docs: [JSON.stringify(record(1, 1500, { pdf: await sha256Hex(pdfBytes('schedule')) }))] } });
    await cloud.settle();
    expect(cloud.docs.has(doc)).toBe(false);
    expect(phone.docs.has(doc)).toBe(false);
  });

  it('a deletion made while sync was off is sent when it comes back on', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'g1');
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.disconnect();
    clock.t = 2000;
    phone.remove(doc);
    phone.connect();
    await cloud.settle();
    expect(cloud.tombs.get(doc)).toBe(2000);
    expect(mac.docs.has(doc)).toBe(false);
    expect(phone.docs.has(doc)).toBe(false);
  });

  it('a document restored from a backup after being deleted comes back everywhere', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'a1');
    const saved = structuredClone(mac.docs.get(doc)!);
    mac.connect();
    phone.connect();
    await cloud.settle();
    clock.t = 2000;
    mac.remove(doc);
    await cloud.settle();

    clock.t = 3000;
    mac.docs.set(doc, saved);
    mac.client.local({ id: doc, deleted: false, file: true });
    await cloud.settle();
    expect(phone.docs.has(doc)).toBe(true);
    expect(mac.docs.get(doc)?.updatedAt).toBe(3000);
  });

  it('changes to the document open in the editor wait until it is closed', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'open');
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.open = doc;
    clock.t = 2000;
    mac.edit(doc, 'from mac');
    await cloud.settle();
    expect(phone.text(doc)).toBeUndefined();

    phone.open = null;
    await phone.client.closed(doc);
    await cloud.settle();
    expect(phone.text(doc)).toBe('from mac');
  });

  it('profiles converge: details from both devices, edits, removals, and no endless back-and-forth', async () => {
    const mac0: ProfileStore = { activeId: 'm1', profiles: [person('m1', { fullName: 'Avery Stone', company: 'Lakeside' }, 10)] };
    const phone0: ProfileStore = { activeId: 'p1', profiles: [person('p1', { fullName: 'Blake W', company: 'Woodruff' }, 20)] };
    const { clock, cloud, make } = world({ mac: mac0, phone: phone0 });
    const mac = make('mac');
    const phone = make('phone');
    mac.connect();
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    const names = (d: Device) => d.store.profiles.map((p) => p.profile.fullName).sort();
    expect(names(mac)).toEqual(['Avery Stone', 'Blake W']);
    expect(names(phone)).toEqual(['Avery Stone', 'Blake W']);
    // Each device keeps its own active profile.
    expect(mac.store.activeId).toBe('m1');
    expect(phone.store.activeId).toBe('p1');

    clock.t = 3000;
    mac.editProfiles((s) => patchActive(s, { profile: { ...EMPTY_PROFILE, fullName: 'Avery Stone', company: 'Lakeside LLC' } }, 3000));
    clock.t = 3100;
    phone.editProfiles((s) => removeProfile(s, 'p1'));
    await cloud.settle();
    expect(mac.store.profiles.map((p) => p.id)).toEqual(['m1']);
    expect(phone.store.profiles.find((p) => p.id === 'm1')?.profile.company).toBe('Lakeside LLC');
    expect(phone.store.profiles.some((p) => p.id === 'p1')).toBe(false);
    expect(readSyncProfiles(cloud.profiles)?.removed.p1).toBe(3100);
    expect(cloud.count('syncProfiles')).toBeLessThan(8);
  });

  it('a fresh device takes the synced profiles; clearing details stays on the device that cleared them', async () => {
    const mac0: ProfileStore = { activeId: 'm1', profiles: [person('m1', { fullName: 'Avery Stone' }, 10), person('m2', { fullName: 'Second Rep' }, 10)] };
    const { clock, cloud, make } = world({ mac: mac0 });
    const mac = make('mac');
    const pad = make('pad');
    mac.connect();
    await cloud.settle();
    pad.connect();
    await cloud.settle();
    expect(pad.store.activeId).toBe('m1');
    expect(pad.store.profiles.map((p) => p.id)).toEqual(['m1', 'm2']);

    clock.t = 5000;
    pad.editProfiles((s) => patchActive(s, { profile: EMPTY_PROFILE, signature: null, initials: null }, 5000));
    await cloud.settle();
    expect(pad.store.profiles[0].profile.fullName).toBe('');
    expect(mac.store.profiles[0].profile.fullName).toBe('Avery Stone');

    // A new blank profile is not sent anywhere until it has details.
    pad.editProfiles((s) => addProfile(s, () => 'p-new', 6000));
    await cloud.settle();
    expect(mac.store.profiles.map((p) => p.id)).toEqual(['m1', 'm2']);
  });

  it('two quick profile changes both reach iCloud even when the second was based on an older file', async () => {
    const mac0: ProfileStore = { activeId: 'm1', profiles: [person('m1', { fullName: 'Avery Stone' }, 10)] };
    const { clock, cloud, make } = world({ mac: mac0 });
    const mac = make('mac');
    const phone = make('phone');
    mac.connect();
    phone.connect();
    await cloud.settle();

    clock.t = 2000;
    mac.editProfiles((s) => patchActive(s, { profile: { ...EMPTY_PROFILE, fullName: 'Avery Stone', title: 'Owner' } }, 2000));
    clock.t = 2100;
    mac.editProfiles((s) => patchActive(addProfile(s, () => 'm2', 2100), { profile: { ...EMPTY_PROFILE, fullName: 'Second Rep' } }, 2100));
    await cloud.settle();
    const file = readSyncProfiles(cloud.profiles)!;
    expect(file.profiles.map((p) => [p.id, p.profile.fullName, p.profile.title])).toEqual([
      ['m1', 'Avery Stone', 'Owner'],
      ['m2', 'Second Rep', ''],
    ]);
    expect(phone.store.profiles.map((p) => p.id)).toEqual(['m1', 'm2']);
  });

  it('disjoint edits made on two devices before they synced both survive', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'reseller', { items: [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Dec 1, 2026')] });
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.disconnect();
    clock.t = 2000;
    phone.change(doc, (d) => ({
      content: withItems([...d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'Avery Stone' } : it)), txt('p', 'from phone')], { title: 'Owner' }),
    }));
    clock.t = 3000;
    mac.change(doc, (d) => ({
      name: 'Reseller signed.pdf',
      content: withItems([...d.content.items.filter((it) => it.id !== 'c').map((it) => (it.id === 'b' ? { ...it, text: 'Lakeside LLC' } : it)), txt('m', 'from mac')], { company: 'Lakeside' }),
    }));
    await cloud.settle();
    phone.connect();
    await cloud.settle();

    for (const d of [mac, phone]) {
      expect(d.texts(doc)).toEqual([
        ['a', 'Avery Stone'],
        ['b', 'Lakeside LLC'],
        ['m', 'from mac'],
        ['p', 'from phone'],
      ]);
      expect(d.docs.get(doc)!.content.formValues).toEqual({ company: 'Lakeside', title: 'Owner' });
      expect(d.docs.get(doc)!.name).toBe('Reseller signed.pdf');
    }
    expect(readSyncDoc(cloud.docs.get(doc)!.json)?.content.items).toHaveLength(4);
  });

  it('the same item changed on both devices: the later edit wins, and nothing else is lost', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'rental', { items: [txt('a', 'Avery'), txt('b', 'Lakeside')] });
    mac.connect();
    phone.connect();
    await cloud.settle();

    // Offline phone edits later than the Mac: its value for a wins; the Mac's edit to b stays.
    phone.disconnect();
    clock.t = 4000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'Avery (phone)' } : it))) }));
    clock.t = 3000;
    mac.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => ({ ...it, text: `${(it as { text: string }).text} (mac)` }))) }));
    await cloud.settle();
    clock.t = 5000;
    phone.connect();
    await cloud.settle();
    expect(phone.texts(doc)).toEqual([
      ['a', 'Avery (phone)'],
      ['b', 'Lakeside (mac)'],
    ]);
    expect(mac.texts(doc)).toEqual(phone.texts(doc));

    // And the other way round: the Mac's later edit wins.
    phone.disconnect();
    clock.t = 6000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'phone again' } : it))) }));
    clock.t = 7000;
    mac.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'mac again' } : it))) }));
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(phone.texts(doc)[0]).toEqual(['a', 'mac again']);
    expect(mac.texts(doc)).toEqual(phone.texts(doc));
  });

  it('an item deleted on one device and edited on the other keeps the edit; deleted and untouched is deleted', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'g1', { items: [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')] });
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.disconnect();
    // The phone deletes a and b, later than the Mac's edit to a.
    clock.t = 3000;
    mac.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'Avery Stone' } : it))) }));
    await cloud.settle();
    clock.t = 4000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.filter((it) => it.id === 'c')) }));
    phone.connect();
    await cloud.settle();
    for (const d of [mac, phone]) {
      expect(d.texts(doc)).toEqual([
        ['a', 'Avery Stone'],
        ['c', 'Owner'],
      ]);
    }
  });

  it('first sync with no base keeps what either device has, then merges against a base', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    // The same document on both (restored from one backup), edited differently, never synced: no base anywhere.
    const doc = id(1);
    const start = { id: doc, name: 'Addendum.pdf', pages: 1, createdAt: 1, updatedAt: 500, filled: 2, signed: false, bytes: pdfBytes('addendum') };
    mac.docs.set(doc, { ...start, updatedAt: 900, content: withItems([txt('a', 'Avery (mac)'), txt('m', 'mac')]) });
    phone.docs.set(doc, { ...start, updatedAt: 800, content: withItems([txt('a', 'Avery (phone)'), txt('p', 'phone')]) });
    mac.connect();
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    for (const d of [mac, phone]) {
      expect(d.texts(doc)).toEqual([
        ['a', 'Avery (mac)'],
        ['m', 'mac'],
        ['p', 'phone'],
      ]);
    }
    expect(phone.bases.get(doc)?.base).toBeDefined();

    // Now with a base: a deletion on one side goes through.
    phone.disconnect();
    clock.t = 2000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.filter((it) => it.id !== 'm')) }));
    clock.t = 2100;
    mac.change(doc, (d) => ({ content: withItems([...d.content.items, txt('n', 'new on mac')]) }));
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(mac.texts(doc).map(([iid]) => iid)).toEqual(['a', 'p', 'n']);
    expect(phone.texts(doc)).toEqual(mac.texts(doc));
  });

  it('a document never seen before is taken as it is, and nothing goes back up', async () => {
    const { cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    mac.connect();
    phone.connect();
    await cloud.settle();
    const doc = mac.create(1, 'w9', { items: [txt('a', 'Avery'), txt('b', 'Lakeside')] });
    await cloud.settle();
    expect(phone.docs.get(doc)?.content).toEqual(mac.docs.get(doc)?.content);
    expect(phone.docs.get(doc)?.updatedAt).toBe(mac.docs.get(doc)?.updatedAt);
    expect(cloud.count('syncDocs', 'phone')).toBe(0);
    expect(phone.bases.get(doc)?.base?.updatedAt).toBe(mac.docs.get(doc)?.updatedAt);
  });

  it('a device whose clock is behind still gets its edits through; the clock only settles true conflicts', async () => {
    const { cloud, make } = world();
    const macClock = { t: 50_000 };
    const phoneClock = { t: 1_000 };
    const mac = make('mac', macClock);
    const phone = make('phone', phoneClock);
    const doc = mac.create(1, 'skew', { items: [txt('a', 'Avery'), txt('b', 'Lakeside')] });
    mac.connect();
    phone.connect();
    await cloud.settle();

    // Stamped long before iCloud's copy, but made after it: it must still reach the Mac.
    phoneClock.t = 2_000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'Avery Stone' } : it))) }));
    await cloud.settle();
    expect(mac.texts(doc)[0]).toEqual(['a', 'Avery Stone']);

    // Disjoint edits made offline: both kept, though the phone's stamp is far older.
    phone.disconnect();
    phoneClock.t = 3_000;
    phone.change(doc, (d) => ({ content: withItems([...d.content.items, txt('p', 'phone')]) }));
    macClock.t = 60_000;
    mac.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'b' ? { ...it, text: 'Lakeside LLC' } : it))) }));
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(mac.texts(doc)).toEqual([
      ['a', 'Avery Stone'],
      ['b', 'Lakeside LLC'],
      ['p', 'phone'],
    ]);
    expect(phone.texts(doc)).toEqual(mac.texts(doc));
  });

  it('the same blank filled on two devices ends with one answer', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'blank');
    mac.connect();
    phone.connect();
    await cloud.settle();
    phone.disconnect();
    clock.t = 2000;
    phone.change(doc, () => ({ content: withItems([txt('x1', 'Dec 1, 2026', { fieldId: 'p0-f3' })]) }));
    clock.t = 3000;
    mac.change(doc, () => ({ content: withItems([txt('x2', 'Dec 2, 2026', { fieldId: 'p0-f3' })]) }));
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(phone.texts(doc)).toEqual([['x2', 'Dec 2, 2026']]);
    expect(mac.texts(doc)).toEqual(phone.texts(doc));
  });

  it('an edit to the open document merges with the other device\'s once it is closed', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'open', { items: [txt('a', 'Avery'), txt('b', 'Lakeside')] });
    mac.connect();
    phone.connect();
    await cloud.settle();

    phone.open = doc;
    clock.t = 2000;
    mac.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'b' ? { ...it, text: 'Lakeside LLC' } : it))) }));
    await cloud.settle();
    clock.t = 2500;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.map((it) => (it.id === 'a' ? { ...it, text: 'Avery Stone' } : it))) }));
    await cloud.settle();
    phone.open = null;
    await phone.client.closed(doc);
    await cloud.settle();
    for (const d of [mac, phone]) {
      expect(d.texts(doc)).toEqual([
        ['a', 'Avery Stone'],
        ['b', 'Lakeside LLC'],
      ]);
    }
  });

  it('a document that cannot be stored here does not hold up the others, the profiles or the uploads', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const docs = [1, 2, 3].map((n) => mac.create(n, 'rental', { name: `Unit ${n}.pdf`, text: `unit ${n}` }));
    mac.editProfiles((s) => patchActive(s, { profile: { ...EMPTY_PROFILE, fullName: 'Avery Stone' } }, 1500));
    mac.connect();
    await cloud.settle();
    // The phone already has the same PDF, so every record is stored as soon as it arrives.
    const own = phone.create(9, 'rental', { name: 'Mine.pdf', text: 'mine' });
    phone.failing.add(docs[1]);
    phone.connect();
    await cloud.settle();
    expect(phone.text(docs[0])).toBe('unit 1');
    expect(phone.docs.has(docs[1])).toBe(false);
    expect(phone.text(docs[2])).toBe('unit 3');
    expect(phone.store.profiles.some((p) => p.profile.fullName === 'Avery Stone')).toBe(true);
    expect(cloud.docs.has(own)).toBe(true);
    expect(phone.refreshes).toBeGreaterThan(0);

    // Taken in once it can be stored, on the next full pass.
    phone.failing.clear();
    clock.t = 2000;
    phone.disconnect();
    phone.connect();
    await cloud.settle();
    expect(phone.text(docs[1])).toBe('unit 2');
  });

  it('sends nothing before the first full pass and nothing after sync is turned off', async () => {
    const { cloud, make } = world();
    const mac = make('mac');
    mac.online = true;
    mac.create(1, 'quiet');
    await mac.client.flush();
    expect(cloud.queue).toEqual([]);
    mac.connect();
    await cloud.settle();
    mac.client.stop();
    mac.create(2, 'after-stop');
    await mac.client.flush();
    expect(cloud.queue).toEqual([]);
  });
});

// Where merge bases are kept

/** localStorage as a page has it, in memory. */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    keys: () => [...map.keys()],
  };
}

describe('merge bases on this device', () => {
  let storage: ReturnType<typeof memoryStorage>;
  let fake: FakeIndexedDB;
  const entry = (t: number, items = 80): SyncBaseEntry => {
    const base = baseOf({ updatedAt: t, name: 'Rental Application.pdf', pdf: 'a'.repeat(64), content: withItems(Array.from({ length: items }, (_, i) => txt(`i${i}`, `Answer ${i}`))) });
    return { base, sent: [1, 2, 3, 4].map((n) => ({ ...base, updatedAt: t + n })) };
  };

  beforeEach(() => {
    storage = memoryStorage();
    fake = new FakeIndexedDB();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps them out of the 5 MB of localStorage the signatures need, moving ones saved there before', async () => {
    const old = entry(100, 3);
    storage.setItem('suitup.sync.base.old-doc', JSON.stringify(old));
    const sync = await import('../src/state/sync');
    expect(sync.loadBase('old-doc')).toEqual(old);
    await sync.basesReady();
    // A library of 200 documents, each edited a few times here.
    for (let n = 0; n < 200; n++) sync.storeBase(id(n), entry(1000 + n));
    sync.storeBase(id(7), null);
    await sync.basesSaved();
    expect(storage.keys().filter((k) => k.startsWith('suitup.sync.base.'))).toEqual([]);
    expect(sync.loadBase('old-doc')).toEqual(old);

    // Opened again.
    vi.resetModules();
    const again = await import('../src/state/sync');
    await again.basesReady();
    expect(again.loadBase('old-doc')).toEqual(old);
    expect(again.loadBase(id(199))).toEqual(entry(1199));
    expect(again.loadBase(id(7))).toBeNull();
  });

  it('a device opened again merges against the base it kept, even when iCloud answers before IndexedDB does', async () => {
    const { clock, cloud, make } = world();
    const first = await import('../src/state/sync');
    const mac = new Device('mac', cloud, clock, { activeId: 'mac-p', profiles: [person('mac-p', {}, 1)] }, { sync: first });
    cloud.devices.push(mac);
    const phone = make('phone');
    const doc = mac.create(1, 'g1', { items: [txt('a', 'Avery'), txt('b', 'Lakeside'), txt('c', 'Owner')] });
    mac.connect();
    phone.connect();
    await cloud.settle();
    await first.basesSaved();
    mac.disconnect();
    // Deleted on the phone while the Mac app is closed.
    clock.t = 3000;
    phone.change(doc, (d) => ({ content: withItems(d.content.items.filter((it) => it.id !== 'b')) }));
    await cloud.settle();

    // The Mac app opens again: a fresh page, its library and memory as they were.
    vi.resetModules();
    const second = await import('../src/state/sync');
    const reopened = new Device('mac', cloud, clock, mac.store, { sync: second });
    reopened.docs = mac.docs;
    reopened.memory = mac.memory;
    cloud.devices.splice(cloud.devices.indexOf(mac), 1, reopened);
    reopened.connect();
    await cloud.settle();
    for (const d of [reopened, phone]) expect(d.texts(doc).map(([iid]) => iid)).toEqual(['a', 'c']);
  });

  it('drops the old localStorage keys it cannot read once the readable ones are moved', async () => {
    const good = entry(100, 3);
    storage.setItem('suitup.sync.base.good', JSON.stringify(good));
    storage.setItem('suitup.sync.base.torn', '{"base":{"updatedAt":1');
    storage.setItem('suitup.sync.base.empty', '{"sent":[]}');
    storage.setItem('suitup.profiles', '{"profiles":[]}');
    const sync = await import('../src/state/sync');
    await sync.basesReady();
    expect(sync.loadBase('good')).toEqual(good);
    expect(storage.keys()).toEqual(['suitup.profiles']);
  });

  it('stay in localStorage where IndexedDB cannot be opened', async () => {
    fake.refuseOpens = 5;
    const sync = await import('../src/state/sync');
    sync.storeBase(id(1), entry(10, 2));
    await sync.basesReady();
    sync.storeBase(id(2), entry(20, 2));
    await sync.basesSaved();
    expect(sync.loadBase(id(1))).toEqual(entry(10, 2));
    expect(JSON.parse(storage.getItem(`suitup.sync.base.${id(2)}`)!)).toEqual(entry(20, 2));
  });
});
