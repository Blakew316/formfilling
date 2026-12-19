/**
 * Just enough IndexedDB for library.ts, shared by the storage tests (save.test.ts, batch.test.ts).
 * Callbacks run on later tasks; `closed` stops them, as for a page being unloaded. Writes land when the
 * transaction finishes, which needs the page's callbacks, unless commit() was called, which hands the
 * transaction to the browser.
 */
export class FakeIndexedDB {
  stores = new Map<string, Map<string, unknown>>();
  closed = false;
  transactions: { names: string[]; mode: string; reads: number; writes: number; committed: boolean }[] = [];

  private later(fn: () => void) {
    setTimeout(() => !this.closed && fn(), 0);
  }

  open() {
    const req: Record<string, unknown> & { result?: unknown } = {};
    const db = {
      createObjectStore: (name: string) => this.stores.set(name, new Map()),
      transaction: (names: string | string[], mode = 'readonly') => this.transaction(([] as string[]).concat(names), mode),
    };
    this.later(() => {
      req.result = db;
      if (!this.stores.size) (req.onupgradeneeded as () => void)?.();
      (req.onsuccess as () => void)?.();
    });
    return req;
  }

  private transaction(names: string[], mode: string) {
    const log = { names, mode, reads: 0, writes: 0, committed: false };
    this.transactions.push(log);
    const queued: (() => void)[] = [];
    let outstanding = 0;
    let finished = false;
    const tx: Record<string, unknown> = {};
    const finish = () => {
      if (finished || outstanding) return;
      finished = true;
      for (const apply of queued) apply();
      this.later(() => (tx.oncomplete as () => void)?.());
    };
    const read = <T>(get: () => T) => {
      const req: { result?: T; onsuccess?: () => void } = {};
      log.reads++;
      outstanding++;
      this.later(() => {
        req.result = get();
        req.onsuccess?.();
        outstanding--;
        this.later(finish);
      });
      return req;
    };
    tx.objectStore = (name: string) => {
      const store = this.stores.get(name)!;
      return {
        get: (key: string) => read(() => structuredClone(store.get(key))),
        getAll: () => read(() => [...store.values()].map((v) => structuredClone(v))),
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
