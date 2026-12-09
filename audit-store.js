(() => {
  const databaseName = "telecel-auditoria-local";
  let databasePromise;

  function database() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("audits")) db.createObjectStore("audits", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Não foi possível abrir o histórico local."));
    });
    return databasePromise;
  }

  async function transact(mode, operation) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("audits", mode);
      const request = operation(transaction.objectStore("audits"));
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("Falha no histórico local."));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Falha no histórico local."));
      transaction.onabort = () => reject(transaction.error || new Error("A gravação do histórico local foi cancelada."));
    });
  }

  window.TelecelAuditStore = {
    save: audit => transact("readwrite", store => store.put(audit)),
    list: async () => (await transact("readonly", store => store.getAll()) || []).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
    get: id => transact("readonly", store => store.get(id))
  };
})();
