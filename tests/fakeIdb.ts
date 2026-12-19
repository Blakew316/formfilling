/**
 * Just enough IndexedDB for library.ts and scanCache.ts, shared by the storage tests (save.test.ts, batch.test.ts).
 * Callbacks run on later tasks; `closed` stops them, as for a page being unloaded. Writes land when the
 * transaction finishes, which needs the page's callbacks, unless commit() was called, which hands the
 * transaction to the browser.
 *
 * As in a browser, a transaction waits for every earlier one it overlaps with (same store, and either one
 * writes) to finish before its reads run or it commits. `loseConnection` drops the open connection the way
 * iOS does for an app left in the background: it hears 'close' and refuses new transactions.
 * `refuseOpens` makes that many opens fail.
 */
interface Pending {
  names: string[];
  mode: string;
  /** Runs the reads issued while it waited, once nothing earlier blocks it. */
  resume: () => void;
}

export class FakeIndexedDB {
  stores = new Map<string, Map<string, unknown>>();
  closed = false;
  transactions: { names: string[]; mode: string; reads: number; writes: number; committed: boolean }[] = [];
  /** Opens to fail with an UnknownError, as a browser that cannot reach its storage right now does. */
  refuseOpens = 0;
  opens = 0;
  private pending: Pending[] = [];
  private connection: { lost: boolean; db: Record<string, unknown> } | null = null;

  private later(fn: () => void) {
    setTimeout(() => !this.closed && fn(), 0);
  }

  open() {
    this.opens++;
    const req: Record<string, unknown> & { result?: unknown } = {};
    const conn = { lost: false, db: {} as Record<string, unknown> };
    conn.db.createObjectStore = (name: string) => this.stores.set(name, new Map());
    conn.db.transaction = (names: string | string[], mode = 'readonly') => {
      if (conn.lost) throw new DOMException('The database connection is closing.', 'InvalidStateError');
      return this.transaction(([] as string[]).concat(names), mode);
    };
    conn.db.close = () => void (conn.lost = true);
    this.later(() => {
      if (this.refuseOpens > 0) {
        this.refuseOpens--;
        req.error = new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError');
        (req.onerror as () => void)?.();
        return;
      }
      this.connection = conn;
      req.result = conn.db;
      if (!this.stores.size) (req.onupgradeneeded as () => void)?.();
      (req.onsuccess as () => void)?.();
    });
    return req;
  }

  /** Drops the open connection: new transactions on it throw InvalidStateError, and it hears 'close' on a later task. */
  loseConnection() {
    const conn = this.connection;
    if (!conn) return;
    conn.lost = true;
    this.connection = null;
    this.later(() => (conn.db.onclose as () => void)?.());
  }

  private overlaps(a: Pending, b: Pending) {
    return (a.mode === 'readwrite' || b.mode === 'readwrite') && a.names.some((n) => b.names.includes(n));
  }

  private blocked(entry: Pending) {
    const at = this.pending.indexOf(entry);
    return at > 0 && this.pending.slice(0, at).some((o) => this.overlaps(o, entry));
  }

  private transaction(names: string[], mode: string) {
    const log = { names, mode, reads: 0, writes: 0, committed: false };
    this.transactions.push(log);
    const queued: (() => void)[] = [];
    const deferred: (() => void)[] = [];
    let outstanding = 0;
    let finished = false;
    const tx: Record<string, unknown> = {};
    const entry: Pending = {
      names,
      mode,
      resume: () => {
        if (this.blocked(entry)) return;
        for (const run of deferred.splice(0)) run();
        this.later(finish);
      },
    };
    this.pending.push(entry);
    const finish = () => {
      if (finished || outstanding || this.blocked(entry)) return;
      finished = true;
      for (const apply of queued) apply();
      this.pending.splice(this.pending.indexOf(entry), 1);
      this.later(() => (tx.oncomplete as () => void)?.());
      for (const other of [...this.pending]) other.resume();
    };
    const read = <T>(get: () => T) => {
      const req: { result?: T; onsuccess?: () => void } = {};
      log.reads++;
      outstanding++;
      const run = () =>
        this.later(() => {
          req.result = get();
          req.onsuccess?.();
          outstanding--;
          this.later(finish);
        });
      if (this.blocked(entry)) deferred.push(run);
      else run();
      return req;
    };
    tx.objectStore = (name: string) => {
      const store = this.stores.get(name)!;
      return {
        get: (key: string) => read(() => structuredClone(store.get(key))),
        getAll: () => read(() => [...store.values()].map((v) => structuredClone(v))),
        getAllKeys: () => read(() => [...store.keys()]),
        count: (key: string) => read(() => (store.has(key) ? 1 : 0)),
        put: (value: { id?: string }, key?: string) => {
          log.writes++;
          const copy = structuredClone(value);
          queued.push(() => store.set(key ?? value.id!, copy));
          return {};
        },
        delete: (key: string) => {
          log.writes++;
          queued.push(() => store.delete(key));
          return {};
        },
      };
    };
    tx.commit = () => {
      log.committed = true;
      finish();
    };
    this.later(finish);
    return tx;
  }
}
