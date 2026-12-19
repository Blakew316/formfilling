/**
 * What scanned pages read as, so reopening a scan skips text recognition. Kept in its own
 * IndexedDB database beside the library (library.ts). Nothing here leaves the device.
 *
 * Two levels: each read page is stored under a fingerprint of the page as drawn, so the same page
 * in another file (a saved copy, or the file after a page was turned, moved or deleted) is not
 * read twice; and each file, under the SHA-256 of its bytes, lists its pages' fingerprints, so
 * reopening a file needs no drawing at all. Pages are stored as soon as they are read, so an
 * interrupted read resumes. Results from an older reader are ignored, and only the files read most
 * recently are kept.
 */
import { sha256Hex } from '../engine/hash';
import type { ScanPage } from '../pdf/scan';

const DB = 'suitup-scan';
const FILES = 'files';
const PAGES = 'pages';
/** Raise when the scan reader changes what it produces, so earlier results are read again. */
const VERSION = 1;
/** Files kept; those read longest ago beyond this are dropped, with pages no kept file lists. */
const KEEP = 30;

interface FileEntry {
  version: number;
  /** When a page was last added, for dropping the oldest. */
  used: number;
  /** Page index → page fingerprint. */
  pages: Record<number, string>;
}

interface PageEntry {
  version: number;
  page: ScanPage;
}

/** Fingerprint of a file or a drawn page; empty when unavailable (no secure connection), which turns caching off. */
export function scanKey(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes).catch(() => '');
}

let dbPromise: Promise<IDBDatabase> | null = null;
let opened: IDBDatabase | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(FILES);
      req.result.createObjectStore(PAGES);
    };
    req.onsuccess = () => {
      const database = req.result;
      // Closed from outside, as iOS does for an app left in the background: open again next time.
      database.onclose = () => lost(database);
      resolve((opened = database));
    };
    req.onerror = () => reject(req.error);
  }).catch((cause: unknown) => {
    // A failed open is often brief; keeping the rejection would turn the cache off until reload.
    dbPromise = null;
    throw cause;
  });
  return dbPromise;
}

function lost(database: IDBDatabase): void {
  if (opened !== database) return;
  opened = null;
  dbPromise = null;
}

/** A transaction on the cache, opening it again first when the connection was lost. */
async function begin(names: string | string[], mode: IDBTransactionMode = 'readonly'): Promise<IDBTransaction> {
  const database = opened ?? (await db());
  try {
    return database.transaction(names, mode);
  } catch (cause) {
    if ((cause as DOMException | null)?.name !== 'InvalidStateError') throw cause;
    lost(database);
    return (await db()).transaction(names, mode);
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/** The pages already read for a file, by page index. Empty when nothing is stored or storage is unavailable. */
export async function loadFile(fileKey: string): Promise<Map<number, ScanPage>> {
  const out = new Map<number, ScanPage>();
  if (!fileKey) return out;
  try {
    const tx = await begin([FILES, PAGES]);
    const file = await request(tx.objectStore(FILES).get(fileKey) as IDBRequest<FileEntry | undefined>);
    if (file?.version !== VERSION) return out;
    for (const [index, pageKey] of Object.entries(file.pages)) {
      const entry = await request(tx.objectStore(PAGES).get(pageKey) as IDBRequest<PageEntry | undefined>);
      if (entry?.version === VERSION) out.set(Number(index), entry.page);
    }
  } catch {
    // Storage unavailable: read the pages again.
  }
  return out;
}

/** A page read before, in any file, by the fingerprint of the page as drawn. */
export async function loadPage(pageKey: string): Promise<ScanPage | undefined> {
  if (!pageKey) return undefined;
  try {
    const entry = await request((await begin(PAGES)).objectStore(PAGES).get(pageKey) as IDBRequest<PageEntry | undefined>);
    return entry?.version === VERSION ? entry.page : undefined;
  } catch {
    return undefined;
  }
}

/** Stores a read page and lists it under its file. Best effort: a failed write only means reading it again later. */
export async function storePage(fileKey: string, index: number, pageKey: string, page: ScanPage): Promise<void> {
  if (!fileKey || !pageKey) return;
  try {
    const tx = await begin([FILES, PAGES], 'readwrite');
    const files = tx.objectStore(FILES);
    tx.objectStore(PAGES).put({ version: VERSION, page } satisfies PageEntry, pageKey);
    const found = await request(files.get(fileKey) as IDBRequest<FileEntry | undefined>);
    const file: FileEntry = found?.version === VERSION ? found : { version: VERSION, used: 0, pages: {} };
    file.pages[index] = pageKey;
    file.used = Date.now();
    files.put(file, fileKey);
    if (!found) await prune(tx, fileKey);
    await done(tx);
  } catch {
    // Storage full or unavailable.
  }
}

/** Drops the files read longest ago beyond the limit, and pages no remaining file lists. */
async function prune(tx: IDBTransaction, keep: string): Promise<void> {
  const files = tx.objectStore(FILES);
  const keys = (await request(files.getAllKeys())) as string[];
  if (keys.length <= KEEP) return;
  const entries = (await request(files.getAll())) as FileEntry[];
  const order = keys.map((key, i) => ({ key, entry: entries[i] })).sort((a, b) => (a.entry.used ?? 0) - (b.entry.used ?? 0));
  const dropped = order.slice(0, keys.length - KEEP).filter((f) => f.key !== keep);
  for (const f of dropped) files.delete(f.key);
  await dropUnlisted(tx, dropped.flatMap((f) => Object.values(f.entry.pages ?? {})), new Set(dropped.map((f) => f.key)));
}

/** Deletes the given pages unless a file other than those in `gone` still lists them. */
async function dropUnlisted(tx: IDBTransaction, pageKeys: string[], gone: Set<string>): Promise<void> {
  if (!pageKeys.length) return;
  const files = tx.objectStore(FILES);
  const keys = (await request(files.getAllKeys())) as string[];
  const entries = (await request(files.getAll())) as FileEntry[];
  const listed = new Set(entries.filter((_, i) => !gone.has(keys[i])).flatMap((e) => Object.values(e.pages ?? {})));
  for (const key of pageKeys) if (!listed.has(key)) tx.objectStore(PAGES).delete(key);
}

/** Drops what was stored for a file when its document is deleted; pages another file shares stay. */
export async function forgetScan(bytes: Uint8Array): Promise<void> {
  try {
    const fileKey = await scanKey(bytes);
    if (!fileKey) return;
    const tx = await begin([FILES, PAGES], 'readwrite');
    const file = await request(tx.objectStore(FILES).get(fileKey) as IDBRequest<FileEntry | undefined>);
    if (file) {
      tx.objectStore(FILES).delete(fileKey);
      await dropUnlisted(tx, Object.values(file.pages ?? {}), new Set([fileKey]));
    }
    await done(tx);
  } catch {
    // Nothing stored, or storage unavailable.
  }
}
