/* IndexedDB: cada série ou cadastro é gravado numa única transação. */
(function (global) {
  'use strict';
  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('ta25n-lab-series', 1);
      request.onupgradeneeded = () => ['series', 'standards', 'thermostats'].forEach(name => request.result.createObjectStore(name, { keyPath: 'id' }));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Feche outras abas para atualizar o armazenamento.'));
    });
  }
  async function transaction(store, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      let request;
      const tx = db.transaction(store, mode);
      tx.oncomplete = () => { const value = request && request.result; db.close(); resolve(value); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Transação cancelada.')); };
      try { request = action(tx.objectStore(store)); } catch (error) { tx.abort(); db.close(); reject(error); }
    });
  }
  global.TASeriesStore = {
    put: (store, record) => transaction(store, 'readwrite', s => s.put(record)),
    get: (store, id) => transaction(store, 'readonly', s => s.get(id)),
    list: store => transaction(store, 'readonly', s => s.getAll()),
    remove: (store, id) => transaction(store, 'readwrite', s => s.delete(id))
  };
})(window);
