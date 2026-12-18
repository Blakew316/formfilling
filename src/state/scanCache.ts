/**
 * What a saved document's scanned pages read as, so reopening a scan skips text recognition.
 * Kept in its own IndexedDB database beside the library (library.ts), keyed by the library's
 * document id; each page is stored as soon as it is read, so an interrupted read resumes.
 * Results written by an older reader are ignored. Nothing here leaves the device.
 */
import type { ScanPage } from '../pdf/scan';

const DB = 'suitup-scan';
const STORE = 'docs';
/** Raise when the scan reader changes what it produces, so earlier results are read again. */
const VERSION = 1;

interface Entry {
  version: number;
  pages: Record<number, ScanPage>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Pages already read for a document, by page index. Empty when nothing is stored or storage is unavailable. */
export async function loadScan(key: string): Promise<Map<number, ScanPage>> {
  try {
    const entry = await request((await db()).transaction(STORE).objectStore(STORE).get(key) as IDBRequest<Entry | undefined>);
    if (!entry || entry.version !== VERSION) return new Map();
    return new Map(Object.entries(entry.pages).map(([i, page]) => [Number(i), page]));
  } catch {
    return new Map();
  }
}

/** Stores one read page. Best effort: a failed write only means the page is read again next time. */
export async function storeScanPage(key: string, index: number, page: ScanPage): Promise<void> {
  try {
    const tx = (await db()).transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const found = await request(store.get(key) as IDBRequest<Entry | undefined>);
    const entry: Entry = found?.version === VERSION ? found : { version: VERSION, pages: {} };
    entry.pages[index] = page;
    store.put(entry, key);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Storage full or unavailable.
  }
}

/** Drops what was stored for a document, when the document itself is deleted. */
export async function forgetScan(key: string): Promise<void> {
  try {
    await request((await db()).transaction(STORE, 'readwrite').objectStore(STORE).delete(key));
  } catch {
    // Nothing stored, or storage unavailable.
  }
}
