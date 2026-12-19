/**
 * The owner's sent links (src/sign/flow.ts SendRecord), kept in this browser next to the document
 * library, in a database of their own so the library's schema and sync stay untouched. Each record
 * holds the link's key and owner token, so it never leaves the device; iCloud sync does not carry it.
 */
import type { SendRecord } from './flow';

const DB = 'suitup-sends';
const STORE = 'sends';

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => (dbPromise = null));
  return dbPromise;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Newest first; empty when storage is unavailable. */
export async function listSends(): Promise<SendRecord[]> {
  try {
    const all = await request((await db()).transaction(STORE).objectStore(STORE).getAll() as IDBRequest<SendRecord[]>);
    return all.sort((a, b) => b.sentAt - a.sentAt);
  } catch {
    return [];
  }
}

export async function putSend(record: SendRecord): Promise<void> {
  const tx = (await db()).transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function deleteSend(id: string): Promise<void> {
  const tx = (await db()).transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/**
 * Stores `record` only while the stored copy is still waiting, in one transaction. Two windows can
 * check the same send; the one that finishes second must not turn a signed send back to expired.
 */
export async function settleSend(record: SendRecord): Promise<boolean> {
  const tx = (await db()).transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  let stored = false;
  const current = store.get(record.id) as IDBRequest<SendRecord | undefined>;
  current.onsuccess = () => {
    if (current.result?.state !== 'waiting') return;
    store.put(record);
    stored = true;
  };
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  return stored;
}
