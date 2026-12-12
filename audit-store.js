(() => {
  const databaseName = "telecel-auditoria-local";
  const databaseVersion = 2;
  let databasePromise;

  function summarize(audit) {
    return {
      id: String(audit.id || ""),
      createdAt: String(audit.createdAt || ""),
      updatedAt: String(audit.updatedAt || ""),
      status: String(audit.status || "idle"),
      resultCount: Array.isArray(audit.results) ? audit.results.length : 0
    };
  }

  function database() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        const transaction = request.transaction;
        const audits = db.objectStoreNames.contains("audits")
          ? transaction.objectStore("audits")
          : db.createObjectStore("audits", { keyPath: "id" });
        const metadata = db.objectStoreNames.contains("auditMeta")
          ? transaction.objectStore("auditMeta")
          : db.createObjectStore("auditMeta", { keyPath: "id" });

        // Migra a base antiga uma única vez, guardando no índice apenas
        // metadados leves. Os resultados grandes continuam preservados em "audits".
        const cursorRequest = audits.openCursor();
        cursorRequest.onsuccess = event => {
          const cursor = event.target.result;
          if (!cursor) return;
          const audit = cursor.value;
          if (audit && audit.id) metadata.put(summarize(audit));
          cursor.continue();
        };
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        databasePromise = null;
        reject(request.error || new Error("Não foi possível abrir o histórico local."));
      };
      request.onblocked = () => reject(new Error("Feche outras janelas do Both para atualizar o histórico local."));
    });
    return databasePromise;
  }

  function transact(storeName, mode, operation) {
    return database().then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("Falha no histórico local."));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Falha no histórico local."));
      transaction.onabort = () => reject(transaction.error || new Error("A gravação do histórico local foi cancelada."));
    }));
  }

  async function save(audit) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(["audits", "auditMeta"], "readwrite");
      transaction.objectStore("audits").put(audit);
      transaction.objectStore("auditMeta").put(summarize(audit));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("Falha ao salvar a auditoria local."));
      transaction.onabort = () => reject(transaction.error || new Error("A gravação da auditoria local foi cancelada."));
    });
  }

  window.TelecelAuditStore = {
    save,
    // A listagem do seletor lê apenas metadados; não carrega todas as vendas antigas.
    list: async () => (await transact("auditMeta", "readonly", store => store.getAll()) || [])
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, 100),
    get: id => transact("audits", "readonly", store => store.get(id))
  };
})();
