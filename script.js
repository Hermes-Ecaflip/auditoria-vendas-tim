// CONTROLADOR PRINCIPAL: importação, auditoria, CBCF, painel e exportação.
(() => {
  // ============================================================
  // 1. UTILITÁRIOS, BIBLIOTECA EXCEL E PREFERÊNCIAS VISUAIS
  // ============================================================
  const $ = (selector, root = document) => root.querySelector(selector);
  let xlsxLoadPromise = null;
  // Carrega a biblioteca Excel sob demanda, apenas quando uma exportação é necessária.
  function ensureXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (xlsxLoadPromise) return xlsxLoadPromise;
    xlsxLoadPromise = new Promise((resolve, reject) => {
      const library = document.createElement("script");
      library.src = "./xlsx-js-style.bundle.js?v=lazy-20261212";
      library.async = true;
      library.onload = () => window.XLSX
        ? resolve(window.XLSX)
        : reject(new Error("A biblioteca Excel foi carregada, mas não ficou disponível."));
      library.onerror = () => reject(new Error("Não foi possível carregar a biblioteca Excel."));
      document.head.appendChild(library);
    }).catch(error => {
      xlsxLoadPromise = null;
      throw error;
    });
    return xlsxLoadPromise;
  }
  const themeButton = $("#theme-toggle");
  // Aplica o tema visual selecionado na interface.
  function applyTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    if (themeButton) {
      themeButton.setAttribute("aria-pressed", String(dark));
      themeButton.setAttribute("aria-label", dark ? "Ativar tema claro" : "Ativar tema escuro");
      const icon = themeButton.querySelector(".theme-toggle-icon");
      const label = themeButton.querySelector(".theme-toggle-label");
      if (icon) icon.textContent = dark ? "☀" : "☾";
      if (label) label.textContent = dark ? "Claro" : "Escuro";
    }
  }
  let savedTheme = "light";
  try { savedTheme = localStorage.getItem("telecel-theme") || "light"; } catch (_) {}
  applyTheme(savedTheme);
  let themeTransitionTimer;
  themeButton?.addEventListener("click", () => {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.classList.add("theme-animating");
    applyTheme(next);
    try { localStorage.setItem("telecel-theme", next); } catch (_) {}
    window.clearTimeout(themeTransitionTimer);
    themeTransitionTimer = window.setTimeout(() => root.classList.remove("theme-animating"), 700);
  });
  const state = { datasysFile: null, thallesFile: null, datasys: [], datasysAllRows: [], thalles: [], thallesAllRows: [], pendingRows: [], results: [], duplicateRecords: [], sourceSummary: {}, cbcfByGsm: {}, analyzed: false, selectedSale: null, category: "all", search: "", visibleLimit: 100, filters: { store: "", seller: "", status: "", gsm: "", protocol: "", operation: "", origin: "" }, auditId: null, auditStatus: "idle", auditCreatedAt: null, auditRevision: 1 };
  // ============================================================
  // 2. CONEXÃO COM A API CENTRAL E AUTENTICAÇÃO
  // ============================================================
  const auditStore = window.TelecelAuditStore;
  const centralMeta = document.querySelector('meta[name="both-central-api"]');
  const centralUrlInput = $("#central-api-url");
  let centralApiBase = (centralMeta?.content || "").trim().replace(/\/+$/, "");
  let centralToken = "";
  let centralShopId = "";
  let centralSyncTail = Promise.resolve();
  try {
    centralApiBase = localStorage.getItem("telecel-central-api") || centralApiBase;
    centralToken = sessionStorage.getItem("telecel-central-token") || "";
    centralShopId = localStorage.getItem("telecel-central-shop") || "";
  } catch (_) {}
  if (centralUrlInput) centralUrlInput.value = centralApiBase;
  // Atualiza a mensagem de conexão com o serviço central.
  function setCentralStatus(message, isError = false) {
    const target = $("#central-auth-status");
    if (target) {
      target.textContent = message;
      target.style.color = isError ? "#c83f42" : "";
    }
  }
  // Padroniza as chamadas HTTP feitas à API central.
  async function centralRequest(path, options = {}) {
    const base = (centralUrlInput?.value || centralApiBase).trim().replace(/\/+$/, "");
    if (!base) throw new Error("Informe a URL do servidor Both.");
    centralApiBase = base;
    const headers = { ...(options.headers || {}) };
    if (centralToken) headers.Authorization = "Bearer " + centralToken;
    if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, { ...options, headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "Falha no servidor Both (HTTP " + response.status + ")");
    return payload;
  }
  // Carrega as lojas disponíveis para o usuário autenticado.
  async function loadCentralShops() {
    const shops = await centralRequest("/api/shops");
    const select = $("#central-shop");
    if (!select) return;
    select.replaceChildren(new Option(shops.length ? "Selecione sua loja" : "Nenhuma loja atribuída", ""));
    shops.forEach(shop => select.add(new Option(shop.name, shop.id)));
    const saved = shops.some(shop => shop.id === centralShopId) ? centralShopId : (shops.length === 1 ? shops[0].id : "");
    select.value = saved;
    centralShopId = saved;
    select.disabled = !shops.length;
    if (saved) localStorage.setItem("telecel-central-shop", saved);
  }
  // Autentica o usuário e inicia uma sessão na API central.
  async function establishCentralSession() {
    centralApiBase = (centralUrlInput?.value || "").trim().replace(/\/+$/, "");
    if (!centralApiBase) throw new Error("Informe a URL do servidor Both.");
    const api = centralApiBase;
    const login = await fetch(api + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("#central-email")?.value || "", password: $("#central-password")?.value || "" })
    });
    const payload = await login.json().catch(() => ({}));
    if (!login.ok) throw new Error(payload.detail || "Não foi possível entrar no Both.");
    centralToken = payload.access_token;
    sessionStorage.setItem("telecel-central-token", centralToken);
    localStorage.setItem("telecel-central-api", centralApiBase);
    await loadCentralShops();
    $("#central-password").value = "";
    $("#central-logout").hidden = false;
    $("#central-login-toggle").textContent = payload.user?.email || "Both conectado";
    setCentralStatus("Acesso confirmado. Selecione a loja desta auditoria.");
  }
  // Tenta recuperar uma sessão central já existente.
  async function restoreCentralSession() {
    if (!centralToken || !centralApiBase) return;
    try {
      const user = await centralRequest("/api/auth/me");
      await loadCentralShops();
      $("#central-logout").hidden = false;
      $("#central-login-toggle").textContent = user.email;
      setCentralStatus("Sessão Both restaurada.");
    } catch (_) {
      centralToken = "";
      sessionStorage.removeItem("telecel-central-token");
      setCentralStatus("Sessão Both expirada. Entre novamente.", true);
    }
  }
  $("#central-login-toggle")?.addEventListener("click", () => {
    const panel = $("#central-login-panel");
    if (panel) panel.hidden = !panel.hidden;
  });
  $("#central-login-submit")?.addEventListener("click", async () => {
    const button = $("#central-login-submit");
    button.disabled = true;
    try { await establishCentralSession(); }
    catch (error) { setCentralStatus(error.message, true); }
    finally { button.disabled = false; }
  });
  $("#central-shop")?.addEventListener("change", event => {
    centralShopId = event.target.value;
    try { localStorage.setItem("telecel-central-shop", centralShopId); } catch (_) {}
    setCentralStatus(centralShopId ? "Loja selecionada para novas auditorias." : "Selecione uma loja para sincronizar auditorias.");
  });
  $("#central-logout")?.addEventListener("click", () => {
    centralToken = ""; centralShopId = "";
    sessionStorage.removeItem("telecel-central-token");
    $("#central-shop").replaceChildren(new Option("Entre para selecionar a loja", ""));
    $("#central-shop").disabled = true;
    $("#central-logout").hidden = true;
    $("#central-login-toggle").textContent = "Entrar no Both";
    setCentralStatus("Sessão encerrada.");
  });
  restoreCentralSession();

  // ============================================================
  // 3. SALVAMENTO, HISTÓRICO E RETOMADA DE AUDITORIAS
  // ============================================================
  const makeAuditId = () => window.crypto?.randomUUID ? window.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  // Monta o objeto completo que representa a auditoria atual.
  function auditRecord() {
    const createdAt = state.auditCreatedAt || new Date().toISOString();
    const duplicates = state.duplicateRecords.map(item => {
      const row = item.original || {};
      return { source: item.source, sourceSheet: item.sourceSheet, sourceRow: item.sourceRow,
        packageKey: item.packageKey, conflictFields: item.conflictFields || [], reason: item.reason, gsm: row.gsm || "",
        protocol: row.transactionId || row.saleId || "", operation: row.operation || row.modality || "",
        status: row.status || "" };
    });
    return { id: state.auditId, createdAt, updatedAt: new Date().toISOString(), status: state.auditStatus, revision: state.auditRevision, durationSeconds: Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 1000)), files: [state.datasysFile?.name, state.thallesFile?.name].filter(Boolean), results: state.results, cbcfByGsm: state.cbcfByGsm, sourceSummary: state.sourceSummary, duplicateRecords: duplicates };
  }
  // Salva o estado atual da auditoria no armazenamento local.
  async function persistAudit() {
    if (!auditStore || !state.auditId || !state.results.length) return;
    try { await auditStore.save(auditRecord()); await refreshAuditHistory(false); }
    catch (error) { console.warn("Não foi possível salvar o checkpoint local da auditoria.", error); }
    if (centralToken && centralShopId) {
      centralSyncTail = centralSyncTail.then(syncCentralAudit).catch(error => {
        console.warn("Não foi possível sincronizar a auditoria central.", error);
        setCentralStatus("Auditoria salva localmente; sincronização central falhou: " + error.message, true);
      });
    }
  }
  const centralSyncedAudits = new Set();
  const centralUploadedFiles = new Set();
  // Sincroniza o estado da auditoria com o serviço central.
  async function syncCentralAudit() {
    if (!centralToken || !centralShopId || !state.auditId) return;
    const rows = state.results;
    const summary = {
      total: rows.length,
      approved: rows.filter(row => resultState(row).released).length,
      rejected: rows.filter(row => categoryOf(row) === "error").length,
      pending: rows.filter(row => categoryOf(row) === "pending").length,
      errors: rows.filter(row => row.cbcfSaleCheck?.status === "cbcf_lookup_error").length
    };
    state.auditRevision = Math.max(1, Number(state.auditRevision || 1));
    if (centralSyncedAudits.has(state.auditId)) state.auditRevision += 1;
    const record = { status: state.auditStatus, total_sales: rows.length, duration_seconds: auditRecord().durationSeconds, summary, results: rows, revision: state.auditRevision };
    if (!centralSyncedAudits.has(state.auditId)) {
      try {
        const created = await centralRequest("/api/audits", { method: "POST", body: JSON.stringify({ id: state.auditId, shop_id: centralShopId, ...record }) });
        if (Number(created.revision)) state.auditRevision = Number(created.revision);
      } catch (error) {
        if (!/409|já existe/i.test(error.message)) throw error;
        await centralRequest("/api/audits/" + encodeURIComponent(state.auditId));
        await centralRequest("/api/audits/" + encodeURIComponent(state.auditId), { method: "PUT", body: JSON.stringify(record) });
      }
      centralSyncedAudits.add(state.auditId);
    } else {
      await centralRequest("/api/audits/" + encodeURIComponent(state.auditId), { method: "PUT", body: JSON.stringify(record) });
    }
    for (const file of [state.datasysFile, state.thallesFile]) {
      if (!file) continue;
      const key = state.auditId + ":" + file.name + ":" + file.size + ":" + file.lastModified;
      if (centralUploadedFiles.has(key)) continue;
      const body = new FormData();
      body.append("file", file, file.name);
      await centralRequest("/api/audits/" + encodeURIComponent(state.auditId) + "/files", { method: "POST", body });
      centralUploadedFiles.add(key);
    }
    setCentralStatus("Auditoria sincronizada no servidor central.");
  }
  // Atualiza a lista de auditorias locais e centralizadas.
  async function refreshAuditHistory(selectCurrent = true) {
    if (!auditStore) return;
    try {
      const records = await auditStore.list();
      const select = $("#audit-history");
      if (!select) return records;
      select.replaceChildren(new Option("Auditoria atual", ""));
      records.filter(record => record.id !== state.auditId).forEach(record => {
        const date = new Date(record.updatedAt || record.createdAt);
        const statusLabel = record.status === "complete" ? "concluída" : record.status === "review" ? "revisão necessária" : ["running", "paused"].includes(record.status) ? "interrompida" : "pendente";
        const label = (Number.isNaN(date.getTime()) ? "Auditoria" : date.toLocaleString("pt-BR")) + " · " + statusLabel + " · " + (record.resultCount ?? record.results?.length ?? 0) + " vendas";
        select.add(new Option(label, record.id));
      });
      if (centralToken) {
        try {
          const remoteRecords = await centralRequest("/api/audits");
          const localIds = new Set(records.map(record => record.id));
          remoteRecords.forEach(record => {
            if (record.id === state.auditId || localIds.has(record.id)) return;
            const date = new Date(record.updated_at || record.created_at);
            const label = (Number.isNaN(date.getTime()) ? "Auditoria central" : date.toLocaleString("pt-BR")) +
              " · " + (record.status === "complete" ? "concluída" : record.status === "review" ? "revisão necessária" : "central") +
              " · " + (record.total_sales || 0) + " vendas · servidor";
            select.add(new Option(label, record.id));
          });
        } catch (error) {
          console.warn("Não foi possível carregar o histórico central do Both.", error);
        }
      }
      if (selectCurrent) select.value = state.auditId || "";
      updateResumeButton();
      return records;
    } catch (error) {
      console.warn("Não foi possível carregar o histórico local.", error);
      return [];
    }
  }
  // Atualiza a disponibilidade do botão de retomada.
  function updateResumeButton() {
    const button = $("#resume-audit");
    if (!button) return;
    const remaining = hasResumableAuditRows();
    button.hidden = !state.analyzed || !remaining || state.auditStatus === "running";
  }
  // Verifica se ainda existem registros que podem ser processados.
  function hasResumableAuditRows() {
    // Só é retomável uma venda que passou pelos critérios para consulta CBCF.
    // Linhas sem liberação, vínculo, data ou referência contratual ficam para revisão,
    // não devem deixar a auditoria aparentando estar interrompida.
    return window.TelecelAuditMatch.filterEligibleCbcfSales(state.results).some(row => {
      const gsm = digits(row.gsm), check = row.cbcfSaleCheck?.status;
      return !["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(check)
        && !["completed", "no_contract_found"].includes(state.cbcfByGsm[gsm]?.status);
    });
  }
  // Calcula os totais de registros por etapa da auditoria.
  function auditProgressCounts() {
    const pending = state.results.filter(row => categoryOf(row) === "pending").length;
    const rejected = state.results.filter(row => categoryOf(row) === "error").length;
    const released = state.results.filter(row => categoryOf(row) === "released").length;
    const cbcfPending = state.results.filter(row => row.cbcfRequired &&
      !["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(row.cbcfSaleCheck?.status)).length;
    return { total: state.results.length, pending, rejected, released, cbcfPending };
  }
  // Define o status final com base nas pendências.
  function finalAuditStatus(pendingReview) {
    if (hasResumableAuditRows()) return "paused";
    return pendingReview ? "review" : "complete";
  }
  // Define a etapa final apresentada ao usuário.
  function finalAuditStage(pendingReview, pendingCbcf = 0) {
    if (hasResumableAuditRows()) {
      return "Arquivos conciliados. " + pendingReview +
        " registro(s) continuam pendentes para revisão; " + pendingCbcf +
        " consulta(s) CBCF podem ser retomadas.";
    }
    if (pendingReview) {
      return "Conciliação e consultas encerradas. " + pendingReview +
        " registro(s) continuam pendentes para revisão manual; " + pendingCbcf +
        " venda(s) ainda não têm vigência CBCF confirmada.";
    }
    return "Conciliação e validações concluídas. Não há registros pendentes.";
  }
  // Reaproveita consultas CBCF já salvas para evitar consultas repetidas.
  function reconcileCachedCbcf() {
    const gsmCounts = new Map();
    state.results.forEach(row => {
      const gsm = digits(row.gsm);
      if (gsm.length >= 10 && gsm.length <= 13) gsmCounts.set(gsm, (gsmCounts.get(gsm) || 0) + 1);
    });
    state.results.forEach(row => {
      const gsm = digits(row.gsm), evidence = state.cbcfByGsm[gsm];
      if (!row.cbcfRequired || row.transactionMatched !== true || !evidence || row.contract || row.contractAmbiguous || row.saleDateAmbiguous ||
          gsmCounts.get(gsm) !== 1 || !row.saleDate) return;
      if (["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(row.cbcfSaleCheck?.status)) return;
      if (Number(evidence.contractsAvailable) !== 1 || !Array.isArray(evidence.contracts) || evidence.contracts.length !== 1) return;
      const contract = evidence.contracts[0];
      if (!contract || contract.status !== "completed") return;
      const fidelityRows = ["current", "terminated"].flatMap(tab => {
        const tables = Array.isArray(contract.fidelities?.[tab]) ? contract.fidelities[tab] : [];
        return tables.flatMap(table => Array.isArray(table.rows) ? table.rows : []);
      });
      if (!fidelityRows.length) return;
      const normHeader = value => normalize(value);
      const periods = fidelityRows.map(record => {
        let start = "", end = "";
        Object.entries(record || {}).forEach(([key, value]) => {
          const normalized = normHeader(key);
          if (["criacao", "datacriacao", "datadecriacao", "inicio", "datainicio", "iniciovigencia"].includes(normalized)) start = parseDateOnly(value);
          if (["expiracao", "dataexpiracao", "datadeexpiracao", "fim", "datafim", "fimvigencia"].includes(normalized)) end = parseDateOnly(value);
        });
        return { start, end };
      });
      if (periods.some(period => !period.start || !period.end)) return;
      const active = periods.some(period => row.saleDate >= period.start && row.saleDate <= period.end);
      const status = active ? "fidelity_active_on_sale_date" : "no_fidelity_on_sale_date";
      row.cbcfSaleCheck = {
        status,
        label: active
          ? "Vigência confirmada: GSM e venda únicos, com um único contrato CBCF localizado"
          : "Sem vigência na data: GSM e venda únicos, com um único contrato CBCF localizado",
        associationMethod: "unique_gsm_single_sale"
      };
      row.cbcf = active ? "yes" : "no";
      row.cbcfSnapshot = {
        ...(row.cbcfSnapshot || {}), status: row.cbcf,
        label: row.cbcfSaleCheck.label, saleCheckStatus: status,
        associationMethod: "unique_gsm_single_sale"
      };
      row.cbcfBatch = evidence;
      contract.associationMethod = "unique_gsm_single_sale";
      contract.matchedSaleIds = [String(row.id)];
    });
  }
  // Restaura uma auditoria salva e reconstrói seu estado na interface.
  async function restoreAudit(id) {
    if (!auditStore || !id) return;
    try {
      const record = await auditStore.get(id);
      let audit = record;
      if (!audit && centralToken) {
        const remote = await centralRequest("/api/audits/" + encodeURIComponent(id));
        audit = {
          id: remote.id, createdAt: remote.created_at, updatedAt: remote.updated_at,
          status: remote.status, durationSeconds: remote.duration_seconds || 0, files: [], results: remote.results || [],
          cbcfByGsm: Object.fromEntries((remote.results || []).filter(row => row.cbcfBatch)
            .map(row => [digits(row.gsm), row.cbcfBatch]))
        };
        centralSyncedAudits.add(audit.id);
      }
      if (!audit) return;
      state.auditId = audit.id; state.auditCreatedAt = audit.createdAt; state.auditStatus = audit.status === "running" ? "paused" : (audit.status || "paused");
      state.auditRevision = Number(audit.revision || 1);
      state.results = window.TelecelAuditMatch.filterNonAuditableAuditResults(audit.results);
      state.sourceSummary = audit.sourceSummary || {};
      state.duplicateRecords = (Array.isArray(audit.duplicateRecords) ? audit.duplicateRecords : [])
        .filter(item => !window.TelecelAuditMatch.isNonAuditableOperation(item));
      state.cbcfByGsm = audit.cbcfByGsm || {};
      reconcileCachedCbcf();
      state.analyzed = state.results.length > 0; state.datasysFile = null; state.thallesFile = null;
      state.category = "all"; state.search = ""; state.visibleLimit = 100; state.selectedSale = null;
      $("#sales-search").value = "";
      $("#import-status").textContent = (record ? "Auditoria local restaurada" : "Auditoria central restaurada") +
        (audit.files?.length ? " (" + audit.files.join(" + ") + ")" : "") + ". Resultados carregados do histórico.";
      $("#audit-progress").hidden = false;
      const counts = auditProgressCounts();
      const total = counts.total;
      $("#audit-percent").textContent = total ? "100% dos registros analisados" : "0%";
      $("#audit-progress-bar").style.width = total ? "100%" : "0%";
      $("#progress-processed").textContent = total + " / " + total + " registros analisados";
      $("#progress-pending").textContent = counts.pending + " pendentes para revisão";
      $("#progress-errors").textContent = counts.rejected + " reprovados";
      $("#progress-stage").textContent = finalAuditStage(counts.pending, counts.cbcfPending);
      updateDashboard(); await persistAudit(); await refreshAuditHistory();
    } catch (error) { console.warn("Não foi possível restaurar a auditoria local.", error); }
  }
  $("#audit-history")?.addEventListener("change", event => { if (event.target.value) restoreAudit(event.target.value); });
  $("#resume-audit")?.addEventListener("click", async () => { if (!state.analyzed) return; state.auditStatus = "running"; await persistAudit(); await startAuditBot(); });
  const aliases = {
    gsm: ["gsm", "msisdn", "numerodagms", "numerogsm", "linha", "telefone", "numerodetelefone", "numerocelular", "celular", "numero"],
    portedGsm: ["gsmportado", "numerogsmportado", "msisdnportado"],
    phone: ["telefone", "numerodetelefone", "numerocelular", "celular", "fone"],
    imei: ["imei", "imeiaparelho", "serial", "serialnumber", "numerodeserie"],
    plan: ["nomedoplano", "nomeplano", "planohabilitacao", "planohabilita", "planoantigo", "planocontratado", "pacote", "oferta", "plano"],
    seller: ["nomevendedor", "nomedovendedor", "vendedor", "consultor", "nomeconsultor", "nomedoconsultor"],
    store: ["loja", "filial", "unidade", "nomedaloja", "pontodevenda", "pdv"],
    customer: ["nomecliente", "nomedocliente", "cliente", "assinante", "nome", "titular"],
    cpfCnpj: ["cpfcnpj", "cpfcliente", "cnpjcliente", "documentodocliente", "numerodocumento", "documento", "cpf", "cnpj"],
    operation: ["operacao", "tipooperacao", "tipodevenda"],
    modality: ["modalidadedevenda", "descricaocomercial", "descricao"],
    orderType: ["tipopedido"],
    saleId: ["numeropv", "iddopacote", "idpacote", "pedido"],
    date: ["datapedido", "datadatransacao", "datadecriacao", "datavenda"],
    contract: ["numerodocontrato", "contrato"],
    productCode: ["codproduto", "codigoproduto", "codigoitem", "codigomaterial", "sku", "material"],
    productDescription: ["aparelho", "descricaocomercial", "descricaosap", "descricaodoproduto", "descricao", "produto", "nomeproduto"],
    transactionId: ["numeroordemsiebel", "numerodaordemsiebel", "protocolo"],
    accessorySerial: ["serialacessorio", "serialdoacessorio"],
    iccid: ["iccid", "serialchip", "numeroseriedochip"],
    status: ["statusdetalhado", "statustimcapture", "status", "situacao", "resultado", "andamento"]
  };
  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const clean = value => String(value ?? "").trim();
  const parseDateOnly = value => window.TelecelAuditMatch.parseDateOnly(value);
  // ============================================================
  // 4. REGRAS DE NEGÓCIO E CRUZAMENTO DATASYS × THALLES
  // ============================================================
  const evaluateFidelizationAtSaleDate = (saleDate, fidelity) => {
    const sale = parseDateOnly(saleDate);
    const start = parseDateOnly(fidelity && (fidelity.createdAt || fidelity.startDate));
    const end = parseDateOnly(fidelity && (fidelity.expiresAt || fidelity.endDate));
    if (!sale || !start || !end) return { status: "indeterminate", label: "Período não comprovado" };
    if (sale < start || sale > end) return { status: "not_active", label: "Fora da vigência na data da venda" };
    return { status: "active", label: "Vigente na data da venda" };
  };
  const isIgnored = (row, transactionRows = []) => {
    const op = [row.operation, row.modality, row.orderType].map(normalize).join(" ");
    const itemClass = classifyDatasysItem(row);
    const isChip = itemClass === "chip" || /chip|simcard/.test(op);
    if (op.includes("trocadetecnologiaesim") || op.includes("esim")) return true;
    // Pré-pago puro não entra no volume de vendas auditáveis.
    // Migração com plano de destino faturado permanece; Fit/Express também permanece,
    // mas não exigirá contrato/fidelização.
    if (window.TelecelAuditMatch.isPrepaidPlanSale(row)) return true;
    // A regra vale nas duas fontes: evita que o item de terceiro reapareça como
    // registro exclusivo do Thalles depois de ter sido excluído do Datasys.
    if (window.TelecelAuditMatch.isThirdPartyAccessorySale(row)) return true;
    if (row.source === "Thalles") return false;
    if (isChip && /ativacaopre|ativpre|prepaid|prepag/.test(op) && !row.imeiKey) return true;
    // Trocas de chip e titularidade são removidas antes da resolução de protocolo/Siebel.
    return false;
  };
  const classifyDatasysItem = item => {
    const stock = normalize(item.raw["Grupo Estoque"] || "");
    const type = normalize(item.raw["Tipo Produto"] || "");
    const label = normalize(item.modality || item.operation);
    if (stock.includes("chip") || type === "ch") return "chip";
    if (stock.includes("aparelho") || type === "ap") return "aparelho";
    if (window.TelecelAuditProducts?.isTimAccessory(item)) return "acessorio_tim";
    if (stock.includes("acessorio") || type === "ac") return "acessorio_terceiro";
    if (stock.includes("servico") || type === "sv") return "servico";
    if (stock.includes("seguro") || stock.includes("garantia") || type === "se") return "seguro/garantia";
    if (label.includes("fibra") || label.includes("ultrafibra")) return "fibra";
    return "outros";
  };
  const classifyPrimaryOperation = rows => {
    const normalized = rows.map(row => normalize([row.modality, row.operation, row.orderType].join(" "))).filter(Boolean);
    const itemClasses = new Set(rows.map(classifyDatasysItem));
    if (itemClasses.has("aparelho") && itemClasses.has("acessorio_tim")) return "Venda de aparelho e acessório TIM";
    if (itemClasses.has("aparelho")) return "Venda de aparelho";
    if (itemClasses.has("acessorio_tim")) return "Venda de acessório TIM";
    const rules = [
      ["Portabilidade Controle", value => value.includes("portabilidadecontrole")],
      ["Portabilidade Pós", value => value.includes("portabilidadepos")],
      ["Portabilidade Dependente Família", value => value.includes("portabilidadedependentefamilia")],
      ["Troca de plano", value => value.includes("trcplano") || value.includes("trocadeplano") || value.includes("mudancadeplano") || value.includes("upgrade")],
      ["Ativação Controle", value => value.includes("ativacaocontrole") || value.includes("ativcontfat")],
      ["Ativação Pós-pago", value => value.includes("ativacaopos") || value.includes("ativposfat")],
      ["Migração Pré-Pós faturado", value => value.includes("migracaoprepos") || value.includes("migrpreposfat") || value.includes("migrttpreposfat")],
      ["Migração Pré-Controle faturado", value => value.includes("migracaoprecontrole") || value.includes("migrprecontfat") || value.includes("migrttprecontfat")],
      ["Migração Pré-Pós Express", value => value.includes("migrpreposexp")],
      ["Migração Pré-Controle Express", value => value.includes("migrprecontexp")],
      ["Ativação Express", value => value.includes("ativposexp") || value.includes("ativcontexp")],
      ["Ativação Pré-pago", value => value.includes("ativacaopre") || value.includes("ativpre")],
      ["Dependente Família", value => value.includes("dependentefamilia")]
    ];
    for (const [label, test] of rules) if (normalized.some(test)) return label + " (modalidade Datasys/Thales)";
    if (normalized.length && normalized.every(value => value.includes("vendadeacessorio"))) return "Venda de acessório";
    if (normalized.length && normalized.every(value => value.includes("trocadechip") || value.includes("trcchip"))) return "Troca de chip isolada";
    return "Não classificada — análise manual";
  };
  const getValue = (row, key) => clean(row[key]);
  const isPortability = item => window.TelecelAuditMatch.isPortabilityOperation(item);
  const requiresPlanCheck = item => {
    // Quando a linha representa aparelho/acessório, a venda auditada é o produto.
    // Não comparar nem reprovar o plano que veio associado à operação do produto.
    if (window.TelecelAuditMatch.isDeviceOrAccessorySale(item)) return false;
    const label = normalize([item.modality, item.operation, item.orderType].join(" "));
    return ["ativacao","ativposfat","ativcontfat","portabilidade","migracao","migrpre","upgrade","trcplano","trocadeplano","mudancadeplano"].some(term => label.includes(term));
  };
  const compareOperationFields = (datasysRows, thallesRows) => {
    const portabilityRows = datasysRows.filter(isPortability);
    const portabilityMissingPortedGsm = portabilityRows.some(item => !item.portedGsmKey);
    const gsmEntries = datasysRows.map(item => ({
      value: isPortability(item) ? item.portedGsmKey : item.gsmKey,
      kind: isPortability(item) ? "GSM Portado" : "GSM"
    })).filter(item => item.value);
    const thallesGsms = [...new Set(thallesRows.map(item => item.gsmKey).filter(Boolean))];
    const dsGsms = [...new Set(gsmEntries.map(item => item.value))];
    const gsmApplicable = gsmEntries.length > 0;
    // O número provisório da venda e o número portado do contrato não são divergência.
    const gsmStatus = portabilityMissingPortedGsm
      ? "não aplicável"
      : (!thallesRows.length || !gsmApplicable || !thallesGsms.length
        ? "sem dados"
        : (dsGsms.length === thallesGsms.length && dsGsms.every(value => thallesGsms.includes(value)) ? "confere" : "diverge"));
    const planRows = datasysRows.filter(requiresPlanCheck);
    const dsPlans = [...new Set(planRows.map(item => item.planKey).filter(Boolean))];
    const thPlans = [...new Set(thallesRows.map(item => item.planKey).filter(Boolean))];
    const planStatus = !planRows.length
      ? "não aplicável"
      : (!thallesRows.length || !dsPlans.length || !thPlans.length
        ? "sem dados"
        : (dsPlans.length === thPlans.length && dsPlans.every(value => thPlans.includes(value)) ? "confere" : "diverge"));

    // Serial é evidência por tipo de item: aparelho (Datasys Serial ↔ Thalles IMEI)
    // e acessório (Datasys Serial ↔ Thalles Serial Acessório). Nunca cruzar os dois.
    const deviceRows = datasysRows.filter(item => classifyDatasysItem(item) === "aparelho");
    const accessoryRows = datasysRows.filter(item => classifyDatasysItem(item) === "acessorio_tim");
    const dsImeis = [...new Set(deviceRows.map(item => item.imeiKey).filter(Boolean))];
    const thImeis = [...new Set(thallesRows.map(item => item.imeiKey).filter(Boolean))];
    const dsAccessorySerials = [...new Set(accessoryRows.map(item => normalize(item.imei)).filter(Boolean))];
    const thAccessorySerials = [...new Set(thallesRows.map(item => item.accessorySerialKey).filter(Boolean))];
    const serialApplicable = deviceRows.length > 0 || accessoryRows.length > 0;
    const serialDataMissing = (deviceRows.length > 0 && (!dsImeis.length || !thImeis.length)) ||
      (accessoryRows.length > 0 && (!dsAccessorySerials.length || !thAccessorySerials.length));
    const serialMatches = (deviceRows.length === 0 || (dsImeis.length === thImeis.length && dsImeis.every(value => thImeis.includes(value)))) &&
      (accessoryRows.length === 0 || (dsAccessorySerials.length === thAccessorySerials.length && dsAccessorySerials.every(value => thAccessorySerials.includes(value))));
    const serialStatus = !serialApplicable
      ? "não aplicável"
      : (!thallesRows.length || serialDataMissing ? "sem dados" : (serialMatches ? "confere" : "diverge"));

    return {
      gsmStatus,
      gsmKind: portabilityMissingPortedGsm
        ? "GSM provisório (portabilidade)"
        : ([...new Set(gsmEntries.map(item => item.kind))].join(" / ") || "não aplicável"),
      gsmDatasysCount: dsGsms.length,
      gsmThallesCount: thallesGsms.length,
      planStatus,
      planDatasysCount: dsPlans.length,
      planThallesCount: thPlans.length,
      serialStatus,
      serialDeviceDatasysCount: dsImeis.length,
      serialDeviceThallesCount: thImeis.length,
      serialAccessoryDatasysCount: dsAccessorySerials.length,
      serialAccessoryThallesCount: thAccessorySerials.length
    };
  };
  const findColumn = (headers, kind) => {
    const normalized = headers.map(header => normalize(header));
    const strictHeader = window.TelecelAuditMatch.resolveSemanticHeader(headers, kind);
    if (strictHeader) return strictHeader;
    // Não usar aproximação parcial para dados semânticos.
    // "Tipo de cliente" não é nome, "ID do pacote" não é plano,
    // e "Usuário criador do pacote" não é nome do vendedor.
    if (["customer", "plan", "seller", "productCode", "productDescription"].includes(kind)) return null;
    const choices = aliases[kind] || [];
    for (const choice of choices) {
      const exact = normalized.findIndex(value => value === choice);
      if (exact >= 0) return headers[exact];
    }
    for (const choice of choices) {
      const partial = normalized.findIndex(value => value.includes(choice));
      if (partial >= 0) return headers[partial];
    }
    return null;
  };
  // Converte uma matriz de células em linhas padronizadas com cabeçalhos.
  function convertSheet(matrix, source, sheetName = "", sourceOffset = 0) {
    const rows = matrix.filter(row => Array.isArray(row) && row.some(cell => clean(cell) !== ""));
    if (rows.length < 2) throw new Error("O arquivo não contém linhas suficientes para leitura.");
    let headerIndex = 0, bestScore = -1;
    rows.slice(0, 12).forEach((row, index) => {
      const headerText = row.map(normalize);
      const score = ["gsm","telefone","imei","plano","vendedor","loja","cliente"].filter(key => headerText.some(cell => cell === key || cell.includes(key))).length;
      if (score > bestScore) { bestScore = score; headerIndex = index; }
    });
    const headers = rows[headerIndex].map((cell, index) => clean(cell) || "coluna_" + (index + 1));
    const columns = {};
    Object.keys(aliases).forEach(key => columns[key] = findColumn(headers, key));
    if (columns.store && /^(codigo|id).*loja/.test(normalize(columns.store))) columns.store = null;
    const storeCodeHeader = source === "Thalles" ? headers.find(header => ["codigodaloja", "iddaloja", "codigopdv", "idpdv"].includes(normalize(header))) : null;
    if (!columns.gsm) columns.gsm = columns.phone;
    const documentColumns = window.TelecelAuditMatch.customerDocumentColumns(headers);
    const parsed = rows.slice(headerIndex + 1).map((values, sourceIndex) => {
      const raw = {};
      headers.forEach((header, index) => raw[header] = values[index] ?? "");
      const item = { raw, source };
      Object.keys(columns).forEach(key => item[key] = columns[key] ? clean(raw[columns[key]]) : "");
      item.productCode = columns.productCode ? digits(raw[columns.productCode]) : "";
      item.productDescription = columns.productDescription ? clean(raw[columns.productDescription]) : "";
      item.storeCode = storeCodeHeader ? clean(raw[storeCodeHeader]) : "";
      if (!item.imei && item.iccid) item.imei = item.iccid;
      item.sheetRow = headerIndex + sourceIndex + 2;
      item.sourceRow = sourceOffset + item.sheetRow;
      item.sourceSheet = sheetName;
      item.saleDateISO = parseDateOnly(item.date);
      item.gsmKey = digits(item.gsm);
      const document = window.TelecelAuditMatch.customerDocumentValues(raw, documentColumns);
      item.cpfCnpjKey = document.key;
      item.cpfCnpjAmbiguous = document.ambiguous;
      item.cpfCnpj = item.cpfCnpjKey;
      item.portedGsmKey = digits(item.portedGsm);
      const serialContext = source !== "Thalles"
        ? classifyDatasysItem(item)
        : (/aparelho|smartphone|celular/.test(normalize(item.operation + " " + item.modality)) ? "aparelho" : "");
      item.serialType = window.TelecelAuditMatch.classifySerialIdentifier(item.imei, serialContext);
      item.iccidKey = digits(item.iccid) || (item.serialType === "iccid" ? digits(item.imei) : "");
      item.imeiKey = item.serialType === "iccid" ? "" : digits(item.imei);
      item.transactionKey = digits(item.transactionId);
      item.accessorySerialKey = normalize(item.accessorySerial);
      item.planKey = normalize(item.plan);
      return item;
    }).filter(item => Object.values(item.raw).some(value => clean(value) !== ""));
    const ignoredRows = parsed.filter(item => {
      const siblings = item.transactionKey
        ? parsed.filter(other => other !== item && other.transactionKey === item.transactionKey)
        : [];
      return isIgnored(item, siblings);
    });
    const candidates = parsed.filter(item => !ignoredRows.includes(item));
    const valid = candidates.filter(item => item.gsmKey);
    const pending = candidates.filter(item => !item.gsmKey);
    return { rows: valid, pending, allRows: candidates, columns, totalRead: parsed.length, ignored: ignoredRows.length };
  }
  // Lê o arquivo importado e extrai as abas e os registros.
  async function readFile(file, source) {
    await ensureXlsx();
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", raw: false, cellDates: false });
    const names = workbook.SheetNames || [];
    const preferred = source === "Datasys"
      ? ["RELTOTALATIVACOESExport", "RELTOTALATIVACOES", "BASEDEVENDAS"]
      : [];
    const selectedName = preferred.map(name => names.find(candidate => normalize(candidate) === normalize(name))).find(Boolean);
    const selectedNames = source === "Thalles"
      ? names.filter(name => {
        const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: false, blankrows: false });
        const headers = (matrix[0] || []).map(normalize);
        return headers.some(header => ["msisdn", "gsm", "numerodotelefone"].includes(header)) &&
          headers.some(header => ["iddopacote", "protocolo", "numeroordemsiebel"].includes(header));
      })
      : selectedName ? [selectedName] : names.slice(0, 1);
    if (!selectedNames.length) throw new Error("Não encontrei uma aba de dados compatível em " + file.name + ".");
    return {
      sheets: selectedNames.map(sheetName => ({
        sheetName,
        matrix: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "", raw: false, blankrows: false })
      }))
    };
  }
  // Atualiza o nome e o estado visual do arquivo selecionado.
  function updateFileLabel(input, labelId, card) {
    const file = input.files && input.files[0];
    $(labelId).textContent = file ? file.name : "Selecionar arquivo";
    $(card).classList.toggle("is-ready", Boolean(file));
    if (input.id === "datasys-file") state.datasysFile = file;
    if (input.id === "thalles-file") state.thallesFile = file;
    $("#analyze-files").disabled = !(state.datasysFile && state.thallesFile);
    state.analyzed = false;
    state.pendingRows = [];
    state.results = [];
    state.cbcfByGsm = {};
    state.auditId = null;
    state.auditStatus = "idle";
    state.auditCreatedAt = null;
    const historySelect = $("#audit-history"); if (historySelect) historySelect.value = "";
    updateDashboard();
    $("#import-status").textContent = state.datasysFile && state.thallesFile ? "Os relatórios Datasys e Thales foram selecionados. Pronto para conferir." : "Selecione os relatórios Datasys e Thales para iniciar a conferência.";
  }
  $("#datasys-file")?.addEventListener("change", event => updateFileLabel(event.target, "#datasys-file-name", 'label[for="datasys-file"]'));
  $("#thalles-file")?.addEventListener("change", event => updateFileLabel(event.target, "#thalles-file-name", 'label[for="thalles-file"]'));

  // Identifica falhas de estrutura ou conteúdo no relatório Thalles.
  function thallesValidationFailures(rows) {
    const failedStatuses = [...new Set(rows.map(row => clean(row.status)).filter(status => {
      const code = normalize(status);
      return /(^|[^a-z])(cancelad[oa]?|reprovad[oa]?|negad[oa]?|recusad[oa]?|inv[aá]lid[oa]?|divergente|erro|falha)([^a-z]|$)/i.test(status)
        || ["red", "black", "cpfnotfound", "cpfnotmatch", "notsameperson", "notfacematch", "notcpfface"].includes(code);
    }))];
    return failedStatuses.map(status => "Falha de validação Thalles: " + status);
  }

  // Cruza os registros Datasys e Thalles e monta os resultados da auditoria.
  function compareReports(datasys, thalles) {
    // Número Ordem Siebel (Datasys) e Protocolo (Thalles) são o melhor
    // identificador transacional encontrado. GSM é identificador de cliente,
    // portanto não deve, sozinho, confirmar que duas linhas são a mesma venda.
    const byTransaction = new Map();
    thalles.forEach((row, index) => {
      if (!row.transactionKey) return;
      if (!byTransaction.has(row.transactionKey)) byTransaction.set(row.transactionKey, []);
      byTransaction.get(row.transactionKey).push({ row, index });
    });

    const datasysTransactionCount = new Map();
    datasys.forEach(row => {
      if (row.transactionKey) datasysTransactionCount.set(row.transactionKey, (datasysTransactionCount.get(row.transactionKey) || 0) + 1);
    });
    const byGsm = new Map();
    thalles.forEach((row, index) => {
      if (!row.gsmKey) return;
      if (!byGsm.has(row.gsmKey)) byGsm.set(row.gsmKey, []);
      byGsm.get(row.gsmKey).push({ row, index });
    });

    // Quando não existe chave transacional comum, só faz vínculo alternativo
    // se CPF/CNPJ + GSM identificarem exatamente uma linha em cada relatório.
    // Se os dois arquivos têm protocolos diferentes, não força a mesclagem.
    const fallbackMatches = window.TelecelAuditMatch
      ? window.TelecelAuditMatch.buildFallbackMatches(datasys, thalles)
      : new Map();
    const inferredStoreNames = window.TelecelAuditMatch
      ? window.TelecelAuditMatch.inferThallesStoreNames(datasys, thalles, fallbackMatches)
      : new Map();
    // O código do PDV só é convertido em nome quando os pares confiáveis
    // apontam para uma única filial Datasys.
    thalles.forEach(row => {
      const inferred = inferredStoreNames.get(String(row.storeCode || "").trim());
      if (inferred && !window.TelecelAuditMatch.isNamedStore(row.store)) row.store = inferred;
    });

    const usedThalles = new Set();
    const processedGroups = new Set();
    const results = [];

    datasys.forEach((sale, index) => {
      const transactionCandidates = sale.transactionKey ? (byTransaction.get(sale.transactionKey) || []) : [];
      const isGroup = Boolean(sale.transactionKey &&
        (datasysTransactionCount.get(sale.transactionKey) > 1 || transactionCandidates.length > 1));
      if (isGroup && processedGroups.has(sale.transactionKey)) return;

      let matched = null;
      let mergeMethod = "unmatched";
      let matchType = "Sem identificador transacional comum — pendente de vínculo";
      const groupDatasys = isGroup
        ? datasys.filter(item => item.transactionKey === sale.transactionKey)
        : [sale];

      if (sale.transactionKey && !isGroup && datasysTransactionCount.get(sale.transactionKey) === 1 && transactionCandidates.length === 1) {
        matched = transactionCandidates[0];
        mergeMethod = "transaction";
        matchType = "Protocolo/Siebel único — validação de operação e campos pendente";
      } else if (!isGroup && transactionCandidates.length === 0 && fallbackMatches.has(index)) {
        const fallback = fallbackMatches.get(index);
        if (!usedThalles.has(fallback.index)) {
          matched = fallback;
          mergeMethod = fallback.matchMethod || "customer_gsm_unique";
          const methodLabels = {
            gsm_cpf_plan_date: "GSM + CPF/CNPJ + plano de destino + data únicos — venda consolidada",
            cpf_plan_date: "CPF/CNPJ + plano de destino + data únicos; GSM ausente em uma fonte — venda consolidada",
            customer_gsm_unique: "CPF/CNPJ + GSM únicos — vínculo alternativo confirmado"
          };
          matchType = methodLabels[mergeMethod] || "Vínculo alternativo confirmado";
          if (fallback.transactionConflict) matchType += "; IDs transacionais diferentes, corroborados pela combinação única de cliente, GSM, plano e data";
        } else {
          matchType = "CPF/CNPJ + GSM coincidem, mas o registro Thalles já foi associado — revisão pendente";
        }
      } else if (isGroup) {
        mergeMethod = "transaction_group";
        processedGroups.add(sale.transactionKey);
        transactionCandidates.forEach(item => usedThalles.add(item.index));
        // Serial Datasys só é comparado com o campo equivalente no Thalles:
        // aparelho (AP) ↔ IMEI; acessório (AC) ↔ Serial Acessório.
        // Chips, serviços e seguros não entram nesta comparação.
        const serialEvidenceByType = groupDatasys.reduce((acc, item) => {
          const itemClass = classifyDatasysItem(item);
          if (itemClass !== "aparelho" && itemClass !== "acessorio_tim") return acc;
          const evidenceType = itemClass === "acessorio_tim" ? "acessorio" : "aparelho";
          const serial = normalize(item.imei);
          if (!serial) return acc;
          const found = transactionCandidates.some(candidate => evidenceType === "aparelho"
            ? serial === normalize(candidate.row.imei)
            : serial === candidate.row.accessorySerialKey
          );
          if (found) acc[evidenceType] = (acc[evidenceType] || 0) + 1;
          return acc;
        }, {});
        const serialEvidence = Object.values(serialEvidenceByType).reduce((sum, count) => sum + count, 0);
        const gsmEvidence = groupDatasys.filter(item =>
          item.gsmKey && transactionCandidates.some(candidate => candidate.row.gsmKey === item.gsmKey)
        ).length;
        const itemTypes = [...new Set(groupDatasys.map(item => normalize(item.modality || item.operation)).filter(Boolean))];
        const itemClasses = groupDatasys.reduce((acc, item) => {
          const key = classifyDatasysItem(item);
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {});
        const itemSummary = Object.entries(itemClasses).map(([key, count]) => count + " " + key).join(", ");
        const primaryOperation = classifyPrimaryOperation(groupDatasys);
        matchType = "Grupo de protocolo — principal: " + primaryOperation + " (" + groupDatasys.length + " linhas: " + itemSummary + "; " + itemTypes.length +
          " modalidades) — " +
          (serialEvidence ? serialEvidence + " serial(is) coincidente(s) por tipo (" +
            Object.entries(serialEvidenceByType).map(([type, count]) => type + ": " + count).join(", ") + "); " : "sem serial coincidente por tipo de item; ") +
          gsmEvidence + " linha(s) com GSM coincidente — validação pendente";
      } else if (sale.transactionKey && transactionCandidates.length === 0) {
        matchType = "Protocolo/Siebel sem correspondência no Thalles";
      }

      const otherRows = isGroup
        ? transactionCandidates.map(item => item.row)
        : (matched ? [matched.row] : []);
      const other = matched ? matched.row : (isGroup && transactionCandidates.length === 1 ? transactionCandidates[0].row : null);
      if (matched) usedThalles.add(matched.index);
      const thallesOperations = [...new Set(otherRows.map(row => clean(row.operation)).filter(Boolean))];
      const thallesStatuses = otherRows.reduce((acc, row) => {
        const status = clean(row.status) || "Não informado";
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {});
      const fieldChecks = compareOperationFields(groupDatasys, otherRows);
      const thallesGreenCount = otherRows.filter(row => normalize(row.status).includes("green")).length;
      const thallesAllGreen = otherRows.length > 0 && thallesGreenCount === otherRows.length;
      const transactionMatched = Boolean(matched || (isGroup && transactionCandidates.length > 0));
      const validationErrors = [];
      const duplicateConflict = otherRows.some(row => row.duplicateConflict);
      const documentationCheck = window.TelecelAuditMatch.evaluateThallesDocumentation(groupDatasys, thalles);
      const documentationTypes = documentationCheck.types;
      const expectedContractNumber = documentationCheck.contract;
      const documentationMissing = documentationCheck.missing;
      if (documentationMissing) {
        validationErrors.push("Documentação não enviada — " + documentationTypes.join(", ") +
          ": contrato " + expectedContractNumber + " não localizado no relatório Thalles.");
      }
      if (fieldChecks.gsmStatus === "diverge") validationErrors.push("GSM diverge entre Datasys e Thalles");
      if (fieldChecks.planStatus === "diverge") validationErrors.push("Plano diverge entre Datasys e Thalles");
      if (fieldChecks.serialStatus === "diverge") validationErrors.push("IMEI/serial diverge entre os relatórios");
      const datasysDocuments = new Set(groupDatasys.map(item => item.cpfCnpjKey).filter(Boolean));
      const thallesDocuments = new Set(otherRows.map(item => item.cpfCnpjKey).filter(Boolean));
      if (datasysDocuments.size && thallesDocuments.size && ![...datasysDocuments].some(value => thallesDocuments.has(value))) {
        validationErrors.push("CPF/CNPJ do cliente diverge entre Datasys e Thalles");
      }
      validationErrors.push(...thallesValidationFailures(otherRows));
      const thallesOperationSummary = thallesOperations.length
        ? "operações Thalles: " + thallesOperations.join(", ")
        : "operação Thalles não informada";
      const fieldSummary = "GSM (" + fieldChecks.gsmKind + "): " + fieldChecks.gsmStatus +
        "; plano: " + fieldChecks.planStatus + "; serial por tipo: " + fieldChecks.serialStatus;
      if (otherRows.length) {
        matchType += " — " + fieldSummary;
        if (isGroup) matchType += "; " + thallesOperationSummary + "; Liberado " + thallesGreenCount + "/" + otherRows.length;
      }
      if (duplicateConflict) matchType += "; ID de pacote repetido com dados divergentes — revisão manual necessária";
      const displaySale = isGroup
        ? (groupDatasys.find(item => item.gsmKey) || groupDatasys[0])
        : sale;
      const groupNeedsCbcf = groupDatasys.concat(otherRows)
        .some(item => window.TelecelAuditMatch.requiresCbcfForSale(item));
      const linkedSaleRows = groupDatasys.concat(otherRows);
      const contractValues = [...new Set(linkedSaleRows
        .map(item => digits(item.contract))
        .filter(Boolean))];
      const contractAmbiguous = contractValues.length > 1;
      const resolvedContract = contractValues.length === 1 ? contractValues[0] : "";
      const saleDateValues = [...new Set(linkedSaleRows
        .map(item => item.saleDateISO)
        .filter(Boolean))];
      const saleDateAmbiguous = saleDateValues.length > 1;
      const resolvedSaleDate = saleDateValues.length === 1 ? saleDateValues[0] : "";
      const documentValues = [...new Set(linkedSaleRows.map(item => item.cpfCnpjKey).filter(value => value.length === 11 || value.length === 14))];
      const documentAmbiguous = documentValues.length > 1 || groupDatasys.some(item => item.cpfCnpjAmbiguous) || otherRows.some(item => item.cpfCnpjAmbiguous);
      const resolvedDocument = documentValues.length === 1 ? documentValues[0] : "";

      results.push({
        id: "d" + index,
        protocol: displaySale.transactionId || displaySale.saleId || (other && (other.transactionId || other.saleId)) || "",
        operation: displaySale.operation || displaySale.modality || (other && other.operation) || "",
        provisional: !transactionMatched,
        transactionMatched,
        portability: groupDatasys.some(isPortability),
        portedGsm: groupDatasys.map(item => digits(item.portedGsmKey)).find(Boolean) || "",
        gsm: displaySale.gsm || "Não informado",
        contract: resolvedContract,
        cpfCnpj: resolvedDocument,
        cpfCnpjAmbiguous: documentAmbiguous,
        contractAmbiguous,
        saleDate: resolvedSaleDate,
        saleDateAmbiguous,
        customer: displaySale.customer || (other && other.customer) || "Cliente não identificado",
        seller: displaySale.seller || (other && other.seller) || "Não identificado",
        store: displaySale.store || (other && other.store) || "Não identificada",
        imei: groupDatasys.map(item => item.imei).find(Boolean) || "",
        serialType: groupDatasys.map(item => item.serialType).find(type => type && type !== "unidentified") || "unidentified",
        plan: groupDatasys.map(item => item.plan).find(Boolean) || (other && other.plan) || "",
        other,
        otherRows,
        mergeMethod,
        sourceRows: {
          datasys: groupDatasys.map(item => item.sourceRow).filter(Number.isInteger),
          thalles: otherRows.map(item => item.sourceRow).filter(Number.isInteger)
        },
        thallesRowCount: otherRows.length,
        thallesOperations,
        thallesStatuses,
        thallesGreenCount,
        fieldChecks,
        duplicateConflict,
        duplicateConflictFields: [...new Set(otherRows.flatMap(row => row.duplicateConflictFields || []))],
        documentationRequired: documentationTypes.length > 0,
        documentationTypes,
        documentationMissing,
        expectedContractNumber,
        errors: validationErrors,
        matchType,
        groupItemCount: groupDatasys.length,
        groupTransaction: isGroup ? sale.transactionKey : "",
        cbcfRequired: groupNeedsCbcf,
        greenConfirmed: isGroup
          ? thallesAllGreen
          : Boolean(other && normalize(other.status).includes("green")),
        cbcf: groupNeedsCbcf ? "pending" : "na",
        cbcfSnapshot: {
          status: groupNeedsCbcf ? "pending" : "na",
          label: groupNeedsCbcf ? "Aguardando consulta" : "Não aplicável",
          currentChecked: false,
          terminatedChecked: false,
          contracts: [],
          relatedGsms: [],
          personSearchPerformed: false,
          personSearchStatus: "not_started",
          note: "A consulta autenticada CBCF ainda não foi executada."
        },
        cbcfSaleCheck: { status: "pending", label: "Aguardando contrato CBCF exato" },
        source: "Datasys"
      });
    });

    thalles.forEach((sale, index) => {
      if (usedThalles.has(index)) return;
      const thallesOperation = normalize([sale.operation, sale.modality, sale.orderType].join(" "));
      const thallesHasPlan = Boolean(sale.planKey && !["0", "nao", "naoaplicavel", "naoinformado"].includes(sale.planKey));
      if (thallesOperation.includes("esim") ||
          ((thallesOperation.includes("ativpre") || thallesOperation.includes("trcchip")) && !thallesHasPlan && !sale.imeiKey)) return;
      const sameTransactionCount = sale.transactionKey ? (byTransaction.get(sale.transactionKey) || []).length : 0;
      const sameGsmCount = sale.gsmKey ? (byGsm.get(sale.gsmKey) || []).length : 0;
      results.push({
        id: "t" + index,
        protocol: sale.transactionId || sale.saleId || "",
        operation: sale.operation || sale.modality || "",
        provisional: true,
        transactionMatched: false,
        gsm: sale.gsm || "Não informado",
        contract: sale.contract || "",
        cpfCnpj: sale.cpfCnpj || "",
        saleDate: sale.saleDateISO || "",
        customer: sale.customer || "Cliente não identificado",
        seller: sale.seller || "Não identificado",
        store: sale.store || "Não identificada",
        imei: sale.imei,
        serialType: sale.serialType || "unidentified",
        plan: sale.plan,
        other: null,
        otherRows: [sale],
        mergeMethod: "unmatched",
        sourceRows: { datasys: [], thalles: Number.isInteger(sale.sourceRow) ? [sale.sourceRow] : [] },
        thallesRowCount: 1,
        thallesOperations: clean(sale.operation) ? [clean(sale.operation)] : [],
        thallesStatuses: { [clean(sale.status) || "Não informado"]: 1 },
        thallesGreenCount: normalize(sale.status).includes("green") ? 1 : 0,
        duplicateConflict: sale.duplicateConflict === true,
        duplicateConflictFields: sale.duplicateConflictFields || [],
        errors: thallesValidationFailures([sale]),
        matchType: sameTransactionCount > 1 ? "Protocolo/Siebel com múltiplas linhas — análise do grupo pendente" : sameGsmCount > 1 ? "GSM com múltiplos pacotes — pendente de vínculo transacional" : "Registro sem par identificado no Datasys — pendente de validação",
        cbcfRequired: window.TelecelAuditMatch.requiresCbcfForSale(sale),
        greenConfirmed: normalize(sale.status).includes("green"),
        cbcf: window.TelecelAuditMatch.requiresCbcfForSale(sale) ? "pending" : "na",
        cbcfSnapshot: {
          status: sale.imeiKey || sale.planKey ? "pending" : "na",
          label: sale.imeiKey || sale.planKey ? "Aguardando consulta" : "Não aplicável",
          currentChecked: false,
          terminatedChecked: false,
          contracts: [],
          relatedGsms: [],
          personSearchPerformed: false,
          personSearchStatus: "not_started",
          note: "A consulta autenticada CBCF ainda não foi executada."
        },
        source: "Thalles"
      });
    });

    return results;
  }
  // Interpreta o retrato CBCF de um contrato sem confundir histórico com vigência.
  // currentChecked/terminatedChecked só devem ser true após abrir e ler cada aba.
  // Classifica o retorno do CBCF em um estado compreensível para a auditoria.
  // ============================================================
  // 5. INTERPRETAÇÃO DAS RESPOSTAS DO CBCF
  // ============================================================
  function classifyCbcfSnapshot(snapshot) {
    const current = Array.isArray(snapshot.current) ? snapshot.current : [];
    const terminated = Array.isArray(snapshot.terminated) ? snapshot.terminated : [];
    const currentChecked = snapshot.currentChecked === true;
    const terminatedChecked = snapshot.terminatedChecked === true;
    const activeEntries = current.filter(item => normalize(item.status || "ativa") === "ativa");
    const historyEntries = terminated.length;
    if (!currentChecked || !terminatedChecked) {
      return {
        status: "pending",
        label: "Não consultado",
        history: historyEntries ? "Histórico encontrado" : "Histórico ainda não verificado",
        complete: false
      };
    }
    if (activeEntries.length) {
      return {
        status: "yes",
        label: "Fidelizado",
        history: historyEntries ? "Também possui histórico terminado" : "Sem histórico terminado",
        complete: true
      };
    }
    return {
      status: "no",
      label: "Não fidelizado",
      history: historyEntries ? "Possui fidelizações terminadas" : "Nenhuma fidelização encontrada",
      complete: true
    };
  }

  // Padroniza os campos de um contrato retornado pelo CBCF.
  function normalizeCbcfContract(record) {
    const source = record || {};
    const normalizeFidelity = item => ({
      category: clean(item.category), benefitType: clean(item.benefitType),
      reason: clean(item.reason), createdAt: clean(item.createdAt),
      expiresAt: clean(item.expiresAt), discountValue: clean(item.discountValue),
      status: clean(item.status), penaltyValue: clean(item.penaltyValue),
      penaltyMethod: clean(item.penaltyMethod)
    });
    return {
      clientRecordId: clean(source.clientRecordId),
      contractCode: clean(source.contractCode), gsm: clean(source.gsm),
      serviceType: clean(source.serviceType), plan: clean(source.plan),
      contractStatus: clean(source.contractStatus),
      currentTabChecked: source.currentTabChecked === true,
      terminatedTabChecked: source.terminatedTabChecked === true,
      currentFidelities: Array.isArray(source.currentFidelities) ? source.currentFidelities.map(normalizeFidelity) : [],
      terminatedFidelities: Array.isArray(source.terminatedFidelities) ? source.terminatedFidelities.map(normalizeFidelity) : []
    };
  }

  // Combina os dados da pesquisa de pessoa com os dados do contrato.
  function mergeCbcfPersonSearch(snapshot, searchResult) {
    const base = snapshot || {};
    const records = Array.isArray(searchResult && searchResult.contracts) ? searchResult.contracts : [];
    const contracts = records.map(normalizeCbcfContract);
    const relatedGsms = [...new Set(contracts.map(item => digits(item.gsm)).filter(Boolean))];
    return {
      ...base,
      personSearchPerformed: true,
      personSearchStatus: "completed",
      contracts: [...(Array.isArray(base.contracts) ? base.contracts.map(normalizeCbcfContract) : []), ...contracts],
      relatedGsms: [...new Set([...(base.relatedGsms || []).map(digits), ...relatedGsms].filter(Boolean))],
      personSearchAt: clean(searchResult && searchResult.searchedAt)
    };
  }

  // Avalia a fidelidade encontrada em relação à data da venda.
  function evaluateCbcfForSale(snapshot, sale) {
    const contracts = Array.isArray(snapshot && snapshot.contracts) ? snapshot.contracts : [];
    const saleGsm = digits(sale && sale.gsm);
    const salePortedGsm = digits(sale && sale.portedGsm);
    const saleContract = digits(sale && sale.contract);
    if (!saleGsm) return { status: "pending", label: "GSM da venda não identificado", contract: null };
    const candidates = contracts.filter(contract => {
      const contractGsm = digits(contract.gsm);
      const contractCode = digits(contract.contractCode);
      const gsmMatches = contractGsm === saleGsm ||
        (sale?.portability === true && salePortedGsm && contractGsm === salePortedGsm);
      if (!gsmMatches) return false;
      if (saleContract) return Boolean(contractCode && contractCode === saleContract);
      return true;
    });
    if (!candidates.length) return { status: "pending", label: "Contrato exato não localizado no CBCF", contract: null };
    if (candidates.length > 1) return { status: "pending", label: "Mais de um contrato compatível — análise necessária", contract: null };
    const contract = candidates[0];
    if (contract.currentTabChecked !== true || contract.terminatedTabChecked !== true) {
      return { status: "pending", label: "Abas de fidelização não verificadas", contract };
    }
    const current = Array.isArray(contract.currentFidelities) ? contract.currentFidelities : [];
    const terminated = Array.isArray(contract.terminatedFidelities) ? contract.terminatedFidelities : [];
    const temporal = current.concat(terminated).map(item => evaluateFidelizationAtSaleDate(sale.saleDate, item));
    if (temporal.some(item => item.status === "active")) return { status: "yes", label: "Fidelização vigente na data da venda", contract };
    if (temporal.length && temporal.every(item => item.status === "not_active")) return { status: "no", label: "Nenhuma fidelização vigente na data da venda", contract };
    if (!temporal.length) return { status: "no", label: "Nenhuma fidelização encontrada no contrato", contract };
    return { status: "pending", label: "Vigência não comprovada pelas datas disponíveis", contract };
  }

  // ============================================================
  // 6. PAINEL, FILTROS E APRESENTAÇÃO DOS RESULTADOS
  // ============================================================
  function updateMascot(working, message) {
    const bot = $("#cbc-bot");
    if (!bot) return;
    bot.classList.toggle("mascot-working", working);
    bot.classList.toggle("mascot-sleep", !working);
    bot.setAttribute("aria-label", working ? "Both está trabalhando na conferência" : "Both está aguardando conexão com o navegador");
    const status = $("#bot-status");
    if (status) status.textContent = message || (working ? "TRABALHANDO..." : "CBCF NÃO CONECTADO");
  }
  function setMetric(id, value, note) {
    const node = $(id);
    if (node) node.textContent = value;
    const noteNode = $(id + "-note");
    if (noteNode && note) noteNode.textContent = note;
  }
  // Renderiza avisos e problemas que precisam de atenção.
  function renderIssues() {
    const counts = new Map();
    state.results.forEach(row => {
      if (categoryOf(row) !== "error") return;
      const reasons = row.errors?.length ? row.errors : [row.cbcfSaleCheck?.label || resultState(row).label];
      reasons.forEach(error => counts.set(error, (counts.get(error) || 0) + 1));
    });
    const container = $("#issue-list");
    const entries = [...counts.entries()].sort((a,b) => b[1]-a[1]);
    $("#issue-count").textContent = state.results.reduce((sum,row)=>sum+row.errors.length,0) + " ocorrências";
    container.innerHTML = entries.length ? entries.map(([name,count]) => {
      const isError = !name.toLowerCase().includes("sem baixa");
      return '<div class="issue-dynamic"><span class="issue-symbol '+(isError?'red':'amber')+'">'+(isError?'!':'＋')+'</span><span><b>'+escapeHtml(name)+'</b><small>Encontrado no cruzamento dos relatórios</small></span><strong>'+count+'</strong></div>';
    }).join("") : '<div class="empty-state">Nenhuma divergência encontrada nos campos identificados.</div>';
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  }

  function categoryOf(row) {
    const result = resultState(row);
    return result.released ? "released" : result.className === "error" ? "error" : "pending";
  }
  function isTerminalAuditResult(row) {
    const check = row.cbcfSaleCheck?.status;
    return resultState(row).released || categoryOf(row) === "error" ||
      ["no_contract_found", "contract_not_matched", "no_fidelity_rows", "no_fidelity_on_sale_date", "cbcf_lookup_error"].includes(check);
  }
  // Aplica os filtros escolhidos pelo usuário aos resultados.
  function filteredResults() {
    return state.results.filter(row =>
      (!state.filters.store || row.store === state.filters.store) &&
      (!state.filters.seller || row.seller === state.filters.seller) &&
      (!state.filters.status || categoryOf(row) === state.filters.status) &&
      (!state.filters.gsm || normalize(row.gsm).includes(normalize(state.filters.gsm))) &&
      (!state.filters.protocol || row.protocol === state.filters.protocol) &&
      (!state.filters.operation || row.operation === state.filters.operation) &&
      (!state.filters.origin || row.source === state.filters.origin));
  }
  // Preenche os filtros da interface com as categorias disponíveis.
  function populateFilters() {
    [["#filter-store","store","Todas as lojas"],["#filter-seller","seller","Todos os vendedores"],
      ["#filter-protocol","protocol","Todos os protocolos"],["#filter-operation","operation","Todas as operações"],
      ["#filter-origin","source","Todas as origens"]].forEach(([selector,key,placeholder]) => {
      const select=$(selector); if(!select) return;
      const values=[...new Set(state.results.map(row=>row[key]).filter(value=>value && value!=="Não identificada" && value!=="Não identificado"))].sort((a,b)=>a.localeCompare(b,"pt-BR"));
      const previous=state.filters[key];
      select.innerHTML='<option value="">'+placeholder+'</option>'+values.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join("");
      select.value=values.includes(previous)?previous:""; state.filters[key]=select.value;
    });
  }
  // Atualiza o gráfico do painel com os registros filtrados.
  function updateChart(rows) {
    const total=rows.length, released=rows.filter(row=>categoryOf(row)==="released").length, errors=rows.filter(row=>categoryOf(row)==="error").length, pending=total-released-errors;
    const pct=value=>total?Math.round(value/total*100):0, a=pct(released), b=pct(errors);
    const donut=$("#audit-donut");
    if(donut) donut.style.background=total?'conic-gradient(#168454 0% '+a+'%, #c83f42 '+a+'% '+(a+b)+'%, #d99b2b '+(a+b)+'% 100%)':'conic-gradient(#eceef1 0% 100%)';
    $("#chart-center-total").textContent=total; $("#chart-total").textContent=total+" vendas";
    $("#chart-released").textContent=released+" · "+pct(released)+"%";
    $("#chart-errors").textContent=errors+" · "+pct(errors)+"%";
    $("#chart-pending").textContent=pending+" · "+pct(pending)+"%";
    $("#filter-count").textContent="Mostrando "+total+" de "+state.results.length+" vendas";
  }
  function resultState(row) {
    if ((row.errors || []).length) {
      const missingDocumentation = row.errors.some(error => normalize(error).includes("documentacaonaoenviada"));
      return { label: missingDocumentation ? "Documentação não enviada" : "Reprovada na auditoria", className: "error", released: false };
    }
    if (row.cbcfRequired && window.TelecelAuditMatch.isFidelityNotCreatedStatus(row.cbcfSaleCheck?.status)) {
      return { label: "Erro de fidelidade — Fidelidade não criada", className: "error", released: false };
    }
    if (row.duplicateConflict) return { label: "Revisão manual de duplicidade", className: "pending", released: false };
    const saleCheckStatus = row.cbcfSaleCheck?.status;
    const cbcfStatus = saleCheckStatus === "fidelity_active_on_sale_date" ? "yes"
      : saleCheckStatus === "no_fidelity_on_sale_date" ? "no" : row.cbcf;
    if (row.cbcfRequired && cbcfStatus === "no") return { label: "Reprovada: sem fidelização na data", className: "error", released: false };
    const matchType = normalize(row.matchType);
    const transactionMatched = row.transactionMatched === true ||
      (row.transactionMatched === undefined && (!row.provisional || (Number(row.thallesRowCount || 0) > 0 &&
        (matchType.includes("protocolosiebelunico") || matchType.includes("grupodeprotocolo")))));
    if (!transactionMatched) return { label: "Pendente de vínculo", className: "pending", released: false };
    if (!row.greenConfirmed) return { label: "Aguardando liberação no Thales", className: "pending", released: false };
    if (row.cbcfRequired && cbcfStatus !== "yes") {
      const statusLabels = {
        sale_contract_missing: "Contrato ausente no relatório",
        contract_not_matched: "Contrato não localizado no CBCF",
        ambiguous_contract_match: "Vínculo de contrato ambíguo",
        sale_document_ambiguous: "CPF/CNPJ ambíguo",
        sale_transaction_unmatched: "Venda sem vínculo entre relatórios",
        sale_date_missing: "Data da venda ausente",
        sale_date_ambiguous: "Data da venda ambígua",
        no_contract_found: "Sem contrato encontrado no CBCF",
        cbcf_lookup_error: "Erro na consulta CBCF",
        fidelity_read_incomplete: "Leitura CBCF incompleta",
        period_indeterminate: "Vigência inconclusiva"
      };
      return { label: statusLabels[saleCheckStatus] || "Aguardando CBCF", className: "pending", released: false };
    }
    const batch = row.cbcfBatch || state.cbcfByGsm[digits(row.gsm)];
    if (Array.isArray(batch?.personSearches) && batch.personSearches.some(search => search.status !== "completed")) {
      return { label: "Histórico CPF/CNPJ pendente", className: "pending", released: false };
    }
    if (row.docCenterStatus && normalize(row.docCenterStatus) !== "liberado") {
      return { label: normalize(row.docCenterStatus) === "correspondenciadocumentalambigua"
        ? "Vínculo documental ambíguo" : "Documentação pendente de revisão", className: "pending", released: false };
    }
    return { label: "Aprovada na auditoria", className: "ok", released: true };
  }
  // Exibe os dados do contrato e da fidelidade associados à venda.
  function renderContractDetails(batch, sale) {
    const contracts=Array.isArray(batch?.contracts)?batch.contracts:[];
    const personSearches=Array.isArray(batch?.personSearches)?batch.personSearches:[];
    if(!contracts.length&&!personSearches.length) return "";
    const personHistory=personSearches.length?'<div class="person-history"><b>Histórico pesquisado por CPF/CNPJ</b>'+personSearches.map(search=>'<p>'+escapeHtml(search.documentMasked||"Documento ocultado")+' · '+(search.status==="completed"?Number(search.clientCount||0)+" cadastro(s)":"Busca não concluída")+(search.relatedGsms?.length?" · GSMs relacionados: "+search.relatedGsms.map(escapeHtml).join(", "):"")+'</p></div>').join(""):"";
    return '<section class="detail-contracts"><h6>Contratos e fidelizações</h6>'+personHistory+contracts.map(contract=>{
      const linked=Array.isArray(contract.matchedSaleIds)&&contract.matchedSaleIds.map(String).includes(String(sale.id));
      const fidelity=contract.fidelities&&typeof contract.fidelities==="object"?contract.fidelities:{};
      const tabs=[["current","Fidelizações correntes"],["terminated","Fidelizações terminadas"]].map(([key,label])=>{
        const tabValue=fidelity[key], tables=Array.isArray(tabValue)?tabValue:[];
        const entries=tables.flatMap(table=>Array.isArray(table.rows)?table.rows:[]);
        const body=entries.length?entries.map(record=>{const values={...record,...(record["Detalhes da fidelização"]||{})};delete values["Detalhes da fidelização"];return '<div class="fidelity-record">'+Object.entries(values).filter(([,value])=>String(value??"").trim()).map(([name,value])=>'<span><small>'+escapeHtml(name)+'</small><b>'+escapeHtml(value)+'</b></span>').join("")+'</div>';}).join(""):tabValue&&tabValue.error?'<p class="fidelity-empty">Falha de leitura: '+escapeHtml(tabValue.message||"conteúdo indisponível")+'.</p>':'<p class="fidelity-empty">Nenhum registro visível nesta aba.</p>';
        return '<div class="fidelity-group"><b>'+label+'</b>'+body+'</div>';
      }).join("");
      const inferred = contract.associationMethod === "unique_gsm_single_sale";
      const linkMessage = linked && inferred
        ? "Associação conservadora: o lote contém uma venda para este GSM e o CBCF retornou um único contrato. O número do contrato não constava nos relatórios."
        : linked ? "Número do contrato correspondente à venda identificado com correspondência exata."
          : "Contrato encontrado na busca por GSM; vínculo com esta venda não confirmado.";
      return '<details class="contract-detail"><summary>'+escapeHtml(contract.heading||contract.contractType||"Contrato sem tipo identificado")+' · '+escapeHtml(contract.status||"coleta parcial")+'</summary><p class="contract-link-note '+(linked?"linked":"")+'">'+escapeHtml(linkMessage)+'</p>'+tabs+'</details>';
    }).join("")+'</section>';
  }
  // Renderiza as linhas da tabela de resultados.
  function renderRows() {
    const list = $("#sales-rows");
    const all = state.results;
    const counts = {all: all.length, pending: 0, released: 0, error: 0};
    all.forEach(row => counts[categoryOf(row)]++);
    Object.entries(counts).forEach(([key, value]) => { const node = $("#category-"+key+"-count"); if (node) node.textContent = value; });
    document.querySelectorAll(".sales-category").forEach(button => button.classList.toggle("active", button.dataset.category === state.category));
    const query = normalize(state.search);
    const rows = filteredResults().filter(row => (state.category === "all" || categoryOf(row) === state.category) && (!query || normalize([row.id,row.customer,row.gsm,row.store,row.seller,row.plan,row.protocol,row.operation,row.source].join(" ")).includes(query)));
    $("#sales-visible-count").textContent = rows.length + (rows.length === 1 ? " venda" : " vendas");
    if (!all.length) list.innerHTML = '<div class="sales-empty">Importe os relatórios para visualizar as vendas.</div>';
    else if (!rows.length) list.innerHTML = '<div class="sales-empty">Nenhuma venda nesta categoria corresponde à pesquisa.</div>';
    else list.innerHTML = rows.slice(0,state.visibleLimit).map(row => {
      const status = resultState(row), id = String(row.id);
      return '<button type="button" class="sale-item '+(state.selectedSale === id ? "selected" : "")+'" role="option" aria-selected="'+(state.selectedSale === id)+'" data-sale-id="'+escapeHtml(id)+'"><span class="sale-item-mark '+status.className+'"></span><span class="sale-item-copy"><b>'+escapeHtml(row.customer)+'</b><small>'+escapeHtml(row.gsm)+' · '+escapeHtml(row.store)+'</small><small>'+escapeHtml(row.seller)+' · '+escapeHtml(row.matchType || "Sem cruzamento")+'</small></span><span class="sale-item-status '+status.className+'">'+escapeHtml(status.label)+'</span></button>';
    }).join("")+(rows.length>state.visibleLimit?'<button type="button" class="sales-load-more" id="sales-load-more">Carregar mais ('+(rows.length-state.visibleLimit)+')</button>':'');
    const selected = rows.find(row => String(row.id) === state.selectedSale) || rows[0] || null;
    state.selectedSale = selected ? String(selected.id) : null;
    if (selected) {
      const status = resultState(selected), batch = selected.cbcfBatch || state.cbcfByGsm[digits(selected.gsm)];
      const check = selected.provisional ? selected.matchType : selected.errors.length ? selected.errors.join(" · ") : (selected.greenConfirmed ? "Liberado · " : "Status diferente de Liberado · ") + selected.matchType;
      const cbcfText = !selected.cbcfRequired ? "Não aplicável" : batch ? (batch.status === "no_contract_found" ? "Nenhum contrato localizado" : "Consulta concluída · "+Number(batch.contractsAvailable || 0)+" contrato(s), "+Number(batch.fidelityRows || 0)+" fidelização(ões)") : "Aguardando consulta do CBCF";
      const evidence = selected.sourceEvidence || {};
      const sourceDetails = [["Datasys", evidence.datasys], ["Thales", evidence.thalles]]
        .filter(([,items]) => Array.isArray(items) && items.length)
        .map(([label,items]) => '<div class="source-evidence"><b>'+label+'</b>'+items.slice(0,4).map(item =>
          '<small>Linha '+escapeHtml(item.row || "—")+' · Pedido/Protocolo '+escapeHtml(item.order || item.protocol || "não informado")+
          ' · GSM '+escapeHtml(item.gsm || "não informado")+' · Plano '+escapeHtml(item.plan || "não informado")+
          ' · IMEI '+escapeHtml(item.imei || "—")+' · ICCID '+escapeHtml(item.iccid || "—")+
          ' · Serial acessório '+escapeHtml(item.accessorySerial || "—")+'</small>').join("")+'</div>').join("");
      $("#sale-detail").innerHTML = '<div class="detail-heading"><span class="result-pill '+status.className+'">'+escapeHtml(status.label)+'</span><h5>'+escapeHtml(selected.customer)+'</h5><p>'+escapeHtml(selected.gsm)+'</p></div><div class="detail-fields"><div><small>LOJA</small><b>'+escapeHtml(selected.store)+'</b></div><div><small>VENDEDOR</small><b>'+escapeHtml(selected.seller)+'</b></div><div><small>PROTOCOLO / PACOTE</small><b>'+escapeHtml(selected.protocol || selected.groupTransaction || "Não identificado")+'</b></div><div><small>TIPO DE OPERAÇÃO</small><b>'+escapeHtml(selected.operation || "Não informado")+'</b></div><div><small>OPERAÇÃO / CRUZAMENTO</small><b>'+escapeHtml(check || "Conferido")+'</b></div><div><small>PLANO</small><b>'+escapeHtml(selected.plan || "Não informado")+'</b></div><div><small>IMEI / ICCID</small><b>'+escapeHtml(selected.imei || "Não informado")+'</b></div><div><small>CONSULTA CBCF</small><b>'+escapeHtml(selected.cbcfSaleCheck?.label||cbcfText)+'</b></div>'+(selected.errors.length ? '<div class="detail-errors"><small>PENDÊNCIAS IDENTIFICADAS</small><b>'+selected.errors.map(escapeHtml).join(" · ")+'</b></div>' : '')+'</div>'+sourceDetails+renderContractDetails(batch,selected);
    } else $("#sale-detail").innerHTML = '<div class="detail-empty"><span>↖</span><b>Selecione uma venda</b><p>Os dados e resultados da auditoria aparecem aqui.</p></div>';
  }
  // Atualiza indicadores, gráficos e contadores do painel.
  function updateDashboard() {
    const total = state.results.length;
    const errors = state.results.filter(row => categoryOf(row) === "error").length;
    const released = state.results.filter(row => resultState(row).released).length;
    const pending = total - errors - released;
    const percent = value => total ? Math.round(value / total * 100) : 0;
    setMetric("#metric-total", String(total), state.analyzed ? "Registros após exclusões" : "Aguardando relatórios");
    setMetric("#metric-release", percent(released) + "%", released + " vendas liberadas");
    setMetric("#metric-errors", percent(errors) + "%", errors + " vendas com erro");
    setMetric("#metric-pending", String(pending), "Aguardando liberação ou consulta do Both");
    const heroRate = $("#hero-release-rate");
    if (heroRate) heroRate.innerHTML = percent(released) + "<small>%</small>";
    const heroBar = $("#hero-release-bar");
    if (heroBar) heroBar.style.width = percent(released) + "%";
    if ($("#hero-total")) $("#hero-total").textContent = String(total);
    if ($("#hero-errors")) $("#hero-errors").textContent = percent(errors) + "%";
    const kpis = $(".dash-kpis");
    if (kpis) {
      const cards = kpis.querySelectorAll("article");
      const values = [total, released, errors, pending];
      const captions = ["registros importados", "liberadas após CBCF", "com divergência ou não fidelizadas", "aguardando conferência"];
      cards.forEach((card,index) => {
        const value = card.querySelector("b");
        const note = card.querySelector("span");
        if (value) value.textContent = (index === 0 || index === 3) ? String(values[index]) : percent(values[index]) + "%";
        if (note) note.textContent = values[index] + " " + captions[index];
      });
    }
    populateFilters();
    renderRows();
    renderIssues();
    updateChart(filteredResults());
    const stateLabel = $("#table-state");
    if (stateLabel) {
      const auditLabels = { running: "AUDITORIA EM ANDAMENTO", paused: "AUDITORIA PAUSADA", review: "REVISÃO NECESSÁRIA", complete: "AUDITORIA CONCLUÍDA" };
      stateLabel.textContent = state.analyzed ? (auditLabels[state.auditStatus] || "DADOS IMPORTADOS") : "AGUARDANDO ARQUIVOS";
    }
    const count = $("#sidebar-error-count");
    if (count) count.textContent = String(errors);
    updateMascot(false, "CBCF NÃO CONECTADO");
  }
  // Localiza chaves repetidas para revisão sem apagar registros de origem.
  // ============================================================
  // 7. ANÁLISE PRINCIPAL E DETECÇÃO DE DUPLICIDADES
  // ============================================================
  function collectRepeatedKeys(rows, source, selector) {
    const groups = new Map();
    rows.forEach(row => {
      const key = String(selector(row) || "").trim().toUpperCase();
      if (!key) return;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const duplicates = [];
    groups.forEach((entries, key) => {
      if (entries.length < 2) return;
      entries.slice(1).forEach(row => duplicates.push({
        source,
        sourceSheet: row.sourceSheet || "",
        sourceRow: row.sheetRow || row.sourceRow || "",
        packageKey: key,
        reason: "Chave repetida na fonte; pode ser item da mesma venda ou cópia. Preservada para revisão.",
        original: row
      }));
    });
    return duplicates;
  }
  // Executa a análise dos relatórios depois da importação e validação.
  async function analyze() {
    if (!state.datasysFile || !state.thallesFile) return;
    const button = $("#analyze-files");
    button.disabled = true;
    button.textContent = "Lendo relatórios...";
    $("#import-status").textContent = "Lendo e organizando os relatórios localmente...";
    updateMascot(true, "ANALISANDO ARQUIVOS...");
    try {
      const [datasysFile, thallesFile] = await Promise.all([
        readFile(state.datasysFile, "Datasys"),
        readFile(state.thallesFile, "Thalles"),
      ]);
      const datasys = convertSheet(datasysFile.sheets[0].matrix, "Datasys", datasysFile.sheets[0].sheetName);
      const thallesParsed = thallesFile.sheets.map((sheet, index) =>
        convertSheet(sheet.matrix, "Thalles", sheet.sheetName, (index + 1) * 1000000));
      const thallesAllRows = thallesParsed.flatMap(sheet => sheet.allRows);
      const thallesDeduped = window.TelecelAuditThales.deduplicateThallesRows(thallesAllRows);
      const chipSwapFilter = window.TelecelAuditMatch.filterNonAuditableOperations(datasys.allRows, thallesDeduped.rows);
      const datasysEligibleRows = chipSwapFilter.datasys;
      const thallesEligibleRows = chipSwapFilter.thalles;
      const datasysRows = datasysEligibleRows.filter(row => row.gsmKey);
      const datasysPending = datasysEligibleRows.filter(row => !row.gsmKey);
      const thallesRows = thallesEligibleRows.filter(row => row.gsmKey);
      const thallesPending = thallesEligibleRows.filter(row => !row.gsmKey);
      if (!datasysEligibleRows.length && !thallesEligibleRows.length) {
        throw new Error("Não encontrei registros nos relatórios Datasys e Thales. Confira as abas e os cabeçalhos.");
      }
      state.datasys = datasysRows;
      state.datasysAllRows = datasysEligibleRows;
      state.thalles = thallesRows;
      state.thallesAllRows = thallesEligibleRows;
      state.pendingRows = [...datasysPending, ...thallesPending];
      const comparisonResults = compareReports(datasysRows, thallesRows).concat(state.pendingRows.map((row, index) => ({
        id: "p" + index,
        provisional: true,
        protocol: row.transactionId || row.saleId || "",
        operation: row.operation || row.modality || "",
        gsm: "Não informado",
        customer: row.customer || "Cliente não identificado",
        seller: row.seller || "Não identificado",
        store: row.store || "Não identificada",
        imei: row.imei || "",
        plan: row.plan || "",
        other: null,
        errors: row.source === "Thalles" ? thallesValidationFailures([row]) : [],
        transactionMatched: false,
        sourceRows: row.source === "Datasys"
          ? { datasys: Number.isInteger(row.sourceRow) ? [row.sourceRow] : [], thalles: [] }
          : { datasys: [], thalles: Number.isInteger(row.sourceRow) ? [row.sourceRow] : [] },
        mergeMethod: "unmatched",
        matchType: "Registro sem GSM — pendente de identificação",
        cbcfRequired: window.TelecelAuditMatch.requiresCbcfForSale(row),
        greenConfirmed: normalize(row.status).includes("green"),
        cbcf: "pending",
        source: row.source
      })));
      const ignoredUnnamedStoreResults = comparisonResults.filter(row => !window.TelecelAuditMatch.isNamedStore(row.store)).length;
      state.results = comparisonResults.filter(row => window.TelecelAuditMatch.isNamedStore(row.store));
      // ============================================================
  // 8. EVIDÊNCIAS E EXPORTAÇÃO PARA EXCEL
  // ============================================================
  const sourceEvidence = (row, source) => ({
        source, sheet: row.sourceSheet || "", row: row.sheetRow || row.sourceRow || "",
        order: row.saleId || "", protocol: row.transactionId || "",
        packageId: window.TelecelAuditThales.valueByHeader(row, "ID DO PACOTE"),
        gsm: row.gsm || "", store: row.store || "", seller: row.seller || "",
        operation: row.operation || row.modality || "", plan: row.plan || "",
        imei: row.serialType === "imei" ? row.imei : "",
        iccid: row.serialType === "iccid" ? (row.iccid || row.imei) : "",
        accessorySerial: row.accessorySerial || "", status: row.status || ""
      });
      const datasysRowsBySource = new Map(datasys.allRows.map(row => [Number(row.sourceRow), row]));
      const thallesRowsBySource = new Map(thallesDeduped.rows.map(row => [Number(row.sourceRow), row]));
      state.results.forEach(row => {
        row.sourceEvidence = {
          datasys: (row.sourceRows?.datasys || []).map(id => datasysRowsBySource.get(Number(id))).filter(Boolean).map(item => sourceEvidence(item, "Datasys")),
          thalles: (row.sourceRows?.thalles || []).map(id => thallesRowsBySource.get(Number(id))).filter(Boolean).map(item => sourceEvidence(item, "Thales"))
        };
      });
      state.duplicateRecords = [
        ...thallesDeduped.duplicates,
        ...collectRepeatedKeys(datasysEligibleRows, "Datasys", row => row.saleId)
      ].filter(item => {
        const row = item.original || item;
        return window.TelecelAuditMatch.isNamedStore(row.store) &&
          !window.TelecelAuditMatch.isNonAuditableOperation(row) &&
          !chipSwapFilter.ignoredThalles.some(ignored => Number(ignored.sourceRow) === Number(row.sourceRow));
      });
      state.sourceSummary = {
        datasys: datasysEligibleRows.length,
        thallesRows: thallesAllRows.filter(row => !window.TelecelAuditMatch.isChipSwapOperation(row)).length,
        thallesUnique: thallesEligibleRows.length,
        ignoredChipSwaps: chipSwapFilter.ignoredChipSwaps,
        ignoredOwnershipTransfers: chipSwapFilter.ignoredOwnershipTransfers,
        ignoredOutOfScopeRows: chipSwapFilter.ignoredCount,
        thallesSheets: thallesFile.sheets.map(sheet => sheet.sheetName)
      };
      const reconciliation = {
        transactions: state.results.filter(row => row.mergeMethod === "transaction" || row.mergeMethod === "transaction_group").length,
        customerGsm: state.results.filter(row => row.mergeMethod === "customer_gsm_unique").length,
        unmatchedDatasys: state.results.filter(row => row.source === "Datasys" && row.mergeMethod === "unmatched").length,
        unmatchedThalles: state.results.filter(row => row.source === "Thalles" && row.mergeMethod === "unmatched").length
      };
      state.analyzed = true;
      state.auditId = makeAuditId(); state.auditCreatedAt = new Date().toISOString(); state.auditStatus = "running";
      $("#import-status").textContent = "Leitura local concluída: Datasys " + datasysEligibleRows.length + " registros elegíveis · Thales " + thallesEligibleRows.length + " registros elegíveis em " + thallesFile.sheets.length + " abas · " + chipSwapFilter.ignoredChipSwaps + " trocas de chip e " + chipSwapFilter.ignoredOwnershipTransfers + " trocas de titularidade fora do escopo · " + ignoredUnnamedStoreResults + " registros sem nome de loja excluídos · " + state.duplicateRecords.length + " chaves repetidas preservadas para revisão.";
      $("#mapping-hint").textContent = "Trocas de chip e trocas de titularidade são sempre excluídas da auditoria, mesmo quando compartilham protocolo com outra operação. Foram removidas " + chipSwapFilter.ignoredChipSwaps + " linhas de troca de chip e " + chipSwapFilter.ignoredOwnershipTransfers + " de troca de titularidade antes do cruzamento. O Thales é lido em todas as abas e cópias do mesmo ID de pacote são separadas sem apagar as linhas originais. Chaves insuficientes ou ambíguas ficam pendentes. A leitura permanece local.";
      updateDashboard();
      await persistAudit();
      await startAuditBot();
    } catch (error) {
      if (state.auditId) { state.auditStatus = "paused"; await persistAudit(); }
      $("#import-status").textContent = "Não foi possível concluir: " + error.message;
      updateMascot(false, "CBCF NÃO CONECTADO");
    } finally {
      button.disabled = false;
      button.innerHTML = 'Conferir vendas <span aria-hidden="true">↗</span>';
    }
  }
  $("#analyze-files")?.addEventListener("click", analyze);


  // Gera e baixa a planilha Excel.
  async function saveWorkbook(workbook, filename) {
    const status = $("#import-status");
    try {
      const api = window.pywebview && window.pywebview.api;
      if (api && typeof api.save_file === "function") {
        const base64 = XLSX.write(workbook, { bookType: "xlsx", type: "base64", compression: true });
        const result = await api.save_file(filename, base64);
        if (result && result.cancelled) {
          if (status) status.textContent = "Exportação cancelada. Nenhum arquivo foi salvo.";
          return false;
        }
        if (!result || result.saved !== true) throw new Error(result?.message || "O Windows não confirmou o salvamento do relatório.");
        if (status) status.textContent = "Relatório salvo em: " + (result.path || result.name || filename);
        return true;
      }
      XLSX.writeFile(workbook, filename, { compression: true });
      if (status) status.textContent = "Download do relatório iniciado pelo navegador.";
      return true;
    } catch (error) {
      if (status) status.textContent = "Falha ao exportar relatório: " + (error?.message || String(error));
      return false;
    }
  }

  // Configura filtros automáticos no cabeçalho da planilha.
  function applyWorksheetAutoFilter(sheet) {
    if (!sheet || !sheet["!ref"]) return;
    sheet["!autofilter"] = { ref: sheet["!ref"] };
  }

  // Adiciona à planilha uma aba com instruções para leitura.
  function addExcelUserGuide(workbook) {
    const rows = [
      ["PERSONALIZAÇÃO DO RELATÓRIO"],
      ["Coluna", "Como usar"],
      ["Ação na planilha", "Em cada venda, altere o valor padrão Manter para Ocultar ou Excluir."],
      ["Manter", "Mantém o registro no relatório."],
      ["Ocultar", "Use o filtro da coluna Ação na planilha para desmarcar Ocultar. O registro permanece salvo no arquivo."],
      ["Excluir", "Filtre Excluir, selecione as linhas visíveis e use Excluir Linhas no Excel para remover definitivamente."],
      ["Observação do usuário", "Campo livre para anotar o motivo da ocultação ou exclusão."],
      ["Importante", "Essas alterações afetam somente a cópia do Excel. Não alteram os arquivos Datasys/Thalles nem o histórico original da auditoria."]
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = [{ wch: 26 }, { wch: 105 }];
    XLSX.utils.book_append_sheet(workbook, sheet, "Instruções");
  }

  // Aplica formatação às linhas conforme o status da auditoria.
  function applyFullReportStatusStyles(sheet, headers, sourceRows) {
    const customerColumn = headers.indexOf("Cliente");
    const resultColumn = headers.indexOf("Resultado");
    sourceRows.forEach((row, index) => {
      const category = categoryOf(row);
      const rgb = category === "released" ? "168454"
        : category === "error" ? "C83F42" : "C47A12";
      [customerColumn, resultColumn].forEach(column => {
        if (column < 0) return;
        const address = XLSX.utils.encode_cell({ r: index + 1, c: column });
        const cell = sheet[address];
        if (!cell) return;
        cell.s = {
          ...(cell.s || {}),
          font: { ...((cell.s || {}).font || {}), bold: true, color: { rgb } }
        };
      });
    });
  }

  // Seleciona e executa o tipo de exportação solicitado.
  async function exportExcel(mode) {
    try { await ensureXlsx(); }
    catch (error) { $("#import-status").textContent = "Não foi possível preparar o Excel: " + error.message; return; }
    if(!state.results.length){ $("#import-status").textContent="Importe os relatórios antes de exportar a auditoria."; return; }
    const selected=mode==="errors"?state.results.filter(row=>categoryOf(row)==="error"):mode==="released"?state.results.filter(row=>categoryOf(row)==="released"):state.results;
    if(!selected.length){ $("#import-status").textContent="Não há vendas nessa categoria para exportar."; return; }
    const rows=selected.map(row=>{const diagnostic=window.TelecelAuditMatch.describeAuditResult(row);const category=categoryOf(row);return {"Linha (GSM)":row.gsm,"CPF/CNPJ":row.cpfCnpj||"",Contrato:row.contract||"",Cliente:row.customer,Loja:row.store,Vendedor:row.seller,Plano:row.plan||"",IMEI:row.serialType==="imei"?row.imei:"",ICCID:row.serialType==="iccid"?row.imei:"", "Identificador não reconhecido":row.serialType==="unidentified"?row.imei:"",Origem:row.source,"Método do vínculo":row.mergeMethod||"sem vínculo","Linhas Datasys":(row.sourceRows?.datasys||[]).join(", "),"Linhas Thalles":(row.sourceRows?.thalles||[]).join(", "),Cruzamento:row.matchType||"Sem detalhes de cruzamento","Motivo / evidência":diagnostic.reason,"Ação recomendada":diagnostic.action,"Ação na planilha":"Manter","Observação do usuário":"","Linhas Thalles associadas":row.thallesRowCount||0,"Operações Thalles":(row.thallesOperations||[]).join(" | "),"Status Thalles":Object.entries(row.thallesStatuses||{}).map(([status,count])=>(normalize(status)==="green"?"Liberado":status)+" ("+count+")").join(" | "),"Validação GSM":row.fieldChecks?row.fieldChecks.gsmStatus:"sem dados","Campo GSM":row.fieldChecks?row.fieldChecks.gsmKind:"não aplicável","Validação plano":row.fieldChecks?row.fieldChecks.planStatus:"sem dados","Validação serial por tipo":row.fieldChecks?row.fieldChecks.serialStatus:"sem dados","Data da venda":row.saleDate||"Não identificada","Vigência CBCF na venda":row.cbcfSaleCheck?row.cbcfSaleCheck.label:"Aguardando vínculo","Status da avaliação CBCF":row.cbcfSaleCheck?row.cbcfSaleCheck.status:"pending","Consulta CBCF":row.cbcfRequired?({yes:"Fidelizado",no:"Não fidelizado",pending:"Aguardando vínculo"}[row.cbcf]||"Aguardando vínculo"):"Não aplicável","Coleta CBCF por GSM":(row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)])?((row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)]).status||"parcial"):"Não consultado","Contratos encontrados no GSM":(row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)])?((row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)]).contractsAvailable||0):0,"Contratos consultados":(row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)])?((row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)]).contractsRead||0):0,"Fidelizações lidas (sem vínculo)":(row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)])?((row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)]).fidelityRows||0):0,"Falhas de leitura CBCF":(row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)])?((row.cbcfBatch||state.cbcfByGsm[digits(row.gsm)]).readErrors||0):0,"Consulta por CPF realizada":row.cbcfSnapshot&&row.cbcfSnapshot.personSearchPerformed?"Sim":"Não","Contratos CBCF":row.cbcfSnapshot?row.cbcfSnapshot.contracts.length:0,"Abas correntes/terminadas":row.cbcfSnapshot?(row.cbcfSnapshot.currentChecked&&row.cbcfSnapshot.terminatedChecked?"Ambas verificadas":"Não verificadas"):"Não consultado","Histórico de outros GSMs":row.cbcfSnapshot?(row.cbcfSnapshot.relatedGsms||[]).join(" | "):"",Divergências:row.errors.length?row.errors.join(" | "):category==="released"?"Nenhuma divergência confirmada":diagnostic.reason,Resultado:category==="released"?"Liberado":category==="error"?"Reprovado — "+(row.errors.join(" | ")||resultState(row).label):"Pendente — "+diagnostic.reason};});
    const workbook=XLSX.utils.book_new(), headers=Object.keys(rows[0]), sheet=XLSX.utils.json_to_sheet(rows);
    sheet["!cols"]=headers.map(key=>({wch:key==="Motivo / evidência"?58:key==="Ação recomendada"?62:key==="Cruzamento"?48:key==="Ação na planilha"?20:key==="Observação do usuário"?38:Math.min(36,Math.max(14,key.length+3))}));
    applyWorksheetAutoFilter(sheet);
    applyFullReportStatusStyles(sheet, headers, selected);
    XLSX.utils.book_append_sheet(workbook,sheet,mode==="errors"?"Somente erros":mode==="released"?"Liberadas":"Auditoria completa");
    addExcelUserGuide(workbook);
    await saveWorkbook(workbook, "auditoria-vendas-telecel-" + mode + ".xlsx");
  }
  // Monta o relatório detalhado com evidências das duas fontes.
  async function exportTwoSourceReport() {
    try { await ensureXlsx(); }
    catch (error) { $("#import-status").textContent = "Não foi possível preparar o Excel: " + error.message; return; }
    if (!state.analyzed || !state.results.length) {
      $("#import-status").textContent = "Conclua a conferência dos relatórios Datasys e Thales antes de exportar.";
      return;
    }
    const helper = window.TelecelAuditThales;
    const byRows = rows => new Map(rows.map(row => [Number(row.sourceRow), row]));
    const datasysByRow = byRows(state.datasysAllRows);
    const thallesByRow = byRows(state.thallesAllRows);
    const value = (row, names) => {
      for (const name of names) {
        const found = helper.valueByHeader(row, name);
        if (found) return found;
      }
      return "";
    };
    const headers = [
      "ID auditoria", "Situação", "Motivo / evidência", "Ação recomendada",
      "Linha do cliente (GSM)", "CPF/CNPJ do cliente", "Contrato do cliente",
      "Pedido Datasys", "Protocolo / ordem Siebel Datasys", "GSM Datasys", "Loja Datasys", "Vendedor Datasys",
      "Operação Datasys", "Plano Datasys", "IMEI Datasys", "ICCID Datasys",
      "ID pacote Thales", "Protocolo Thales", "GSM Thales", "Loja Thales", "Vendedor Thales",
      "Operação Thales", "Plano Thales", "IMEI Thales", "Serial acessório Thales", "Status Thales",
      "Consulta CBCF", "Ação na planilha", "Observação do usuário"
    ];
    const rowData = result => {
      const sourceDs = (result.sourceRows?.datasys || []).map(id => datasysByRow.get(Number(id))).filter(Boolean);
      const sourceTh = (result.sourceRows?.thalles || []).map(id => thallesByRow.get(Number(id))).filter(Boolean);
      const evidence = result.sourceEvidence || {};
      const ds = sourceDs[0] || (evidence.datasys || [])[0] || {};
      const th = sourceTh[0] || (evidence.thalles || [])[0] || {};
      const status = categoryOf(result) === "released" ? "Liberado" : categoryOf(result) === "error" ? "Reprovado" : "Pendente";
      const diagnostic = window.TelecelAuditMatch.describeAuditResult(result);
      const reason = diagnostic.reason;
      const recommendation = diagnostic.action;
      return [
        result.id || "", status, reason, recommendation,
        result.gsm || "", result.cpfCnpj || "", result.contract || "",
        value(ds, ["Pedido", "PV", "ID do pacote"]) || ds.order || "", value(ds, ["Número da Ordem Siebel", "Protocolo"]) || ds.protocol || "",
        ds.gsm || "", ds.store || "", ds.seller || "", ds.operation || ds.modality || "", ds.plan || "",
        ds.serialType === "imei" ? ds.imei : "", ds.serialType === "iccid" ? (ds.iccid || ds.imei) : "",
        th.saleId || "", th.transactionId || "", th.gsm || "", th.store || "", th.seller || "",
        th.operation || th.modality || "", th.plan || "", th.serialType === "imei" ? th.imei : "",
        th.accessorySerial || "", normalize(th.status) === "green" ? "Liberado" : (th.status || ""),
        result.cbcfSaleCheck?.label || (result.cbcfRequired ? "Aguardando validação CBCF" : "Não aplicável"),
        "Manter", ""
      ];
    };
    const linked = state.results.filter(row =>
      row.transactionMatched === true && !(row.errors || []).length);
    const confirmedDivergences = state.results.filter(row => (row.errors || []).length > 0);
    const pending = state.results.filter(row => categoryOf(row) === "pending");
    const exclusiveDatasys = state.results.filter(row => row.source === "Datasys" &&
      (row.sourceRows?.datasys || []).length && !(row.sourceRows?.thalles || []).length);
    const exclusiveThalles = state.results.filter(row => row.source === "Thalles" &&
      !(row.sourceRows?.datasys || []).length);
    const duplicates = state.duplicateRecords.map(item => {
      const sourceRow = item.original || item;
      return [
        item.source || "", item.sourceSheet || "", item.sourceRow || "", item.packageKey || "",
        sourceRow.gsm || "", sourceRow.transactionId || sourceRow.saleId || "",
        sourceRow.operation || sourceRow.modality || "", normalize(sourceRow.status) === "green" ? "Liberado" : (sourceRow.status || ""),
        item.reason || "Chave repetida; conferir sem descartar a linha.",
        "Manter", ""
      ];
    });
    const summary = [
      ["Indicador", "Quantidade"],
      ["Registros considerados", state.results.length],
      ["Vínculos confirmados Datasys/Thales", linked.length],
      ["Divergências confirmadas", confirmedDivergences.length],
      ["Pendências / revisão manual", pending.length],
      ["Cópias/linhas com chave repetida preservadas", state.duplicateRecords.length],
      ["Exclusivos Datasys", exclusiveDatasys.length],
      ["Exclusivos Thales", exclusiveThalles.length],
      ["Linhas Datasys lidas", state.sourceSummary.datasys || 0],
      ["Linhas Thales lidas em todas as abas", state.sourceSummary.thallesRows || 0],
      ["IDs Thales únicos após deduplicação", state.sourceSummary.thallesUnique || 0]
    ];
    const workbook = XLSX.utils.book_new();
    const addSheet = (name, columns, rows) => {
      const sheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
      applyWorksheetAutoFilter(sheet);
      XLSX.utils.book_append_sheet(workbook, sheet, name);
    };
    const summarySheet = XLSX.utils.aoa_to_sheet(summary);
    applyWorksheetAutoFilter(summarySheet);
    XLSX.utils.book_append_sheet(workbook, summarySheet, "Resumo");
    addSheet("Vendas conferidas", headers, linked.map(rowData));
    addSheet("Divergências", headers, confirmedDivergences.map(rowData));
    addSheet("Pendências", headers, pending.map(rowData));
    addSheet("Registros exclusivos Datasys", headers, exclusiveDatasys.map(rowData));
    addSheet("Registros exclusivos Thales", headers, exclusiveThalles.map(rowData));
    addSheet("Duplicidades", ["Fonte", "Aba", "Linha", "Chave repetida", "GSM", "Pedido/Protocolo", "Operação", "Status original", "Observação", "Ação na planilha", "Observação do usuário"], duplicates);
    addExcelUserGuide(workbook);
    await saveWorkbook(workbook, "conferencia-vendas-datasys-thales-" + new Date().toISOString().slice(0, 10) + ".xlsx");
  }
  $("#export-two-source")?.addEventListener("click", exportTwoSourceReport);
  $("#export-full")?.addEventListener("click",()=>exportExcel("full"));
  $("#export-errors")?.addEventListener("click",()=>exportExcel("errors"));
  $("#export-released")?.addEventListener("click",()=>exportExcel("released"));
  ["store","seller","status","protocol","operation","origin"].forEach(key=>$("#filter-"+key)?.addEventListener("change",event=>{state.filters[key]=event.target.value;renderRows();updateChart(filteredResults());}));
  $("#filter-gsm")?.addEventListener("input", event => { state.filters.gsm = event.target.value; renderRows(); updateChart(filteredResults()); });
  document.querySelectorAll(".sales-category").forEach(button => button.addEventListener("click", () => { state.category=button.dataset.category; state.visibleLimit=100; renderRows(); }));
  $("#sales-search")?.addEventListener("input", event => { state.search=event.target.value; state.visibleLimit=100; renderRows(); });
  $("#sales-rows")?.addEventListener("click", event => { if(event.target.closest("#sales-load-more")){state.visibleLimit+=100;renderRows();return;} const item=event.target.closest("[data-sale-id]"); if(item){state.selectedSale=item.dataset.saleId;renderRows();} });
  $("#clear-filters")?.addEventListener("click",()=>{state.filters={store:"",seller:"",status:"",gsm:"",protocol:"",operation:"",origin:""};["store","seller","status","protocol","operation","origin"].forEach(key=>{const select=$("#filter-"+key);if(select)select.value="";});$("#filter-gsm").value="";renderRows();updateChart(filteredResults());});


  // Integração explícita com o agente local Both. O navegador é iniciado no PC do operador.
  const bothApi = "http://127.0.0.1:8765";
  const bothConnectButton = $("#both-connect");
  const bothInspectButton = $("#both-inspect");
  const bothBatchButton = $("#both-batch");
  const bothBatchResult = $("#both-batch-result");
  const bothFidelityInspectButton = $("#both-fidelity-inspect");
  const bothFidelityInspectResult = $("#both-fidelity-inspect-result");
  const bothDetail = $("#both-connection-detail");
  let bothPollHandle = null;
  let bothAuthenticated = false;
  // Envia requisições ao serviço local responsável pela automação CBCF.
  // ============================================================
  // 9. INTEGRAÇÃO COM O ROBÔ LOCAL CBCF (BOTH)
  // ============================================================
  async function bothRequest(path, options = {}) {
    const response = await fetch(bothApi + path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || ("Falha HTTP " + response.status));
    return payload;
  }
  // Atualiza a interface com o estado atual do robô Both.
  function showBothStatus(data) {
    const running = data && data.browser === "running";
    const authenticated = !!(data && data.authenticated === true);
    const status = $("#bot-status");
    if (status) {
      status.textContent = authenticated ? "CBCF CONECTADO" : (running ? "NAVEGADOR BOTH ABERTO" : "CBCF NÃO CONECTADO");
      status.classList.toggle("connected", authenticated);
    }
    bothAuthenticated = authenticated;
    const progress = data && data.progress;
    if (progress && state.results.length) {
      const counts = auditProgressCounts();
      const total = counts.total;
      const backendTotal = Number(progress.total || 0);
      const done = backendTotal === total
        ? Math.min(total, Math.max(0, Number(progress.processed || 0)))
        : (progress.running ? Math.min(total, Math.max(0, Number(progress.processed || 0))) : total);
      const pct = total ? Math.round(done / total * 100) : 0;
      if ($("#audit-progress")) $("#audit-progress").hidden = false;
      if ($("#audit-percent")) $("#audit-percent").textContent = pct >= 100 ? "100% dos registros analisados" : pct + "% analisados";
      if ($("#audit-progress-bar")) $("#audit-progress-bar").style.width = pct + "%";
      if ($("#progress-processed")) $("#progress-processed").textContent = done + " / " + total + " registros analisados";
      if ($("#progress-pending")) $("#progress-pending").textContent = counts.pending + " pendentes para revisão";
      if ($("#progress-errors")) $("#progress-errors").textContent = counts.rejected + " reprovados";
      if ($("#progress-stage")) $("#progress-stage").textContent = progress.running
        ? (progress.stage || "Consultas CBCF em andamento.")
        : finalAuditStage(counts.pending, counts.cbcfPending);
      if ($("#bot-activity")) $("#bot-activity").textContent = progress.running
        ? "BOT EM ATIVIDADE"
        : (counts.pending > 0 ? "BOT CONCLUÍDO · REVISÃO PENDENTE" : "BOT CONCLUÍDO");
    }
    if (bothInspectButton) bothInspectButton.disabled = !running;
    if (bothFidelityInspectButton) bothFidelityInspectButton.disabled = !authenticated;
    if (bothBatchButton) bothBatchButton.disabled = !authenticated || !state.analyzed || !state.results.some(row => digits(row.gsm).length >= 10);
    if (bothDetail && data) bothDetail.textContent = data.message || "Status recebido do agente local.";
    if (bothConnectButton) bothConnectButton.textContent = running ? "Reabrir portal CBCF" : "Conectar Both ao CBCF";
  }
  // Consulta o serviço local e atualiza o status do robô.
  async function refreshBothStatus() {
    try { showBothStatus(await bothRequest("/api/cbcf/status")); }
    catch (_) {
      if (bothDetail) bothDetail.textContent = "Agente local indisponível. Abra o atalho da Auditoria Telecel para iniciar o serviço local.";
      if (bothInspectButton) bothInspectButton.disabled = true;
    }
  }
  // Inicia o serviço local que controla o navegador CBCF.
  async function startAuditBot() {
    const centralConfigured = Boolean((centralUrlInput?.value || centralApiBase).trim());
    if (centralConfigured && (!centralToken || !centralShopId)) {
      state.auditStatus = "paused";
      await persistAudit();
      updateResumeButton();
      const message = "Entre no Both e selecione uma loja antes de iniciar a auditoria centralizada.";
      if ($("#progress-stage")) $("#progress-stage").textContent = message;
      if ($("#import-status")) $("#import-status").textContent = message + " Os dados importados continuam salvos localmente.";
      return;
    }
    state.auditStatus = "running"; updateResumeButton(); await persistAudit();
    activateView("conferencia");
    const progressBox=$("#audit-progress");
    if(progressBox) progressBox.hidden=false;
    if($("#progress-stage")) $("#progress-stage").textContent="Verificando sessão CBCF e preparando o Both.";
    if($("#bot-activity")) $("#bot-activity").textContent="BOT INICIANDO";
    try {
      await bothRequest("/api/cbcf/start", {method:"POST"});
      if(!bothPollHandle) bothPollHandle=window.setInterval(refreshBothStatus,1500);
      const deadline=Date.now()+10*60*1000;
      while(Date.now()<deadline) {
        const status=await bothRequest("/api/cbcf/status");
        showBothStatus(status);
        if(status.authenticated) { if($("#progress-stage")) $("#progress-stage").textContent="Autenticação confirmada. Iniciando consultas no CBCF."; $("#import-status").textContent="CBCF autenticado; o Both iniciou as consultas em segundo plano."; await runBothBatch(); return; }
        if($("#progress-stage")) $("#progress-stage").textContent="Aguardando autenticação do usuário na janela do CBCF.";
        await new Promise(resolve=>window.setTimeout(resolve,1500));
      }
      throw new Error("O login CBCF não foi confirmado após 10 minutos. Você pode tentar Conferir vendas novamente.");
    } catch(error) {
      state.auditStatus = "paused"; await persistAudit(); updateResumeButton();
      if(bothBatchResult) bothBatchResult.textContent="Auditoria local não iniciada: "+error.message;
      if($("#progress-stage")) $("#progress-stage").textContent=error.message;
      if($("#bot-activity")) $("#bot-activity").textContent="BOT AGUARDANDO";
      updateMascot(false,"AGUARDANDO CBCF");
    }
  }
  bothConnectButton?.addEventListener("click", async () => {
    bothConnectButton.disabled = true;
    bothConnectButton.textContent = "Abrindo navegador...";
    if (bothDetail) bothDetail.textContent = "Solicitando abertura do CBCF no navegador controlado pelo Both...";
    updateMascot(true, "CONECTANDO AO CBCF...");
    try {
      const result = await bothRequest("/api/cbcf/start", { method: "POST" });
      if (bothDetail) bothDetail.textContent = result.message || "Navegador do Both iniciado.";
      await refreshBothStatus();
      if (!bothPollHandle) bothPollHandle = window.setInterval(refreshBothStatus, 5000);
    } catch (error) {
      if (bothDetail) bothDetail.textContent = "Não foi possível conectar: " + error.message;
      updateMascot(false, "AGENTE LOCAL INDISPONÍVEL");
    } finally {
      bothConnectButton.disabled = false;
    }
  });
  // Executa as consultas CBCF em lote para as vendas elegíveis.
  async function runBothBatch() {
    const sales = window.TelecelAuditMatch.filterEligibleCbcfSales(state.results).map(row => ({
        saleId: String(row.id || ""),
        gsm: digits(row.gsm),
        portedGsm: digits(row.portedGsm || ""),
        portability: row.portability === true,
        contract: digits(row.contract || ""),
        contractAmbiguous: row.contractAmbiguous === true,
        cpfCnpj: digits(row.cpfCnpj || ""),
        cpfCnpjAmbiguous: row.cpfCnpjAmbiguous === true,
        transactionMatched: row.transactionMatched === true,
        greenConfirmed: row.greenConfirmed === true,
        saleDate: String(row.saleDate || ""),
        saleDateAmbiguous: row.saleDateAmbiguous === true
      }));
    const completedGsms = new Set(Object.entries(state.cbcfByGsm).filter(([,value]) => ["completed","no_contract_found"].includes(value.status)).map(([gsm]) => gsm));
    const gsms = [...new Set(sales.map(sale => sale.gsm))].filter(gsm => !completedGsms.has(gsm));
    if (!gsms.length) {
      const counts = auditProgressCounts();
      const message = sales.length
        ? "Consultas CBCF elegíveis encerradas. " + counts.cbcfPending + " venda(s) ainda não têm vigência confirmada; " + counts.pending + " registro(s) permanecem pendentes no total."
        : "Nenhuma venda atende aos critérios de consulta CBCF. " + counts.pending + " registro(s) permanecem pendentes para revisão manual.";
      if (bothBatchResult) bothBatchResult.textContent = message;
      if ($("#import-status")) $("#import-status").textContent = message;
      state.auditStatus = finalAuditStatus(counts.pending); await persistAudit(); updateResumeButton();
      const total = counts.total;
      if ($("#audit-progress")) $("#audit-progress").hidden = false;
      if ($("#audit-percent")) $("#audit-percent").textContent = total ? "100% dos registros analisados" : "0%";
      if ($("#audit-progress-bar")) $("#audit-progress-bar").style.width = total ? "100%" : "0%";
      if ($("#progress-processed")) $("#progress-processed").textContent = total + " / " + total + " registros analisados";
      if ($("#progress-pending")) $("#progress-pending").textContent = counts.pending + " pendentes para revisão";
      if ($("#progress-errors")) $("#progress-errors").textContent = counts.rejected + " reprovados";
      if ($("#progress-stage")) $("#progress-stage").textContent = finalAuditStage(counts.pending, counts.cbcfPending);
      if ($("#bot-activity")) $("#bot-activity").textContent = counts.pending ? "BOT CONCLUÍDO · REVISÃO PENDENTE" : "BOT CONCLUÍDO";
      return;
    }
    if (!bothAuthenticated) throw new Error("Autenticação CBCF pendente.");
    bothBatchButton.disabled = true;
    bothBatchButton.textContent = "Consultando...";
    renderRows();
    updateMascot(true, "CONSULTANDO FIDELIZAÇÕES...");
    let totals = { requested: gsms.length, unique: gsms.length, duplicatesSkipped: 0, contractsRead: 0, fidelityRows: 0, noContracts: 0, errors: 0 };
    try {
      const chunks = [];
      const chunkSize = 5;
      for (let i = 0; i < gsms.length; i += chunkSize) chunks.push(gsms.slice(i, i + chunkSize));
      const pendingQuerySales = sales.filter(sale => gsms.includes(sale.gsm));
      let processedOffset = Math.max(0, state.results.length - pendingQuerySales.length);
      for (let i = 0; i < chunks.length; i++) {
        if (bothBatchResult) bothBatchResult.textContent = "Consultando lote " + (i + 1) + " de " + chunks.length + " · " + Math.min((i + 1) * chunkSize, gsms.length) + " de " + gsms.length + " GSMs enviados.";
        const chunkSales = sales.filter(sale => chunks[i].includes(sale.gsm));
        const response = await bothRequest("/api/cbcf/batch-fidelities", {
          method: "POST",
          body: JSON.stringify({ gsms: chunks[i], sales: chunkSales, totalSales: state.results.length, processedOffset })
        });
        const attemptedGsms = new Set();
        (Array.isArray(response.results) ? response.results : []).forEach(item => {
          if (Number(item.errorCode) === 401) return;
          const indexes = Array.isArray(item.sourceIndexes) && item.sourceIndexes.length ? item.sourceIndexes : [item.item];
          indexes.forEach(index => {
            const gsm = chunks[i][Number(index) - 1];
            if (gsm) attemptedGsms.add(gsm);
          });
        });
        processedOffset += chunkSales.filter(sale => attemptedGsms.has(sale.gsm)).length;
        const part = response.summary || {};
        ["contractsRead", "fidelityRows", "noContracts", "errors"].forEach(key => totals[key] += Number(part[key] || 0));
        (Array.isArray(response.results) ? response.results : []).forEach(item => {
          const sourceIndex = Number(Array.isArray(item.sourceIndexes) && item.sourceIndexes.length
            ? item.sourceIndexes[0]
            : item.item);
          const gsm = Number.isInteger(sourceIndex) && sourceIndex >= 1 ? chunks[i][sourceIndex - 1] : "";
          if (!gsm) return;
          const contracts = Array.isArray(item.contracts) ? item.contracts : [];
          const fidelityRows = contracts.reduce((sum, contract) => {
            const fidelities = contract && contract.fidelities && typeof contract.fidelities === "object" ? contract.fidelities : {};
            return sum + ["current", "terminated"].reduce((tabSum, tab) => {
              const tables = Array.isArray(fidelities[tab]) ? fidelities[tab] : [];
              return tabSum + tables.reduce((tableSum, table) =>
                tableSum + (Array.isArray(table.rows) ? table.rows.length : 0), 0);
            }, 0);
          }, 0);
          const readErrors = contracts.reduce((sum, contract) =>
            sum + (Array.isArray(contract.fidelityReadErrors) ? contract.fidelityReadErrors.length : 0)
              + (contract && contract.status === "error" ? 1 : 0), 0);
          const fidelityActions = contracts.flatMap(contract =>
            Array.isArray(contract.fidelityActions) ? contract.fidelityActions : []);
          const actionRows = fidelityActions.length;
          const actionControls = fidelityActions.reduce((sum, action) =>
            sum + (Array.isArray(action.controls) ? action.controls.length : 0), 0);
          const actionLabels = [...new Set(fidelityActions.flatMap(action =>
            (Array.isArray(action.controls) ? action.controls : [])
              .map(control => String(control.label || control.title || control.ariaLabel || "").trim())
              .filter(Boolean)))].slice(0, 8);
          const evidence = {
            status: String(item.status || "partial"),
            contractsAvailable: Number(item.contractsAvailable || contracts.length || 0),
            contractsRead: contracts.length,
            contractsOmitted: Number(item.contractsOmitted || 0),
            fidelityRows,
            readErrors,
            personSearches: Array.isArray(item.personSearches) ? item.personSearches : [],
            actionRows,
            actionControls,
            actionLabels,
            contractTypes: [...new Set(contracts.map(contract => String(contract.contractType || "unknown")))],
            contracts
          };
          state.cbcfByGsm[gsm] = evidence;
          state.results.forEach(row => {
            if (digits(row.gsm) === gsm) row.cbcfBatch = evidence;
          });
        });
        (Array.isArray(response.saleChecks) ? response.saleChecks : []).forEach(check => {
          const row = state.results.find(item => String(item.id) === String(check.saleId));
          if (row) {
            row.cbcfSaleCheck = {
              status: String(check.status || "pending"),
              label: String(check.label || "Vínculo contratual não confirmado")
            };
            if (check.status === "fidelity_active_on_sale_date") row.cbcf = "yes";
            else if (check.status === "no_fidelity_on_sale_date") row.cbcf = "no";
            row.cbcfSnapshot = {
              ...(row.cbcfSnapshot || {}),
              status: row.cbcf,
              label: row.cbcfSaleCheck.label,
              saleCheckStatus: row.cbcfSaleCheck.status
            };
          }
        });
        updateDashboard();
        await persistAudit();
      }
      const evaluatedSales = state.results.filter(row =>
        row.cbcfSaleCheck && ["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(row.cbcfSaleCheck.status)
      );
      const activeAtSale = evaluatedSales.filter(row => row.cbcfSaleCheck.status === "fidelity_active_on_sale_date").length;
      const noActiveAtSale = evaluatedSales.filter(row => row.cbcfSaleCheck.status === "no_fidelity_on_sale_date").length;
      const pendingSaleChecks = state.results.filter(row =>
        row.cbcfRequired && (!row.cbcfSaleCheck || !["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(row.cbcfSaleCheck.status))
      ).length;
      const counts = auditProgressCounts();
      if (bothBatchResult) bothBatchResult.textContent = "Consultas CBCF encerradas: " + totals.requested + " GSMs · " + totals.contractsRead + " contratos consultados · " + totals.fidelityRows + " registros de fidelização lidos · " + totals.noContracts + " GSMs sem contrato localizado · " + totals.errors + " falhas. Resultado por data: " + activeAtSale + " com fidelização ativa · " + noActiveAtSale + " sem vigência listada · " + pendingSaleChecks + " pendentes ou inconclusivas. No total, " + counts.pending + " registros continuam pendentes para revisão. Nenhuma venda é liberada automaticamente.";
      $("#import-status").textContent = counts.pending
        ? "Consultas CBCF encerradas; " + counts.pending + " registros continuam pendentes para revisão."
        : "Análise concluída. CBCF consultado para " + totals.requested + " GSMs únicos; " + totals.errors + " falha(s) técnica(s).";
      updateMascot(false, "CONSULTA CBCF CONCLUÍDA — VALIDAR VÍNCULOS");
      updateDashboard();
      state.auditStatus = finalAuditStatus(counts.pending); await persistAudit(); updateResumeButton();
      if ($("#progress-stage")) $("#progress-stage").textContent = finalAuditStage(counts.pending, pendingSaleChecks);
      if ($("#audit-percent")) $("#audit-percent").textContent = counts.total ? "100% dos registros analisados" : "0%";
      if ($("#audit-progress-bar")) $("#audit-progress-bar").style.width = counts.total ? "100%" : "0%";
      if ($("#progress-processed")) $("#progress-processed").textContent = counts.total + " / " + counts.total + " registros analisados";
      if ($("#progress-pending")) $("#progress-pending").textContent = counts.pending + " pendentes para revisão";
      if ($("#progress-errors")) $("#progress-errors").textContent = counts.rejected + " reprovados";
    } catch (error) {
      state.auditStatus = "paused"; await persistAudit(); updateResumeButton();
      if (bothBatchResult) bothBatchResult.textContent = "Consulta interrompida: " + error.message + ". Nenhuma venda foi liberada automaticamente.";
      updateMascot(false, "CONSULTA CBCF INTERROMPIDA");
    } finally {
      updateResumeButton();
      bothBatchButton.disabled = !bothAuthenticated || !state.analyzed || !state.results.some(row => digits(row.gsm).length >= 10);
      bothBatchButton.textContent = "Consultar fidelizações em lote";
    }
  }
  bothBatchButton?.addEventListener("click", runBothBatch);
  bothFidelityInspectButton?.addEventListener("click", async () => {
    if (!bothAuthenticated) {
      if (bothFidelityInspectResult) bothFidelityInspectResult.textContent = "Autentique o CBCF no navegador do Both antes de inspecionar.";
      return;
    }
    bothFidelityInspectButton.disabled = true;
    bothFidelityInspectButton.textContent = "Inspecionando...";
    if (bothFidelityInspectResult) bothFidelityInspectResult.textContent = "Lendo a estrutura das abas corrente e terminada do contrato atualmente aberto. Nenhum controle será acionado.";
    try {
      const summaries = [];
      for (const tab of ["current", "terminated"]) {
        const response = await bothRequest("/api/cbcf/inspect-fidelity-actions", {
          method: "POST",
          body: JSON.stringify({ tab })
        });
        const tables = Array.isArray(response.tables) ? response.tables : [];
        const rows = tables.flatMap(table => Array.isArray(table.rows) ? table.rows : []);
        const actionable = rows.filter(row =>
          row.rowClickable || row.rowDoubleClickable || row.rowHasPointer ||
          (Array.isArray(row.clickableCells) && row.clickableCells.length) ||
          (Array.isArray(row.controls) && row.controls.some(control => control.hasClickAction || control.hasLink))
        );
        const labels = [...new Set(actionable.flatMap(row =>
          (Array.isArray(row.controls) ? row.controls : [])
            .map(control => String(control.label || "").trim())
            .filter(Boolean)))].slice(0, 5);
        const tabLabel = tab === "current" ? "Correntes" : "Terminadas";
        summaries.push(
          tabLabel + ": " + tables.length + " tabela(s), " + rows.length + " linha(s), " +
          actionable.length + " linha(s) com possível ação" +
          (labels.length ? " · rótulos: " + labels.join(", ") : "")
        );
      }
      if (bothFidelityInspectResult) bothFidelityInspectResult.textContent =
        summaries.join(" | ") + ". Inspeção estrutural concluída; nenhum detalhe foi aberto ou alterado.";
    } catch (error) {
      if (bothFidelityInspectResult) bothFidelityInspectResult.textContent =
        "Não foi possível inspecionar as ações: " + error.message +
        ". Confirme se um contrato está aberto no navegador do Both.";
    } finally {
      bothFidelityInspectButton.disabled = !bothAuthenticated;
      bothFidelityInspectButton.textContent = "Inspecionar ações das fidelizações";
    }
  });
  bothInspectButton?.addEventListener("click", async () => {
    bothInspectButton.disabled = true;
    if (bothDetail) bothDetail.textContent = "Verificando a interface visível do CBCF...";
    try {
      const result = await bothRequest("/api/cbcf/inspect");
      const structure = result.structure || {};
      // ============================================================
  // 10. NAVEGAÇÃO ENTRE AS TELAS
  // ============================================================
  const buttons = (structure.buttons || []).map(item => item.text).filter(Boolean);
      const fields = (structure.fields || []).map(item => item.id).filter(Boolean);
      const hasLogout = buttons.some(text => normalize(text) === "logout");
      const current = await bothRequest("/api/cbcf/status");
      showBothStatus({ ...current, authenticated: hasLogout });
      if (bothDetail) bothDetail.textContent = "CBCF acessível. " + (hasLogout ? "Sessão autenticada indicada pelo botão LOGOUT. " : "Autenticação ainda não confirmada. ") + "Campos reconhecidos: " + fields.join(", ") + ".";
      updateMascot(false, hasLogout ? "CBCF CONECTADO" : "CBCF ABERTO — VALIDAR LOGIN");
    } catch (error) {
      if (bothDetail) bothDetail.textContent = "Não foi possível verificar: " + error.message;
    } finally {
      bothInspectButton.disabled = false;
    }
  });
  const validViews = ["overview", "divergencias", "fontes", "conferencia"];
  // Alterna entre as telas principais da aplicação.
  function activateView(view) {
    if (!validViews.includes(view)) return;
    document.querySelectorAll("[data-view-panel]").forEach(panel => {
      const active = panel.getAttribute("data-view-panel") === view;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    document.querySelectorAll("button[data-view]").forEach(button => {
      const active = button.getAttribute("data-view") === view;
      button.classList.toggle("selected", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }
  document.addEventListener("click", event => {
    const button = event.target.closest("button[data-view]");
    if (button) { event.preventDefault(); activateView(button.getAttribute("data-view")); return; }
    const link = event.target.closest(".topnav a");
    if (link) {
      const map = {"#vendas":"overview","#ocorrencias":"divergencias","#fontes":"fontes","#processo":"conferencia"};
      const view = map[link.getAttribute("href")];
      if (view) { event.preventDefault(); activateView(view); }
    }
  });
  activateView("overview");
      const today = $("#today-label");
  if (today) today.textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(new Date()).toLocaleUpperCase("pt-BR");
  updateDashboard();

  // Primeiro deixa o WebView2 pintar a interface. O histórico e o agente CBCF
  // são inicializados depois, sem bloquear a abertura/maximização da janela.
  window.setTimeout(async () => {
    try {
      const records = await refreshAuditHistory(false);
      const latest = Array.isArray(records) ? records[0] : null;
      if (latest && !state.datasysFile && !state.thallesFile && !state.results.length) {
        await restoreAudit(latest.id);
      }
    } catch (error) {
      console.warn("Não foi possível restaurar a última auditoria local.", error);
    }
  }, 1200);
  window.setTimeout(() => {
    refreshBothStatus().catch(error => console.warn("Não foi possível verificar o agente local.", error));
    if (!bothPollHandle) bothPollHandle = window.setInterval(() => {
      refreshBothStatus().catch(error => console.warn("Falha ao atualizar o estado do CBCF.", error));
    }, 10000);
  }, 1800);
})();
