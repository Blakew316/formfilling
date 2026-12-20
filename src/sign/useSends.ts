/**
 * The owner's sent links in the app: the list the start screen shows, and the check that turns a
 * signed link into a new library document ("<name> · signed").
 *
 * Waiting links are checked when the app starts, when its window or tab comes back into view, and on a
 * timer while the library is on screen and a link is waiting (paused while the page is hidden), at most
 * every 20 seconds. Only one window checks at a time (Web Locks where the browser has them), and a result
 * is stored only over a record that is still waiting, so two open windows never save the same signature
 * twice or turn a signed send back to expired.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isNative, post } from '../native/bridge';
import { createDoc } from '../state/library';
import { hasPlaces, withPlaces } from '../state/places';
import { displayName } from '../ui/Landing';
import { defaultApi, linkStatus, revokeLink, SignApiError } from './api';
import { checkSends, type SendRecord } from './flow';
import { deleteSend, listSends, settleSend } from './sendStore';

/** Fired on window by the send dialog after it stores a new link. */
export const SENDS_CHANGED = 'suitup-sends';

const MIN_GAP = 20_000;

/** What pollSends needs of the page: whether it is shown, and word when that changes. */
export interface Visibility {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

/**
 * Calls `check` again 20 seconds after the last check (`lastCheck`, whatever started it) while the page is visible,
 * and not at all while it is hidden. Returns the function that stops it.
 */
export function pollSends(check: () => Promise<void>, lastCheck: () => number, page: Visibility = document): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || page.visibilityState !== 'visible') return;
    timer = setTimeout(() => void check().finally(schedule), Math.max(1000, lastCheck() + MIN_GAP - Date.now()));
  };
  page.addEventListener('visibilitychange', schedule);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', schedule);
  };
}

/** Runs `job` unless another window of the app is already checking. */
async function exclusive<T>(job: () => Promise<T>): Promise<T | undefined> {
  if (!('locks' in navigator) || !navigator.locks) return job();
  return navigator.locks.request('suitup-sends', { ifAvailable: true }, (lock) => (lock ? job() : undefined));
}

/**
 * A finished send keeps only what its row shows. The file and content were kept to build the signed
 * copy, and the key and owner token to reach the relay; none of them are needed once it is settled.
 */
function settled(record: SendRecord): SendRecord {
  if (record.state === 'waiting') return record;
  return { ...record, key: '', owner: '', bytes: new Uint8Array(0), content: { items: [], formValues: {} } };
}

export interface Sends {
  sends: SendRecord[];
  /** "Signed: <name>" after a check saved a signed copy; clears itself. */
  notice: string | null;
  check: (force?: boolean) => Promise<void>;
  /** Kills a waiting link. Returns 'signed' instead when the partner had already signed (the copy is then saved). */
  revoke: (record: SendRecord) => Promise<'revoked' | 'signed'>;
  remove: (id: string) => Promise<void>;
}

/** `active`: the library is on screen (no document open), so waiting links are also checked on a timer. */
export function useSends(opts: { refresh: () => Promise<void> | void; active?: boolean }): Sends {
  const [sends, setSends] = useState<SendRecord[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const running = useRef(false);
  const last = useRef(0);
  const refresh = useRef(opts.refresh);
  refresh.current = opts.refresh;

  const reload = useCallback(async () => setSends(await listSends()), []);

  const check = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (running.current || (!force && now - last.current < MIN_GAP)) return;
      running.current = true;
      last.current = now;
      try {
        const changed = await exclusive(async () => {
          const waiting = (await listSends()).filter((s) => s.state === 'waiting');
          if (!waiting.length) return [];
          return checkSends(waiting, {
            api: defaultApi(),
            now,
            // Sent with its blanks' places: the partner's entries add theirs (src/state/places.ts). One sent before
            // places were kept stays without, so it opens as such a document does.
            saveDoc: (name, record, content) =>
              createDoc(name, record.bytes, record.pages, record.thumb, {
                locked: record.locked,
                content: hasPlaces(content) ? withPlaces(content, record.blanks.map((b) => b.field)) : content,
              }),
            put: async (record) => void (await settleSend(settled(record))),
          });
        });
        await reload();
        const signed = (changed ?? []).filter((c) => c.state === 'signed');
        if (!signed.length) return;
        await refresh.current();
        const text = signed.length === 1 ? `Signed: ${displayName(signed[0].name)}` : `Signed: ${signed.length} documents`;
        setNotice(text);
        if (isNative()) post('toast', { text });
      } catch {
        // Storage or the relay failed; the next check tries again.
      } finally {
        running.current = false;
      }
    },
    [reload],
  );

  useEffect(() => {
    void check(true);
    const onFocus = () => void check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const onChanged = () => void reload();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(SENDS_CHANGED, onChanged);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(SENDS_CHANGED, onChanged);
    };
  }, [check, reload]);

  // A signature sent back while the library is open shows up without a focus change. Nothing runs when no link waits.
  const waiting = sends.some((s) => s.state === 'waiting');
  const active = opts.active ?? true;
  useEffect(() => {
    if (!active || !waiting) return;
    return pollSends(() => check(), () => last.current);
  }, [active, waiting, check]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const revoke = useCallback(
    async (record: SendRecord): Promise<'revoked' | 'signed'> => {
      const api = defaultApi();
      // A waiting row can be out of date: never delete a signature the partner already sent.
      const status = await linkStatus(api, record.id, record.owner).catch((error: unknown) => {
        if (error instanceof SignApiError && (error.status === 404 || error.status === 410)) return null;
        throw error;
      });
      if (status?.state === 'signed') {
        await check(true);
        return 'signed';
      }
      if (status) await revokeLink(api, record.id, record.owner);
      await deleteSend(record.id);
      await reload();
      return 'revoked';
    },
    [check, reload],
  );

  const remove = useCallback(
    async (id: string) => {
      await deleteSend(id);
      await reload();
    },
    [reload],
  );

  return { sends, notice, check, revoke, remove };
}
