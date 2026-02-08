import { INDEXEDDB_SYNC_MESSAGE_TYPE } from './constants';

/**
 * 生成 IndexedDB 恢复脚本。
 * 打开/创建 playmimi_save 数据库（version=1，含 data 和 assets 两个 object store），
 * 将之前保存的快照写回，完成后通过 window._pms_idbReady resolve。
 * IndexedDB 不可用时直接 resolve（优雅降级）。
 */
export function buildIDBRestoreScript(savedIDBData: string | null): string {
  const snapshotStr = savedIDBData ? JSON.stringify(savedIDBData) : 'null';

  return `// PlayMimi IDB Restore
(function() {
  var _pms_idbResolve;
  window._pms_idbReady = new Promise(function(resolve) { _pms_idbResolve = resolve; });

  if (typeof indexedDB === 'undefined') { _pms_idbResolve(); return; }

  try {
    var req = indexedDB.open('playmimi_save', 1);

    req.onupgradeneeded = function() {
      var db = req.result;
      if (!db.objectStoreNames.contains('data')) db.createObjectStore('data');
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets');
    };

    req.onsuccess = function() {
      var db = req.result;
      var raw = ${snapshotStr};

      if (!raw) { db.close(); _pms_idbResolve(); return; }

      try {
        var snapshot = JSON.parse(raw);
        var dataEntries = snapshot.data || {};
        var assetEntries = snapshot.assets || {};
        var dataKeys = Object.keys(dataEntries);
        var assetKeys = Object.keys(assetEntries);

        if (dataKeys.length === 0 && assetKeys.length === 0) {
          db.close(); _pms_idbResolve(); return;
        }

        var tx = db.transaction(['data', 'assets'], 'readwrite');
        var dataStore = tx.objectStore('data');
        var assetsStore = tx.objectStore('assets');

        for (var i = 0; i < dataKeys.length; i++) {
          dataStore.put(dataEntries[dataKeys[i]], dataKeys[i]);
        }
        for (var i = 0; i < assetKeys.length; i++) {
          assetsStore.put(assetEntries[assetKeys[i]], assetKeys[i]);
        }

        tx.oncomplete = function() { db.close(); _pms_idbResolve(); };
        tx.onerror = function() { db.close(); _pms_idbResolve(); };
      } catch(e) { db.close(); _pms_idbResolve(); }
    };

    req.onerror = function() { _pms_idbResolve(); };
  } catch(e) { _pms_idbResolve(); }
})();
`;
}

/**
 * 生成 IndexedDB 同步轮询脚本。
 * 等待 window._pms_idbReady 后开始每 5 秒轮询 data + assets 两个 store，
 * 通过简单 hash 对比检测变化，有变化时 postMessage 给宿主。
 */
export function buildIDBSyncScript(): string {
  return `// PlayMimi IDB Sync
(function() {
  if (typeof indexedDB === 'undefined' || typeof window === 'undefined') return;

  var _pms_idbLastHash = '';

  function _pms_simpleHash(str) {
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    }
    return hash;
  }

  function _pms_readAllFromStore(db, storeName) {
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction(storeName, 'readonly');
        var store = tx.objectStore(storeName);
        var result = {};
        var cursorReq = store.openCursor();
        cursorReq.onsuccess = function() {
          var cursor = cursorReq.result;
          if (cursor) {
            result[cursor.key] = cursor.value;
            cursor.continue();
          } else {
            resolve(result);
          }
        };
        cursorReq.onerror = function() { resolve(result); };
      } catch(e) { resolve({}); }
    });
  }

  function _pms_pollIDB() {
    try {
      var req = indexedDB.open('playmimi_save', 1);
      req.onsuccess = function() {
        var db = req.result;

        if (!db.objectStoreNames.contains('data') || !db.objectStoreNames.contains('assets')) {
          db.close();
          return;
        }

        Promise.all([
          _pms_readAllFromStore(db, 'data'),
          _pms_readAllFromStore(db, 'assets')
        ]).then(function(results) {
          db.close();
          var snapshot = { data: results[0], assets: results[1] };
          var json = JSON.stringify(snapshot);
          var hash = _pms_simpleHash(json);

          if (hash !== _pms_idbLastHash) {
            _pms_idbLastHash = hash;
            window.parent.postMessage({
              type: '${INDEXEDDB_SYNC_MESSAGE_TYPE}',
              data: snapshot
            }, '*');
          }
        }).catch(function() { db.close(); });
      };
      req.onerror = function() {};
    } catch(e) {}
  }

  // 等 restore 完成后再开始轮询
  (window._pms_idbReady || Promise.resolve()).then(function() {
    setInterval(_pms_pollIDB, 5000);
  });
})();
`;
}
