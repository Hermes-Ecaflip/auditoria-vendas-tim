// ARMAZENAMENTO LOCAL: histórico e metadados das auditorias no IndexedDB.
(() => {
  const databaseName = "telecel-auditoria-local";
  const databaseVersion = 2;
  const migrationMarkerId = "__audit_meta_migration_v2__";
  let databasePromise;
  let migrationPromise;

  // Prepara os dados resumidos usados na lista de auditorias salvas.
  function summarize(audit) {
    return {
      id: String(audit.id || ""),
      createdAt: String(audit.createdAt || ""),
      updatedAt: String(audit.updatedAt || ""),
      status: String(audit.status || "idle"),
      resultCount: Array.isArray(audit.results) ? audit.results.length : 0,
      situation: audit.situation || null
    };
  }

  // Atualiza metadados antigos para a estrutura atual sem apagar os resultados.
  function migrateMetadata(db) {
    if (migrationPromise) return migrationPromise;
    migrationPromise = new Promise((resolve, reject) => {
      let transaction;
      try {
        transaction = db.transaction(["audits", "auditMeta"], "readwrite");
      } catch (error) {
        migrationPromise = null;
        reject(error);
        return;
      }
      const metadata = transaction.objectStore("auditMeta");
      const markerRequest = metadata.get(migrationMarkerId);
      markerRequest.onsuccess = () => {
        if (markerRequest.result) return;
        const cursorRequest = transaction.objectStore("audits").openCursor();
        cursorRequest.onsuccess = event => {
          const cursor = event.target.result;
          if (!cursor) {
            metadata.put({ id: migrationMarkerId, updatedAt: new Date().toISOString() });
            return;
          }
          const audit = cursor.value;
          if (audit && audit.id) metadata.put(summarize(audit));
          cursor.continue();
        };
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => {
        migrationPromise = null;
        reject(transaction.error || new Error("Falha ao indexar o histórico local."));
      };
      transaction.onabort = () => {
        migrationPromise = null;
        reject(transaction.error || new Error("A indexação do histórico local foi cancelada."));
      };
    });
    return migrationPromise;
  }

  // Abre ou cria o banco IndexedDB usado para persistência local.
  function database() {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("audits")) db.createObjectStore("audits", { keyPath: "id" });
        if (!db.objectStoreNames.contains("auditMeta")) db.createObjectStore("auditMeta", { keyPath: "id" });
        // A migração dos registros antigos é feita depois que o banco abre,
        // para não manter a abertura do WebView bloqueada pelo onupgradeneeded.
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
        // Começa a construir o índice leve fora do caminho crítico da abertura.
        migrateMetadata(db).catch(error => console.warn("Não foi possível indexar o histórico local.", error));
      };
      request.onerror = () => {
        databasePromise = null;
        reject(request.error || new Error("Não foi possível abrir o histórico local."));
      };
      request.onblocked = () => reject(new Error("Feche outras janelas do Both para atualizar o histórico local."));
    });
    return databasePromise;
  }

  // Espera a migração do banco terminar antes de continuar.
  async function awaitMetadataMigration() {
    await database();
    if (migrationPromise) await migrationPromise;
  }

  // Executa uma operação dentro de uma transação do IndexedDB.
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

  // Salva uma auditoria nova ou atualiza uma auditoria existente.
  async function save(audit) {
    await awaitMetadataMigration();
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

  // CONTROLE DE CORREÇÃO: banco separado, para não mudar a versão do banco do histórico (uma versão anterior do
  // app continua abrindo o histórico). Guarda só números de pacote/pedido/protocolo e o que a pessoa anotou.
  let followupPromise;
  function followupDatabase() {
    followupPromise = followupPromise || new Promise((resolve, reject) => {
      const request = indexedDB.open("telecel-auditoria-correcoes", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("followups", { keyPath: "id" });
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
      request.onerror = () => { followupPromise = null; reject(request.error || new Error("Não foi possível abrir o controle de correção.")); };
    });
    return followupPromise;
  }
  async function saveFollowups(records) {
    const db = await followupDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("followups", "readwrite");
      records.forEach(record => transaction.objectStore("followups").put(record));
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("Falha ao salvar a correção."));
    });
  }
  async function listFollowups() {
    const db = await followupDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction("followups", "readonly").objectStore("followups").getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error("Falha ao ler as correções."));
    });
  }

  // Auditoria salva por versão anterior não tem a situação no índice: completa sem regravar a auditoria.
  const saveSituation = (record, situation) => transact("auditMeta", "readwrite", store => store.put({ ...record, situation }));

  // TABELA DE PREÇOS DA TIM: uma por semana, pela data de início. Só preços de produto, sem dado de venda ou cliente.
  let pricePromise;
  function priceDatabase() {
    pricePromise = pricePromise || new Promise((resolve, reject) => {
      const request = indexedDB.open("telecel-tabela-tim", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("tables", { keyPath: "start" });
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
      request.onerror = () => { pricePromise = null; reject(request.error || new Error("Não foi possível abrir a tabela de preços.")); };
    });
    return pricePromise;
  }
  async function priceTables(table) {
    const db = await priceDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("tables", table ? "readwrite" : "readonly"), store = transaction.objectStore("tables");
      if (table) store.put(table);
      const request = store.getAll();
      transaction.oncomplete = () => resolve(request.result || []);
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("Falha ao guardar a tabela de preços."));
    });
  }

  window.TelecelAuditStore = {
    save, saveFollowups, listFollowups, saveSituation, priceTables,
    // A listagem do seletor lê apenas metadados; não carrega todas as vendas antigas.
    list: async () => {
      await awaitMetadataMigration();
      return (await transact("auditMeta", "readonly", store => store.getAll()) || [])
        .filter(record => record.id !== migrationMarkerId)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 100);
    },
    get: id => transact("audits", "readonly", store => store.get(id))
  };
})();
