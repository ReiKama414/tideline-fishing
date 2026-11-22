import { openDB, type IDBPDatabase } from 'idb';
import { loadSaveObject } from './migrate';
import type { SaveData } from './schema';

const DB_NAME = 'tideline';
const STORE = 'saves';
const SLOT = 'main';
const BACKUP = 'backup';

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  });
  return dbPromise;
}

/** NaN is not worth round-tripping through structured clone; unset positions are stored as null. */
function plain(save: SaveData): unknown {
  return JSON.parse(JSON.stringify(save));
}

export async function readSave(): Promise<SaveData | null> {
  const d = await db();
  for (const key of [SLOT, BACKUP]) {
    const raw: unknown = await d.get(STORE, key);
    if (raw === undefined) continue;
    try {
      return loadSaveObject(raw);
    } catch (err) {
      console.warn(`save slot ${key} is unreadable`, err);
    }
  }
  return null;
}

export async function writeSave(save: SaveData): Promise<void> {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite');
  const prev: unknown = await tx.store.get(SLOT);
  if (prev !== undefined) await tx.store.put(prev, BACKUP);
  await tx.store.put(plain({ ...save, updatedAt: Date.now() }), SLOT);
  await tx.done;
}

export async function deleteSave(): Promise<void> {
  const d = await db();
  await d.clear(STORE);
}

/** Test helper so each spec gets a fresh connection. */
export function resetDbConnection(): void {
  dbPromise = null;
}
