import { getGameIDBKey } from './constants';

const DB_NAME = 'playmimi_host_saves';
const STORE_NAME = 'idb_snapshots';
const DB_VERSION = 1;

function openHostDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * 将游戏 IndexedDB 快照保存到宿主侧 IndexedDB。
 * @param id 游戏 ID
 * @param snapshot JSON 字符串（含 data + assets）
 */
export async function saveIDBSnapshot(id: string, snapshot: string): Promise<void> {
  try {
    const db = await openHostDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(snapshot, getGameIDBKey(id));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.error('[IDBHostStorage] Failed to save snapshot:', e);
  }
}

/**
 * 获取游戏 IndexedDB 快照。
 * @param id 游戏 ID
 * @returns JSON 字符串，或 null
 */
export async function getIDBSnapshot(id: string): Promise<string | null> {
  try {
    const db = await openHostDB();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(getGameIDBKey(id));
    const result = await new Promise<string | null>((resolve, reject) => {
      req.onsuccess = () => resolve((req.result as string) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (e) {
    console.error('[IDBHostStorage] Failed to read snapshot:', e);
    return null;
  }
}
