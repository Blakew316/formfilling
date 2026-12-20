/**
 * Saving the editor's work: when a write happens (autosave), and that a write issued while the page
 * is closing still lands (library storage, against a small in-memory IndexedDB).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave, type SaveState } from '../src/state/autosave';
import type { Content } from '../src/state/editor';
import { FakeIndexedDB } from './fakeIdb';

const content = (...texts: string[]): Content => ({
  items: texts.map((text, i) => ({ id: String(i), type: 'text', page: 0, x: 10, y: 10 * i, fontSize: 11, text })),
  formValues: {},
});

describe('autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(saved: Content) {
    const writes: Content[] = [];
    const states: SaveState[] = [];
    let fail = false;
    const autosave = createAutosave({
      saved,
      delay: 400,
      onState: (s) => states.push(s),
      write: async (c) => {
        writes.push(c);
        if (fail) throw new Error('quota');
      },
    });
    return { autosave, writes, states, failNext: (on: boolean) => (fail = on) };
  }

  it('writes nothing for the content the document opened with', async () => {
    const opened = content('a');
    const { autosave, writes } = setup(opened);
    autosave.change(opened);
    await vi.runAllTimersAsync();
    await autosave.flush();
    expect(writes).toEqual([]);
  });

  it('writes the latest content once after a burst of changes', async () => {
    const { autosave, writes, states } = setup(content());
    const a = content('a');
    const ab = content('a', 'b');
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(200);
    autosave.change(ab);
    await vi.advanceTimersByTimeAsync(399);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual([ab]);
    expect(states.at(-1)).toBe('saved');
  });

  it('saves undoing back to the opened state once a later state was saved', async () => {
    const opened = content('Unit 4B');
    const { autosave, writes } = setup(opened);
    const added = content('Unit 4B', '1800');
    autosave.change(added);
    await vi.runAllTimersAsync();
    autosave.change(opened); // Undo: the very object the editor opened with.
    await vi.runAllTimersAsync();
    expect(writes).toEqual([added, opened]);
  });

  it('drops a waiting change when undone before it was written, so closing writes nothing stale', async () => {
    const opened = content('a');
    const { autosave, writes, states } = setup(opened);
    autosave.change(content('a', 'b'));
    autosave.change(opened);
    await autosave.flush();
    await vi.runAllTimersAsync();
    expect(writes).toEqual([]);
    expect(states.at(-1)).toBe('saved');
  });

  it('starts the write before flush yields, for a page that is closing', () => {
    const { autosave, writes } = setup(content());
    const a = content('a');
    autosave.change(a);
    void autosave.flush();
    expect(writes).toEqual([a]);
  });

  it('reports a failed write and writes that content again after the next change back to it', async () => {
    const opened = content();
    const { autosave, writes, states, failNext } = setup(opened);
    const a = content('a');
    failNext(true);
    autosave.change(a);
    await vi.runAllTimersAsync();
    expect(states.at(-1)).toBe('error');
    failNext(false);
    autosave.change(opened);
    await vi.runAllTimersAsync();
    expect(writes).toEqual([a, opened]);
    expect(states.at(-1)).toBe('saved');
  });

  it('writes a failed save again when the document is closed or the page hidden', async () => {
    const { autosave, writes, states, failNext } = setup(content());
    const a = content('a');
    failNext(true);
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(400);
    expect(states.at(-1)).toBe('error');
    failNext(false);
    await autosave.flush();
    expect(writes).toEqual([a, a]);
    expect(states.at(-1)).toBe('saved');
  });

  it('a newer change replaces a failed save instead of queueing both', async () => {
    const { autosave, writes, failNext } = setup(content());
    const a = content('a');
    const ab = content('a', 'b');
    failNext(true);
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(400);
    failNext(false);
    autosave.change(ab);
    await vi.advanceTimersByTimeAsync(400);
    await autosave.flush();
    expect(writes).toEqual([a, ab]);
  });
});

describe('library saves', () => {
  let fake: FakeIndexedDB;
  let lib: typeof import('../src/state/library');
  const bytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);

  beforeEach(async () => {
    fake = new FakeIndexedDB();
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
    lib = await import('../src/state/library');
  });
  afterEach(() => vi.unstubAllGlobals());

  const stored = (id: string) => fake.stores.get('docData')!.get(id) as { bytes: Uint8Array; content: Content };
  const meta = (id: string) => fake.stores.get('docs')!.get(id) as import('../src/state/library').SavedDocMeta;

  it('lands a save made as the page closes, in one transaction with nothing read first', async () => {
    const id = await lib.createDoc('Rental Application.pdf', bytes, 1, 'thumb');
    const before = fake.transactions.length;
    fake.closed = true;
    const edit = content('Unit 4B', '1800');
    void lib.saveContent(id, edit, bytes);
    expect(fake.transactions.slice(before)).toEqual([{ names: ['docs', 'docData'], mode: 'readwrite', reads: 0, writes: 2, committed: true }]);
    expect(stored(id).content).toEqual(edit);
    expect(stored(id).bytes).toEqual(bytes);
    expect(meta(id)).toMatchObject({ name: 'Rental Application.pdf', thumb: 'thumb', filled: 2, signed: false });
  });

  it('records whether the PDF arrived signed when it is stored, and checks documents saved before that once', async () => {
    const sealedPdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Sig /ByteRange [0 10 20 30] >> endobj\n%%EOF');
    const a1 = await lib.createDoc('A1.pdf', sealedPdf, 1);
    const plain = await lib.createDoc('Rental.pdf', bytes, 1);
    expect(meta(a1).sealed).toBe(true);
    expect(meta(plain).sealed).toBe(false);
    // Saved before seals were recorded: unknown until checked, then recorded without touching the modified time.
    const old = { ...meta(a1), id: 'old', sealed: undefined };
    delete old.sealed;
    fake.stores.get('docs')!.set('old', old);
    fake.stores.get('docData')!.set('old', { bytes: sealedPdf, content: { items: [], formValues: {} } });
    expect((await lib.listDocs()).find((d) => d.id === 'old')).not.toHaveProperty('sealed');
    expect(await lib.checkSeals(['old', a1, 'gone'])).toEqual({ old: { sealed: true, sealCheck: lib.SEAL_CHECK } });
    expect(meta('old')).toMatchObject({ sealed: true, updatedAt: old.updatedAt });
    expect(await lib.checkSeals(['old'])).toEqual({});
  });

  it('looks again at a PDF the earlier scan called signed, so a Reader-extended form is not called signed', async () => {
    const { buildSealed } = await import('./fixtures/sealedPdf');
    const w9 = await buildSealed({ usageRights: true, text: [{ name: 'Name' }] });
    const docusign = await buildSealed({ signatures: ['signed'], text: [{ name: 'Name' }, { name: 'Date', value: '1/2/2026' }] });
    // Stored now: decided from the signatures, and a signed copy with a field left empty is counted.
    const fresh = await lib.createDoc('fw9.pdf', w9, 1);
    expect(meta(fresh)).toMatchObject({ sealed: false, sealCheck: lib.SEAL_CHECK });
    expect(meta(fresh)).not.toHaveProperty('widgetsLeft');
    const signed = await lib.createDoc('G-1.pdf', docusign, 1);
    expect(meta(signed)).toMatchObject({ sealed: true, sealCheck: lib.SEAL_CHECK, widgetsLeft: 1 });
    // Stored by the earlier scan, which called both signed.
    for (const [id, pdf] of [['w9', w9], ['g1', docusign]] as const) {
      const before = { ...meta(fresh), id, sealed: true };
      delete before.sealCheck;
      fake.stores.get('docs')!.set(id, before);
      fake.stores.get('docData')!.set(id, { bytes: pdf, content: { items: [], formValues: { Name: 'Avery Stone' } } });
    }
    expect(lib.needsSealCheck({ sealed: true })).toBe(true);
    expect(lib.needsSealCheck({ sealed: false })).toBe(false);
    expect(lib.needsSealCheck({ sealed: true, sealCheck: lib.SEAL_CHECK })).toBe(false);
    expect(await lib.checkSeals(['w9', 'g1', fresh])).toEqual({
      w9: { sealed: false, sealCheck: lib.SEAL_CHECK },
      g1: { sealed: true, sealCheck: lib.SEAL_CHECK, widgetsLeft: 0 },
    });
    expect(meta('w9')).toMatchObject({ sealed: false, sealCheck: lib.SEAL_CHECK });
    expect(await lib.checkSeals(['w9', 'g1'])).toEqual({});
  });

  it('finds the copy of the same PDF that nothing was done to, so opening the file again opens it', async () => {
    const other = new Uint8Array([...bytes, 32]);
    expect(await lib.untouchedCopy(bytes, 1)).toBeNull();
    const first = await lib.createDoc('Reseller.pdf', bytes, 1, 'thumb');
    await lib.createDoc('Other.pdf', other, 1);
    expect((await lib.untouchedCopy(bytes, 1))?.id).toBe(first);
    expect((await lib.untouchedCopy(other, 1))?.name).toBe('Other.pdf');
    // A form field typed in and cleared again leaves it untouched.
    await lib.saveContent(first, { items: [], formValues: { company: '' } }, bytes);
    expect((await lib.untouchedCopy(bytes, 1))?.id).toBe(first);
    // Filled for one partner: the same template opened again is a new copy for the next.
    await lib.saveContent(first, content('Acme'), bytes);
    expect(await lib.untouchedCopy(bytes, 1)).toBeNull();
    await lib.saveContent(first, { items: [], formValues: { company: 'Acme' } }, bytes);
    expect(await lib.untouchedCopy(bytes, 1)).toBeNull();
    // A blank marked to stay empty is work too.
    await lib.saveContent(first, { items: [], formValues: {}, skipped: ['f1'] }, bytes);
    expect(await lib.untouchedCopy(bytes, 1)).toBeNull();
  });

  it('finds the untouched copy by its bytes where the browser cannot fingerprint (insecure http)', async () => {
    const id = await lib.createDoc('Reseller.pdf', bytes, 1);
    const record = meta(id);
    delete record.sha;
    vi.stubGlobal('crypto', { randomUUID: () => crypto.randomUUID() });
    try {
      expect((await lib.untouchedCopy(bytes, 1))?.id).toBe(id);
      expect(await lib.untouchedCopy(new Uint8Array([...bytes, 32]), 1)).toBeNull();
      expect(await lib.untouchedCopy(bytes, 2)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal('indexedDB', fake);
    }
  });

  it('keeps a rename and a new preview made in this tab when saving afterwards', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1);
    await lib.renameDoc(id, 'Lease 2027.pdf');
    await lib.setThumb(id, 'preview');
    await lib.saveContent(id, content('x'), bytes);
    expect(meta(id)).toMatchObject({ name: 'Lease 2027.pdf', thumb: 'preview', filled: 1 });
  });

  it('reads and writes in a single transaction when the file is not at hand', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1);
    const before = fake.transactions.length;
    await lib.saveContent(id, content('x'));
    expect(fake.transactions.slice(before)).toMatchObject([{ mode: 'readwrite', reads: 2, writes: 2 }]);
    expect(stored(id)).toEqual({ bytes, content: content('x') });
  });

  it('keeps saving after the connection is lost, as iOS drops it for an app left in the background', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1);
    await lib.loadDoc(id);
    fake.loseConnection();
    // Straight away, before the page hears 'close'.
    await lib.saveContent(id, content('x'), bytes);
    expect(stored(id).content).toEqual(content('x'));
    fake.loseConnection();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await lib.listDocs()).map((d) => d.id)).toEqual([id]);
    await lib.renameDoc(id, 'b.pdf');
    expect(meta(id).name).toBe('b.pdf');
    expect(fake.opens).toBe(3);
  });

  it('opens the library again after an open that failed', async () => {
    fake.refuseOpens = 1;
    await expect(lib.loadDoc('x')).rejects.toThrow();
    const id = await lib.createDoc('a.pdf', bytes, 1);
    expect((await lib.listDocs()).map((d) => d.id)).toEqual([id]);
  });

  it('a preview, a rename or a page edit made while the editor saves keeps both changes', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1);
    await lib.loadDoc(id);
    // A preview added in the background (App.refresh) as the editor saves.
    await Promise.all([lib.setThumb(id, 'preview'), lib.saveContent(id, content('x', 'y'), bytes)]);
    expect(meta(id)).toMatchObject({ filled: 2, thumb: 'preview' });
    const saved = meta(id).updatedAt;
    await Promise.all([lib.renameDoc(id, 'Lease.pdf'), lib.saveContent(id, content('x', 'y', 'z'), bytes)]);
    expect(meta(id)).toMatchObject({ name: 'Lease.pdf', filled: 3, thumb: 'preview' });
    expect(meta(id).updatedAt).toBeGreaterThanOrEqual(saved);
    const turned = new Uint8Array([...bytes, 32]);
    await Promise.all([lib.replaceFile(id, turned, content('x'), 2, 'turned'), lib.saveContent(id, content('x', 'w'), turned)]);
    expect(meta(id)).toMatchObject({ name: 'Lease.pdf', pages: 2, thumb: 'turned', filled: 2 });
    expect(stored(id)).toEqual({ bytes: turned, content: content('x', 'w') });
    // And in the other order.
    await Promise.all([lib.saveContent(id, content('v'), turned), lib.setThumb(id, 'again')]);
    expect(meta(id)).toMatchObject({ name: 'Lease.pdf', pages: 2, thumb: 'again', filled: 1 });
  });

  it('a rename, a preview or a deletion made in another tab is not undone by a save in this one', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1, 'thumb');
    await lib.loadDoc(id);
    // A second tab of the site, on the same storage.
    vi.resetModules();
    const other = await import('../src/state/library');
    const heard = () => new Promise((resolve) => setTimeout(resolve, 20));
    await other.renameDoc(id, 'Lease.pdf');
    await heard();
    await lib.saveContent(id, content('x'), bytes);
    expect(meta(id)).toMatchObject({ name: 'Lease.pdf', filled: 1 });
    await other.setThumb(id, 'preview');
    await heard();
    await lib.saveContent(id, content('x', 'y'), bytes);
    expect(meta(id)).toMatchObject({ name: 'Lease.pdf', thumb: 'preview', filled: 2 });
    await other.deleteDoc(id);
    await heard();
    await lib.saveContent(id, content('x', 'y', 'z'), bytes);
    expect(meta(id)).toBeUndefined();
    expect(stored(id)).toBeUndefined();
  });

  it('edits made in two tabs on the same document are all kept', async () => {
    const item = (iid: string, text: string) => ({ id: iid, type: 'text', page: 0, x: 10, y: 10, fontSize: 11, text }) as Content['items'][number];
    const texts = () => stored(id).content.items.map((it) => (it as { text: string }).text);
    const id = await lib.createDoc('Rental.pdf', bytes, 1, undefined, { content: { items: [item('x', 'Unit 4B')], formValues: {} } });
    const one = (await lib.loadDoc(id))!;
    vi.resetModules();
    const other = await import('../src/state/library');
    const two = (await other.loadDoc(id))!;
    const heard = () => new Promise((resolve) => setTimeout(resolve, 20));

    // Tab 1 fills a blank; tab 2, still showing the document as it opened, fills another.
    await lib.saveContent(id, { items: [...one.content.items, item('a', 'Tab A')], formValues: {} }, bytes);
    await heard();
    const b = { items: [...two.content.items, item('b', 'Tab B')], formValues: {} };
    await other.saveContent(id, b, bytes);
    expect(texts()).toEqual(['Unit 4B', 'Tab A', 'Tab B']);
    // Tab 2 types on, straight away.
    await other.saveContent(id, { items: [...b.items, item('c', 'Tab C')], formValues: {} }, bytes);
    expect(texts()).toEqual(['Unit 4B', 'Tab A', 'Tab B', 'Tab C']);
    await heard();
    // Tab 1 changes its answer and clears the unit, never having seen B or C.
    await lib.saveContent(id, { items: [item('a', 'Tab A2')], formValues: {} }, bytes);
    expect(texts()).toEqual(['Tab A2', 'Tab B', 'Tab C']);
    expect(meta(id).filled).toBe(3);
  });

  it('does not bring back a deleted document', async () => {
    const id = await lib.createDoc('a.pdf', bytes, 1);
    await lib.deleteDoc(id);
    await lib.saveContent(id, content('x'), bytes);
    expect(meta(id)).toBeUndefined();
    expect(stored(id)).toBeUndefined();
  });

  it('counts a document as signed only when a signature is placed, not initials alone', async () => {
    const ink = (role: 'signature' | 'initials') => ({ id: role, type: 'image', page: 0, x: 0, y: 0, w: 60, h: 20, src: 'data:image/png;base64,AA', role }) as Content['items'][number];
    const initialled: Content = { items: [ink('initials')], formValues: {} };
    expect(lib.summarize(initialled)).toEqual({ filled: 1, signed: false });
    expect(lib.summarize({ items: [ink('initials'), ink('signature')], formValues: {} })).toEqual({ filled: 2, signed: true });
    const id = await lib.createDoc('Reseller.pdf', bytes, 1);
    await lib.saveContent(id, initialled, bytes);
    expect(meta(id).signed).toBe(false);
  });

  it('keeps the count of blanks left in the details alone, once per change, and later saves keep it', async () => {
    const id = await lib.createDoc('Reseller.pdf', bytes, 3);
    const heard: string[] = [];
    lib.watchLibrary((c) => heard.push(c.id));
    const opened = meta(id).updatedAt;
    let before = fake.transactions.length;
    await lib.setLeft(id, 34);
    // One write to the details; no save of the content, and nothing for iCloud sync to send.
    expect(fake.transactions.slice(before)).toMatchObject([{ names: ['docs'], mode: 'readwrite', writes: 1 }]);
    expect(meta(id)).toMatchObject({ left: 34, updatedAt: opened });
    expect(heard).toEqual([]);
    before = fake.transactions.length;
    await lib.setLeft(id, 34);
    expect(fake.transactions.length).toBe(before);
    await lib.saveContent(id, content('Acme'), bytes);
    expect(meta(id)).toMatchObject({ left: 34, filled: 1 });
    await lib.setLeft(id, 0);
    expect((await lib.listDocs())[0]).toMatchObject({ id, left: 0 });
  });

  it('tells other tabs of a new count without their open editor taking the document in again', async () => {
    const id = await lib.createDoc('Reseller.pdf', bytes, 1);
    await lib.loadDoc(id);
    vi.resetModules();
    const other = await import('../src/state/library');
    await other.loadDoc(id);
    // What an open editor listens for (src/ui/useOtherWindow.ts): the bare id means the content changed.
    const messages: unknown[] = [];
    const ear = new BroadcastChannel('suitup-library');
    ear.onmessage = (e) => messages.push(e.data);
    try {
      await lib.setLeft(id, 12);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(messages).not.toContain(id);
      // The other tab forgot the details it kept, so its next quick save keeps the new count.
      await other.saveContent(id, content('x'), bytes);
      expect(meta(id)).toMatchObject({ left: 12, filled: 1 });
    } finally {
      ear.close();
    }
  });
});

describe('scan cache', () => {
  let fake: FakeIndexedDB;
  let cache: typeof import('../src/state/scanCache');
  const page = (text: string) => ({ items: [{ str: text }], rules: { h: [], v: [] }, skew: 0 }) as unknown as import('../src/pdf/scan').ScanPage;

  beforeEach(async () => {
    fake = new FakeIndexedDB();
    vi.stubGlobal('indexedDB', fake);
    vi.resetModules();
    cache = await import('../src/state/scanCache');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps what scanned pages read as after the connection is lost, as iOS drops it for an app left in the background', async () => {
    await cache.storePage('file', 0, 'p0', page('Lease'));
    fake.loseConnection();
    // Straight away, before the page hears 'close', and again after.
    await cache.storePage('file', 1, 'p1', page('Unit 4B'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...(await cache.loadFile('file')).keys()]).toEqual([0, 1]);
    expect(await cache.loadPage('p1')).toEqual(page('Unit 4B'));
  });

  it('opens the cache again after an open that failed', async () => {
    fake.refuseOpens = 1;
    await cache.storePage('file', 0, 'p0', page('Lease'));
    await cache.storePage('file', 0, 'p0', page('Lease'));
    expect(await cache.loadPage('p0')).toEqual(page('Lease'));
  });
});
