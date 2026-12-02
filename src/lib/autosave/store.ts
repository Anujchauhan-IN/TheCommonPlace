import type { DraftSnapshot } from './snapshot';

export interface PendingSave { mutationId: string; snapshot: DraftSnapshot; base: number | null; draft: number | null }
export interface DraftRecord {
  /** `admin:excerpt` for the editing buffer; `admin:excerpt:uuid` for a kept copy. */
  key: string;
  adminId: string;
  excerptId: string;
  snapshot: DraftSnapshot;
  base: number | null;
  draft: number | null;
  pending: PendingSave | null;
  copy: boolean;
  /** Changes on every write, so one tab cannot overwrite or remove another tab's write. */
  stamp: string;
  /** Display only. Conflicts are decided by server revisions, never by this device's clock. */
  savedAt: string;
}
export interface DraftStore {
  list(adminId: string): Promise<DraftRecord[]>;
  /** Writes only if the stored stamp equals `expected`; `null` means the key must be unused. */
  put(record: DraftRecord, expected: string | null): Promise<void>;
  remove(key: string, expected: string): Promise<void>;
}

export class ConcurrentWriteError extends Error { constructor() { super('The device copy changed in another tab.'); this.name = 'ConcurrentWriteError'; } }

export const bufferKey = (adminId: string, excerptId: string) => `${adminId}:${excerptId}`;

const DATABASE = 'commonplace-drafts';
const STORE = 'drafts';

export function createIndexedDbStore(factory: () => IDBFactory = () => indexedDB): DraftStore {
  let connection: Promise<IDBDatabase> | null = null;
  const open = () => connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory().open(DATABASE, 1);
    // Some private modes never answer; report that instead of leaving the editor waiting.
    setTimeout(() => reject(new Error('IndexedDB did not respond')), 4000);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'key' }); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); connection = null; }; resolve(request.result); };
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
    request.onblocked = () => reject(new Error('IndexedDB blocked'));
  }).catch((error: unknown) => { connection = null; throw error; });

  /** Runs one transaction and settles only after it has committed, so quota failures are reported. */
  async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, fail: (error: Error) => void) => () => T): Promise<T> {
    const database = await open();
    return new Promise<T>((resolve, reject) => {
      const active = database.transaction(STORE, mode);
      let failure: Error | null = null;
      const result = work(active.objectStore(STORE), (error) => { failure = error; active.abort(); });
      active.oncomplete = () => resolve(result());
      active.onabort = () => reject(failure ?? active.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  return {
    list: (adminId) => transaction('readonly', (store) => {
      const request = store.getAll();
      return () => (request.result as DraftRecord[]).filter((record) => record.adminId === adminId);
    }),
    put: (record, expected) => transaction('readwrite', (store, fail) => {
      const request = store.get(record.key);
      request.onsuccess = () => {
        const stored = request.result as DraftRecord | undefined;
        // A record removed meanwhile may be written again; a different stamp may not be replaced.
        if (stored && stored.stamp !== expected) fail(new ConcurrentWriteError());
        else try { store.put(record); } catch (error) { fail(error as Error); }
      };
      return () => undefined;
    }),
    remove: (key, expected) => transaction('readwrite', (store) => {
      const request = store.get(key);
      request.onsuccess = () => { if ((request.result as DraftRecord | undefined)?.stamp === expected) store.delete(key); };
      return () => undefined;
    }),
  };
}
