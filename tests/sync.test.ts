/**
 * iCloud sync, web side: the merge rules (documents, tombstones, profiles) and the page's half of the
 * bridge exchange. Devices are simulated with in-memory libraries; FakeCloud stands in for the app's
 * CloudSync.swift and follows the same rules: keep the newer copy of each record, never let a record
 * older than its tombstone back in, ask the page for a PDF only when iCloud lacks that hash, and write
 * the profiles file only over the version the page last merged.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/engine/hash';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import type { Content } from '../src/state/editor';
import type { SavedDoc, SavedDocMeta } from '../src/state/library';
import { addProfile, patchActive, removeProfile, type ProfileStore, type SignerProfile } from '../src/state/profiles';
import {
  createSyncClient,
  joinProfiles,
  mergeProfilesFromCloud,
  planSync,
  profilesKey,
  readPayload,
  readSyncDoc,
  readSyncProfiles,
  removedProfiles,
  type SyncClient,
  type SyncDoc,
  type SyncMemory,
  type SyncProfiles,
} from '../src/state/sync';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pdfBytes = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n%%EOF`);
const content = (text: string): Content => ({
  items: [{ id: `t-${text}`, type: 'text', page: 0, x: 10, y: 10, text, size: 11 } as unknown as Content['items'][number]],
  formValues: {},
});
const HASH_A = 'a'.repeat(64);

function record(n: number, updatedAt: number, extra: Partial<SyncDoc> = {}): SyncDoc {
  return { id: id(n), name: `Doc ${n}.pdf`, pages: 1, createdAt: 1, updatedAt, filled: 0, signed: false, pdf: HASH_A, content: { items: [], formValues: {} }, ...extra };
}

function person(pid: string, profile: Partial<Profile>, updatedAt: number): SignerProfile {
  return { id: pid, profile: { ...EMPTY_PROFILE, ...profile }, signature: null, initials: null, updatedAt };
}

describe('document merge rules', () => {
  const local = (n: number, updatedAt: number) => ({ id: id(n), name: `Doc ${n}.pdf`, updatedAt });

  it('imports newer records, uploads newer local copies, leaves equal ones', () => {
    const plan = planSync([local(1, 10), local(2, 30), local(3, 20)], {}, {}, { docs: [record(1, 20), record(2, 25), record(3, 20), record(4, 5)], full: false, pending: [] });
    expect(plan.imports.map((d) => d.id)).toEqual([id(1), id(4)]);
    expect(plan.uploads).toEqual([id(2)]);
    expect(plan.deletes).toEqual([]);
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
    const payload = readPayload(JSON.stringify({ full: true, docs: [JSON.stringify(record(1, 5)), 'junk'], tombstones: [{ id: id(2), deletedAt: 3 }, { id: 'a/b', deletedAt: 1 }], pending: [id(3), '..'] }));
    expect(payload.docs).toHaveLength(1);
    expect(payload.tombstones).toEqual([{ id: id(2), deletedAt: 3 }]);
    expect(payload.pending).toEqual([id(3)]);
    expect(payload.profiles).toBeUndefined();
  });
});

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
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

interface Sent {
  device: string;
  type: string;
  payload: Record<string, unknown>;
}

class Device {
  docs = new Map<string, SavedDoc>();
  memory: SyncMemory = { docs: {}, profiles: {} };
  store: ProfileStore;
  open: string | null = null;
  online = false;
  refreshes = 0;
  client: SyncClient;

  constructor(
    readonly name: string,
    private cloud: FakeCloud,
    private clock: { t: number },
    store: ProfileStore,
  ) {
    this.store = store;
    this.client = createSyncClient({
      library: {
        list: async () => [...this.docs.values()].map(({ bytes: _b, content: _c, ...meta }) => meta as SavedDocMeta).sort((a, b) => b.updatedAt - a.updatedAt),
        load: async (docId) => {
          const doc = this.docs.get(docId);
          return doc ? structuredClone(doc) : null;
        },
        put: async (doc) => void this.docs.set(doc.id, structuredClone(doc)),
        remove: async (docId) => void this.docs.delete(docId),
      },
      post: (type, payload = {}) => this.online && cloud.queue.push({ device: name, type, payload: payload as Record<string, unknown> }),
      hash: sha256Hex,
      toBase64: b64,
      fromBase64: unb64,
      memory: { load: () => structuredClone(this.memory), store: (m) => void (this.memory = structuredClone(m)) },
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
  create(n: number, tag: string, opts: { name?: string; text?: string } = {}): string {
    const docId = id(n);
    const c = opts.text ? content(opts.text) : { items: [], formValues: {} };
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

  text(docId: string): string | undefined {
    const item = this.docs.get(docId)?.content.items[0] as { text?: string } | undefined;
    return item?.text;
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
        const bytes = unb64(payload.base64 as string);
        const hash = payload.sha as string;
        if ((await sha256Hex(bytes)) !== hash) break;
        this.pdfs.set(hash, bytes);
        for (const [who, hashes] of this.wanted) {
          if (!hashes.delete(hash)) continue;
          const other = this.device(who);
          if (other.online) void other.client.pdf(hash, b64(bytes));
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
          if (bytes) void device.client.pdf(hash, b64(bytes));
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
  const make = (name: string) => {
    const store = stores[name] ?? { activeId: `${name}-p`, profiles: [person(`${name}-p`, {}, 1)] };
    const d = new Device(name, cloud, clock, store);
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

  it('the same document edited on two devices ends with the later edit on both', async () => {
    const { clock, cloud, make } = world();
    const mac = make('mac');
    const phone = make('phone');
    const doc = mac.create(1, 'addendum');
    mac.connect();
    phone.connect();
    await cloud.settle();
    expect(phone.docs.has(doc)).toBe(true);

    // Both edit before either change gets through; the phone's is later.
    clock.t = 3000;
    phone.edit(doc, 'phone edit');
    clock.t = 2000;
    mac.edit(doc, 'mac edit');
    await cloud.settle();
    expect(mac.text(doc)).toBe('phone edit');
    expect(phone.text(doc)).toBe('phone edit');
    expect(readSyncDoc(cloud.docs.get(doc)!.json)?.updatedAt).toBe(3000);

    // And the other way round, with the phone offline while the Mac edits later.
    phone.disconnect();
    clock.t = 4000;
    phone.edit(doc, 'phone offline');
    clock.t = 5000;
    mac.edit(doc, 'mac later');
    await cloud.settle();
    phone.connect();
    await cloud.settle();
    expect(phone.text(doc)).toBe('mac later');
    expect(mac.text(doc)).toBe('mac later');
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
