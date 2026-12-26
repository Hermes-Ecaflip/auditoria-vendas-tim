// CONTROLADOR DA INTERFACE: arquivos, painel, filtros, detalhes, lote CBCF, histórico e sincronização.
// As regras ficam em audit-match.js / audit-engine.js e o Excel em audit-report.js.
(() => {
  const appVersion = (/[?&]v=([\d.]+)/.exec(document.currentScript?.src || "") || [])[1] || "";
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
      library.src = "./vendor/xlsx-js-style.bundle.js?v=1.11.1";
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
  // Troca de tema: o tema novo se abre em círculo a partir do botão. O navegador anima duas fotos da tela, em vez de
  // mudar a cor de cada elemento (que travava com a lista cheia). Sem esse recurso, ou com animações desligadas no
  // Windows, a troca é direta.
  let themeTransition = null, chosenTheme = savedTheme === "dark" ? "dark" : "light";
  themeButton?.addEventListener("click", () => {
    const root = document.documentElement;
    const next = chosenTheme = chosenTheme === "dark" ? "light" : "dark";
    try { localStorage.setItem("telecel-theme", next); } catch (_) {}
    themeTransition?.skipTransition(); // clique repetido: termina a anterior e começa outra
    if (typeof document.startViewTransition !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { applyTheme(next); return; }
    const box = themeButton.getBoundingClientRect(), width = window.innerWidth, height = window.innerHeight;
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    // Em porcentagem, para valer também com o zoom do app.
    const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) / (Math.hypot(width, height) / Math.SQRT2) * 100;
    const at = " at " + x / width * 100 + "% " + y / height * 100 + "%)";
    root.classList.add("theme-switching");
    const transition = document.startViewTransition(() => applyTheme(next));
    themeTransition = transition;
    transition.ready.then(() => {
      root.animate({ clipPath: ["circle(0%" + at, "circle(" + reach + "%" + at] }, { duration: 620, easing: "cubic-bezier(.45,0,.15,1)", fill: "both", pseudoElement: "::view-transition-new(root)" });
      themeButton.querySelector(".theme-toggle-icon")?.animate({ transform: ["rotate(-90deg) scale(.4)", "none"], opacity: [0, 1] }, { duration: 460, easing: "cubic-bezier(.2,.8,.2,1)" });
    }).catch(() => {}); // interrompida: o tema já foi trocado, só não há animação
    transition.finished.finally(() => {
      if (themeTransition !== transition) return;
      themeTransition = null;
      root.classList.remove("theme-switching");
    });
  });
  // Zoom do app: Ctrl + roda do mouse (ou Ctrl + "+", Ctrl + "-", Ctrl + "0" para voltar a 100%). Funciona também no
  // aplicativo desktop, onde o zoom do navegador pode não estar disponível. O nível fica salvo neste computador.
  const ZOOM_MIN = 50, ZOOM_MAX = 200, ZOOM_STEP = 10;
  let zoomLevel = 100, zoomHintTimer;
  const zoomHint = document.createElement("div");
  zoomHint.className = "zoom-hint";
  zoomHint.id = "zoom-hint";
  zoomHint.setAttribute("role", "status");
  zoomHint.setAttribute("aria-live", "polite");
  zoomHint.hidden = true;
  document.body.appendChild(zoomHint);
  function applyZoom(level, announce) {
    zoomLevel = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(Number(level) / ZOOM_STEP) * ZOOM_STEP || 100));
    document.documentElement.style.zoom = zoomLevel === 100 ? "" : String(zoomLevel / 100);
    document.documentElement.dataset.zoom = String(zoomLevel);
    try { localStorage.setItem("telecel-zoom", String(zoomLevel)); } catch (_) {}
    if (!announce) return;
    zoomHint.textContent = "Zoom " + zoomLevel + "%" + (zoomLevel === 100 ? "" : " · Ctrl + 0 volta a 100%");
    zoomHint.hidden = false;
    window.clearTimeout(zoomHintTimer);
    zoomHintTimer = window.setTimeout(() => { zoomHint.hidden = true; }, 1400);
  }
  let savedZoom = 100;
  try { savedZoom = Number(localStorage.getItem("telecel-zoom")) || 100; } catch (_) {}
  applyZoom(savedZoom, false);
  window.addEventListener("wheel", event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    applyZoom(zoomLevel + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP), true);
  }, { passive: false });
  window.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key;
    if (key === "+" || key === "=" || event.code === "NumpadAdd") { event.preventDefault(); applyZoom(zoomLevel + ZOOM_STEP, true); }
    else if (key === "-" || key === "_" || event.code === "NumpadSubtract") { event.preventDefault(); applyZoom(zoomLevel - ZOOM_STEP, true); }
    else if (key === "0" || event.code === "Numpad0") { event.preventDefault(); applyZoom(100, true); }
  });
  const state = { ranking: { field: "store", order: "errors", scope: "" }, datasysFile: null, thallesFile: null, saleItems: [], reimbursementSheet: [], priceTables: [], reimbursement: null, datasys: [], datasysAllRows: [], thalles: [], thallesAllRows: [], pendingRows: [], results: [], duplicateRecords: [], sourceSummary: {}, cbcfByGsm: {}, analyzed: false, selectedSale: null, category: "all", search: "", visibleLimit: 100, filters: { store: "", seller: "", gsm: "", customer: "", protocol: "", operation: "", from: "", to: "", reason: null, origin: "", followup: "", change: "" }, previous: new Map(), missingErrors: 0, summaries: [], followups: [], auditId: null, restoredFromHistory: false, auditUpdatedAt: null, auditStatus: "idle", auditCreatedAt: null, auditRevision: 1, ignoredList: [], cbcfBatchId: null, cbcfRun: null, readOnlyHistory: false };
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
  // Identificador UUID v4 (exigido pelo servidor central), mesmo sem crypto.randomUUID.
  const makeAuditId = () => {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  };
  // Monta o objeto completo que representa a auditoria atual.
  function auditRecord() {
    const createdAt = state.auditCreatedAt || new Date().toISOString();
    // Grava em cada venda o resultado exibido agora: o histórico continua igual mesmo após mudança de regras.
    Engine.freezeResultStates(state.results, state.cbcfByGsm);
    const duplicates = state.duplicateRecords.map(item => {
      const row = item.original || {};
      return { source: item.source, sourceSheet: item.sourceSheet, sourceRow: item.sourceRow,
        packageKey: item.packageKey, conflictFields: item.conflictFields || [], reason: item.reason, gsm: row.gsm || "",
        protocol: row.transactionId || row.saleId || "", operation: row.operation || row.modality || "",
        status: row.status || "" };
    });
    return { situation: Engine.auditSituation(state.results, state.cbcfByGsm), saleItems: state.saleItems, reimbursementSheet: state.reimbursementSheet, id: state.auditId, createdAt, updatedAt: new Date().toISOString(), status: state.auditStatus, revision: state.auditRevision, durationSeconds: Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 1000)), files: state.fileNames || [], schemaVersion: Engine.SCHEMA_VERSION, rulesVersion: state.sourceSummary?.rulesVersion || Engine.RULES_VERSION, results: state.results, cbcfByGsm: state.cbcfByGsm, sourceSummary: state.sourceSummary, duplicateRecords: duplicates, ignoredList: state.ignoredList || [] };
  }
  // Salva o estado atual da auditoria no armazenamento local.
  async function persistAudit() {
    // Auditoria do histórico gerada com regras anteriores: somente leitura (não regrava nem sincroniza).
    if (state.readOnlyHistory) return;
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
  // Impressão digital de cada venda já confirmada no servidor (por auditoria).
  const centralSyncedRows = new Map();
  const rowFingerprint = row => JSON.stringify(row);
  function rememberSyncedRows(rows) {
    const known = centralSyncedRows.get(state.auditId) || new Map();
    rows.forEach(row => known.set(String(row.id), rowFingerprint(row)));
    centralSyncedRows.set(state.auditId, known);
  }
  // Sincroniza a auditoria com o serviço central de forma incremental e idempotente:
  // cria uma vez com o conjunto completo e depois envia só as vendas alteradas (PATCH),
  // que o servidor mescla por id sem duplicar nem apagar resultados já salvos.
  async function syncCentralAudit() {
    if (!centralToken || !centralShopId || !state.auditId) return;
    const rows = state.results;
    const counts = Engine.summarizeResults(rows, state.cbcfByGsm);
    const summary = {
      total: counts.total,
      approved: counts.released,
      rejected: counts.error,
      pending: counts.pending,
      cbcfRequired: counts.cbcfRequired,
      cbcfPending: counts.cbcfPending,
      errors: rows.filter(row => row.cbcfSaleCheck?.status === "cbcf_lookup_error").length,
      ignored: (state.ignoredList || []).length,
      rulesVersion: Engine.RULES_VERSION
    };
    const base = { status: state.auditStatus, total_sales: rows.length, duration_seconds: auditRecord().durationSeconds, summary };
    const auditPath = "/api/audits/" + encodeURIComponent(state.auditId);
    const patch = async changed => {
      const revision = Math.max(1, Number(state.auditRevision || 1)) + 1;
      const response = await centralRequest(auditPath + "/results", { method: "PATCH", body: JSON.stringify({ ...base, revision, results: changed }) });
      state.auditRevision = Number(response.revision) || revision;
      rememberSyncedRows(changed);
    };
    if (!centralSyncedAudits.has(state.auditId)) {
      try {
        const created = await centralRequest("/api/audits", { method: "POST", body: JSON.stringify({ id: state.auditId, shop_id: centralShopId, ...base, results: rows, revision: 1 }) });
        state.auditRevision = Number(created.revision) || 1;
        rememberSyncedRows(rows);
      } catch (error) {
        if (!/409|já existe|incompletos/i.test(error.message)) throw error;
        const remote = await centralRequest(auditPath);
        state.auditRevision = Number(remote.revision) || 1;
        await patch(rows);
      }
      centralSyncedAudits.add(state.auditId);
    } else {
      const known = centralSyncedRows.get(state.auditId) || new Map();
      const changed = rows.filter(row => known.get(String(row.id)) !== rowFingerprint(row));
      try { await patch(changed); }
      catch (error) {
        if (!/fora de sequência|409/i.test(error.message)) throw error;
        const remote = await centralRequest(auditPath);
        state.auditRevision = Number(remote.revision) || state.auditRevision;
        await patch(changed);
      }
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
      select.replaceChildren(new Option(state.restoredFromHistory || state.readOnlyHistory ? "Auditoria aberta do histórico" : "Auditoria atual", ""));
      records.filter(record => record.id !== state.auditId).forEach(record => {
        const date = new Date(record.updatedAt || record.createdAt);
        const label = (Number.isNaN(date.getTime()) ? "Auditoria" : date.toLocaleString("pt-BR")) + " · " + (Engine.situationLabel(record.situation) || "salva") + " · " + (record.resultCount ?? record.results?.length ?? 0) + " vendas";
        select.add(new Option(label, record.id));
      });
      fillOldSituations(records.filter(record => !record.situation && record.id !== state.auditId), select);
      if (centralToken) {
        try {
          const remoteRecords = await centralRequest("/api/audits");
          const localIds = new Set(records.map(record => record.id));
          remoteRecords.forEach(record => {
            if (record.id === state.auditId || localIds.has(record.id)) return;
            const date = new Date(record.updated_at || record.created_at);
            const label = (Number.isNaN(date.getTime()) ? "Auditoria central" : date.toLocaleString("pt-BR")) +
              " · " + (record.status === "complete" ? "concluída" : record.status === "review" ? "concluída, com pendentes" : "faltam consultas no CBCF") +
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
  // Auditorias salvas por versões anteriores: calcula a situação uma vez, em segundo plano, e guarda só no índice.
  let fillingSituations = false;
  async function fillOldSituations(records, select) {
    if (fillingSituations || !records.length) return;
    fillingSituations = true;
    try {
      for (const record of records) {
        const audit = await auditStore.get(record.id);
        if (!audit) continue;
        const situation = Engine.auditSituation(Engine.migrateAuditRecord(audit).results, audit.cbcfByGsm);
        await auditStore.saveSituation(record, situation);
        const option = [...select.options].find(item => item.value === record.id);
        if (option) option.textContent = option.textContent.replace(" · salva · ", " · " + Engine.situationLabel(situation) + " · ");
      }
    } catch (error) { console.warn("Não foi possível completar a situação das auditorias salvas.", error); }
    finally { fillingSituations = false; }
  }
  // Situação da auditoria ao lado do histórico (muda junto com o botão de retomada).
  function renderAuditState() {
    const stateLabel = $("#table-state");
    if (stateLabel) {
      const auditLabels = { running: "AUDITORIA EM ANDAMENTO", paused: "FALTA CONSULTAR O CBCF", review: "CONCLUÍDA, COM PENDENTES", complete: "AUDITORIA CONCLUÍDA" };
      stateLabel.textContent = !state.analyzed ? "AGUARDANDO ARQUIVOS"
        : state.readOnlyHistory ? "HISTÓRICO · REGRAS ANTERIORES (SOMENTE LEITURA)"
        : (auditLabels[state.auditStatus] || "DADOS IMPORTADOS");
    }
  }
  // Atualiza a disponibilidade do botão de retomada.
  function updateResumeButton() {
    renderAuditState();
    const button = $("#resume-audit");
    if (!button) return;
    const remaining = hasResumableAuditRows();
    button.hidden = !state.analyzed || !remaining || state.auditStatus === "running";
    $("#agenda-query").hidden = button.hidden || !state.agendaHere;
  }
  // Verifica se ainda existem registros que podem ser processados.
  function hasResumableAuditRows() {
    // Só é retomável uma venda que passou pelos critérios para consulta CBCF e ainda não tem decisão
    // final (nunca consultada, falha técnica, leitura incompleta ou janela de 15 dias ainda aberta).
    // Linhas sem liberação, vínculo, data ou referência contratual ficam para revisão,
    // não devem deixar a auditoria aparentando estar interrompida.
    if (state.readOnlyHistory) return false;
    const M = window.TelecelAuditMatch;
    return M.filterEligibleCbcfSales(state.results).some(row => M.cbcfNeedsQuery(row)) || state.results.some(M.deviceLookupMissing);
  }
  // Calcula os totais de registros por etapa da auditoria.
  function auditProgressCounts() {
    const pending = state.results.filter(row => categoryOf(row) === "pending").length;
    const rejected = state.results.filter(row => categoryOf(row) === "error").length;
    const released = state.results.filter(row => categoryOf(row) === "released").length;
    const M = window.TelecelAuditMatch;
    // Venda já com erro comprovado por outro motivo (ex.: sem par no Thalles) não "aguarda" o CBCF: a consulta
    // não muda a decisão. Esses contadores só incluem vendas que ainda podem mudar com o CBCF.
    const awaitingCbcf = row => (row.cbcfRequired ? !M.isCbcfFinalStatus(row.cbcfSaleCheck?.status) : M.linePlanCheck(row)?.status === "waiting") && categoryOf(row) !== "error";
    const cbcfPending = state.results.filter(awaitingCbcf).length;
    const cbcfRequired = state.results.filter(row => row.cbcfRequired).length;
    // Consultáveis: vendas que o Both pode consultar agora (vínculo Datasys×Thalles, Green, GSM e data).
    // As demais que exigem CBCF aguardam a resolução do vínculo e não contam como consulta parada.
    const queryable = M.filterEligibleCbcfSales(state.results).concat(state.results.filter(M.isPlanLookup));
    const cbcfQueryable = queryable.length;
    const cbcfConsulted = queryable.filter(row => (row.cbcfSaleCheck?.status && row.cbcfSaleCheck.status !== "pending") ||
      Boolean(state.cbcfByGsm[digits(row.gsm)])).length;
    const cbcfConfirmed = state.results.filter(row => row.cbcfRequired && M.isCbcfApprovalStatus(row.cbcfSaleCheck?.status)).length;
    return { total: state.results.length, pending, rejected, released, cbcfPending, cbcfRequired, cbcfQueryable, cbcfConsulted,
      cbcfConfirmed, cbcfWaitingLink: state.results.filter(row => awaitingCbcf(row) && !queryable.includes(row)).length };
  }
  // Progresso exibido: conciliação (vendas auditadas) separada das consultas CBCF.
  // Nunca mostra 100% como se o CBCF estivesse concluído quando ainda há vendas sem decisão CBCF final.
  function renderProgress(agentProgress) {
    const counts = auditProgressCounts();
    const queryable = counts.cbcfQueryable, consulted = counts.cbcfConsulted;
    const run = state.cbcfRun || null;
    const running = Boolean(agentProgress?.running || run?.running);
    // 100% = todas as vendas consultáveis já passaram pelo CBCF. Vendas que exigem CBCF mas ainda
    // não têm vínculo ficam fora da barra e aparecem como "aguardam vínculo" (não é consulta travada).
    const pct = queryable ? (consulted >= queryable ? 100 : Math.floor(consulted / queryable * 100)) : 100;
    const reused = state.results.filter(row => row.cbcfSaleCheck?.reusedFrom).length;
    const set = (selector, text) => { const node = $(selector); if (node) node.textContent = text; };
    if ($("#audit-progress")) $("#audit-progress").hidden = !counts.total;
    set("#audit-percent", !counts.total ? "0%" : counts.cbcfRequired
      ? pct + "% das consultas CBCF possíveis concluídas"
      : "Conciliação concluída · nenhuma venda exige CBCF");
    if ($("#audit-progress-bar")) $("#audit-progress-bar").style.width = (counts.total ? pct : 0) + "%";
    set("#progress-processed", counts.total + " vendas auditadas · CBCF: " + consulted + " de " + queryable + " vendas consultáveis consultadas · " +
      counts.cbcfConfirmed + " com fidelização compatível em até 15 dias" +
      (counts.cbcfWaitingLink ? " · " + counts.cbcfWaitingLink + " aguardam vínculo Datasys×Thalles antes do CBCF" : "") +
      (reused ? " · " + reused + (reused === 1 ? " já aprovada" : " já aprovadas") + " em auditoria anterior, sem nova consulta" : "") +
      (run && run.totalGsms ? " · " + run.doneGsms + " de " + run.totalGsms + " consultas CBCF (GSM ou CPF da Fibra)" : ""));
    set("#progress-pending", counts.pending + " pendentes para revisão");
    set("#progress-errors", counts.rejected + " com erro");
    set("#progress-stage", running ? (agentProgress?.stage || "Consultas CBCF em andamento.") : finalAuditStage(counts.pending, counts.cbcfPending));
    return counts;
  }
  // Define o status final com base nas pendências.
  function finalAuditStatus(pendingReview) {
    if (Engine.auditSituation(state.results, state.cbcfByGsm).missing) return "paused";
    return pendingReview ? "review" : "complete";
  }
  // Define a etapa final apresentada ao usuário.
  function finalAuditStage(pendingReview, pendingCbcf = 0) {
    if (Engine.auditSituation(state.results, state.cbcfByGsm).missing) {
      return "Arquivos conciliados. " + pendingReview +
        " registro(s) continuam pendentes para revisão; " + pendingCbcf +
        " consulta(s) CBCF podem ser retomadas.";
    }
    if (pendingReview) {
      return "Conciliação e consultas encerradas. " + pendingReview +
        " registro(s) continuam pendentes para revisão manual; " + pendingCbcf +
        " venda(s) ainda não têm decisão CBCF final" + (window.TelecelAuditMatch.filterEligibleCbcfSales(state.results).some(window.TelecelAuditMatch.cbcfNeedsQuery) ? " (há vendas no prazo dos 15 dias: veja a Agenda)." : ".");
    }
    return "Conciliação e validações concluídas. Não há registros pendentes.";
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
          status: remote.status, revision: remote.revision, durationSeconds: remote.duration_seconds || 0, files: [], results: remote.results || [],
          cbcfByGsm: Object.fromEntries((remote.results || []).filter(row => row.cbcfBatch)
            .map(row => [digits(row.gsm), row.cbcfBatch]))
        };
        centralSyncedAudits.add(audit.id);
      }
      if (!audit) return;
      audit = Engine.migrateAuditRecord(audit);
      state.fileNames = Array.isArray(audit.files) ? audit.files : []; state.importOpen = false; resetFilters();
      state.restoredFromHistory = true; state.auditUpdatedAt = audit.updatedAt || null;
      state.auditId = audit.id; state.auditCreatedAt = audit.createdAt; state.auditStatus = audit.status === "running" ? "paused" : (audit.status || "paused");
      state.auditRevision = Number(audit.revision || 1);
      // Regras anteriores: mostra o que foi gravado (sem refiltrar nem reavaliar) e bloqueia gravação e consultas.
      state.readOnlyHistory = audit.rulesOutdated === true;
      state.cbcfBatchId = null; state.cbcfRun = null;
      state.results = state.readOnlyHistory ? audit.results : window.TelecelAuditMatch.filterNonAuditableAuditResults(audit.results);
      state.ignoredList = Array.isArray(audit.ignoredList) ? audit.ignoredList : [];
      state.sourceSummary = audit.sourceSummary || {};
      const policyBox = $("#policy-green-doc");
      if (policyBox) policyBox.checked = (state.sourceSummary.documentationPolicy || Engine.DEFAULT_DOCUMENTATION_POLICY) === "green_comprova";
      state.duplicateRecords = (Array.isArray(audit.duplicateRecords) ? audit.duplicateRecords : [])
        .filter(item => !window.TelecelAuditMatch.isNonAuditableOperation(item));
      state.cbcfByGsm = audit.cbcfByGsm || {};
      if (["running", "paused"].includes(audit.status) && !state.readOnlyHistory) state.auditStatus = finalAuditStatus(state.results.some(row => categoryOf(row) === "pending"));
      state.saleItems = Array.isArray(audit.saleItems) ? audit.saleItems : [];
      state.reimbursementSheet = Array.isArray(audit.reimbursementSheet) ? audit.reimbursementSheet : [];
      refreshReimbursement();
      state.analyzed = state.results.length > 0; state.datasysFile = null; state.thallesFile = null;
      state.category = "all"; state.search = ""; state.visibleLimit = 100; state.selectedSale = null;
      $("#sales-search").value = "";
      $("#import-status").textContent = (record ? "Auditoria local restaurada" : "Auditoria central restaurada") +
        (audit.files?.length ? " (" + audit.files.join(" + ") + ")" : "") + ". Resultados carregados do histórico." +
        (audit.rulesOutdated ? " Somente leitura: auditoria gerada com regras anteriores (" + audit.rulesVersion + "). Os resultados mostrados são os gravados na época" +
          (audit.frozenStatesMissing ? "; " + audit.frozenStatesMissing + " venda(s) sem resultado gravado aparecem recalculadas apenas para exibição" : "") +
          ". Para aplicar as regras atuais, reimporte os relatórios (gera uma nova auditoria; esta continua no histórico)." : "");
      renderProgress();
      // Abrir uma auditoria não a regrava: o histórico só muda quando há nova consulta ou retomada.
      state.previous = new Map(); state.missingErrors = 0;
      updateDashboard(); await refreshAuditHistory();
      await applyMemory(false);
      if (state.auditId === audit.id) updateDashboard();
    } catch (error) { console.warn("Não foi possível restaurar a auditoria local.", error); }
  }
  $("#audit-history")?.addEventListener("change", event => { if (event.target.value) restoreAudit(event.target.value); });
  $("#resume-audit")?.addEventListener("click", async () => { if (!state.analyzed || state.readOnlyHistory) return; state.auditStatus = "running"; await persistAudit(); await startAuditBot(); });
  // ============================================================
  // 2. LEITURA DOS RELATÓRIOS — o motor da auditoria fica em audit-engine.js
  // ============================================================
  const Engine = window.TelecelAuditEngine;
  const Report = window.TelecelAuditReport;
  const Finance = window.TelecelAuditFinance;
  const Mail = window.TelecelAuditMail;
  const Followup = window.TelecelAuditFollowup;
  const Ranking = window.TelecelAuditRanking;
  const Reimbursement = window.TelecelAuditReimbursement;
  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const parseDateOnly = value => window.TelecelAuditMatch.parseDateOnly(value);
  // Lê o arquivo importado (tipo e tamanho validados) e extrai as abas relevantes.
  async function readFile(file, source) {
    Engine.validateUploadFile(file);
    await ensureXlsx();
    const buffer = new Uint8Array(await file.arrayBuffer());
    if (/\.xls[xm]?$/i.test(file.name) && isReimbursementFile(buffer)) throw new Error(file.name + " é a tabela da TIM ou a planilha de reembolsos. Use o cartão \"Tabela TIM ou reembolsos\".");
    return Engine.readWorkbook(XLSX, buffer, file.name, source);
  }
  const isReimbursementFile = bytes => { try { return Boolean(Reimbursement.detect(XLSX, bytes)); } catch (_) { return false; } };
  // ADM/Price e Price Back: recalcula para a auditoria da tela e atualiza o cartão. Não muda o resultado das vendas.
  function refreshReimbursement() {
    state.reimbursement = Reimbursement.build({ results: state.results, items: state.saleItems, sheet: state.reimbursementSheet, tables: state.priceTables });
    const latest = state.priceTables.map(table => table.start).sort().pop();
    const text = state.reimbursementSheet.length ? "Planilha de reembolsos: " + state.reimbursementSheet.length + (state.reimbursementSheet.length === 1 ? " item" : " itens") : latest ? "Tabela TIM de " + Reimbursement.brDate(latest) : "";
    $("#reimbursement-file-name").textContent = text || "Selecionar arquivo";
    $('label[for="reimbursement-file"]').classList.toggle("is-ready", Boolean(text));
    $("#reimbursement-source-state").textContent = text || "Sem tabela";
  }
  // Pode ser importada antes ou depois da conferência: a auditoria e as consultas do CBCF continuam como estão.
  async function receiveReimbursementFile(file) {
    if (!file) return;
    Engine.validateUploadFile(file);
    await ensureXlsx();
    const read = Reimbursement.readFile(XLSX, new Uint8Array(await file.arrayBuffer()), file.name);
    if (read.kind === "tabela") {
      state.priceTables = [...state.priceTables.filter(table => table.start !== read.table.start), read.table];
      try { state.priceTables = await auditStore.priceTables({ ...read.table, savedAt: new Date().toISOString() }); }
      catch (error) { console.warn("A tabela vale só até fechar o app.", error); }
    } else state.reimbursementSheet = read.items;
    refreshReimbursement();
    if (state.analyzed) { renderRows(); await persistAudit(); }
    const done = state.analyzed ? " " + state.reimbursement.linked + " aparelho(s) e acessório(s) desta auditoria com ADM/Price e Price Back." : "";
    const old = state.analyzed && state.saleItems.length === 0 && read.kind === "tabela" ? " Esta auditoria foi salva sem os valores do Datasys; importe os relatórios de novo para calcular." : "";
    showToast((read.kind === "tabela" ? "Tabela TIM de " + Reimbursement.brDate(read.table.start) + " guardada." : "Planilha de reembolsos lida.") + done + old);
  }
  $("#reimbursement-file")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    receiveReimbursementFile(file).catch(error => showToast(error.message));
  });
  // Guarda o relatório escolhido (botão ou arrastado) e atualiza o cartão dele.
  function setReportFile(source, file) {
    if (state.analyzed) state.reimbursementSheet = [];
    state.saleItems = [];
    const id = source === "Datasys" ? "datasys-file" : "thalles-file";
    $("#" + id + "-name").textContent = file ? file.name : "Selecionar arquivo";
    $('label[for="' + id + '"]').classList.toggle("is-ready", Boolean(file));
    state[source === "Datasys" ? "datasysFile" : "thallesFile"] = file;
    $("#analyze-files").disabled = !(state.datasysFile && state.thallesFile);
    state.analyzed = false;
    state.pendingRows = [];
    state.results = [];
    state.cbcfByGsm = {};
    state.ignoredList = [];
    state.auditId = null;
    state.cbcfBatchId = null;
    state.cbcfRun = null;
    state.readOnlyHistory = false;
    state.auditStatus = "idle";
    state.auditCreatedAt = null; state.restoredFromHistory = false; state.auditUpdatedAt = null;
    const historySelect = $("#audit-history"); if (historySelect) historySelect.value = "";
    refreshReimbursement();
    updateDashboard();
    $("#import-status").textContent = state.datasysFile && state.thallesFile
      ? "Os dois relatórios foram selecionados. Clique em Conferir vendas."
      : "Falta o relatório " + (state.datasysFile ? "Thalles" : state.thallesFile ? "Datasys" : "Datasys e o Thalles") + " para iniciar a conferência.";
  }
  $("#datasys-file")?.addEventListener("change", event => setReportFile("Datasys", event.target.files?.[0] || null));
  $("#thalles-file")?.addEventListener("change", event => setReportFile("Thalles", event.target.files?.[0] || null));
  $("#import-toggle")?.addEventListener("click", () => { state.importOpen = !state.importOpen; renderImportPanel(); });
  // Com resultado na tela, a área de importação vira uma faixa com os nomes dos arquivos.
  function renderImportPanel() {
    const compact = state.analyzed && !state.importOpen;
    $("#vendas").classList.toggle("has-results", state.analyzed);
    $("#vendas").classList.toggle("import-collapsed", compact);
    $("#import-compact").hidden = !state.analyzed;
    $("#import-files").textContent = (state.fileNames || []).join(" + ") || "Nomes não registrados no histórico";
    $("#import-toggle").textContent = compact ? "↑ Importar outros relatórios" : "Fechar";
    $("#import-toggle").setAttribute("aria-expanded", String(!compact));
    const loaded = state.analyzed ? "Lido nesta auditoria" : "Aguardando relatório";
    $("#datasys-source-state").textContent = state.datasysFile && !state.analyzed ? "Selecionado" : loaded;
    $("#thalles-source-state").textContent = state.thallesFile && !state.analyzed ? "Selecionado" : loaded;
  }

  // Arquivos arrastados para qualquer lugar da janela: cada um é reconhecido pelo cabeçalho.
  const dropOverlay = $("#drop-overlay");
  const draggingFiles = event => Array.from(event.dataTransfer?.types || []).includes("Files");
  window.addEventListener("dragover", event => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    dropOverlay.hidden = false;
  });
  window.addEventListener("dragleave", event => { if (!event.relatedTarget) dropOverlay.hidden = true; });
  window.addEventListener("drop", event => {
    if (!draggingFiles(event)) return;
    event.preventDefault(); // sem isto a janela do app abriria o arquivo no lugar da auditoria
    dropOverlay.hidden = true;
    receiveDroppedFiles([...event.dataTransfer.files]).catch(error => showToast(error.message));
  });
  async function receiveDroppedFiles(files) {
    if (!files.length) return;
    if (state.auditStatus === "running" || state.cbcfRun?.running) { showToast("Espere a auditoria em andamento terminar para trocar os relatórios."); return; }
    if (files.length > 3) { showToast("Solte só os relatórios Datasys e Thalles e, se quiser, a tabela da TIM ou a planilha de reembolsos."); return; }
    showToast("Reconhecendo os relatórios...");
    await ensureXlsx();
    const found = {}, problems = [];
    for (const file of files) {
      let source = "";
      try {
        Engine.validateUploadFile(file);
        const bytes = new Uint8Array(await file.arrayBuffer());
        source = /\.xls[xm]?$/i.test(file.name) && isReimbursementFile(bytes) ? "Reembolsos" : Engine.detectReportSource(XLSX, bytes, file.name);
        if (!source) problems.push("Não reconheci " + file.name + ". Use os botões para escolher o relatório.");
      } catch (error) { problems.push(error.message); }
      if (source && found[source]) problems.push("Os dois arquivos parecem ser do " + source + ".");
      else if (source) found[source] = file;
    }
    if (problems.length) { showToast(problems.join(" ")); return; }
    const extra = found.Reembolsos;
    delete found.Reembolsos;
    Object.entries(found).forEach(([source, file]) => {
      $(source === "Datasys" ? "#datasys-file" : "#thalles-file").value = "";
      setReportFile(source, file);
    });
    if (extra) await receiveReimbursementFile(extra);
    if (!Object.keys(found).length) return;
    if (!extra) showToast(Object.keys(found).join(" e ") + (files.length > 1 ? " reconhecidos." : " reconhecido."));
    if (!$("#analyze-files").disabled) $("#analyze-files").focus({ preventScroll: true });
    $(".import-workspace").scrollIntoView({ block: "center" });
  }

  // ============================================================
  // 6. PAINEL, FILTROS E APRESENTAÇÃO DOS RESULTADOS
  // ============================================================
  // Both: dorme sem trabalho, gira trabalhando e acorda quando precisa do usuário. O texto ao lado
  // sempre acompanha o estado (cor e desenho nunca são o único indicador).
  const BOTH_STATES = {
    sleeping: { label: "Both descansando", activity: "BOT AGUARDANDO" },
    waiting: { label: "Both esperando você", activity: "BOT ESPERANDO VOCÊ" },
    working: { label: "Both trabalhando na conferência", activity: "BOT EM ATIVIDADE" },
    error: { label: "Both encontrou um problema e precisa de atenção", activity: "BOT PRECISA DE ATENÇÃO" },
    done: { label: "Both concluiu a etapa", activity: "BOT CONCLUÍDO" }
  };
  const BOTH_REST_AFTER = 5 * 60 * 1000; // depois de concluir, o desenho volta a dormir (o texto continua)
  let bothState = "sleeping", bothAgentDown = false, bothRestTimer = 0;
  function setBothState(name, message, activity) {
    bothState = BOTH_STATES[name] ? name : "sleeping";
    const info = BOTH_STATES[bothState];
    const text = message || (bothState === "working" ? "TRABALHANDO..." : "CBCF NÃO CONECTADO");
    document.querySelectorAll("[data-both-avatar]").forEach(node => {
      node.setAttribute("data-state", bothState);
      if (node.getAttribute("role") === "img") node.setAttribute("aria-label", info.label + ": " + text.toLocaleLowerCase("pt-BR"));
    });
    window.clearTimeout(bothRestTimer);
    if (bothState === "done") bothRestTimer = window.setTimeout(() =>
      document.querySelectorAll("[data-both-avatar]").forEach(node => node.setAttribute("data-state", "sleeping")), BOTH_REST_AFTER);
    const status = $("#bot-status");
    if (status) status.textContent = text;
    const badge = $("#bot-activity");
    if (badge) badge.textContent = activity || info.activity;
  }
  // Aviso do Windows (ícone piscando e notificação, sem som) quando o usuário está em outra janela. Só totais, nunca clientes.
  function notifyDesktop(title, message) {
    const api = window.pywebview?.api;
    if (typeof api?.notify !== "function") return;
    Promise.resolve(api.notify(title, message)).catch(error => console.warn("Aviso do Windows indisponível.", error));
  }
  function notifyAuditDone(counts) {
    const errors = state.results.filter(row => categoryOf(row) === "error").length;
    notifyDesktop("Auditoria concluída", state.results.length + " venda(s) conferida(s): " + errors + " com erro e " + counts.pending + " pendente(s).");
  }
  function setMetric(id, value, note) {
    const node = $(id);
    if (node) node.textContent = value;
    const noteNode = $(id + "-note");
    if (noteNode && note) noteNode.textContent = note;
  }
  // Motivos de uma venda com erro ou pendente, pelo título (o texto antes dos dois-pontos), sem repetir.
  // Os detalhes de cada venda (números, datas) ficam no painel da venda.
  function rowReasons(row) {
    const current = resultState(row);
    return Ranking.reasonsOf(row, current.category, current.label);
  }
  const matchesReason = (row, reason) => categoryOf(row) === reason.category && rowReasons(row).includes(reason.text);
  // Listas de motivos (erros, pendentes e os principais na visão geral). Clicar abre as vendas do motivo.
  function renderIssues() {
    const counts = { error: new Map(), pending: new Map() }, sales = { error: 0, pending: 0 };
    state.results.forEach(row => {
      const category = categoryOf(row);
      if (!counts[category]) return;
      sales[category] += 1;
      rowReasons(row).forEach(text => counts[category].set(text, (counts[category].get(text) || 0) + 1));
    });
    const entriesOf = category => [...counts[category].entries()].map(([text, count]) => ({ category, text, count })).sort((a, b) => b.count - a.count);
    const plural = count => count + (count === 1 ? " venda" : " vendas");
    const html = (entries, empty) => entries.length ? entries.map(item =>
      '<button type="button" class="issue-dynamic" data-reason-category="' + item.category + '" data-reason="' + escapeHtml(item.text) + '"><span class="issue-symbol ' +
      (item.category === "error" ? 'red">!' : 'amber">◷') + '</span><span><b>' + escapeHtml(item.text) + '</b><small>' +
      (item.category === "error" ? "Com erro" : "Pendente") + '</small></span><strong>' + plural(item.count) + ' ›</strong></button>').join("")
      : '<div class="empty-state">' + (state.analyzed ? empty : "Importe os relatórios para ver os motivos.") + '</div>';
    const errors = entriesOf("error"), pending = entriesOf("pending");
    $("#issue-count").textContent = plural(sales.error);
    $("#pending-reason-count").textContent = plural(sales.pending);
    $("#issue-list").innerHTML = html(errors, "Nenhuma venda com erro.");
    $("#pending-list").innerHTML = html(pending, "Nenhuma venda pendente.");
    $("#top-issues").innerHTML = html([...errors, ...pending].sort((a, b) => b.count - a.count).slice(0, 5), "Nenhuma venda com erro ou pendente.");
  }
  // Abre a lista já filtrada por situação e, se houver, por motivo.
  function openSales(category, reason = null, filters = {}) {
    if (!state.results.length) return;
    resetFilters();
    state.filters.reason = reason;
    Object.entries(filters).forEach(([key, value]) => { state.filters[key] = value; $("#filter-" + key).value = value; });
    state.category = category;
    state.search = ""; $("#sales-search").value = "";
    state.visibleLimit = 100; state.selectedSale = null;
    activateView("conferencia");
    renderRows();
    $("#sales-rows").scrollTop = 0;
    $("#filter-panel").scrollIntoView({ block: "start" });
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  }

  // Classificação final única (painel, filtros, Excel, histórico e servidor central).
  function categoryOf(row) {
    return Engine.categoryOf(row, state.cbcfByGsm);
  }
  // Aplica os filtros escolhidos pelo usuário aos resultados.
  function filteredResults() {
    return state.results.filter(row =>
      (!state.filters.store || row.store === state.filters.store) &&
      (!state.filters.seller || Ranking.personOf(row).person === state.filters.seller) &&
      (!state.filters.gsm || normalize(row.gsm).includes(normalize(state.filters.gsm))) &&
      (!state.filters.customer || customerMatches(row, state.filters.customer)) &&
      (!state.filters.protocol || normalize(row.protocol + " " + Report.salesOrdersOf(row)).includes(normalize(state.filters.protocol))) &&
      (!state.filters.operation || row.operation === state.filters.operation) &&
      (!state.filters.from || (row.saleDate && row.saleDate >= state.filters.from)) &&
      (!state.filters.to || (row.saleDate && row.saleDate <= state.filters.to)) &&
      (!state.filters.reason || matchesReason(row, state.filters.reason)) &&
      (!state.filters.followup || followupOf(row) === state.filters.followup) &&
      (!state.filters.change || changeOf(row) === state.filters.change) &&
      (!state.filters.origin || row.source === state.filters.origin));
  }
  // Cliente: parte do nome (sem acento/caixa) ou, com 3+ dígitos, parte do CPF/CNPJ.
  function customerMatches(row, query) {
    const text = normalize(query), numbers = digits(query);
    if (numbers.length >= 3 && digits(row.cpfCnpj).includes(numbers)) return true;
    return Boolean(text) && normalize(row.customer).includes(text);
  }
  // Preenche os filtros da interface com as categorias disponíveis.
  function populateFilters() {
    [["#filter-store","store","Todas as lojas"],["#filter-seller","seller","Todos os vendedores"],
      ["#filter-operation","operation","Todas as operações"],
      ["#filter-origin","source","Todas as origens"]].forEach(([selector,key,placeholder]) => {
      const filterKey = key === "source" ? "origin" : key;
      const select=$(selector); if(!select) return;
      const values=[...new Set(state.results.map(row=>key==="seller" ? Ranking.personOf(row).person : row[key]).filter(value=>value && value!=="Não identificada" && value!=="Não identificado"))].sort((a,b)=>a.localeCompare(b,"pt-BR"));
      const previous=state.filters[filterKey];
      select.innerHTML='<option value="">'+placeholder+'</option>'+values.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(key==="operation" ? Engine.operationLabel(value) : value)+'</option>').join("");
      select.value=values.includes(previous)?previous:""; state.filters[filterKey]=select.value;
    });
  }
  const FILTER_FIELDS = { store: "Loja", seller: "Vendedor", operation: "Operação", from: "A partir de", to: "Até", followup: "Correção", change: "Mudança", origin: "Origem", customer: "Cliente", gsm: "GSM", protocol: "Protocolo" };
  function resetFilters() {
    Object.keys(FILTER_FIELDS).forEach(key => { state.filters[key] = ""; $("#filter-" + key).value = ""; });
    state.filters.reason = null;
  }
  // Mostra os filtros ligados acima da lista; clicar em um deles o remove.
  function renderFilterChips(count) {
    const active = Object.entries(FILTER_FIELDS).filter(([key]) => state.filters[key])
      .map(([key, label]) => [key, label + ": " + (key === "from" || key === "to" ? brDate(state.filters[key]) : key === "followup" ? Followup.FOLLOWUP_LABELS[state.filters[key]]
        : key === "change" ? Followup.CHANGE_LABELS[state.filters[key]] : state.filters[key])]);
    if (state.filters.reason) active.unshift(["reason", "Motivo: " + state.filters.reason.text]);
    $("#filter-count").textContent = "Mostrando " + count + " de " + state.results.length + " vendas";
    $("#filter-active").hidden = !active.length;
    $("#filter-active").textContent = String(active.length);
    $("#filter-chips").hidden = !active.length;
    $("#filter-chips").innerHTML = active.map(([key, text]) => '<button type="button" data-clear-filter="' + key + '" title="Remover este filtro">' + escapeHtml(text) + ' <span aria-hidden="true">✕</span></button>').join("") +
      '<button type="button" class="text-button" id="clear-filters">Limpar filtros</button>';
  }
  const brDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? iso.split("-").reverse().join("/") : String(iso || "");
  // Atualiza o gráfico do painel com os registros filtrados.
  function updateChart(rows) {
    const total=rows.length, released=rows.filter(row=>categoryOf(row)==="released").length, errors=rows.filter(row=>categoryOf(row)==="error").length, pending=total-released-errors;
    const pct=value=>Engine.safePercent(value,total), a=total?released/total*100:0, b=total?errors/total*100:0;
    const donut=$("#audit-donut");
    if(donut) donut.style.background=total?'conic-gradient(#168454 0% '+a+'%, #c83f42 '+a+'% '+(a+b)+'%, #d99b2b '+(a+b)+'% 100%)':'conic-gradient(#eceef1 0% 100%)';
    $("#chart-center-total").textContent=total; $("#chart-total").textContent=total+" vendas";
    $("#chart-released").textContent=released+" · "+pct(released);
    $("#chart-errors").textContent=errors+" · "+pct(errors);
    $("#chart-pending").textContent=pending+" · "+pct(pending);
  }
  function resultState(row) {
    return Engine.resultState(row, state.cbcfByGsm);
  }
  // Exibe os dados do contrato e da fidelidade associados à venda.
  function renderContractDetails(batch, sale) {
    const contracts=Array.isArray(batch?.contracts)?batch.contracts:[];
    const personSearches=Array.isArray(batch?.personSearches)?batch.personSearches:[];
    if(!contracts.length&&!personSearches.length) return "";
    const personHistory=personSearches.length?'<div class="person-history"><b>Histórico pesquisado por CPF/CNPJ</b>'+personSearches.map(search=>'<p>'+escapeHtml(search.documentMasked||"Documento ocultado")+(search.purpose==="fibra"?" · busca da Fibra":"")+' · '+(search.status==="completed"?Number(search.clientCount||0)+" cadastro(s)":"Busca não concluída")+(search.relatedGsms?.length?" · GSMs relacionados: "+search.relatedGsms.map(escapeHtml).join(", "):"")+'</p></div>').join(""):"";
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
      const byPhone = contract.associationMethod === "unique_phone_row";
      const byFiber = contract.associationMethod === "unique_fiber_row";
      const byLine = contract.associationMethod === "unique_line_contract";
      const byPage = contract.associationMethod === "exact_contract_in_page";
      const byDocument = contract.associationMethod === "unique_fiber_row_by_document";
      const linkMessage = linked && contract.associationMethod === "unique_fiber_fidelity_in_window"
        ? "Associação pela fidelização: o cliente tem mais de um contrato de Fibra e somente este tem a fidelização da venda no prazo."
        : linked && contract.associationMethod === "all_fiber_without_fidelity"
        ? "O cliente tem mais de um contrato de Fibra. Todos foram lidos e nenhum tem a fidelização da venda no prazo."
        : linked && byDocument
        ? "Associação pelo CPF/CNPJ: a busca pelo documento do cliente encontrou uma única conta de Fibra no CBCF. Contrato móvel não comprova Fibra."
        : linked && inferred
        ? "Associação conservadora: o lote contém uma venda para este GSM e o CBCF retornou um único contrato. O número do contrato não constava nos relatórios."
        : linked && byPhone
        ? "Associação pelo telefone: o cadastro tem vários contratos e somente esta linha da lista do CBCF tem o telefone igual ao GSM da venda. O número do contrato não constava nos relatórios."
        : linked && byPage
        ? "Associação pela conta: o CBCF listou várias contas do cliente e somente esta mostra o número de contrato da venda."
        : linked && byLine
        ? "Associação pela linha: o GSM tem mais de uma venda (ex.: aparelho e plano) e um único contrato móvel no CBCF. Cada venda é conferida na sua própria data."
        : linked && byFiber
        ? "Associação pelo tipo: venda de Fibra e somente esta conta/linha do CBCF é de Fibra."
        : linked ? "Número do contrato correspondente à venda identificado com correspondência exata."
          : "Contrato encontrado na busca por GSM; vínculo com esta venda não confirmado.";
      return '<details class="contract-detail"><summary>'+escapeHtml(contract.heading||contract.contractType||"Contrato sem tipo identificado")+' · '+escapeHtml(contract.status||"coleta parcial")+'</summary><p class="contract-link-note '+(linked?"linked":"")+'">'+escapeHtml(linkMessage)+'</p>'+tabs+'</details>';
    }).join("")+'</section>';
  }
  // Renderiza as linhas da tabela de resultados.
  // Linhas visíveis conforme categoria, filtros e pesquisa.
  // Texto pesquisável de cada venda, refeito só quando algum dado dela muda.
  const searchTexts = new WeakMap();
  function searchTextOf(row) {
    const raw = [row.id,row.customer,row.gsm,row.cpfCnpj,row.contract,row.store,row.seller,row.sellerSuggestion,row.packageCreator,row.plan,row.protocol,row.operation,row.source].join(" ");
    const kept = searchTexts.get(row);
    if (kept?.raw === raw) return kept.text;
    const text = normalize(raw);
    searchTexts.set(row, { raw, text });
    return text;
  }
  // rows e categories: o que renderRows já calculou, para não avaliar as mesmas vendas duas vezes.
  function visibleRows(rows = filteredResults(), categories = null) {
    const query = normalize(state.search);
    return rows.filter((row, index) => (state.category === "all" || (categories ? categories[index] : categoryOf(row)) === state.category) &&
      (!query || searchTextOf(row).includes(query)));
  }
  const serialLabel = row => row.serialType === "imei" ? "IMEI" : row.serialType === "accessory_serial" ? "Serial do acessório" : row.serialType === "iccid" ? "ICCID" : "Identificador";
  // Renderiza a lista. A seleção de uma venda NÃO recria a lista (preserva a rolagem).
  function renderRows() {
    // Rolagem lida antes de mexer na tela: ler depois obriga o navegador a recalcular a página inteira na hora.
    const list = $("#sales-rows"), scrollTop = list.scrollTop, detailScroll = $("#sale-detail").scrollTop;
    const all = state.results, filtered = filteredResults();
    renderFilterChips(filtered.length);
    // Os números das categorias acompanham os filtros (ex.: uma loja ou um vendedor).
    const counts = {all: filtered.length, pending: 0, released: 0, error: 0};
    const categories = filtered.map(categoryOf);
    categories.forEach(category => counts[category]++);
    Object.entries(counts).forEach(([key, value]) => { const node = $("#category-"+key+"-count"); if (node) node.textContent = value; });
    document.querySelectorAll(".sales-category").forEach(button => button.classList.toggle("active", button.dataset.category === state.category));
    const rows = visibleRows(filtered, categories);
    $("#sales-visible-count").textContent = rows.length + (rows.length === 1 ? " venda" : " vendas");
    if (!all.length) list.innerHTML = '<div class="sales-empty">Importe os relatórios para visualizar as vendas.</div>';
    else if (!rows.length) list.innerHTML = '<div class="sales-empty">Nenhuma venda aqui com estes filtros e esta pesquisa.</div>';
    else list.innerHTML = rows.slice(0,state.visibleLimit).map(row => {
      const status = resultState(row), id = String(row.id);
      const line1 = row.gsm + ' · ' + row.store, line2 = Engine.sellerLabel(row) + ' · ' + (row.primaryOperation || Engine.operationLabel(row.operation) || "Operação não informada");
      return '<button type="button" class="sale-item '+(state.selectedSale === id ? "selected" : "")+'" role="option" aria-selected="'+(state.selectedSale === id)+'" data-sale-id="'+escapeHtml(id)+'" title="'+escapeHtml(row.customer+' · '+line1+' · '+line2+' · '+status.label)+'"><span class="sale-item-mark '+status.className+'"></span><span class="sale-item-copy"><b>'+escapeHtml(row.customer)+'</b><small>'+escapeHtml(line1)+'</small><small>'+escapeHtml(line2)+'</small>'+followupTags(row)+'</span><span class="sale-item-status '+status.className+'">'+escapeHtml(status.label)+'</span></button>';
    }).join("")+(rows.length>state.visibleLimit?'<button type="button" class="sales-load-more" id="sales-load-more">Carregar mais ('+(rows.length-state.visibleLimit)+')</button>':'');
    if (scrollTop) list.scrollTop = scrollTop;
    const selected = rows.find(row => String(row.id) === state.selectedSale) || rows[0] || null;
    state.selectedSale = selected ? String(selected.id) : null;
    if (selected) {
      const node = list.querySelector('[data-sale-id="'+CSS.escape(state.selectedSale)+'"]');
      if (node) { node.classList.add("selected"); node.setAttribute("aria-selected", "true"); }
    }
    renderDetail(selected, detailScroll);
  }
  // Seleciona uma venda alterando apenas as classes da lista e o painel de detalhes.
  function selectSale(id) {
    state.selectedSale = String(id);
    document.querySelectorAll("#sales-rows .sale-item").forEach(node => {
      const active = node.dataset.saleId === state.selectedSale;
      node.classList.toggle("selected", active);
      node.setAttribute("aria-selected", String(active));
    });
    renderDetail(state.results.find(row => String(row.id) === state.selectedSale) || null);
  }
  function reimbursementFields(sale, field) {
    const entries = state.reimbursement?.bySale.get(String(sale.id));
    if (!entries) return "";
    const values = Reimbursement.valuesOf(entries);
    return field("REEMBOLSO TIM", values.type || "Não definido") + field("PRICE BACK", Reimbursement.formatMoney(values.priceBack)) +
      field("VALOR PRICE", values.type === "ADM" ? "Não se aplica (ADM)" : Reimbursement.formatMoney(values.price)) + field("ORIGEM DO REEMBOLSO", values.origin, "wide");
  }
  function deviceFidelityFields(sale, field) {
    const [date, reason] = Report.deviceFidelityColumns(sale, state.cbcfByGsm);
    return date ? field(sale.eligibleKind === "acessorio_tim" ? "FIDELIZAÇÃO DO ACESSÓRIO" : "FIDELIZAÇÃO DO APARELHO", date) + (reason ? field("MOTIVO DA FIDELIZAÇÃO", reason) : "") : "";
  }
  function renderDetail(selected, scrollNow = $("#sale-detail").scrollTop) {
    const detail = $("#sale-detail");
    // A mesma venda redesenhada (ex.: chegou resultado do CBCF): mantém a rolagem e o que está sendo digitado.
    const same = Boolean(selected) && detail.dataset.saleId === String(selected.id);
    const typing = same && detail.contains(document.activeElement) ? document.activeElement.closest("input,textarea") : null;
    const kept = { scroll: same ? scrollNow : 0, field: typing?.dataset.followupField, start: typing?.selectionStart, end: typing?.selectionEnd };
    detail.dataset.saleId = selected ? String(selected.id) : "";
    if (!selected) {
      detail.innerHTML = '<div class="detail-empty"><span>↖</span><b>Selecione uma venda</b><p>Os dados e resultados da auditoria aparecem aqui.</p></div>';
      return;
    }
    const status = resultState(selected), batch = selected.cbcfBatch || state.cbcfByGsm[digits(selected.gsm)];
    const diagnostic = window.TelecelAuditMatch.describeAuditResult(selected);
    // Divergências que o motivo já conta não se repetem.
    const errors = (selected.errors || []).filter(text => !diagnostic.reason.includes(text));
    const cbcfText = !selected.cbcfRequired ? "Não exigido para esta venda" : batch ? (batch.status === "no_contract_found" ? "Nenhum contrato localizado" : "Consulta concluída · "+Number(batch.contractsAvailable || 0)+" contrato(s), "+Number(batch.fidelityRows || 0)+" fidelização(ões)") : "Aguardando consulta do CBCF";
    const evidence = selected.sourceEvidence || {};
    const sourceDetails = [["Datasys", evidence.datasys], ["Thalles", evidence.thalles]]
      .filter(([,items]) => Array.isArray(items) && items.length)
      .map(([label,items]) => '<div class="source-evidence"><b>'+label+'</b>'+items.slice(0,6).map(item =>
        '<small>Aba '+escapeHtml(item.sheet || "—")+' · linha '+escapeHtml(item.row || "—")+ (label === "Thalles" ? ' · ID do pacote '+escapeHtml(item.packageId || item.order || "não informado")+' · Protocolo '+escapeHtml(item.protocol || "não informado")
          : ' · Pedido/Protocolo '+escapeHtml(item.order || item.protocol || "não informado"))+
        ' · GSM '+escapeHtml(item.gsm || "não informado")+' · Operação '+escapeHtml(Engine.operationLabel(item.operation) || "—")+' · Plano '+escapeHtml(item.plan || "não informado")+
        ' · IMEI '+escapeHtml(item.imei || "—")+' · ICCID '+escapeHtml(item.iccid || "—")+
        ' · Serial acessório '+escapeHtml(item.accessorySerial || "—")+(item.status ? ' · Status '+escapeHtml(item.status) : '')+'</small>').join("")+
        (items.length > 6 ? '<small>… e mais '+(items.length - 6)+' linha(s); veja o Excel.</small>' : '')+'</div>').join("");
    const field = (label, value, extraClass = "") => '<div class="'+extraClass+'"><small>'+label+'</small><b>'+escapeHtml(value)+'</b></div>';
    // Campo com número: clicar copia. Vários números do mesmo campo viram botões separados.
    const copyField = (label, value, missing) => value
      ? '<div><small>'+label+'</small><b class="copy-values">'+String(value).split(/\s*[|,]\s*/).map(part => '<button type="button" class="copy-value" data-copy="'+escapeHtml(part)+'" data-copy-label="'+label+'" title="Clique para copiar">'+escapeHtml(part)+'</button>').join("")+'</b></div>'
      : field(label, missing);
    const gsm = digits(selected.gsm);
    detail.innerHTML = '<div class="detail-heading"><span class="result-pill '+status.className+'">'+escapeHtml(status.label)+'</span><h5>'+escapeHtml(selected.customer)+'</h5></div>'+followupForm(selected)+'<div class="detail-fields">'+
      field("MOTIVO / EVIDÊNCIA", diagnostic.reason, "wide")+field("AÇÃO RECOMENDADA", diagnostic.action, "wide detail-action")+
      (errors.length ? field("DIVERGÊNCIAS IDENTIFICADAS", errors.join(" · "), "wide detail-errors") : '')+
      copyField("GSM", gsm, "Não informado")+
      copyField("CPF/CNPJ", selected.cpfCnpj, selected.cpfCnpjAmbiguous ? "Ambíguo" : "Não informado")+
      field("LOJA", selected.store)+field("VENDEDOR", Engine.sellerLabel(selected))+
      field("DATA DA VENDA", brDate(selected.saleDate) || (selected.saleDateAmbiguous ? "Ambígua" : "Não identificada"))+
      copyField("CONTRATO", selected.contract, selected.contractAmbiguous ? "Ambíguo" : "Não informado")+
      copyField("PEDIDO DATASYS", Report.salesOrdersOf(selected), "Sem pedido no Datasys")+
      copyField("ID DO PACOTE THALLES", Report.packageIdsOf(selected), "Sem pacote vinculado")+
      copyField("PROTOCOLO", selected.protocol || selected.groupTransaction, "Não identificado")+
      copyField(serialLabel(selected).toUpperCase(), selected.imei, "Não informado")+
      field("PLANO", selected.plan || "Não informado", "wide")+
      field("TIPO DE OPERAÇÃO", (selected.primaryOperation && selected.primaryOperation !== selected.operation ? selected.primaryOperation + " · " : "") + (Engine.operationLabel(selected.operation) || "Não informado"), "wide")+
      deviceFidelityFields(selected, field)+
      reimbursementFields(selected, field)+
      ((selected.products || []).length ? field("PRODUTO(S) DO PEDIDO", selected.products.join(" · "), "wide") : '')+
      field("CONSULTA CBCF", [window.TelecelAuditMatch.linePlanText(selected), selected.confirmPlan && !selected.cbcfRequired ? "" : selected.cbcfSaleCheck?.label || cbcfText].filter(Boolean).join(" · "), "wide")+
      (selected.cbcfRequired && Report.cbcfDecisionEvidence(selected) ? field("EVIDÊNCIA CBCF", Report.cbcfDecisionEvidence(selected), "wide") : '')+
      '</div>'+renderContractDetails(batch,selected)+
      '<details class="detail-more"'+(state.showEvidence ? " open" : "")+'><summary>Como as duas fontes foram cruzadas</summary><div class="detail-fields">'+field("CRUZAMENTO", selected.matchType || "Sem cruzamento", "wide")+
      (selected.cbcfRequired && batch ? field("BUSCAS CBCF REALIZADAS", Report.cbcfSearchesSummary(batch), "wide") : '')+'</div>'+sourceDetails+'</details>';
    detail.querySelector(".detail-more").addEventListener("toggle", event => { state.showEvidence = event.target.open; });
    if (scrollNow || kept.scroll) detail.scrollTop = kept.scroll;
    const restored = kept.field && detail.querySelector('[data-followup-field="' + kept.field + '"]');
    if (restored) { restored.focus({ preventScroll: true }); restored.setSelectionRange(kept.start, kept.end); }
  }
  // Atualiza indicadores, gráficos e contadores do painel.
  function updateDashboard() {
    const total = state.results.length;
    const errors = state.results.filter(row => categoryOf(row) === "error").length;
    const released = state.results.filter(row => resultState(row).released).length;
    const pending = total - errors - released;
    const share = value => Engine.safePercent(value, total);
    const ignoredCount = (state.ignoredList || []).length ||
      Object.values(state.sourceSummary?.ignoredReasons || {}).reduce((sum, value) => sum + Number(value || 0), 0);
    setMetric("#metric-total", String(total), state.analyzed ? "Vendas auditadas" : "Aguardando relatórios");
    setMetric("#metric-release", String(released), share(released) + " das vendas");
    setMetric("#metric-errors", String(errors), share(errors) + " das vendas");
    setMetric("#metric-pending", String(pending), share(pending) + " das vendas · não é reprovação");
    setMetric("#metric-ignored", String(ignoredCount), state.analyzed ? "Fora dos totais (aba Ignorados do Excel)" : "Aguardando relatórios");
    setMetric("#metric-progress", share(released + errors), total
      ? (released + errors) + " de " + total + " vendas com decisão final" + (pending ? "; " + pending + " pendente(s) impedem 100%" : "")
      : "Aguardando relatórios");
    populateFilters();
    renderRows();
    renderIssues();
    renderFollowup();
    renderAgenda();
    if (!$('[data-view-panel="ranking"]').hidden) { renderRanking(); renderStoreMail(); }
    updateChart(state.results);
    renderImportPanel();
    const count = $("#sidebar-error-count");
    if (count) count.textContent = String(errors);
    renderAuditContext();
  }
  // Deixa claro qual auditoria está na tela: a atual (importada agora) ou uma aberta do histórico.
  function renderAuditContext() {
    const node = $("#audit-context");
    if (!node) return;
    if (!state.analyzed) { node.hidden = true; node.textContent = ""; node.classList.remove("historic"); return; }
    const when = value => {
      const date = new Date(value || "");
      return Number.isNaN(date.getTime()) ? "data não registrada" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    };
    const historic = state.restoredFromHistory || state.readOnlyHistory;
    node.hidden = false;
    node.classList.toggle("historic", historic);
    node.textContent = state.readOnlyHistory
      ? "Histórico: auditoria de " + when(state.auditCreatedAt) + " gerada com regras anteriores (somente leitura). Não é a auditoria atual; para conferir com as regras atuais, importe os relatórios novamente."
      : state.restoredFromHistory
        ? "Histórico: auditoria salva em " + when(state.auditCreatedAt) +
          (state.auditUpdatedAt && state.auditUpdatedAt !== state.auditCreatedAt ? " (última atualização " + when(state.auditUpdatedAt) + ")" : "") +
          ", aberta do histórico local. Não é uma nova conferência; para auditar relatórios novos, importe-os."
        : "Auditoria atual: iniciada em " + when(state.auditCreatedAt) + " com os relatórios importados agora.";
  }
  // ============================================================
  // 7. ANÁLISE PRINCIPAL (pipeline em audit-engine.js)
  // ============================================================
  // Executa a análise dos relatórios depois da importação e validação.
  async function analyze() {
    if (!state.datasysFile || !state.thallesFile) return;
    const button = $("#analyze-files");
    button.disabled = true;
    button.textContent = "Lendo relatórios...";
    $("#import-status").textContent = "Lendo e organizando os relatórios localmente...";
    setBothState("working", "ANALISANDO ARQUIVOS...");
    try {
      const [datasysFile, thallesFile] = await Promise.all([
        readFile(state.datasysFile, "Datasys"),
        readFile(state.thallesFile, "Thalles"),
      ]);
      const audit = Engine.runAudit({ datasysSheet: datasysFile.sheets[0], thallesSheets: thallesFile.sheets,
        policy: { documentation: $("#policy-green-doc")?.checked ? "green_comprova" : "estrita" } });
      const summary = audit.sourceSummary;
      state.datasys = audit.datasysRows;
      state.datasysAllRows = audit.datasysRows;
      state.thalles = audit.thallesRows;
      state.thallesAllRows = audit.thallesRows;
      state.pendingRows = [];
      state.results = audit.results;
      state.saleItems = Reimbursement.saleItems(audit.results, audit.datasysRows);
      state.duplicateRecords = audit.duplicateRecords;
      state.ignoredList = Array.isArray(audit.ignoredList) ? audit.ignoredList : [];
      state.sourceSummary = { ...summary, datasysSheet: datasysFile.sheets[0].sheetName };
      state.cbcfByGsm = {};
      state.cbcfBatchId = null; state.cbcfRun = null; state.readOnlyHistory = false;
      state.analyzed = true;
      refreshReimbursement();
      state.auditId = makeAuditId(); state.auditCreatedAt = new Date().toISOString(); state.auditStatus = "running"; state.auditRevision = 1;
      state.restoredFromHistory = false; state.auditUpdatedAt = null;
      state.fileNames = [state.datasysFile.name, state.thallesFile.name]; state.importOpen = false;
      state.category = "all"; state.search = ""; state.visibleLimit = 100; state.selectedSale = null; $("#sales-search").value = "";
      resetFilters();
      await applyMemory(true);
      const labels = { ...window.TelecelAuditMatch.SCOPE_REASON_LABELS, loja_nao_identificada: "sem nome de loja" };
      const ignoredText = Object.entries(summary.ignoredReasons || {})
        .map(([reason, count]) => count + " " + (labels[reason] || reason).toLowerCase()).join(" · ");
      $("#import-status").textContent = state.results.length + " vendas auditadas." +
        (state.ignoredList.length ? " " + state.ignoredList.length + " linha(s) fora da auditoria, listadas na aba Ignorados do Excel." : "") +
        (summary.thallesTruncated ? " Atenção: o arquivo do Thalles tem " + summary.thallesTruncated + " pacote(s) cortado(s), sem status. Baixe o arquivo de novo e importe sem abrir no Excel." : "");
      $("#mapping-hint").textContent = "Lidas " + summary.datasys + " de " + summary.datasysRead + " linhas do Datasys e " + summary.thallesEligible +
        " registros do Thalles em " + thallesFile.sheets.length + " aba(s); " + state.duplicateRecords.length + " linhas repetidas preservadas para revisão. " +
        (ignoredText ? "Fora da auditoria nesta importação (não contam nos totais): " + ignoredText + ". " : "") +
        "Regras oficiais da gerência (PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md). Ficam fora da auditoria e aparecem só na aba Ignorados do Excel: devoluções, trocas de chip e de titularidade isoladas, eSIM, pré-pago puro, acessórios de terceiros, garantia/seguro, alterações cadastrais e tentativas do Thalles que não viraram pacote. " +
        "Planos Express/Controle Fit e aparelho pré da aba Diversos contam como venda, sem Thalles e sem CBCF. Dependentes são conferidos no Datasys e no Thalles, sem CBCF; nome de plano diferente fica pendente para conferência. " +
        "O pacote do Thalles só comprova a venda quando está aprovado (green); pacote reprovado ou com documentação não enviada registrada é erro; pacote não aprovado fica pendente. Registro sem nenhum par do mesmo GSM ou CPF/CNPJ na outra fonte vira erro (Não lançada no Datasys / Sem pacote no Thalles), exceto venda em data que o Thalles importado não cobre. " +
        "Ativação, portabilidade, migração e troca de plano (com ou sem aparelho), acessório TIM e Fibra exigem no CBCF fidelização com motivo compatível iniciada em até 15 dias corridos (o dia da venda é o dia 1). Sem contrato só vira erro depois da busca completa por GSM e CPF; falha técnica fica pendente. " +
        "Venda repetida (mesmo cliente, operação, plano e aparelho em até 15 dias, protocolo diferente): uma ocorrência é auditada e as outras ficam como \"Venda duplicada\". Fibra sem pacote no Thalles é decidida pelo CBCF (consulta pelo CPF). " +
        "Produto vendido na base sem pacote, aparelho + acessório no mesmo pedido e vendas para CNPJ ficam pendentes até a definição da gerência. Chaves insuficientes ou ambíguas ficam pendentes. A leitura permanece local.";
      updateDashboard();
      activateView("conferencia");
      $(".dashboard").scrollIntoView({ block: "start" });
      await persistAudit();
      await startAuditBot();
    } catch (error) {
      if (state.auditId) { state.auditStatus = "paused"; await persistAudit(); }
      $("#import-status").textContent = "Não foi possível concluir: " + error.message;
      setBothState("error", "ANÁLISE NÃO CONCLUÍDA — VER DETALHES");
    } finally {
      button.disabled = false;
      button.innerHTML = 'Conferir vendas <span aria-hidden="true">↗</span>';
    }
  }
  $("#analyze-files")?.addEventListener("click", analyze);
  // Regra 4: política de comprovação da documentação escolhida pelo usuário (decisão da gerência). Vale para a
  // auditoria na tela e para as próximas importações; cada mudança fica registrada em sourceSummary.policyLog.
  $("#policy-green-doc")?.addEventListener("change", async event => {
    const value = event.target.checked ? "green_comprova" : "estrita";
    if (!state.analyzed) return;
    if (state.readOnlyHistory) {
      event.target.checked = (state.sourceSummary?.documentationPolicy || Engine.DEFAULT_DOCUMENTATION_POLICY) === "green_comprova";
      $("#import-status").textContent = "Auditoria do histórico com regras anteriores: somente leitura. Reimporte os relatórios para aplicar a política.";
      return;
    }
    const holder = { results: state.results, documentationPolicy: state.sourceSummary?.documentationPolicy,
      sourceSummary: state.sourceSummary, policyLog: state.sourceSummary?.policyLog };
    const outcome = Engine.setDocumentationPolicy(holder, value);
    if (!outcome.applied) return;
    if (state.sourceSummary) state.sourceSummary.policyLog = holder.policyLog;
    updateDashboard();
    $("#import-status").textContent = value === "green_comprova"
      ? "Política aplicada: pacote aprovado (green) comprova o envio da documentação. A mudança foi registrada nesta auditoria."
      : "Política aplicada: só o registro explícito de envio no histórico do Thalles comprova a documentação. A mudança foi registrada nesta auditoria.";
    await persistAudit();
  });


  // Gera e baixa a planilha Excel.
  // A mensagem da exportação aparece junto dos botões de exportar e no aviso rápido (Ctrl + E funciona em qualquer tela).
  function exportStatus(message) {
    $("#export-status").textContent = message;
    showToast(message);
  }
  function saveWorkbook(workbook, filename) {
    exportStatus("Gerando o relatório Excel...");
    return saveReport(filename, () => XLSX.write(workbook, { bookType: "xlsx", type: "base64", compression: true }),
      () => XLSX.writeFile(workbook, filename, { compression: true }));
  }
  // Grava pela janela "Salvar como" do aplicativo ou, sem ela, pelo download do navegador.
  async function saveReport(filename, toBase64, download) {
    const api = window.pywebview && window.pywebview.api;
    let nativeFailure = "";
    if (api && typeof api.save_file === "function") {
      try {
        const result = await api.save_file(filename, toBase64());
        if (result && result.cancelled) {
          exportStatus("Exportação cancelada. Nenhum arquivo foi salvo.");
          return false;
        }
        if (result && result.saved === true) {
          exportStatus("Relatório salvo em: " + (result.path || result.name || filename));
          return true;
        }
        nativeFailure = result?.message || "O Windows não confirmou o salvamento do relatório.";
      } catch (error) {
        nativeFailure = error?.message || String(error);
      }
    }
    // Sem a janela "Salvar como" (ou se ela falhar), usa o download do navegador (pasta Downloads).
    try {
      download();
      exportStatus((nativeFailure ? "Não foi possível abrir a janela Salvar como (" + nativeFailure + "). " : "") +
        "Download do relatório iniciado: " + filename + " (pasta Downloads).");
      return true;
    } catch (error) {
      exportStatus("Falha ao exportar relatório: " + (nativeFailure ? nativeFailure + "; " : "") + (error?.message || String(error)));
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
    const sheet = XLSX.utils.aoa_to_sheet(Report.userGuideRows());
    sheet["!cols"] = [{ wch: 26 }, { wch: 105 }];
    XLSX.utils.book_append_sheet(workbook, sheet, "Instruções");
  }
  // Colore Situação/Cliente/Resultado: verde aprovado, vermelho erro, laranja pendente.
  function applyStatusStyles(sheet, headers, sourceRows) {
    const columns = ["Situação", "Resultado detalhado", "Cliente"].map(name => headers.indexOf(name)).filter(index => index >= 0);
    sourceRows.forEach((row, index) => {
      const rgb = Report.CATEGORY_COLORS[categoryOf(row)];
      columns.forEach(column => {
        const cell = sheet[XLSX.utils.encode_cell({ r: index + 1, c: column })];
        if (!cell) return;
        cell.s = { ...(cell.s || {}), font: { ...((cell.s || {}).font || {}), bold: true, color: { rgb } } };
      });
    });
  }
  function salesSheet(headers, rows, sourceRows) {
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    sheet["!cols"] = headers.map(key => ({ wch: key === "Motivo / evidência" ? 58 : key === "Ação recomendada" ? 62 : key === "Cruzamento" ? 48 : key === "Observação do usuário" ? 38 : Math.min(36, Math.max(14, key.length + 3)) }));
    applyWorksheetAutoFilter(sheet);
    headers.forEach((name, column) => {
      if (!["Valor Price", "Valor Price Back"].includes(name)) return;
      rows.forEach((_, index) => { const cell = sheet[XLSX.utils.encode_cell({ r: index + 1, c: column })]; if (cell?.t === "n") cell.z = '"R$" #,##0.00;-"R$" #,##0.00'; });
    });
    if (sourceRows) applyStatusStyles(sheet, headers, sourceRows);
    return sheet;
  }

  // Seleciona e executa o tipo de exportação solicitado.
  async function exportExcel(mode) {
    try { await ensureXlsx(); }
    catch (error) { exportStatus("Não foi possível preparar o Excel: " + error.message); return; }
    if (!state.results.length) { exportStatus("Importe os relatórios antes de exportar a auditoria."); return; }
    const report = Report.buildFullReport({ results: state.results, mode, cbcfByGsm: state.cbcfByGsm,
      previousById: state.previous, auditCreatedAt: state.auditCreatedAt, reimbursement: state.reimbursement });
    if (!report.rows.length) { exportStatus("Não há vendas nessa categoria para exportar."); return; }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, salesSheet(report.headers, report.rows, report.source), report.sheetName);
    if (report.reimbursement) XLSX.utils.book_append_sheet(workbook, salesSheet(report.reimbursement.headers, report.reimbursement.rows), report.reimbursement.name);
    addExcelUserGuide(workbook);
    await saveWorkbook(workbook, "auditoria-vendas-telecel-" + mode + ".xlsx");
  }
  // Monta o relatório detalhado com evidências das duas fontes (Resumo + 7 abas + Instruções).
  async function exportTwoSourceReport() {
    try { await ensureXlsx(); }
    catch (error) { exportStatus("Não foi possível preparar o Excel: " + error.message); return; }
    if (!state.analyzed || !state.results.length) {
      exportStatus("Conclua a conferência dos relatórios Datasys e Thalles antes de exportar.");
      return;
    }
    const report = Report.buildTwoSourceReport({ results: state.results, duplicateRecords: state.duplicateRecords,
      ignoredList: state.ignoredList, sourceSummary: state.sourceSummary, cbcfByGsm: state.cbcfByGsm,
      previousById: state.previous, auditCreatedAt: state.auditCreatedAt, reimbursement: state.reimbursement });
    const workbook = XLSX.utils.book_new();
    report.sheets.forEach(item => {
      const sheet = item.kind === "summary"
        ? XLSX.utils.aoa_to_sheet(item.rows)
        : salesSheet(item.headers, item.rows, item.kind === "sales" ? item.source : null);
      if (item.kind === "summary") { sheet["!cols"] = [{ wch: 62 }, { wch: 28 }]; applyWorksheetAutoFilter(sheet); }
      XLSX.utils.book_append_sheet(workbook, sheet, item.name);
    });
    addExcelUserGuide(workbook);
    await saveWorkbook(workbook, "conferencia-vendas-datasys-thales-" + new Date().toISOString().slice(0, 10) + ".xlsx");
  }
  // Documento do financeiro: resumo por regional, percentual por loja e consultor e base de vendas.
  async function exportFinance() {
    try { await ensureXlsx(); }
    catch (error) { exportStatus("Não foi possível preparar o Excel: " + error.message); return; }
    const documento = Finance.build({ results: state.results, cbcfByGsm: state.cbcfByGsm, reimbursement: state.reimbursement, groups: storeGroups });
    if (!documento.sheets.length) { exportStatus("Importe os relatórios antes de gerar o documento do financeiro."); return; }
    const workbook = XLSX.utils.book_new();
    documento.sheets.forEach(item => XLSX.utils.book_append_sheet(workbook, item.sheet, item.name));
    if (!await saveWorkbook(workbook, "documento-financeiro-" + documento.period.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".xlsx")) return;
    const missing = [documento.waiting ? documento.waiting + " aparelho(s) e acessório(s) ainda sem consulta do CBCF" : "",
      state.reimbursement?.entries.length ? "" : "sem valores de ADM/Price e Price Back (importe a tabela da TIM ou a planilha de reembolsos)",
      documento.withoutGroup.length ? documento.withoutGroup.length + " loja(s) sem regional (informe em Fontes de dados)" : ""].filter(Boolean);
    if (missing.length) exportStatus($("#export-status").textContent + " Atenção: " + missing.join("; ") + ".");
  }
  // Regional de cada loja: vem pronta no app; aqui fica só o que foi mudado neste computador.
  let storeGroups = {};
  try { storeGroups = Finance.changedGroups(JSON.parse(localStorage.getItem("telecel-store-groups"))); } catch (_) {}
  function saveStoreGroups(groups) {
    storeGroups = Finance.changedGroups(groups);
    try { localStorage.setItem("telecel-store-groups", JSON.stringify(storeGroups)); } catch (_) {}
    renderStoreGroups();
  }
  function renderStoreGroups() {
    const results = state.results.map(row => Finance.keyOf(row.store)).filter(Boolean);
    const stores = [...new Set([...Object.keys(Finance.DEFAULT_GROUPS), ...Object.keys(storeGroups), ...results])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const groups = stores.map(store => [store, Finance.groupOf(storeGroups, store)]), missing = groups.filter(item => item[1] === Finance.NO_GROUP).map(item => item[0]);
    $("#store-groups-state").textContent = missing.length ? "Sem regional: " + missing.join(", ") + ". Informe abaixo." : "As " + stores.length + " lojas já têm regional. Só mexa se alguma mudar.";
    $("#store-groups-names").innerHTML = [...new Set(groups.map(item => item[1]))].filter(name => name !== Finance.NO_GROUP).sort().map(name => '<option value="' + escapeHtml(name) + '"></option>').join("");
    $("#store-groups-list").innerHTML = groups.map(([store, group]) => '<label>' + escapeHtml(store) +
      '<input type="text" list="store-groups-names" autocomplete="off" maxlength="22" placeholder="Sem regional" data-store-group="' + escapeHtml(store) + '" value="' + escapeHtml(group === Finance.NO_GROUP ? "" : group) + '"></label>').join("");
    $("#store-groups-reset").hidden = !Object.keys(storeGroups).length;
  }
  $("#store-groups-list").addEventListener("change", event => {
    const store = event.target.dataset.storeGroup;
    if (store) saveStoreGroups({ ...storeGroups, [store]: Finance.keyOf(event.target.value) });
  });
  $("#store-groups-reset").addEventListener("click", () => { saveStoreGroups({}); showToast("Regionais de volta ao padrão."); });
  $("#store-groups-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      Engine.validateUploadFile(file);
      await ensureXlsx();
      showToast("Lendo as regionais...");
      const read = Finance.readGroups(XLSX, new Uint8Array(await file.arrayBuffer())), count = Object.keys(read).length;
      if (!count) throw new Error("Não achei as colunas Filial (ou Loja) e Grupo em " + file.name + ".");
      saveStoreGroups({ ...storeGroups, ...read });
      showToast("Regional de " + count + (count === 1 ? " loja guardada." : " lojas guardadas."));
    } catch (error) { showToast(error.message); }
  });
  $("#export-finance").addEventListener("click", exportFinance);
  $("#export-two-source")?.addEventListener("click", exportTwoSourceReport);
  $("#export-full")?.addEventListener("click",()=>exportExcel("full"));
  $("#export-errors")?.addEventListener("click",()=>exportExcel("errors"));
  $("#export-released")?.addEventListener("click",()=>exportExcel("released"));
  Object.keys(FILTER_FIELDS).forEach(key => {
    const node = $("#filter-" + key);
    node.addEventListener(node.tagName === "SELECT" ? "change" : "input", event => { state.filters[key] = event.target.value.trim(); state.visibleLimit = 100; renderRows(); });
  });
  $("#filter-chips").addEventListener("click", event => {
    const key = event.target.closest("[data-clear-filter]")?.dataset.clearFilter;
    if (key === "reason") state.filters.reason = null;
    else if (key) { state.filters[key] = ""; $("#filter-" + key).value = ""; }
    else if (event.target.closest("#clear-filters")) resetFilters();
    else return;
    renderRows();
  });
  // Cartões, legenda do gráfico e motivos abrem a lista já filtrada.
  document.addEventListener("click", event => {
    const reason = event.target.closest("[data-reason]");
    if (reason) { openSales(reason.dataset.reasonCategory, { category: reason.dataset.reasonCategory, text: reason.dataset.reason }); return; }
    const category = event.target.closest("[data-open-category]");
    if (category) openSales(category.dataset.openCategory);
  });
  $("#sale-detail").addEventListener("click", event => {
    const button = event.target.closest("[data-copy]");
    if (button) copyText(button.dataset.copy, button.dataset.copyLabel);
  });
  document.querySelectorAll(".sales-category").forEach(button => button.addEventListener("click", () => { state.category=button.dataset.category; state.visibleLimit=100; renderRows(); }));
  $("#sales-search")?.addEventListener("input", event => { state.search=event.target.value; state.visibleLimit=100; renderRows(); });
  $("#sales-rows")?.addEventListener("click", event => { if(event.target.closest("#sales-load-more")){state.visibleLimit+=100;renderRows();return;} const item=event.target.closest("[data-sale-id]"); if(item) selectSale(item.dataset.saleId); });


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
      // Durante a consulta e depois do fim, o texto é o da auditoria: a checagem de 10 em 10 segundos não o apaga.
      const auditText = bothState === "done" || (bothState === "working" && state.cbcfRun?.running);
      if (!auditText) status.textContent = authenticated ? "CBCF CONECTADO" : (running ? "NAVEGADOR BOTH ABERTO" : "CBCF NÃO CONECTADO");
      status.classList.toggle("connected", authenticated);
    }
    const source = $("#cbcf-source-state");
    source.textContent = authenticated ? "Conectado" : running ? "Aguardando login" : "Não conectado";
    source.classList.toggle("pending", !authenticated);
    bothAuthenticated = authenticated;
    const progress = data && data.progress;
    if (progress && state.results.length) renderProgress(progress);
    if (bothAgentDown) {
      bothAgentDown = false;
      if (bothState === "error") setBothState("sleeping", authenticated ? "CBCF CONECTADO" : (running ? "NAVEGADOR BOTH ABERTO" : "CBCF NÃO CONECTADO"));
    }
    if (bothInspectButton) bothInspectButton.disabled = !running;
    if (bothFidelityInspectButton) bothFidelityInspectButton.disabled = !authenticated;
    if (bothBatchButton) bothBatchButton.disabled = !authenticated || !state.analyzed || state.readOnlyHistory || Boolean(state.cbcfRun?.running) ||
      !state.results.some(row => digits(row.gsm).length >= 10 || window.TelecelAuditMatch.cbcfLookupIdentifier(row) === "cpf");
    if (bothDetail && data) bothDetail.textContent = data.message || "Status recebido do agente local.";
    if (bothConnectButton) bothConnectButton.textContent = running ? "Reabrir portal CBCF" : "Conectar Both ao CBCF";
  }
  // Consulta o serviço local e atualiza o status do robô.
  async function refreshBothStatus() {
    try { showBothStatus(await bothRequest("/api/cbcf/status")); }
    catch (_) {
      if (bothDetail) bothDetail.textContent = "Agente local indisponível. Abra o atalho da Auditoria Telecel para iniciar o serviço local.";
      if (!bothAgentDown && bothState !== "working") setBothState("error", "AGENTE LOCAL INDISPONÍVEL");
      bothAgentDown = true;
      if (bothInspectButton) bothInspectButton.disabled = true;
    }
  }
  // Inicia o serviço local que controla o navegador CBCF.
  async function startAuditBot() {
    if (state.readOnlyHistory) return;
    const centralConfigured = Boolean((centralUrlInput?.value || centralApiBase).trim());
    if (centralConfigured && (!centralToken || !centralShopId)) {
      state.auditStatus = "paused";
      await persistAudit();
      updateResumeButton();
      const message = "Entre no Both e selecione uma loja antes de iniciar a auditoria centralizada.";
      if ($("#progress-stage")) $("#progress-stage").textContent = message;
      if ($("#import-status")) $("#import-status").textContent = message + " Os dados importados continuam salvos localmente.";
      setBothState("waiting", "AGUARDANDO LOGIN NO BOTH");
      return;
    }
    state.auditStatus = "running"; updateResumeButton(); await persistAudit();
    activateView("conferencia");
    const progressBox=$("#audit-progress");
    if(progressBox) progressBox.hidden=false;
    if($("#progress-stage")) $("#progress-stage").textContent="Verificando sessão CBCF e preparando o Both.";
    setBothState("working", "VERIFICANDO SESSÃO CBCF...", "BOT INICIANDO");
    try {
      await bothRequest("/api/cbcf/start", {method:"POST"});
      if(!bothPollHandle) bothPollHandle=window.setInterval(refreshBothStatus,1500);
      const deadline=Date.now()+10*60*1000;
      while(Date.now()<deadline) {
        const status=await bothRequest("/api/cbcf/status");
        showBothStatus(status);
        if(status.authenticated) { if($("#progress-stage")) $("#progress-stage").textContent="Autenticação confirmada. Iniciando consultas no CBCF."; $("#import-status").textContent="CBCF autenticado; o Both iniciou as consultas em segundo plano."; await runBothBatch(); return; }
        if($("#progress-stage")) $("#progress-stage").textContent="Aguardando autenticação do usuário na janela do CBCF.";
        if (bothState !== "waiting") setBothState("waiting", "AGUARDANDO LOGIN NO CBCF");
        await new Promise(resolve=>window.setTimeout(resolve,1500));
      }
      throw new Error("O login CBCF não foi confirmado após 10 minutos. Você pode tentar Conferir vendas novamente.");
    } catch(error) {
      state.auditStatus = "paused"; await persistAudit(); updateResumeButton();
      if(bothBatchResult) bothBatchResult.textContent="Auditoria local não iniciada: "+error.message;
      if($("#progress-stage")) $("#progress-stage").textContent=error.message;
      setBothState("error", "CBCF NÃO INICIADO — VER DETALHES");
    }
  }
  bothConnectButton?.addEventListener("click", async () => {
    bothConnectButton.disabled = true;
    bothConnectButton.textContent = "Abrindo navegador...";
    if (bothDetail) bothDetail.textContent = "Solicitando abertura do CBCF no navegador controlado pelo Both...";
    setBothState("working", "CONECTANDO AO CBCF...");
    try {
      const result = await bothRequest("/api/cbcf/start", { method: "POST" });
      if (bothDetail) bothDetail.textContent = result.message || "Navegador do Both iniciado.";
      await refreshBothStatus();
      if (!bothPollHandle) bothPollHandle = window.setInterval(refreshBothStatus, 5000);
    } catch (error) {
      if (bothDetail) bothDetail.textContent = "Não foi possível conectar: " + error.message;
      setBothState("error", "AGENTE LOCAL INDISPONÍVEL");
    } finally {
      bothConnectButton.disabled = false;
    }
  });
  // Executa as consultas CBCF em lote para as vendas elegíveis.
  // Etapa 5: cada lote leva auditId + batchId. A resposta só altera a auditoria e o lote que a pediram
  // (Engine.applyCbcfBatchResponse); resposta atrasada de outra auditoria ou lote é descartada.
  async function runBothBatch() {
    const M = window.TelecelAuditMatch;
    if (state.readOnlyHistory) {
      if (bothBatchResult) bothBatchResult.textContent = "Auditoria do histórico aberta somente para leitura (regras anteriores). Reimporte os relatórios para consultar o CBCF com as regras atuais.";
      return;
    }
    if (state.cbcfRun?.running) {
      if (bothBatchResult) bothBatchResult.textContent = "Já existe uma consulta CBCF em andamento nesta auditoria. Aguarde o término.";
      return;
    }
    const eligible = M.filterEligibleCbcfSales(state.results);
    const saleFor = row => ({
        saleId: String(row.id || ""),
        gsm: digits(row.gsm),
        portedGsm: digits(row.portedGsm || ""),
        portability: row.portability === true,
        contract: digits(row.contract || ""),
        contractAmbiguous: row.contractAmbiguous === true,
        cpfCnpj: digits(row.cpfCnpj || ""),
        cpfCnpjAmbiguous: row.cpfCnpjAmbiguous === true,
        // Fibra sem pacote no Thalles: o Thalles foi dispensado e a venda segue para o CBCF como vinculada.
        transactionMatched: row.transactionMatched === true || row.thallesWaived === "fibra_sem_pacote",
        greenConfirmed: row.greenConfirmed === true || row.thallesWaived === "fibra_sem_pacote",
        saleDate: String(row.saleDate || ""),
        // Pacote do Thalles até 3 dias antes do Datasys: a janela de 15 dias conta da data do pacote.
        packageDate: String(row.packageDate || ""),
        saleDateAmbiguous: row.saleDateAmbiguous === true,
        saleKind: String(row.eligibleKind || ""),
        fiberLine: row.fiberLine === true
      });
    // GSMs com alguma venda sem decisão CBCF final (nunca consultada, falha técnica, leitura incompleta,
    // janela aberta ou resultado de versão anterior). Todas as vendas elegíveis do GSM vão ao agente, para
    // o vínculo considerar o GSM inteiro, mas a resposta só altera as vendas que precisavam de consulta.
    const validGsm = value => { const number = digits(value); return number.length >= 10 && number.length <= 13 ? number : ""; };
    const needingQuery = eligible.filter(row => M.cbcfNeedsQuery(row));
    // Regra 15: Fibra só é encontrada no CBCF pelo CPF/CNPJ: vai em lotes próprios, sem pesquisar o telefone.
    const byDocument = row => M.cbcfLookupIdentifier(row) === "cpf";
    const gsms = [...new Set(needingQuery.filter(row => !byDocument(row)).map(row => validGsm(row.gsm)).filter(Boolean))];
    const documentRows = needingQuery.filter(byDocument);
    // Por último, aparelho em linha Dependente, Express ou pré-pago: confere o plano da linha e traz a data da fidelização, em lotes separados.
    const deviceRows = state.results.filter(M.deviceLookupNeeded);
    const deviceGsms = [...new Set(deviceRows.map(row => validGsm(row.gsm)))];
    if (!gsms.length && !documentRows.length && !deviceGsms.length) {
      const counts = auditProgressCounts();
      const message = eligible.length
        ? "Consultas CBCF elegíveis encerradas. " + counts.cbcfPending + " venda(s) ainda não têm decisão CBCF final; " + counts.pending + " registro(s) permanecem pendentes no total."
        : "Nenhuma venda atende aos critérios de consulta CBCF. " + counts.pending + " registro(s) permanecem pendentes para revisão manual.";
      if (bothBatchResult) bothBatchResult.textContent = message;
      if ($("#import-status")) $("#import-status").textContent = message;
      state.auditStatus = finalAuditStatus(counts.pending); await persistAudit(); updateResumeButton();
      renderProgress();
      setBothState("done", counts.pending ? "CONFERÊNCIA CONCLUÍDA — " + counts.pending + " PENDÊNCIA(S) PARA REVISAR" : "CONFERÊNCIA CONCLUÍDA",
        counts.pending ? "BOT CONCLUÍDO · REVISÃO PENDENTE" : "BOT CONCLUÍDO");
      notifyAuditDone(counts);
      autoSendStoreMail();
      return;
    }
    if (!bothAuthenticated) throw new Error("Autenticação CBCF pendente.");
    const auditId = state.auditId;
    const batchId = makeAuditId();
    state.cbcfBatchId = batchId;
    const isCurrent = () => Boolean(auditId) && state.auditId === auditId && state.cbcfBatchId === batchId;
    bothBatchButton.disabled = true;
    bothBatchButton.textContent = "Consultando...";
    renderRows();
    setBothState("working", "CONSULTANDO FIDELIZAÇÕES...");
    const totalLookups = gsms.length + documentRows.length + deviceGsms.length;
    state.cbcfRun = { running: true, totalGsms: totalLookups, doneGsms: 0, auditId, batchId };
    let totals = { requested: gsms.length, documents: documentRows.length, unique: gsms.length, duplicatesSkipped: 0, contractsRead: 0, fidelityRows: 0, noContracts: 0, errors: 0 };
    let discarded = "";
    let loginStopped = false;
    try {
      // Lotes de até 5 consultas: GSMs (com todas as vendas elegíveis do GSM) e, depois, Fibras pelo CPF/CNPJ.
      const chunks = [];
      const chunkSize = 5;
      for (let i = 0; i < gsms.length; i += chunkSize) {
        const chunkGsms = gsms.slice(i, i + chunkSize);
        chunks.push({ gsms: chunkGsms, rows: eligible.filter(row => !byDocument(row) && chunkGsms.includes(validGsm(row.gsm))) });
      }
      for (let i = 0; i < documentRows.length; i += chunkSize) chunks.push({ gsms: [], rows: documentRows.slice(i, i + chunkSize) });
      for (let i = 0; i < deviceGsms.length; i += chunkSize) {
        const chunkGsms = deviceGsms.slice(i, i + chunkSize);
        chunks.push({ gsms: chunkGsms, rows: deviceRows.filter(row => chunkGsms.includes(validGsm(row.gsm))) });
      }
      const pendingQueryCount = chunks.reduce((sum, chunk) => sum + chunk.rows.length, 0);
      let processedOffset = Math.max(0, state.results.length - pendingQueryCount);
      let sentLookups = 0;
      for (let i = 0; i < chunks.length; i++) {
        if (!isCurrent()) { discarded = "stale_request"; break; }
        const chunk = chunks[i];
        sentLookups += chunk.gsms.length || chunk.rows.length;
        if (bothBatchResult) bothBatchResult.textContent = "Consultando lote " + (i + 1) + " de " + chunks.length + " · " + sentLookups + " de " + totalLookups +
          " consultas enviadas (" + gsms.length + " GSM(s)" + (documentRows.length ? " e " + documentRows.length + " venda(s) de Fibra pelo CPF" : "") + (deviceGsms.length ? " e " + deviceGsms.length + " produto(s) para conferir o plano da linha ou a data da fidelização" : "") + ").";
        const chunkSales = chunk.rows.map(saleFor);
        const saleIds = chunk.rows.filter(row => M.cbcfNeedsQuery(row) || M.deviceLookupNeeded(row)).map(row => String(row.id));
        const response = await bothRequest("/api/cbcf/batch-fidelities", {
          method: "POST",
          body: JSON.stringify({ gsms: chunk.gsms, sales: chunkSales, totalSales: state.results.length, processedOffset, auditId, batchId })
        });
        const outcome = Engine.applyCbcfBatchResponse(
          { auditId: state.auditId, batchId: state.cbcfBatchId, results: state.results, cbcfByGsm: state.cbcfByGsm },
          response, { auditId, batchId, gsms: chunk.gsms, saleIds });
        if (!outcome.applied) { discarded = outcome.reason; break; }
        const attemptedGsms = new Set();
        (Array.isArray(response.results) ? response.results : []).forEach(item => {
          if (Number(item.errorCode) === 401) return;
          const indexes = Array.isArray(item.sourceIndexes) && item.sourceIndexes.length ? item.sourceIndexes : [item.item];
          indexes.forEach(index => {
            const gsm = chunk.gsms[Number(index) - 1];
            if (gsm) attemptedGsms.add(gsm);
          });
        });
        const attemptedDocuments = new Set((Array.isArray(response.documentResults) ? response.documentResults : [])
          .filter(item => Number(item.errorCode) !== 401).flatMap(item => Array.isArray(item.saleIds) ? item.saleIds.map(String) : []));
        processedOffset += chunkSales.filter(sale => attemptedGsms.has(sale.gsm) || attemptedDocuments.has(sale.saleId)).length;
        state.cbcfRun.doneGsms += attemptedGsms.size + attemptedDocuments.size;
        const part = response.summary || {};
        ["contractsRead", "fidelityRows", "noContracts", "errors"].forEach(key => totals[key] += Number(part[key] || 0));
        updateDashboard();
        await persistAudit();
        // Login do CBCF não confirmado (sessão expirada e sem novo login em ~10 min): pausa e espera o operador.
        if (response.stoppedForLogin === true) { loginStopped = true; break; }
      }
      if (loginStopped && isCurrent()) {
        const counts = auditProgressCounts();
        state.cbcfRun = { ...(state.cbcfRun || {}), running: false };
        state.auditStatus = "paused"; await persistAudit(); updateResumeButton(); renderProgress();
        const message = "Consulta CBCF pausada: a sessão do CBCF expirou e o novo login não foi confirmado. Faça login na janela do CBCF e clique em Retomar; " +
          counts.cbcfPending + " venda(s) ainda aguardam decisão CBCF. Nada foi aprovado ou reprovado por falta de consulta.";
        if (bothBatchResult) bothBatchResult.textContent = message;
        if ($("#import-status")) $("#import-status").textContent = message;
        setBothState("waiting", "AGUARDANDO LOGIN NO CBCF");
        notifyDesktop("O Both precisa de você", "A sessão do CBCF expirou. Faça login de novo e clique em Retomar.");
        return;
      }
      if (discarded) {
        // Nada da resposta descartada foi aplicado. Se a auditoria aberta mudou, ela não é tocada aqui.
        if (!isCurrent()) return;
        state.auditStatus = "paused"; await persistAudit(); updateResumeButton(); renderProgress();
        if (bothBatchResult) bothBatchResult.textContent = "Consulta CBCF interrompida: a resposta do agente não corresponde a este lote e foi descartada. Nenhuma venda foi alterada por ela; retome a consulta.";
        setBothState("error", "CONSULTA CBCF INTERROMPIDA");
        notifyDesktop("O Both precisa de você", "A consulta ao CBCF parou no meio. Abra o app para retomar.");
        return;
      }
      const required = state.results.filter(row => row.cbcfRequired);
      const approvedInWindow = required.filter(row => M.isCbcfApprovalStatus(row.cbcfSaleCheck?.status)).length;
      const provenMissing = required.filter(row => M.isFidelityNotCreatedStatus(row.cbcfSaleCheck?.status)).length;
      const counts = auditProgressCounts();
      if (bothBatchResult) bothBatchResult.textContent = "Consultas CBCF encerradas: " + totals.requested + " GSMs" + (totals.documents ? " e " + totals.documents + " Fibra(s) pelo CPF" : "") + " · " + totals.contractsRead + " contratos consultados · " + totals.fidelityRows + " registros de fidelização lidos · " + totals.noContracts + " GSMs sem contrato localizado · " + totals.errors + " falhas. Resultado por venda: " + approvedInWindow + " com fidelização compatível iniciada em até 15 dias · " + provenMissing + " sem fidelização comprovada (consulta completa) · " + counts.cbcfPending + " ainda sem decisão do CBCF. No total, " + counts.pending + " registros continuam pendentes para revisão. Nenhuma venda é aprovada sem evidência.";
      $("#import-status").textContent = counts.pending
        ? "Consultas CBCF encerradas; " + counts.pending + " registros continuam pendentes para revisão."
        : "Análise concluída. CBCF consultado para " + totals.requested + " GSMs únicos; " + totals.errors + " falha(s) técnica(s).";
      setBothState("done", counts.pending ? "CONSULTA CBCF CONCLUÍDA — " + counts.pending + " PENDÊNCIA(S) PARA REVISAR" : "CONSULTA CBCF CONCLUÍDA", counts.pending ? "BOT CONCLUÍDO · REVISÃO PENDENTE" : "BOT CONCLUÍDO");
      state.cbcfRun = { ...(state.cbcfRun || {}), running: false };
      updateDashboard();
      state.auditStatus = finalAuditStatus(counts.pending); await persistAudit(); updateResumeButton();
      renderProgress();
      notifyAuditDone(counts);
      autoSendStoreMail();
    } catch (error) {
      if (!isCurrent()) return;
      state.cbcfRun = { ...(state.cbcfRun || {}), running: false };
      state.auditStatus = "paused"; await persistAudit(); updateResumeButton(); renderProgress();
      if (bothBatchResult) bothBatchResult.textContent = "Consulta interrompida: " + error.message + ". Nenhuma venda foi liberada automaticamente.";
      setBothState("error", "CONSULTA CBCF INTERROMPIDA");
      notifyDesktop("O Both precisa de você", "A consulta ao CBCF parou no meio. Abra o app para retomar.");
    } finally {
      if (state.cbcfRun?.batchId === batchId) state.cbcfRun = { ...state.cbcfRun, running: false };
      updateResumeButton();
      bothBatchButton.disabled = !bothAuthenticated || !state.analyzed || state.readOnlyHistory ||
        !state.results.some(row => digits(row.gsm).length >= 10 || window.TelecelAuditMatch.cbcfLookupIdentifier(row) === "cpf");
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
      setBothState(hasLogout ? "sleeping" : "waiting", hasLogout ? "CBCF CONECTADO" : "CBCF ABERTO — VALIDAR LOGIN");
    } catch (error) {
      if (bothDetail) bothDetail.textContent = "Não foi possível verificar: " + error.message;
    } finally {
      bothInspectButton.disabled = false;
    }
  });
  const validViews = ["overview", "divergencias", "fontes", "conferencia", "agenda", "ranking"];
  // Alterna entre as telas principais da aplicação.
  function activateView(view) {
    if (!validViews.includes(view)) return;
    document.querySelectorAll("[data-view-panel]").forEach(panel => {
      const active = panel.getAttribute("data-view-panel") === view;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    document.querySelectorAll(".side-link[data-view],.mobile-view-nav [data-view]").forEach(button => {
      const active = button.getAttribute("data-view") === view;
      button.classList.toggle("selected", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    if (view === "ranking") { renderRanking(); renderStoreMail(); }
    if (view === "fontes") renderStoreGroups();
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

  // ============================================================
  // 12. ACOMPANHAMENTO: CORREÇÃO, AUDITORIA ANTERIOR E AGENDA (regras em audit-followup.js)
  // ============================================================
  const MEMORY_LIMIT = 15; // auditorias salvas consultadas para comparar e montar a agenda
  const memoryCache = new Map();
  function followupOf(row) { return Followup.followupState(row, categoryOf(row), state.auditCreatedAt); }
  function changeOf(row) { return Followup.changeOf(categoryOf(row), state.previous.get(String(row.id)), state.previous.size > 0); }
  // Resumos das auditorias salvas mais recentes. Cada uma é lida do banco só quando muda.
  async function loadSummaries() {
    const records = (await auditStore.list()).slice(0, MEMORY_LIMIT + 1).filter(record => record.id !== state.auditId).slice(0, MEMORY_LIMIT);
    const summaries = [];
    for (const record of records) {
      let cached = memoryCache.get(record.id);
      if (!cached || cached.updatedAt !== record.updatedAt) {
        const audit = await auditStore.get(record.id);
        if (!audit) continue;
        cached = Followup.summarizeAudit(Engine.migrateAuditRecord(audit), Engine.categoryOf);
        memoryCache.set(record.id, cached);
      }
      summaries.push(cached);
    }
    return summaries;
  }
  // Liga a auditoria da tela às anteriores. A falha daqui nunca impede a auditoria: só não há comparação.
  async function applyMemory(reuse) {
    const auditId = state.auditId;
    state.previous = new Map(); state.missingErrors = 0;
    if (!auditStore) return 0;
    try {
      const [summaries, followups] = [await loadSummaries(), await auditStore.listFollowups()];
      if (state.auditId !== auditId) return 0;
      state.summaries = summaries; state.followups = followups;
      state.previous = Followup.previousStates(state.results, summaries, state.auditCreatedAt);
      state.missingErrors = Followup.missingErrors(state.results, summaries, state.auditCreatedAt);
      Followup.attachFollowups(state.results, followups);
      $("#followup-owners").replaceChildren(...[...new Set(followups.map(item => item.owner).filter(Boolean))].slice(0, 40).map(name => new Option(name, name)));
      return reuse ? Followup.reuseApprovals(state.results, state.previous) : 0;
    } catch (error) {
      console.warn("Não foi possível comparar com as auditorias anteriores.", error);
      return 0;
    }
  }
  function followupTags(row) {
    const mark = followupOf(row), change = changeOf(row), tags = [];
    if (["cobrado", "corrigido", "nao_confirmado"].includes(mark)) tags.push([mark, mark === "nao_confirmado" ? "Correção não confirmada" : Followup.FOLLOWUP_LABELS[mark]]);
    if (["nova", "voltou", "corrigida"].includes(change)) tags.push([change, change === "voltou" ? "Voltou a ter erro" : Followup.CHANGE_LABELS[change]]);
    return '<span class="sale-tags">' + tags.map(([key, text]) => '<i class="sale-tag tag-' + key + '">' + text + '</i>').join("") + '</span>';
  }
  // Quadro da venda: o que mudou desde a auditoria anterior e a situação da correção.
  function followupForm(row) {
    const mark = followupOf(row), change = changeOf(row), previous = state.previous.get(String(row.id)), category = categoryOf(row), saved = row.followup || {};
    const day = value => new Date(value).toLocaleDateString("pt-BR");
    const changeText = !change || change === "nova" ? (change ? "Erro novo: não aparecia nas auditorias anteriores." : "")
      : change === "persiste" ? "Continua com erro desde a auditoria de " + day(previous.since) + "."
      : Followup.CHANGE_LABELS[change] + " (auditoria anterior: " + day(previous.date) + ").";
    if (category === "released" && !row.followup) return changeText ? '<p class="followup-change">' + changeText + '</p>' : "";
    const current = mark === "nao_confirmado" ? "corrigido" : mark;
    return '<section class="followup-form" aria-label="Correção da venda">' +
      (changeText ? '<p class="followup-change">' + changeText + '</p>' : "") +
      (mark === "nao_confirmado" ? '<p class="followup-alert">Foi marcada como corrigida em ' + day(saved.statusAt) + ', mas o erro continua nesta auditoria.</p>' : "") +
      (mark === "resolvida" ? '<p class="followup-change">Resolvida: a auditoria aprovou esta venda.</p>'
        : '<div class="followup-choices" role="group" aria-label="Situação da correção">' + Followup.FOLLOWUP_CHOICES.map(choice =>
          '<button type="button" data-followup="' + choice + '" aria-pressed="' + (current === choice) + '">' + Followup.FOLLOWUP_LABELS[choice] + '</button>').join("") + '</div>') +
      '<div class="followup-fields"><label>Responsável<input type="text" maxlength="80" list="followup-owners" autocomplete="off" data-followup-field="owner" value="' + escapeHtml(saved.owner || "") + '" placeholder="Quem vai corrigir"></label>' +
      '<label>Observação<textarea rows="2" maxlength="600" data-followup-field="note" placeholder="O que foi combinado">' + escapeHtml(saved.note || "") + '</textarea></label></div></section>';
  }
  // Grava as marcações neste computador. Com login central, elas também seguem junto com a auditoria.
  let followupTail = Promise.resolve(), followupSync = 0;
  function storeFollowups(records) {
    const kept = records.filter(Boolean);
    const ids = new Set(kept.map(item => item.id));
    state.followups = state.followups.filter(item => !ids.has(item.id)).concat(kept);
    followupTail = followupTail.then(() => auditStore.saveFollowups(kept)).catch(error => {
      console.warn("Falha ao salvar a correção.", error);
      showToast("Não foi possível salvar a correção neste computador.");
    });
    if (centralToken && centralShopId && state.auditStatus !== "running") {
      window.clearTimeout(followupSync);
      followupSync = window.setTimeout(persistAudit, 2500);
    }
    return followupTail;
  }
  function refreshSaleTags(row) {
    const node = document.querySelector('#sales-rows [data-sale-id="' + CSS.escape(String(row.id)) + '"] .sale-tags');
    if (node) node.outerHTML = followupTags(row);
  }
  const selectedRow = () => state.results.find(row => String(row.id) === $("#sale-detail").dataset.saleId);
  $("#sale-detail").addEventListener("click", event => {
    const choice = event.target.closest("[data-followup]")?.dataset.followup, row = choice && selectedRow();
    if (!row) return;
    storeFollowups([Followup.updateFollowup(row, { status: choice, confirm: true }, new Date().toISOString())]);
    refreshSaleTags(row); renderFollowup(); renderDetail(row);
    $('#sale-detail [data-followup="' + choice + '"]')?.focus({ preventScroll: true });
  });
  // O texto entra na venda a cada tecla (nada se perde se a tela for redesenhada) e é gravado ao parar de digitar ou
  // ao sair do campo. Grava sempre o estado atual da venda, nunca uma cópia antiga.
  const followupTyping = new Map();
  function flushTyping(row) {
    if (!followupTyping.has(row)) return;
    window.clearTimeout(followupTyping.get(row));
    followupTyping.delete(row);
    storeFollowups([Followup.updateFollowup(row, {}, new Date().toISOString())]);
    refreshSaleTags(row); renderFollowup();
  }
  $("#sale-detail").addEventListener("input", event => {
    const field = event.target.dataset.followupField, row = field && selectedRow();
    if (!row) return;
    Followup.updateFollowup(row, { [field]: event.target.value }, new Date().toISOString());
    window.clearTimeout(followupTyping.get(row));
    followupTyping.set(row, window.setTimeout(() => flushTyping(row), 500));
  });
  $("#sale-detail").addEventListener("change", () => { const row = selectedRow(); if (row) flushTyping(row); });
  $("#bulk-followup").addEventListener("change", event => {
    const status = event.target.value;
    event.target.value = "";
    // Pendência não é erro do vendedor: só entra quando a lista aberta é a de pendentes.
    const target = state.category === "pending" ? "pending" : "error";
    const rows = visibleRows().filter(row => categoryOf(row) === target);
    if (!status || !rows.length) { if (status) showToast("Não há vendas com erro nesta lista."); return; }
    const count = rows.length + (rows.length === 1 ? " venda " : " vendas ") + (target === "error" ? "com erro" : rows.length === 1 ? "pendente" : "pendentes");
    if (!window.confirm("Marcar " + count + " da lista como \"" + Followup.FOLLOWUP_LABELS[status] + "\"?")) return;
    const now = new Date().toISOString();
    storeFollowups(rows.map(row => Followup.updateFollowup(row, { status, confirm: true }, now)));
    renderRows(); renderFollowup();
    showToast(count + " → " + Followup.FOLLOWUP_LABELS[status]);
  });
  // Visão geral: situação das correções e o que mudou desde a auditoria anterior.
  function renderFollowup() {
    const count = (labels, of) => {
      const totals = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
      state.results.forEach(row => { const key = of(row); if (key) totals[key] += 1; });
      return Object.entries(totals).filter(([, total]) => total);
    };
    const chips = (type, labels, entries) => entries.map(([key, total]) => '<button type="button" class="tag-' + key + '" data-open-' + type + '="' + key + '"><b>' + total + '</b> ' + labels[key] + '</button>').join("");
    const marks = count(Followup.FOLLOWUP_LABELS, followupOf), changes = count(Followup.CHANGE_LABELS, changeOf);
    $("#followup-panel").hidden = !marks.length && !state.previous.size;
    $("#followup-summary").innerHTML = chips("followup", Followup.FOLLOWUP_LABELS, marks) || '<span class="followup-note">Nenhum erro para corrigir.</span>';
    $("#comparison-block").hidden = !state.previous.size;
    $("#comparison-summary").innerHTML = chips("change", Followup.CHANGE_LABELS, changes) || '<span class="followup-note">Nada mudou.</span>';
    $("#comparison-note").hidden = !state.missingErrors;
    $("#comparison-note").textContent = state.missingErrors + (state.missingErrors === 1 ? " erro da auditoria anterior não aparece" : " erros da auditoria anterior não aparecem") + " mais neste relatório. Confira se a venda foi cancelada.";
    [["followup", Followup.FOLLOWUP_LABELS, "Todas as situações"], ["change", Followup.CHANGE_LABELS, "Todas as vendas"]].forEach(([key, labels, all]) => {
      const select = $("#filter-" + key);
      if (select.options.length === 1) select.append(...Object.entries(labels).map(([value, text]) => new Option(text, value)));
      select.options[0].textContent = all;
      select.value = state.filters[key];
    });
  }
  document.addEventListener("click", event => {
    const followup = event.target.closest("[data-open-followup]"), change = event.target.closest("[data-open-change]"), item = event.target.closest("[data-agenda-sale]");
    if (followup) openSales("all", null, { followup: followup.dataset.openFollowup });
    else if (change) openSales("all", null, { change: change.dataset.openChange });
    else if (item) openAgendaSale(item.dataset.agendaAudit, item.dataset.agendaSale);
  });
  function localToday() { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  // Agenda: a auditoria da tela e as salvas; a mesma venda aparece uma vez, pela auditoria mais nova.
  function renderAgenda() {
    const current = state.results.length ? [Followup.summarizeAudit({ id: state.auditId, createdAt: state.auditCreatedAt, results: state.results, cbcfByGsm: state.cbcfByGsm, rulesOutdated: state.readOnlyHistory }, Engine.categoryOf)] : [];
    const items = Followup.buildAgenda(current.concat(state.summaries.filter(audit => audit.id !== state.auditId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), localToday());
    const groups = [["vencida", "O prazo terminou: consulte de novo para decidir"], ["perto", "Termina em até 3 dias: ainda dá tempo de corrigir"], ["prazo", "No prazo"]];
    const urgent = items.filter(item => item.group !== "prazo").length, badge = $("#sidebar-agenda-count");
    badge.hidden = !urgent; badge.textContent = String(urgent);
    state.agendaHere = items.some(item => item.auditId === state.auditId);
    updateResumeButton();
    const left = item => item.daysLeft < 0 ? "terminou há " + -item.daysLeft + (item.daysLeft === -1 ? " dia" : " dias") : item.daysLeft === 0 ? "termina hoje" : item.daysLeft === 1 ? "falta 1 dia" : "faltam " + item.daysLeft + " dias";
    $("#agenda-list").innerHTML = items.length ? groups.map(([group, title]) => {
      const list = items.filter(item => item.group === group);
      return !list.length ? "" : '<h5 class="agenda-title agenda-' + group + '">' + title + ' <b>' + list.length + '</b></h5>' + list.slice(0, 200).map(item => {
        const sale = item.sale, other = item.auditId !== state.auditId;
        return '<button type="button" class="issue-dynamic agenda-item" data-agenda-audit="' + escapeHtml(item.auditId) + '" data-agenda-sale="' + escapeHtml(sale.id) + '"><span><b>' + escapeHtml(sale.customer) + '</b><small>' +
          escapeHtml(sale.gsm + " · " + sale.store + " · " + Engine.sellerLabel(sale)) + '</small><small>' + escapeHtml(sale.cbcfSaleCheck.status === "fiber_document_not_found" ? "Fibra ainda não aparece no CBCF" :
          sale.cbcfSaleCheck.status === "fidelity_reason_incompatible" ? "Só há fidelização de outro produto" : "Sem fidelização ainda") +
          (other ? " · auditoria de " + new Date(item.auditDate).toLocaleDateString("pt-BR") + (item.readOnly ? " (regras anteriores: importe os relatórios de novo para consultar)" : "") : "") +
          '</small></span><strong>' + brDate(item.deadline) + '<small>' + left(item) + '</small></strong></button>';
      }).join("") + (list.length > 200 ? '<p class="followup-note">E mais ' + (list.length - 200) + ' vendas.</p>' : "");
    }).join("") : '<div class="empty-state">Nenhuma venda esperando a fidelização.</div>';
  }
  async function openAgendaSale(auditId, saleId) {
    if (auditId !== state.auditId) {
      if (state.cbcfRun?.running) { showToast("Espere a consulta ao CBCF terminar para abrir outra auditoria."); return; }
      await restoreAudit(auditId);
      if (state.auditId !== auditId) return;
    }
    openSales("all");
    const position = visibleRows().findIndex(row => String(row.id) === saleId);
    if (position < 0) return;
    state.visibleLimit = Math.max(100, position + 20); state.selectedSale = saleId;
    renderRows();
    $("#sales-rows .sale-item.selected")?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  $("#agenda-query").addEventListener("click", () => { activateView("conferencia"); $("#resume-audit").click(); });

  // ============================================================
  // 13. RANKING, COBRANÇA PRONTA E PDF DA GERÊNCIA (regras em audit-ranking.js e audit-pdf.js)
  // ============================================================
  const monthLabel = month => new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-15T00:00:00Z")).replace(/^./, letter => letter.toUpperCase());
  const auditDay = () => new Date(state.auditCreatedAt || Date.now()).toLocaleDateString("pt-BR");
  // Vendas do ranking: as da auditoria aberta ou as de um mês inteiro, somando as auditorias salvas.
  function rankingSales() {
    if (!state.ranking.scope) return { sales: state.results.map(row => Ranking.rankingFields(row, state.cbcfByGsm)), audits: 1 };
    const audits = rankingAudits().filter(audit => audit.sales.some(sale => String(sale.saleDate).startsWith(state.ranking.scope)));
    return { sales: Ranking.monthSales(audits, state.ranking.scope), audits: audits.length };
  }
  function rankingAudits() {
    const current = state.results.length ? [Followup.summarizeAudit({ id: state.auditId, createdAt: state.auditCreatedAt, results: state.results, cbcfByGsm: state.cbcfByGsm }, Engine.categoryOf)] : [];
    return current.concat(state.summaries.filter(audit => audit.id !== state.auditId));
  }
  function renderRanking() {
    const { field, order } = state.ranking, select = $("#ranking-scope"), months = Ranking.monthsOf(rankingAudits());
    if (!months.includes(state.ranking.scope)) state.ranking.scope = "";
    select.replaceChildren(new Option("Esta auditoria", ""), ...months.map(month => new Option(monthLabel(month) + " (todas as auditorias)", month)));
    select.value = state.ranking.scope;
    document.querySelectorAll("[data-ranking-field]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.rankingField === field)));
    $("#ranking-order").value = order;
    const { sales, audits } = rankingSales(), lines = Ranking.rank(sales, field, order), here = !state.ranking.scope;
    $("#ranking-pdf").disabled = !sales.length;
    $("#ranking-note").textContent = here ? "" : "Soma de " + audits + (audits === 1 ? " auditoria salva" : " auditorias salvas") + " neste computador (até as " + (MEMORY_LIMIT + 1) + " mais recentes). Cada venda conta uma vez, pela auditoria mais nova. Para cobrar, escolha “Esta auditoria”.";
    $("#ranking-note").hidden = here;
    const percent = item => Engine.safePercent(item.error, item.total), day = iso => brDate(iso).slice(0, 5);
    // As mesmas semanas em todas as linhas: quem não vendeu em uma delas mostra "–".
    const shown = Ranking.weeksOf(sales).slice(-4);
    const weeks = line => {
      const own = shown.map(({ start, end }) => line.weeks.find(week => week.start === start) || { start, end, total: 0, error: 0, share: 0 });
      const value = week => week.total ? percent(week) : "–";
      return '<span class="rank-weeks" role="img" aria-label="' + escapeHtml("Porcentagem de erro por semana: " + own.map(week => day(week.start) + ", " + (week.total ? percent(week) : "sem vendas")).join("; ")) + '">' +
        own.map(week => '<i title="' + escapeHtml("Semana de " + day(week.start) + " a " + day(week.end) + ": " + (week.total ? week.error + " com erro de " + week.total : "sem vendas")) + '"><em>' + value(week) + '</em><u style="height:' + Math.round(week.share * 26) + 'px"></u><small>' + day(week.start) + '</small></i>').join("") + '</span>';
    };
    $("#ranking-list").innerHTML = !lines.length ? '<div class="empty-state">Importe os relatórios para ver o ranking.</div>' : '<ol class="rank-list">' + lines.map(line => {
      const name = escapeHtml(line.name);
      return '<li class="rank-line"><span class="rank-name"><b>' + name + '</b>' + (line.store ? '<small>' + escapeHtml(line.store) + '</small>' : "") +
        '<small>' + (line.error ? "Erro mais comum: " + escapeHtml(line.topReason) + " (" + line.topCount + ")" : "Nenhuma venda com erro") + '</small>' +
        (field === "person" && line.probable ? '<small class="rank-probable">' + (line.probable === line.error ? "Todos os erros" : line.probable + " dos erros") + ' com vendedor provável, pela matrícula do Thalles</small>' : "") + '</span>' + weeks(line) +
        '<span class="rank-score"><b>' + line.error + (line.error === 1 ? " erro" : " erros") + '</b><small>' + percent(line) + " de " + line.total + (line.total === 1 ? " venda" : " vendas") + '</small></span>' +
        (here && line.error ? '<span class="rank-actions"><button type="button" class="outline-button" data-rank-open="' + name + '">Ver vendas</button><button type="button" class="outline-button" data-rank-charge="' + name + '">Copiar cobrança</button></span>' : '<span class="rank-actions"></span>') + '</li>';
    }).join("") + '</ol>';
  }
  $("#ranking-scope").addEventListener("change", event => { state.ranking.scope = event.target.value; renderRanking(); });
  $("#ranking-order").addEventListener("change", event => { state.ranking.order = event.target.value; renderRanking(); });
  document.querySelectorAll("[data-ranking-field]").forEach(button => button.addEventListener("click", () => { state.ranking.field = button.dataset.rankingField; renderRanking(); }));
  $("#ranking-list").addEventListener("click", event => {
    const open = event.target.closest("[data-rank-open]"), charge = event.target.closest("[data-rank-charge]");
    if (open) openSales("error", null, { [state.ranking.field === "store" ? "store" : "seller"]: open.dataset.rankOpen });
    else if (charge) openCharge(charge.dataset.rankCharge);
  });

  // Cobrança: mostra o texto antes de copiar, para a pessoa conferir e mudar o que quiser.
  const chargeDialog = $("#charge");
  let chargeRows = [];
  function openCharge(name) {
    const field = state.ranking.field, message = Ranking.chargeMessage({ rows: state.results, field, name, cbcfByGsm: state.cbcfByGsm, auditCreatedAt: state.auditCreatedAt, auditDate: auditDay() });
    if (!message.rows.length) { showToast("Todos os erros de " + name + " já estão marcados como corrigidos."); return; }
    chargeRows = message.rows.filter(row => ["a_corrigir", "nao_confirmado"].includes(followupOf(row)));
    $("#charge-title").textContent = "Cobrança: " + name;
    $("#charge-text").value = message.text;
    $("#charge-note").textContent = ["Sem CPF, telefone completo nem contrato. Confira antes de enviar.",
      message.probable ? message.probable + (message.probable === 1 ? " venda tem" : " vendas têm") + " vendedor provável: confirme antes de cobrar." : "",
      message.skipped ? message.skipped + (message.skipped === 1 ? " venda já marcada como corrigida ficou" : " vendas já marcadas como corrigidas ficaram") + " de fora." : ""].filter(Boolean).join(" ");
    $("#charge-mark").hidden = !chargeRows.length;
    $("#charge-mark").textContent = "Copiar e marcar " + chargeRows.length + " como " + (chargeRows.length === 1 ? "cobrada" : "cobradas");
    chargeDialog.showModal();
    $("#charge-text").scrollTop = 0;
  }
  async function copyCharge(mark) {
    const rows = chargeRows;
    chargeDialog.close(); // com a janela aberta, o aviso ficaria escondido atrás dela
    if (!await copyText($("#charge-text").value)) { chargeDialog.showModal(); $("#charge-text").select(); return; }
    if (!mark) return;
    const now = new Date().toISOString();
    storeFollowups(rows.map(row => Followup.updateFollowup(row, { status: "cobrado", confirm: true }, now)));
    renderRows(); renderFollowup();
  }
  $("#charge-copy").addEventListener("click", () => copyCharge(false));
  $("#charge-mark").addEventListener("click", () => copyCharge(true));
  $("#charge-close").addEventListener("click", () => chargeDialog.close());

  // E-MAIL DAS LOJAS (regras em audit-mail.js; envio pelo Outlook em desktop/store_mail.py) ----------------------------
  // Endereços, opção de envio automático e o que já foi enviado ficam só neste computador.
  const mailStore = { emails: {}, auto: false, sent: {}, last: {} };
  try { Object.assign(mailStore, JSON.parse(localStorage.getItem("telecel-store-mail")) || {}); } catch (_) {}
  function saveStoreMail() {
    try { localStorage.setItem("telecel-store-mail", JSON.stringify(mailStore)); } catch (_) {}
    renderStoreMail();
  }
  let mailSending = false, mailNotice = "", mailNoticeAudit = null;
  const mailPlan = () => Mail.build({ results: state.results, cbcfByGsm: state.cbcfByGsm, auditCreatedAt: state.auditCreatedAt, emails: mailStore.emails, sent: mailStore.sent });
  const mailApi = () => typeof window.pywebview?.api?.send_store_emails === "function" ? window.pywebview.api : null;
  const mailAllowed = () => state.results.length > 0 && !state.readOnlyHistory && !state.cbcfRun?.running && !mailSending;
  const mailCount = (count, one, many) => count + " " + (count === 1 ? one : many);
  function renderStoreMail() {
    if ($('[data-view-panel="ranking"]').hidden) return;
    if (mailNoticeAudit !== state.auditId && !mailSending) mailNotice = ""; // o resultado do envio é da auditoria anterior
    const plan = mailPlan(), rows = new Map(plan.stores.map(item => [item.store, item]));
    const fresh = plan.ready.reduce((sum, item) => sum + item.fresh, 0), without = plan.stores.filter(item => item.blocked);
    $("#store-mail-auto").checked = mailStore.auto;
    $("#store-mail-send").disabled = !mailAllowed() || !plan.ready.length;
    $("#store-mail-send").textContent = mailSending ? "Enviando..." : plan.ready.length ? "Enviar agora para " + mailCount(plan.ready.length, "loja", "lojas") : "Enviar agora";
    $("#store-mail-test").disabled = !mailAllowed() || !plan.stores.length;
    $("#store-mail-state").textContent = [mailNotice || (!state.results.length ? "Manda para cada loja um Excel com os erros dela e o motivo" : state.readOnlyHistory ? "Auditoria antiga: só consulta" :
      fresh ? mailCount(fresh, "erro novo", "erros novos") + " para enviar" : "Nenhum erro novo para enviar"),
      without.length ? "Não vai para: " + without.map(item => item.store + " (" + item.blocked + ")").join(", ") : "",
      plan.noStore ? mailCount(plan.noStore, "erro sem loja identificada", "erros sem loja identificada") : ""].filter(Boolean).join(". ") + ".";
    if ($("#store-mail-list").contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
    const stores = [...new Set([...Object.keys(Finance.DEFAULT_GROUPS), ...Object.keys(mailStore.emails), ...rows.keys()])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    $("#store-mail-list").innerHTML = stores.map(store => {
      const item = rows.get(store), last = mailStore.last[store];
      return '<div class="store-mail-row"><label>' + escapeHtml(store) + '<input type="email" autocomplete="off" spellcheck="false" placeholder="Sem e-mail" data-store-mail="' + escapeHtml(store) + '" value="' + escapeHtml(mailStore.emails[store] || "") + '"></label><small>' +
        [item ? mailCount(item.rows.length, "erro", "erros") + (item.fresh ? ", " + mailCount(item.fresh, "novo", "novos") : "") : "Sem erros", last ? "enviado em " + new Date(last).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""].filter(Boolean).join(" · ") + '</small>' +
        (item ? '<button type="button" class="outline-button" data-store-sheet="' + escapeHtml(store) + '">Ver planilha</button>' : "") + '</div>';
    }).join("");
  }
  function mailFinished(text, quiet) {
    mailNotice = text; mailNoticeAudit = state.auditId;
    renderStoreMail();
    showToast(text + ".");
    if (quiet) notifyDesktop("E-mail das lojas", text + ".");
  }
  // test: manda uma planilha para a própria conta do Outlook, sem marcar nada como enviado.
  async function sendStoreMail({ auto = false, test = false } = {}) {
    if (!mailAllowed()) return;
    const plan = mailPlan(), items = test ? plan.stores.slice(0, 1) : plan.ready, results = state.results;
    if (!items.length) { if (!auto) mailFinished("Nenhum erro novo para enviar"); return; }
    const api = mailApi();
    if (!api) { mailFinished("O envio só funciona no aplicativo instalado no Windows, com o Outlook", auto); return; }
    mailSending = true; mailNotice = "Enviando pelo Outlook"; renderStoreMail();
    let text = "";
    try {
      await ensureXlsx();
      const answer = await api.send_store_emails(items.map(item => ({ ...Mail.message(item, auditDay()), to: test ? "" : item.email, test,
        content: XLSX.write(Mail.workbook(XLSX, item), { bookType: "xlsx", type: "base64", compression: true }) })));
      const done = items.filter((_, index) => answer?.sent?.[index] === true), missing = items.filter(item => !done.includes(item));
      if (!test && done.length) {
        const now = new Date().toISOString();
        done.forEach(item => { mailStore.sent[item.store] = Mail.sentRecord(item, mailStore.sent[item.store], results); mailStore.last[item.store] = now; });
        const charged = done.flatMap(item => item.rows.map(row => row.row)).filter(row => ["a_corrigir", "nao_confirmado"].includes(followupOf(row)));
        if (charged.length) storeFollowups(charged.map(row => Followup.updateFollowup(row, { status: "cobrado", confirm: true }, now)));
      }
      text = [test ? (done.length ? "Teste entregue ao Outlook: confira a sua caixa de entrada" : "") : done.length ? "Entregue ao Outlook para " + mailCount(done.length, "loja", "lojas") : "",
        missing.length ? "Não enviado" + (test ? "" : ": " + missing.map(item => item.store).join(", ")) + ". " + String(answer?.message || "O Outlook não aceitou o envio").replace(/\.$/, "") : ""].filter(Boolean).join(". ");
    } catch (error) { text = "E-mails não enviados: " + String(error?.message || error).replace(/\.$/, ""); }
    mailSending = false;
    saveStoreMail(); renderRows(); renderFollowup();
    mailFinished(text, auto);
  }
  // Ao terminar a auditoria. Auditoria antiga retomada não envia sozinha: a mais nova pode já ter a venda corrigida.
  function autoSendStoreMail() {
    if (!mailStore.auto || state.summaries.some(audit => audit.id !== state.auditId && audit.createdAt > state.auditCreatedAt)) { renderStoreMail(); return; }
    window.setTimeout(() => sendStoreMail({ auto: true }), 0); // depois que a consulta liberar a tela
  }
  $("#store-mail-auto").addEventListener("change", event => { mailStore.auto = event.target.checked; saveStoreMail(); });
  $("#store-mail-send").addEventListener("click", () => {
    const plan = mailPlan(), total = plan.ready.reduce((sum, item) => sum + item.rows.length, 0);
    if (window.confirm("Enviar " + mailCount(total, "venda com erro", "vendas com erro") + " para " + mailCount(plan.ready.length, "loja", "lojas") + "?")) sendStoreMail();
  });
  $("#store-mail-test").addEventListener("click", () => sendStoreMail({ test: true }));
  $("#store-mail-list").addEventListener("change", event => {
    const store = event.target.dataset.storeMail, value = event.target.value.trim().toLowerCase();
    if (!store) return;
    if (value && !Mail.validEmail(value)) { showToast("E-mail inválido: " + value); event.target.value = mailStore.emails[store] || ""; return; }
    if (value) mailStore.emails[store] = value; else delete mailStore.emails[store];
    mailNotice = ""; saveStoreMail();
  });
  $("#store-mail-list").addEventListener("click", async event => {
    const button = event.target.closest("[data-store-sheet]"), item = button && mailPlan().stores.find(entry => entry.store === button.dataset.storeSheet);
    if (!item) return;
    try { await ensureXlsx(); await saveWorkbook(Mail.workbook(XLSX, item), Mail.message(item, auditDay()).filename); } catch (error) { showToast(error.message); }
  });
  $("#store-mail-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      Engine.validateUploadFile(file);
      await ensureXlsx();
      const read = Mail.readList(XLSX, new Uint8Array(await file.arrayBuffer())), count = Object.keys(read.emails).length;
      if (!count) throw new Error("Não achei as colunas Loja e E-mail em " + file.name + ".");
      Object.assign(mailStore.emails, read.emails);
      mailNotice = ""; saveStoreMail();
      showToast(mailCount(count, "e-mail guardado", "e-mails guardados") + "." + (read.skipped.length ? " Sem e-mail: " + read.skipped.join(", ") + "." : ""));
    } catch (error) { showToast(error.message); }
  });

  // Resumo de uma página para a gerência: só totais, lojas e vendedores, sem nenhum dado de cliente.
  function exportSummaryPdf() {
    const { sales, audits } = rankingSales();
    if (!sales.length) { exportStatus("Execute uma auditoria antes de gerar o PDF."); return; }
    const summary = Ranking.managementSummary(sales), marks = Object.entries(Followup.FOLLOWUP_LABELS)
      .map(([key, label]) => ({ label, count: state.results.filter(row => followupOf(row) === key).length })).filter(item => item.count);
    const stores = summary.stores.length === 1 ? summary.stores[0].name : summary.stores.length + " lojas";
    const file = window.TelecelAuditPdf.buildSummaryPdf({ summary, corrections: state.ranking.scope ? [] : marks,
      scope: state.ranking.scope ? monthLabel(state.ranking.scope) + " · " + stores + " · " + audits + (audits === 1 ? " auditoria" : " auditorias") : "Auditoria de " + auditDay() + " · " + stores,
      generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }).replace(",", "") });
    const filename = "resumo-auditoria-" + (state.ranking.scope || localToday()) + ".pdf";
    return saveReport(filename, () => btoa(file), () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([Uint8Array.from(file, char => char.charCodeAt(0))], { type: "application/pdf" }));
      link.download = filename; link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
  }
  $("#ranking-pdf").addEventListener("click", exportSummaryPdf);

  // ============================================================
  // 11. ATALHOS DO TECLADO, COPIAR E AVISOS RÁPIDOS
  // ============================================================
  let toastTimer = 0;
  function showToast(message) {
    const node = $("#toast");
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { node.hidden = true; }, Math.min(9000, 2200 + message.length * 35));
  }
  async function copyText(text, label) {
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; }
    catch (_) {
      // Sem permissão da área de transferência: cópia pela seleção de um campo temporário.
      const field = document.createElement("textarea");
      field.value = text; field.style.position = "fixed"; field.style.opacity = "0";
      document.body.appendChild(field); field.select();
      try { copied = document.execCommand("copy"); } catch (_) {}
      field.remove();
    }
    showToast(!copied ? "Não foi possível copiar. Selecione o texto e use Ctrl + C." : label ? label + " copiado: " + text : "Texto copiado. Agora é só colar no WhatsApp.");
    return copied;
  }
  const shortcuts = $("#shortcuts");
  const toggleShortcuts = () => shortcuts.open ? shortcuts.close() : shortcuts.showModal();
  $("#shortcuts-open").addEventListener("click", toggleShortcuts);
  shortcuts.addEventListener("click", event => { if (event.target === shortcuts) shortcuts.close(); });
  // Passa para a venda anterior ou seguinte da lista visível, carregando mais quando chega ao fim.
  function moveSelection(step) {
    const rows = visibleRows();
    if (!rows.length) return;
    const current = rows.findIndex(row => String(row.id) === state.selectedSale);
    const next = Math.min(rows.length - 1, Math.max(0, current + step));
    if (next >= state.visibleLimit) { state.visibleLimit += 100; renderRows(); }
    selectSale(rows[next].id);
    $("#sales-rows .sale-item.selected")?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  document.addEventListener("keydown", event => {
    const key = event.key;
    if (key === "F1") { event.preventDefault(); toggleShortcuts(); return; }
    if ((key === "Enter" || key === " ") && event.target.matches?.("[data-open-category]")) { event.preventDefault(); event.target.click(); return; }
    if (shortcuts.open || chargeDialog.open || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.ctrlKey) {
      if (key.toLowerCase() === "f") {
        event.preventDefault();
        activateView("conferencia");
        $("#sales-search").focus(); $("#sales-search").select();
      } else if (key.toLowerCase() === "e") {
        event.preventDefault();
        if (!event.repeat) exportExcel("full");
      }
      return;
    }
    const typing = event.target.closest?.("input:not([type=checkbox]),select,textarea");
    const onList = !document.querySelector('[data-view-panel="conferencia"]').hidden && state.results.length > 0;
    if ((key === "ArrowDown" || key === "ArrowUp") && onList && (!typing || typing.id === "sales-search")) {
      event.preventDefault();
      moveSelection(key === "ArrowDown" ? 1 : -1);
    } else if (!typing && /^[1-4]$/.test(key) && state.results.length) {
      state.category = ["all", "pending", "released", "error"][key - 1];
      state.visibleLimit = 100; state.selectedSale = null;
      activateView("conferencia");
      renderRows();
      $("#sales-rows").scrollTop = 0;
    }
  });

  // A moldura de foco (styles.css) só aparece depois do Tab e some com o mouse ou ao trocar de janela.
  const keyboardMode = on => document.documentElement.classList.toggle("keyboard", on);
  document.addEventListener("keydown", event => { if (event.key === "Tab") keyboardMode(true); }, true);
  document.addEventListener("pointerdown", () => keyboardMode(false), true);
  window.addEventListener("blur", () => keyboardMode(false));

  // Tabelas de preços da TIM já guardadas neste computador.
  if (auditStore) auditStore.priceTables().then(tables => { state.priceTables = tables; refreshReimbursement(); })
    .catch(error => console.warn("Não foi possível abrir a tabela de preços guardada.", error));

  // Versão instalada (rodapé) e aviso de versão nova baixada com o app aberto. Só o aplicativo Windows tem a ponte.
  if (appVersion) $("#app-version").textContent = " · Versão " + appVersion;
  let postponedVersion = "";
  async function checkAppUpdate() {
    const api = window.pywebview?.api;
    if (typeof api?.update_ready !== "function") return;
    const version = String(await api.update_ready() || "");
    const notice = $("#update-notice");
    notice.hidden = !version || version === postponedVersion;
    if (notice.hidden) return;
    const busy = Boolean(state.cbcfRun?.running);
    $("#update-notice-text").textContent = "A versão " + version + " está pronta. " +
      (busy ? "Atualize quando a consulta ao CBCF terminar." : "O app fecha, atualiza e abre sozinho.");
    $("#update-now").disabled = busy;
    $("#update-later").onclick = () => { postponedVersion = version; notice.hidden = true; };
  }
  $("#update-now").addEventListener("click", async () => {
    if (state.cbcfRun?.running) return checkAppUpdate();
    $("#update-now").disabled = true;
    const started = await Promise.resolve(window.pywebview?.api?.install_update()).catch(() => false);
    if (started) return;
    $("#update-notice-text").textContent = "Não foi possível atualizar agora. O app tenta de novo na próxima abertura.";
  });
  const pollAppUpdate = () => checkAppUpdate().catch(error => console.warn("Aviso de atualização indisponível.", error));
  window.setInterval(pollAppUpdate, 20000);
  window.setTimeout(pollAppUpdate, 3000);
  // Mede os quadros por segundo da tela e confirma ao aplicativo que ela está sendo desenhada (desktop/graphics.py).
  const reportScreen = () => {
    const times = [];
    const step = now => {
      times.push(now);
      if (times.length < 60) { requestAnimationFrame(step); return; }
      const gaps = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b);
      window.pywebview?.api?.screen_ready?.(Math.round(1000 / Math.max(1, gaps[gaps.length >> 1])));
    };
    requestAnimationFrame(step);
  };
  if (window.pywebview?.api?.screen_ready) reportScreen(); else window.addEventListener("pywebviewready", reportScreen, { once: true });
})();
