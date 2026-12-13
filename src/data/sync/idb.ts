"use client";
import type { StoredItem, SyncState } from "./state";
// Per-viewer cache in IndexedDB (localStorage is too small for a year of activities).
// Every function resolves quietly when IndexedDB is missing or refuses: the engine then runs from memory.
const DB = "clink-sync", STORE = "state";
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  const pending = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); if (dbPromise === pending) dbPromise = null; };
        db.onclose = () => { if (dbPromise === pending) dbPromise = null; };
        resolve(db);
      };
      request.onerror = () => { if (dbPromise === pending) dbPromise = null; resolve(null); };
      request.onblocked = () => { if (dbPromise === pending) dbPromise = null; resolve(null); };
    } catch {
      queueMicrotask(() => { if (dbPromise === pending) dbPromise = null; });
      resolve(null);
    }
  });
  dbPromise = pending;
  return pending;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | null): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : null);
      tx.onerror = tx.onabort = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
}

export const idbGet = <T,>(key: string): Promise<T | null> => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>);
export const idbSet = (key: string, value: unknown): Promise<unknown> => run("readwrite", (s) => s.put(value, key));
export const idbClear = (): Promise<unknown> => run("readwrite", (s) => s.clear());


// Rows and cursor share one transaction. A crash can never advance the cursor past a missed write.
// Array keys leave legacy single-value caches and the separate Hevy cache untouched.
const itemRange = (key: string) => IDBKeyRange.bound([key, ""], [key, []]);

export async function readSyncCache(key: string): Promise<{ state: SyncState; legacy: boolean } | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly"), store = tx.objectStore(STORE);
      const meta = store.get(key), rows = store.getAll(itemRange(key));
      tx.oncomplete = () => {
        const cached = meta.result as SyncState | undefined;
        if (!cached || !cached.unsent || typeof cached.cursor !== "number") return resolve(null);
        if (cached.items) return resolve({ state: cached, legacy: true });
        const items: SyncState["items"] = {};
        for (const row of rows.result as StoredItem[]) items[row.collection + "/" + row.id] = row;
        resolve({ state: { ...cached, items }, legacy: false });
      };
      tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** null keys rebuilds the cache (first save, migration or wipe). Otherwise only dirty rows cross the IDB boundary. */
export async function saveSyncCache(key: string, state: SyncState, keys: Set<string> | null): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let tx: IDBTransaction | undefined;
    try {
      tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      if (keys === null) store.delete(itemRange(key));
      for (const id of keys ?? Object.keys(state.items)) {
        if (state.items[id]) store.put(state.items[id], [key, id]);
        else store.delete([key, id]);
      }
      store.put({ cursor: state.cursor, unsent: state.unsent, invalid: state.invalid }, key);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => resolve(false);
    } catch {
      tx?.abort();
      resolve(false);
    }
  });
}
