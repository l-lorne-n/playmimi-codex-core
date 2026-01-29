// postMessage 消息类型标识
export const LOCALSTORAGE_SYNC_MESSAGE_TYPE = 'playmimi-localstorage-sync';

// 平台注入的系统 key，不应作为游戏存档同步
export const SYSTEM_LOCALSTORAGE_KEYS = new Set([
  'shared_token',
]);

// 宿主侧 localStorage 存储 key 格式
export function getGameSaveKey(id: string): string {
  return `game_save_${id}`;
}
