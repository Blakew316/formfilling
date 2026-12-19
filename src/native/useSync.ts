/**
 * Connects the library and the signer profiles to the app's iCloud sync (src/state/sync.ts holds the
 * rules). Does nothing in a normal browser: the website keeps everything in this browser only.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { sha256Hex } from '../engine/hash';
import { deleteDoc, listDocs, loadDoc, putDoc, watchLibrary } from '../state/library';
import type { ProfileStore } from '../state/profiles';
import { forgetScan } from '../state/scanCache';
import { createSyncClient, loadBase, loadMemory, storeBase, storeMemory, type SyncClient } from '../state/sync';
import { isNative, post, toBase64, useNativeActions } from './bridge';

interface SyncHooks {
  store: ProfileStore;
  storeRef: MutableRefObject<ProfileStore>;
  changeStore: (change: (current: ProfileStore) => ProfileStore) => void;
  refresh: () => unknown;
  /** The document open in the editor, if any. */
  openId: string | null;
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function useCloudSync(p: SyncHooks): void {
  const latest = useRef(p);
  latest.current = p;
  const [client] = useState<SyncClient | null>(() =>
    isNative()
      ? createSyncClient({
          library: {
            list: listDocs,
            load: loadDoc,
            put: (doc) => putDoc(doc, { quiet: true }),
            remove: async (id) => {
              // What its scanned pages read as goes with it, as when it is deleted here.
              const record = await loadDoc(id).catch(() => null);
              if (record) await forgetScan(record.bytes).catch(() => undefined);
              await deleteDoc(id, { quiet: true });
            },
          },
          post,
          hash: sha256Hex,
          toBase64,
          fromBase64,
          memory: { load: loadMemory, store: storeMemory },
          bases: { load: loadBase, store: storeBase },
          profiles: {
            get: () => latest.current.storeRef.current,
            set: (store) => latest.current.changeStore(() => store),
          },
          openId: () => latest.current.openId,
          changed: () => void latest.current.refresh(),
        })
      : null,
  );

  useNativeActions({
    syncApply: (json) => client?.apply(json),
    syncPdf: (sha, base64) => client?.pdf(sha, base64),
    syncNeed: (json) => client?.need(json),
    syncStop: () => client?.stop(),
  });

  useEffect(() => {
    if (!client) return;
    const unwatch = watchLibrary((change) => client.local(change));
    // Sent last, once the actions above are registered: the app answers with everything iCloud has.
    post('syncHello');
    const hidden = () => document.visibilityState === 'hidden' && void client.flush();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      unwatch();
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [client]);

  useEffect(() => client?.profiles(p.store), [client, p.store]);

  const lastOpen = useRef(p.openId);
  useEffect(() => {
    const was = lastOpen.current;
    lastOpen.current = p.openId;
    if (client && was && was !== p.openId) void client.closed(was);
  }, [client, p.openId]);
}
