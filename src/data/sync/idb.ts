"use client";
// One value per signed-in person in IndexedDB (localStorage is too small for a year of activities).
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
