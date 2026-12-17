import type { LoadedFile, PagePlan } from "../types";

/** Salvataggio del lavoro nel browser (IndexedDB), per poterlo riprendere anche giorni dopo. */

export interface SavedSession {
  old: LoadedFile;
  neu: LoadedFile;
  clean?: LoadedFile;
  plans: PagePlan[];
  savedAt: number;
}

const DB = "ripartitura";
const STORE = "sessions";
const KEY = "current";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export async function saveSession(s: SavedSession): Promise<boolean> {
  try {
    await tx("readwrite", (st) => st.put(s, KEY));
    // chiede al browser di non cancellare i dati quando lo spazio scarseggia
    navigator.storage?.persist?.().catch(() => {});
    return true;
  } catch (e) {
    console.warn("Salvataggio non riuscito", e);
    return false;
  }
}

export async function loadSession(): Promise<SavedSession | null> {
  try {
    return ((await tx("readonly", (st) => st.get(KEY))) as SavedSession | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function clearSession() {
  try {
    await tx("readwrite", (st) => st.delete(KEY));
  } catch {
    /* niente da cancellare */
  }
}
