import { useEffect, useCallback, useRef } from 'react';
import { LOCALSTORAGE_SYNC_MESSAGE_TYPE, getGameSaveKey } from './constants';

interface UseGameSaveSyncOptions {
  /** 游戏或项目 ID */
  id: string;
  /** 是否启用同步（例如仅在游戏文件加载后启用） */
  enabled?: boolean;
}

/**
 * 监听 Sandpack iframe 通过 postMessage 发送的 localStorage 变化，
 * 并将游戏存档数据存储到宿主页面的 localStorage。
 *
 * 返回 getSavedData() 方法，用于获取已保存的存档数据（供恢复注入使用）。
 */
export function useGameSaveSync({ id, enabled = true }: UseGameSaveSyncOptions) {
  const idRef = useRef(id);
  idRef.current = id;

  useEffect(() => {
    if (!enabled) return;

    function handleMessage(event: MessageEvent) {
      if (
        !event.data ||
        typeof event.data !== 'object' ||
        event.data.type !== LOCALSTORAGE_SYNC_MESSAGE_TYPE
      ) {
        return;
      }

      const { data } = event.data;
      if (!data || typeof data !== 'object') return;

      try {
        const saveKey = getGameSaveKey(idRef.current);
        localStorage.setItem(saveKey, JSON.stringify(data));
      } catch (e) {
        console.error('[GameSaveSync] Failed to save:', e);
      }
    }

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [enabled]);

  /** 获取当前 ID 对应的已保存存档数据 */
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

  return { getSavedData };
}
