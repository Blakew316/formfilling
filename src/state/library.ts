/**
 * Saved documents: the original PDF plus everything placed on it, kept in this
 * browser's IndexedDB so work survives reloads and can be reopened, edited,
 * downloaded or printed later.
 *
 * Metadata and file bytes live in separate stores so listing documents never
 * loads the PDFs themselves. Documents made from one template by Batch keep a key to
 * a single shared copy of its PDF instead of a copy each (shareFile). Nothing here
 * leaves the device.
 */
import { sha256Hex } from '../engine/hash';
import { emptyAfter, readSeal } from '../pdf/seal';
import type { Content } from './editor';
import { baseOf, mergeDocs } from './sync';

export interface SavedDocMeta {
  id: string;
  name: string;
  pages: number;
  createdAt: number;
  updatedAt: number;
  /** Number of things placed on the document; 0 means opened but not filled. */
  filled: number;
  /** A signature is placed (initials alone do not count). */
  signed: boolean;
  /** The person's blanks still empty when the editor last counted them; absent until it has. */
  left?: number;
  /**
   * The PDF's own text and choice fields still empty, when last counted (by the editor, or from the file when it
   * was stored signed); absent until then. A PDF that arrived signed with some is not called signed (isSigned).
   */
  widgetsLeft?: number;
  /** How many text and choice fields the PDF has of its own, counted with widgetsLeft by the editor; absent until then. */
  widgets?: number;
  /** Small JPEG data URL of the first page, for the document gallery. */
  thumb?: string;
  /** SHA-256 (hex) of the original PDF; used to recognise the same document when restoring a backup. */
  sha?: string;
  /** The PDF needs a password to open. The password itself is never stored. */
  locked?: boolean;
  /**
   * The PDF itself carries a digital signature (a finished DocuSign or Adobe copy), recorded when it was stored;
   * absent on documents saved before this was recorded until checkSeals has looked.
   */
  sealed?: boolean;
  /**
   * SEAL_CHECK once `sealed` was decided from the file's signatures (src/pdf/seal.ts). Absent where an earlier
   * scan decided it, which took Adobe usage rights (every IRS form) for a signature; checkSeals looks again.
   */
  sealCheck?: number;
}

/** The current way of deciding `sealed` (SavedDocMeta.sealCheck). */
export const SEAL_CHECK = 2;

export interface SavedDoc extends SavedDocMeta {
  bytes: Uint8Array;
  content: Content;
}

/** A write to the library made in this tab. `file` means the PDF bytes changed too. */
export interface LibraryChange {
  id: string;
  deleted: boolean;
  file: boolean;
}

const watchers = new Set<(change: LibraryChange) => void>();

/** Calls `fn` after every write made in this tab, except quiet ones (iCloud sync's own). Returns the unsubscribe. */
export function watchLibrary(fn: (change: LibraryChange) => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

function changed(id: string, deleted = false, file = false): void {
  tell(id);
  for (const fn of watchers) fn({ id, deleted, file });
}

/**
 * The site's other tabs hear which document changed and forget the details they keep for it, so their next
 * quick save reads the stored record instead of writing old details (a name, a preview) over the change,
 * or bringing back a document deleted here.
 */
const tabs: BroadcastChannel | null = (() => {
  try {
    const channel = new BroadcastChannel('suitup-library');
    channel.onmessage = (e: MessageEvent<unknown>) => {
      // Details alone (tellDetails): the content this tab knows is still what is stored.
      const details = (e.data as { details?: unknown } | null)?.details;
      if (typeof details === 'string') return void known.delete(details);
      if (typeof e.data !== 'string') return;
      known.delete(e.data);
      sharedOf.delete(e.data);
      const followed = lineage.get(e.data);
      if (followed) followed.stored = undefined;
    };
    // Never keeps a test runner alive (Node only).
    (channel as { unref?: () => void }).unref?.();
    return channel;
  } catch {
    return null;
  }
})();

function tell(id: string): void {
  try {
    tabs?.postMessage(id);
  } catch {
    // No other tab hears it; each still writes whole records.
  }
}

/**
 * Tells the other tabs that only a document's details changed, not what is placed on it. They forget the details
 * they keep, as for tell(), but an editor open on the document has nothing to take in (src/ui/useOtherWindow.ts
 * listens for the plain id), so it neither saves early nor reads the file again.
 */
function tellDetails(id: string): void {
  try {
    tabs?.postMessage({ details: id });
  } catch {
    // No other tab hears it; each still writes whole records.
  }
}

const DB = 'suitup';
const META = 'docs';
const DATA = 'docData';
/** Prefix of the DATA key that holds a PDF shared by several documents, followed by its SHA-256. */
const SHARED = 'file:';

/** What DATA holds for a document: its own PDF, or the key of a shared one. */
interface DataRecord {
  bytes?: Uint8Array;
  file?: string;
  content: Content;
}

/** Documents this tab knows keep a shared PDF, with its key, so a quick save writes the key back instead of a copy. */
const sharedOf = new Map<string, string>();

let dbPromise: Promise<IDBDatabase> | null = null;
/** The open database once ready, so a save can start its transaction without waiting a turn. */
let opened: IDBDatabase | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(META, { keyPath: 'id' });
      req.result.createObjectStore(DATA);
    };
    req.onsuccess = () => {
      const database = req.result;
      // Closed from outside: iOS drops the connection of an app left in the background, clearing site data closes it.
      database.onclose = () => lost(database);
      resolve((opened = database));
    };
    req.onerror = () => reject(req.error);
  }).catch((cause: unknown) => {
    // Opened again on the next call: a failed open is often brief, and a rejected promise kept here would fail every save.
    dbPromise = null;
    throw cause;
  });
  return dbPromise;
}

/** Forgets a connection that can no longer be used, so the next call opens a new one. */
function lost(database: IDBDatabase): void {
  if (opened !== database) return;
  opened = null;
  dbPromise = null;
}

/** A transaction on `database`, or null when its connection was lost (and is now forgotten). */
function start(database: IDBDatabase, names: string | string[], mode: IDBTransactionMode): IDBTransaction | null {
  try {
    return database.transaction(names, mode);
  } catch (cause) {
    if ((cause as DOMException | null)?.name !== 'InvalidStateError') throw cause;
    lost(database);
    return null;
  }
}

/** A transaction on the library, opening it again first when the connection was lost. */
async function begin(names: string | string[], mode: IDBTransactionMode = 'readonly'): Promise<IDBTransaction> {
  return start(opened ?? (await db()), names, mode) ?? (await db()).transaction(names, mode);
}

/**
 * For the documents this tab opened or saved last: `base`, the content its editor went on from (as loaded, or as
 * it last wrote it), and `stored`, what this tab knows the record holds now. When another tab saved the document
 * meanwhile, a save merges the two tabs' changes against `base` instead of writing one over the other. Only a
 * few are kept: the document being edited is used at every save.
 */
interface Lineage {
  base: Content;
  /** Unknown (undefined) once another tab says it saved the document. */
  stored?: Content;
}
const lineage = new Map<string, Lineage>();
const LINEAGE = 8;

function follow(id: string, base: Content, stored: Content | undefined): void {
  lineage.delete(id);
  lineage.set(id, { base, stored });
  if (lineage.size > LINEAGE) lineage.delete(lineage.keys().next().value!);
}

const contentKey = (c: Content) => JSON.stringify(c);

/**
 * What to write when this tab's editor saves `mine`, given what the record holds now (`now`, as read or as this
 * tab knows it). Unchanged since the editor's base: `mine` as it is. Changed by another tab: both tabs' changes,
 * this save winning where both changed the same thing (see mergeDocs, which merges iCloud copies the same way).
 */
function toWrite(id: string, mine: Content, now: Content | undefined, meta: SavedDocMeta): Content {
  const base = lineage.get(id)?.base;
  if (!base || !now || now === base || contentKey(now) === contentKey(base)) return mine;
  const doc = (content: Content, updatedAt: number) => ({ ...meta, updatedAt, pdf: '', content });
  return mergeDocs(baseOf(doc(base, 0)), doc(mine, 2), doc(now, 1)).content;
}

/**
 * Metadata as this tab last read or wrote it. Lets saveContent write in a single step with nothing to
 * read first: a page being closed runs no more callbacks, so a write queued behind a read never happens.
 */
const known = new Map<string, SavedDocMeta>();

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Asks the browser not to clear saved documents when disk space runs low. Best effort. */
export function requestPersistence(): void {
  navigator.storage?.persist?.().catch(() => undefined);
}

/** Newest first. Returns an empty list if storage is unavailable. */
export async function listDocs(): Promise<SavedDocMeta[]> {
  try {
    const tx = await begin(META);
    const all = await request(tx.objectStore(META).getAll() as IDBRequest<SavedDocMeta[]>);
    for (const meta of all) known.set(meta.id, meta);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function loadDoc(id: string): Promise<SavedDoc | null> {
  const tx = await begin([META, DATA]);
  const datas = tx.objectStore(DATA);
  const [meta, data] = await Promise.all([
    request(tx.objectStore(META).get(id) as IDBRequest<SavedDocMeta | undefined>),
    // A shared PDF is read in the same transaction, chained on the callback so the transaction stays open.
    new Promise<DataRecord | undefined>((resolve, reject) => {
      const req = datas.get(id) as IDBRequest<DataRecord | undefined>;
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const record = req.result;
        if (!record?.file || record.bytes) return resolve(record);
        const shared = datas.get(record.file) as IDBRequest<{ bytes: Uint8Array } | undefined>;
        shared.onerror = () => reject(shared.error);
        shared.onsuccess = () => resolve(shared.result && { ...record, bytes: shared.result.bytes });
      };
    }),
  ]);
  if (meta) known.set(id, meta);
  if (data?.file) sharedOf.set(id, data.file);
  else sharedOf.delete(id);
  if (data) follow(id, data.content, data.content);
  return meta && data?.bytes ? { ...meta, bytes: data.bytes, content: data.content } : null;
}

/** How full a document is, for the gallery's status line. */
export function summarize(content: Content): Pick<SavedDocMeta, 'filled' | 'signed'> {
  return {
    filled: content.items.length + Object.values(content.formValues).filter(Boolean).length,
    signed: content.items.some((it) => it.type === 'image' && it.role === 'signature'),
  };
}

/** SHA-256 of the bytes as hex, or undefined where the browser offers no hashing (insecure http). */
export async function fingerprint(bytes: Uint8Array): Promise<string | undefined> {
  return sha256Hex(bytes).catch(() => undefined);
}

/** Nothing done to the document yet: nothing placed, no form value, no blank marked to stay empty. */
function untouched(content: Content): boolean {
  return !content.items.length && !Object.values(content.formValues).some(Boolean) && !content.skipped?.length;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The saved copy of exactly these bytes (`pages` long) that nothing was done to yet, the most recently changed one,
 * or null. Opening the same PDF again opens that copy rather than making a second, identical one; a copy already
 * filled in is left for its own partner, and the file then opens as a new copy.
 */
export async function untouchedCopy(bytes: Uint8Array, pages: number): Promise<SavedDoc | null> {
  const sha = await fingerprint(bytes);
  for (const meta of await listDocs()) {
    if (meta.filled || meta.pages !== pages) continue;
    const bySha = !!sha && !!meta.sha;
    if (bySha && meta.sha !== sha) continue;
    const doc = await loadDoc(meta.id).catch(() => null);
    if (doc && untouched(doc.content) && (bySha || sameBytes(doc.bytes, bytes))) return doc;
  }
  return null;
}

/**
 * Stores a PDF once for many documents (Batch). Pass the result to createDoc as `shared`; null where the
 * browser cannot fingerprint it (insecure http), and documents then keep their own copies.
 */
export async function shareFile(bytes: Uint8Array): Promise<{ key: string; sha: string } | null> {
  const sha = await fingerprint(bytes);
  if (!sha) return null;
  const key = SHARED + sha;
  const tx = await begin(DATA, 'readwrite');
  tx.objectStore(DATA).put({ bytes }, key);
  await done(tx);
  return { key, sha };
}

/**
 * Stores a newly opened PDF. The bytes are written once; later saves only touch the content.
 * `content` starts a copy with fill-ins already in place ("Fill again"). `shared` (from shareFile, for the
 * same bytes) stores a key to that copy instead of the bytes.
 */
export async function createDoc(
  name: string,
  bytes: Uint8Array,
  pages: number,
  thumb?: string,
  opts: {
    locked?: boolean;
    content?: Content;
    shared?: { key: string; sha: string } | null;
    /** Whether the file is signed, when the caller has read it already (OpenedPdf.hasDigitalSignature). */
    sealed?: boolean;
    /** The file's own fields, and those still empty given `content`, when the caller has counted them (widgetCounts). */
    fields?: Pick<SavedDocMeta, 'widgets' | 'widgetsLeft'>;
  } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  const content = opts.content ?? { items: [], formValues: {} };
  const shared = opts.shared ?? undefined;
  const sha = shared?.sha ?? (await fingerprint(bytes));
  const seal = opts.sealed === undefined ? await sealOf(bytes, content) : { sealed: opts.sealed, sealCheck: SEAL_CHECK };
  const meta: SavedDocMeta = { id, name, pages, createdAt: now, updatedAt: now, ...summarize(content), thumb, sha, locked: opts.locked || undefined, ...seal, ...opts.fields };
  const tx = await begin([META, DATA], 'readwrite');
  tx.objectStore(META).put(meta);
  const datas = tx.objectStore(DATA);
  datas.put((shared ? { file: shared.key, content } : { bytes, content }) satisfies DataRecord, id);
  if (shared) {
    // Written again if a sweep took it after shareFile, so the key never points at nothing.
    const there = datas.count(shared.key);
    there.onsuccess = () => void (there.result || datas.put({ bytes }, shared.key));
  }
  await done(tx);
  known.set(id, meta);
  if (shared) sharedOf.set(id, shared.key);
  changed(id, false, true);
  return id;
}

/**
 * Deletes the shared PDF with fingerprint `sha` once no document refers to it. Only documents whose
 * original has that fingerprint can, so only their records are read, stopping at the first that does.
 */
async function sweep(sha: string | undefined): Promise<void> {
  if (!sha) return;
  const key = SHARED + sha;
  const tx = await begin([META, DATA], 'readwrite');
  const datas = tx.objectStore(DATA);
  const there = datas.count(key);
  there.onsuccess = () => {
    if (!there.result) return;
    const all = tx.objectStore(META).getAll() as IDBRequest<SavedDocMeta[]>;
    all.onsuccess = () => {
      const ids = all.result.filter((m) => m.sha === sha).map((m) => m.id);
      const check = (i: number) => {
        if (i >= ids.length) return void datas.delete(key);
        const record = datas.get(ids[i]) as IDBRequest<DataRecord | undefined>;
        record.onsuccess = () => (record.result?.file === key ? undefined : check(i + 1));
      };
      check(0);
    };
  };
  await done(tx);
}

/**
 * Every saved document with its file and content, for a backup. Documents on one shared PDF (Batch) are
 * given the very same bytes, so the backup stores that PDF once and memory holds one copy.
 */
export async function allDocs(): Promise<SavedDoc[]> {
  const out: SavedDoc[] = [];
  const files = new Map<string, Uint8Array>();
  for (const meta of await listDocs()) {
    const doc = await loadDoc(meta.id);
    if (!doc) continue;
    const key = sharedOf.get(meta.id);
    const same = key && files.get(key);
    if (same) doc.bytes = same;
    else if (key) files.set(key, doc.bytes);
    out.push(doc);
  }
  return out;
}

/**
 * Writes a whole document (metadata, file and content) under its own id, adding or replacing it.
 * Used by restore, and `quiet` by iCloud sync for documents changed on another device. `shared` (from
 * shareFile, for the same bytes) stores a key to that copy instead of the bytes, as createDoc does.
 */
export async function putDoc(doc: SavedDoc, opts: { quiet?: boolean; shared?: { key: string; sha: string } | null } = {}): Promise<void> {
  const { bytes, content, ...meta } = doc;
  const shared = opts.shared ?? undefined;
  if (shared) meta.sha ??= shared.sha;
  const before = known.get(doc.id)?.sha;
  const tx = await begin([META, DATA], 'readwrite');
  tx.objectStore(META).put(meta satisfies SavedDocMeta);
  const datas = tx.objectStore(DATA);
  datas.put((shared ? { file: shared.key, content } : { bytes, content }) satisfies DataRecord, doc.id);
  if (shared) {
    // Written again if a sweep took it after shareFile, so the key never points at nothing.
    const there = datas.count(shared.key);
    there.onsuccess = () => void (there.result || datas.put({ bytes }, shared.key));
  }
  await done(tx);
  known.set(doc.id, meta);
  const followed = lineage.get(doc.id);
  if (followed) followed.stored = content;
  // Otherwise its own copy now: a shared PDF it used may have no other user left.
  if (shared) sharedOf.set(doc.id, shared.key);
  else sharedOf.delete(doc.id);
  await sweep(before ?? meta.sha).catch(() => undefined);
  if (!opts.quiet) changed(doc.id, false, true);
  else tell(doc.id);
}

/**
 * Writes the documents a backup restores. Documents on one PDF (a batch, which the backup holds once and
 * parseBackup gives as the very same bytes) share one stored copy again instead of keeping a copy each.
 */
export async function restoreDocs(docs: SavedDoc[]): Promise<void> {
  const uses = new Map<Uint8Array, number>();
  for (const d of docs) uses.set(d.bytes, (uses.get(d.bytes) ?? 0) + 1);
  const files = new Map<Uint8Array, { key: string; sha: string } | null>();
  for (const d of docs) {
    if (uses.get(d.bytes)! > 1 && !files.has(d.bytes)) files.set(d.bytes, await shareFile(d.bytes).catch(() => null));
    await putDoc(d, { shared: files.get(d.bytes) });
  }
}

/** Bytes this site keeps in the browser (documents, previews, settings), when the browser reports it. */
export async function storageUsed(): Promise<number | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    return typeof estimate?.usage === 'number' ? estimate.usage : null;
  } catch {
    return null;
  }
}

/**
 * Saves what is placed on a document. With `bytes` (the document's own file, which the editor holds) and
 * metadata this tab already knows, the write is issued at once as one transaction and committed without
 * waiting, so it still lands when called while the page is being hidden or closed. Otherwise it reads the
 * record and writes it back inside a single transaction.
 */
export async function saveContent(id: string, content: Content, bytes?: Uint8Array): Promise<void> {
  const meta = known.get(id);
  // Started without waiting a turn when the library is already open, so a page being closed still issues it.
  const tx = (opened && start(opened, [META, DATA], 'readwrite')) || (await begin([META, DATA], 'readwrite'));
  const metas = tx.objectStore(META);
  const datas = tx.objectStore(DATA);
  const write = (m: SavedDocMeta, record: Omit<DataRecord, 'content'>, now: Content | undefined) => {
    const merged = toWrite(id, content, now, m);
    const next = { ...m, updatedAt: Date.now(), ...summarize(merged) };
    metas.put(next);
    // A document on a shared PDF keeps pointing at it.
    datas.put((record.file ? { file: record.file, content: merged } : { bytes: record.bytes, content: merged }) satisfies DataRecord, id);
    known.set(id, next);
    follow(id, content, merged);
  };
  if (meta && bytes) {
    write(meta, { bytes, file: sharedOf.get(id) }, lineage.get(id)?.stored);
    tx.commit?.();
  } else {
    const m = metas.get(id) as IDBRequest<SavedDocMeta | undefined>;
    const d = datas.get(id) as IDBRequest<DataRecord | undefined>;
    d.onsuccess = () => {
      if (!m.result || !d.result) return;
      write(m.result, d.result, d.result.content);
      if (d.result.file) sharedOf.set(id, d.result.file);
      else sharedOf.delete(id);
    };
  }
  await done(tx);
  changed(id);
}

/**
 * Changes some of a document's details. The stored record is read and written back in one transaction, so
 * a save made meanwhile is never undone; and the change goes into what this tab knows straight away, so a
 * quick save (saveContent) issued before this lands carries it instead of writing the old details over it.
 * `data` replaces the file and content in the same transaction. Resolves with the record as it was stored,
 * or undefined when there is no such document.
 */
async function patchMeta(id: string, patch: (meta: SavedDocMeta) => Partial<SavedDocMeta>, data?: DataRecord): Promise<SavedDocMeta | undefined> {
  const mine = known.get(id);
  if (mine) known.set(id, { ...mine, ...patch(mine) });
  const tx = await begin(data ? [META, DATA] : META, 'readwrite');
  const metas = tx.objectStore(META);
  const req = metas.get(id) as IDBRequest<SavedDocMeta | undefined>;
  let before: SavedDocMeta | undefined;
  req.onsuccess = () => {
    before = req.result;
    if (!before) return;
    const next = { ...before, ...patch(before) };
    metas.put(next);
    if (data) tx.objectStore(DATA).put(data, id);
    known.set(id, next);
  };
  await done(tx);
  return before;
}

/**
 * Replaces a document's file after its pages were edited, together with the content moved to match. `sealed` is
 * whether the new file is signed, as the editor read it on opening; without it the file is read here once stored.
 */
export async function replaceFile(id: string, bytes: Uint8Array, content: Content, pages: number, thumb?: string, sealed?: boolean): Promise<void> {
  const now = Date.now();
  // Its own copy from now on: a quick save must not point it back at a shared PDF.
  sharedOf.delete(id);
  const decided = sealed === undefined ? {} : { sealed, sealCheck: SEAL_CHECK };
  // Issued before anything is awaited, so a quick save made meanwhile lands after it rather than under it.
  const meta = await patchMeta(id, (m) => ({ pages, thumb: thumb ?? m.thumb, updatedAt: now, ...summarize(content), ...decided }), { bytes, content });
  if (!meta) return;
  // The editor's own content on the new pages: what it goes on from, and what is stored.
  follow(id, content, content);
  if (sealed === undefined) {
    const seal = await sealOf(bytes, content);
    await patchMeta(id, () => seal);
  }
  await sweep(meta.sha).catch(() => undefined);
  changed(id, false, true);
}

/** Adds a preview to a document saved before previews existed. Does not touch its modified time. */
export async function setThumb(id: string, thumb: string): Promise<void> {
  // Details alone: an editor open on the document in another tab neither saves early nor reads it again.
  if (await patchMeta(id, () => ({ thumb }))) tellDetails(id);
}

/**
 * Records how many of the person's blanks are still empty, and how many fields the PDF has of its own and how many
 * of those are empty (widgetCounts), for the library tile. Written to the details alone and only when a count
 * changed, so it never adds a save of the content or touches the modified time.
 */
export async function setLeft(id: string, left: number, fields?: Pick<SavedDocMeta, 'widgets' | 'widgetsLeft'>): Promise<void> {
  const mine = known.get(id);
  if (mine?.left === left && (!fields || (mine.widgets === fields.widgets && mine.widgetsLeft === fields.widgetsLeft))) return;
  if (await patchMeta(id, () => ({ left, ...fields }))) tellDetails(id);
}

/** What the library records about a file's signature, and for a signed file its fields still empty given `content`. */
async function sealOf(bytes: Uint8Array, content: Content): Promise<Pick<SavedDocMeta, 'sealed' | 'sealCheck' | 'widgetsLeft'>> {
  const seal = await readSeal(bytes);
  const widgetsLeft = emptyAfter(seal, content.formValues);
  return { sealed: seal.sealed, sealCheck: SEAL_CHECK, ...(widgetsLeft !== undefined && { widgetsLeft }) };
}

/**
 * Whether checkSeals should look at a document: saved before seals were recorded, or called sealed by the earlier
 * scan (which also took Adobe usage rights for a signature). An earlier "not sealed" stands: that scan missed nothing.
 */
export function needsSealCheck(meta: Pick<SavedDocMeta, 'sealed' | 'sealCheck'>): boolean {
  return meta.sealed === undefined || (meta.sealed && meta.sealCheck !== SEAL_CHECK);
}

/**
 * Looks once at documents whose seal needsSealCheck and records whether each PDF is digitally signed, as details
 * alone. Resolves with what it recorded, by id; documents already decided are skipped.
 */
export async function checkSeals(ids: string[]): Promise<Record<string, Pick<SavedDocMeta, 'sealed' | 'sealCheck' | 'widgetsLeft'>>> {
  const found: Record<string, Pick<SavedDocMeta, 'sealed' | 'sealCheck' | 'widgetsLeft'>> = {};
  for (const id of ids) {
    const mine = known.get(id);
    if (mine && !needsSealCheck(mine)) continue;
    const doc = await loadDoc(id).catch(() => null);
    if (!doc || !needsSealCheck(doc)) continue;
    const seal = await sealOf(doc.bytes, doc.content);
    // A count the editor made since is newer than one read from the file.
    if (doc.widgetsLeft !== undefined) delete seal.widgetsLeft;
    if (await patchMeta(id, () => seal)) {
      found[id] = seal;
      tellDetails(id);
    }
  }
  return found;
}

/**
 * What the library tile calls signed; counts not known yet count as none. Never while blanks of the person's are
 * left. A signature placed here: once those are done, unless the PDF has fields of its own and not one holds
 * anything (blankForm), so a signature alone on a blank W-9 is not a signed W-9. Empty fields beside filled ones do
 * not stop it: a form asks most of its fields of only some people (an individual leaves most of a W-9 empty), and
 * nothing in the file says which. A PDF that arrived signed, with nothing signed here: only with none of its own
 * fields empty, so a certified blank form is not called signed.
 */
export function isSigned(meta: Pick<SavedDocMeta, 'signed' | 'left' | 'sealed' | 'widgets' | 'widgetsLeft'>): boolean {
  if (meta.left) return false;
  if (meta.signed) return !blankForm(meta);
  return !!meta.sealed && !meta.widgetsLeft;
}

/** The PDF has fields of its own and none of them holds anything yet, as last counted: a blank form. */
function blankForm(meta: Pick<SavedDocMeta, 'widgets' | 'widgetsLeft'>): boolean {
  return !!meta.widgets && meta.widgetsLeft === meta.widgets;
}

/** Renames a document. Counts as a change, so the new name wins when a backup is restored elsewhere. */
export async function renameDoc(id: string, name: string): Promise<void> {
  const now = Date.now();
  if (await patchMeta(id, () => ({ name, updatedAt: now }))) changed(id);
}

/** Deletes a document. `quiet` is iCloud sync applying a deletion made on another device. */
export async function deleteDoc(id: string, opts: { quiet?: boolean } = {}): Promise<void> {
  const sha = known.get(id)?.sha;
  const tx = await begin([META, DATA], 'readwrite');
  tx.objectStore(META).delete(id);
  tx.objectStore(DATA).delete(id);
  known.delete(id);
  sharedOf.delete(id);
  lineage.delete(id);
  await done(tx);
  // The last document on a shared PDF takes it along.
  await sweep(sha).catch(() => undefined);
  if (!opts.quiet) changed(id, true);
  else tell(id);
}
