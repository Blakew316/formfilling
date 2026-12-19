/** Netlify Blobs behind the relay's small store interface (netlify/lib/signServer.ts). */
import { getStore } from '@netlify/blobs';
import type { SignStore } from './signServer';

/** One store for every link. Strong consistency, so a submit or revoke is seen by the very next read. */
export function signStore(): SignStore {
  const store = getStore({ name: 'sign', consistency: 'strong' });
  return {
    async getBytes(key) {
      const data = (await store.get(key, { type: 'arrayBuffer' })) as ArrayBuffer | null;
      return data ? new Uint8Array(data) : null;
    },
    async getJSON<T>(key: string) {
      return ((await store.get(key, { type: 'json' })) as T | null) ?? null;
    },
    async setBytes(key, data) {
      await store.set(key, data.slice().buffer as ArrayBuffer);
    },
    async setJSON(key, value, opts) {
      const result = await store.setJSON(key, value, opts?.onlyIfNew ? { onlyIfNew: true } : undefined);
      return result.modified;
    },
    async delete(key) {
      await store.delete(key);
    },
    async list(prefix) {
      const out: string[] = [];
      for await (const page of store.list({ prefix, paginate: true })) for (const blob of page.blobs) out.push(blob.key);
      return out;
    },
  };
}
