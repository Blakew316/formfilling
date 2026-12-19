/**
 * Saved documents: the original PDF plus everything placed on it, kept in this
 * browser's IndexedDB so work survives reloads and can be reopened, edited,
 * downloaded or printed later.
 *
 * Metadata and file bytes live in separate stores so listing documents never
 * loads the PDFs themselves. Nothing here leaves the device.
 */
import { sha256Hex } from '../engine/hash';
import type { Content } from './editor';

export interface SavedDocMeta {
  id: string;
  name: string;
  pages: number;
  createdAt: number;
  updatedAt: number;
  /** Number of things placed on the document; 0 means opened but not filled. */
  filled: number;
  signed: boolean;
  /** Small JPEG data URL of the first page, for the document gallery. */
  thumb?: string;
  /** SHA-256 (hex) of the original PDF; used to recognise the same document when restoring a backup. */
  sha?: string;
  /** The PDF needs a password to open. The password itself is never stored. */
  locked?: boolean;
}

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
  for (const fn of watchers) fn({ id, deleted, file });
}

const DB = 'suitup';
const META = 'docs';
const DATA = 'docData';

let dbPromise: Promise<IDBDatabase> | null = null;
/** The open database once ready, so a save can start its transaction without waiting a turn. */
let opened: IDBDatabase | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(META, { keyPath: 'id' });
      req.result.createObjectStore(DATA);
    };
    req.onsuccess = () => resolve((opened = req.result));
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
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
    const tx = (await db()).transaction(META);
    const all = await request(tx.objectStore(META).getAll() as IDBRequest<SavedDocMeta[]>);
    for (const meta of all) known.set(meta.id, meta);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function loadDoc(id: string): Promise<SavedDoc | null> {
  const tx = (await db()).transaction([META, DATA]);
  const [meta, data] = await Promise.all([
    request(tx.objectStore(META).get(id) as IDBRequest<SavedDocMeta | undefined>),
    request(tx.objectStore(DATA).get(id) as IDBRequest<{ bytes: Uint8Array; content: Content } | undefined>),
  ]);
  if (meta) known.set(id, meta);
  return meta && data ? { ...meta, ...data } : null;
}

/** How full a document is, for the gallery's status line. */
export function summarize(content: Content): Pick<SavedDocMeta, 'filled' | 'signed'> {
  return {
    filled: content.items.length + Object.values(content.formValues).filter(Boolean).length,
    signed: content.items.some((it) => it.type === 'image'),
  };
}

/** SHA-256 of the bytes as hex, or undefined where the browser offers no hashing (insecure http). */
export async function fingerprint(bytes: Uint8Array): Promise<string | undefined> {
  return sha256Hex(bytes).catch(() => undefined);
}

/**
 * Stores a newly opened PDF. The bytes are written once; later saves only touch the content.
 * `content` starts a copy with fill-ins already in place ("Fill again").
 */
export async function createDoc(
  name: string,
  bytes: Uint8Array,
  pages: number,
  thumb?: string,
  opts: { locked?: boolean; content?: Content } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  const content = opts.content ?? { items: [], formValues: {} };
  const sha = await fingerprint(bytes);
  const meta: SavedDocMeta = { id, name, pages, createdAt: now, updatedAt: now, ...summarize(content), thumb, sha, locked: opts.locked || undefined };
  const tx = (await db()).transaction([META, DATA], 'readwrite');
  tx.objectStore(META).put(meta);
  tx.objectStore(DATA).put({ bytes, content }, id);
  await done(tx);
  known.set(id, meta);
  changed(id, false, true);
  return id;
}

/** Every saved document with its file and content, for a backup. */
export async function allDocs(): Promise<SavedDoc[]> {
  const out: SavedDoc[] = [];
  for (const meta of await listDocs()) {
    const doc = await loadDoc(meta.id);
    if (doc) out.push(doc);
  }
  return out;
}

/**
 * Writes a whole document (metadata, file and content) under its own id, adding or replacing it.
 * Used by restore, and `quiet` by iCloud sync for documents changed on another device.
 */
export async function putDoc(doc: SavedDoc, opts: { quiet?: boolean } = {}): Promise<void> {
  const { bytes, content, ...meta } = doc;
  const tx = (await db()).transaction([META, DATA], 'readwrite');
  tx.objectStore(META).put(meta satisfies SavedDocMeta);
  tx.objectStore(DATA).put({ bytes, content }, doc.id);
  await done(tx);
  known.set(doc.id, meta);
  if (!opts.quiet) changed(doc.id, false, true);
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
  const database = opened ?? (await db());
  const meta = known.get(id);
  const tx = database.transaction([META, DATA], 'readwrite');
  const metas = tx.objectStore(META);
  const datas = tx.objectStore(DATA);
  const write = (m: SavedDocMeta, file: Uint8Array) => {
    const next = { ...m, updatedAt: Date.now(), ...summarize(content) };
    metas.put(next);
    datas.put({ bytes: file, content }, id);
    known.set(id, next);
  };
  if (meta && bytes) {
    write(meta, bytes);
    tx.commit?.();
  } else {
    const m = metas.get(id) as IDBRequest<SavedDocMeta | undefined>;
    const d = datas.get(id) as IDBRequest<{ bytes: Uint8Array } | undefined>;
    d.onsuccess = () => {
      if (m.result && d.result) write(m.result, d.result.bytes);
    };
  }
  await done(tx);
  changed(id);
}

/** Replaces a document's file after its pages were edited, together with the content moved to match. */
export async function replaceFile(id: string, bytes: Uint8Array, content: Content, pages: number, thumb?: string): Promise<void> {
  const database = await db();
  const meta = await request(database.transaction(META).objectStore(META).get(id) as IDBRequest<SavedDocMeta | undefined>);
  if (!meta) return;
  const next = { ...meta, pages, thumb: thumb ?? meta.thumb, updatedAt: Date.now(), ...summarize(content) } satisfies SavedDocMeta;
  const tx = database.transaction([META, DATA], 'readwrite');
  tx.objectStore(META).put(next);
  tx.objectStore(DATA).put({ bytes, content }, id);
  await done(tx);
  // Later quick saves reuse these details, so they must carry the new page count and preview.
  known.set(id, next);
  changed(id, false, true);
}

/** Adds a preview to a document saved before previews existed. Does not touch its modified time. */
export async function setThumb(id: string, thumb: string): Promise<void> {
  const database = await db();
  const meta = await request(database.transaction(META).objectStore(META).get(id) as IDBRequest<SavedDocMeta | undefined>);
  if (!meta) return;
  const next = { ...meta, thumb };
  const tx = database.transaction(META, 'readwrite');
  tx.objectStore(META).put(next);
  await done(tx);
  known.set(id, next);
}

/** Renames a document. Counts as a change, so the new name wins when a backup is restored elsewhere. */
export async function renameDoc(id: string, name: string): Promise<void> {
  const database = await db();
  const meta = await request(database.transaction(META).objectStore(META).get(id) as IDBRequest<SavedDocMeta | undefined>);
  if (!meta) return;
  const next = { ...meta, name, updatedAt: Date.now() };
  const tx = database.transaction(META, 'readwrite');
  tx.objectStore(META).put(next);
  await done(tx);
  known.set(id, next);
  changed(id);
}

/** Deletes a document. `quiet` is iCloud sync applying a deletion made on another device. */
export async function deleteDoc(id: string, opts: { quiet?: boolean } = {}): Promise<void> {
  const tx = (await db()).transaction([META, DATA], 'readwrite');
  tx.objectStore(META).delete(id);
  tx.objectStore(DATA).delete(id);
  known.delete(id);
  await done(tx);
  if (!opts.quiet) changed(id, true);
}
