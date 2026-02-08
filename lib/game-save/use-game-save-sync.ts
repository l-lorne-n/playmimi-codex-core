import { useEffect, useCallback, useRef } from 'react';
import { LOCALSTORAGE_SYNC_MESSAGE_TYPE, INDEXEDDB_SYNC_MESSAGE_TYPE, getGameSaveKey } from './constants';
import { saveIDBSnapshot, getIDBSnapshot } from './idb-host-storage';

interface UseGameSaveSyncOptions {
  /** 游戏或项目 ID */
  id: string;
  /** 是否启用同步（例如仅在游戏文件加载后启用） */
  enabled?: boolean;
}

/**
 * 监听 Sandpack iframe 通过 postMessage 发送的 localStorage / IndexedDB 变化，
 * 并将游戏存档数据存储到宿主页面。
 *
 * 返回 getSavedData() 和 getIDBSavedData() 方法，用于获取已保存的存档数据（供恢复注入使用）。
 */
export function useGameSaveSync({ id, enabled = true }: UseGameSaveSyncOptions) {
  const idRef = useRef(id);
  idRef.current = id;

  useEffect(() => {
    if (!enabled) return;

    function handleMessage(event: MessageEvent) {
      if (!event.data || typeof event.data !== 'object') return;

      // localStorage 同步
      if (event.data.type === LOCALSTORAGE_SYNC_MESSAGE_TYPE) {
        const { data } = event.data;
        if (!data || typeof data !== 'object') return;

        try {
          const saveKey = getGameSaveKey(idRef.current);
          localStorage.setItem(saveKey, JSON.stringify(data));
        } catch (e) {
          console.error('[GameSaveSync] Failed to save localStorage:', e);
        }
        return;
      }

      // IndexedDB 同步
      if (event.data.type === INDEXEDDB_SYNC_MESSAGE_TYPE) {
        const { data } = event.data;
        if (!data || typeof data !== 'object') return;

        try {
          saveIDBSnapshot(idRef.current, JSON.stringify(data));
        } catch (e) {
          console.error('[GameSaveSync] Failed to save IDB snapshot:', e);
        }
      }
    }

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [enabled]);

  /** 获取当前 ID 对应的已保存 localStorage 存档数据 */
  const getSavedData = useCallback((): Record<string, string> => {
    try {
      const saveKey = getGameSaveKey(id);
      const stored = localStorage.getItem(saveKey);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.error('[GameSaveSync] Failed to read saved data:', e);
    }
    return {};
  }, [id]);

  /** 获取当前 ID 对应的已保存 IndexedDB 快照 */
  const getIDBSavedData = useCallback(async (): Promise<string | null> => {
    try {
      return await getIDBSnapshot(id);
    } catch (e) {
      console.error('[GameSaveSync] Failed to read IDB snapshot:', e);
      return null;
    }
  }, [id]);

  return { getSavedData, getIDBSavedData };
}
