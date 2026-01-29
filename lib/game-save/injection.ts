import { LOCALSTORAGE_SYNC_MESSAGE_TYPE, SYSTEM_LOCALSTORAGE_KEYS } from './constants';

/**
 * 生成 localStorage 轮询同步脚本，注入到 Sandpack iframe 内的游戏代码中。
 * 每 3 秒对比 localStorage 快照，有变化则通过 postMessage 发送给宿主页面。
 */
export function buildLocalStorageSyncScript(): string {
  const systemKeysArray = JSON.stringify(Array.from(SYSTEM_LOCALSTORAGE_KEYS));

  return `// PlayMimi Game Save Sync
(function() {
  if (typeof localStorage === 'undefined' || typeof window === 'undefined') return;

  var _pms_systemKeys = new Set(${systemKeysArray});
  var _pms_lastSnapshot = {};

  // 取初始快照（包含 restore 写入的数据，避免首次误报变化）
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && !_pms_systemKeys.has(key)) {
        _pms_lastSnapshot[key] = localStorage.getItem(key);
      }
    }
  } catch(e) {}

  setInterval(function() {
    try {
      var currentSnapshot = {};
      var hasChanges = false;

      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && !_pms_systemKeys.has(key)) {
          currentSnapshot[key] = localStorage.getItem(key);
        }
      }

      // 检测新增和修改
      for (var k in currentSnapshot) {
        if (currentSnapshot[k] !== _pms_lastSnapshot[k]) {
          hasChanges = true;
          break;
        }
      }

      // 检测删除
      if (!hasChanges) {
        for (var k in _pms_lastSnapshot) {
          if (!(k in currentSnapshot)) {
            hasChanges = true;
            break;
          }
        }
      }

      if (hasChanges) {
        _pms_lastSnapshot = currentSnapshot;
        window.parent.postMessage({
          type: '${LOCALSTORAGE_SYNC_MESSAGE_TYPE}',
          data: currentSnapshot
        }, '*');
      }
    } catch(e) {}
  }, 3000);
})();
`;
}

/**
 * 生成 localStorage 恢复脚本，将之前保存的存档数据写入 iframe 的 localStorage。
 */
export function buildLocalStorageRestoreScript(savedData: Record<string, string>): string {
  if (Object.keys(savedData).length === 0) return '';

  const entries = JSON.stringify(savedData);

  return `// PlayMimi Game Save Restore
(function() {
  if (typeof localStorage === 'undefined') return;
  try {
    var _pms_saved = ${entries};
    for (var key in _pms_saved) {
      if (_pms_saved.hasOwnProperty(key)) {
        localStorage.setItem(key, _pms_saved[key]);
      }
    }
  } catch(e) {}
})();
`;
}
