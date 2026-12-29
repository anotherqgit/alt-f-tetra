/**
 * Persistent IndexedDB Replay Collection Store (`alt-f-tetra-replays`):
 * Stores saved and autosaved `.altftreplay` records persistently across sessions.
 */

export interface SavedReplayRecord {
  id: string;
  title: string;
  rulesetName: string;
  dateIso: string;
  lines: number;
  score: number;
  pps: number;
  apm: number;
  isVersus?: boolean;
  jsonText: string;
}

const DB_NAME = "alt-f-tetra-replays";
const STORE_NAME = "replays";

let cachedReplayDbPromise: Promise<IDBDatabase | null> | null = null;

function openReplayDb(): Promise<IDBDatabase | null> {
  if (cachedReplayDbPromise) return cachedReplayDbPromise;
  cachedReplayDbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      cachedReplayDbPromise = null;
      resolve(null);
    };
  });
  return cachedReplayDbPromise;
}

export async function listSavedReplays(): Promise<SavedReplayRecord[]> {
  try {
    const db = await openReplayDb();
    if (!db) return [];
    const items = await new Promise<SavedReplayRecord[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as SavedReplayRecord[]) ?? []);
      req.onerror = () => resolve([]);
    });
    return items.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  } catch {
    return [];
  }
}

export async function saveReplayToCollection(rec: SavedReplayRecord): Promise<void> {
  try {
    const db = await openReplayDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    // Keep collection capped at 100 most recent replays to stay fast (await deletion!)
    const all = await listSavedReplays();
    if (all.length > 100) {
      await new Promise<void>((resolve) => {
        const tx2 = db.transaction(STORE_NAME, "readwrite");
        for (const old of all.slice(100)) {
          tx2.objectStore(STORE_NAME).delete(old.id);
        }
        tx2.oncomplete = () => resolve();
        tx2.onerror = () => resolve();
      });
    }
  } catch {
    // ignore quota errors
  }
}

export async function deleteReplayFromCollection(id: string): Promise<void> {
  try {
    const db = await openReplayDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
