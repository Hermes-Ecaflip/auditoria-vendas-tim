// MONTAGEM DOS RELATÓRIOS EXCEL (dados puros, sem DOM e sem SheetJS).
// O script da interface converte estas matrizes em planilhas; os testes em Node
// usam as mesmas funções, garantindo que o Excel bate com o painel.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditReport = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const load = (globalName, path) => {
    if (typeof globalThis !== "undefined" && globalThis[globalName]) return globalThis[globalName];
    if (typeof require === "function") return require(path);
    throw new Error("Módulo " + globalName + " não carregado.");
  };
  const Match = () => load("TelecelAuditMatch", "./audit-match.js");
  const Engine = () => load("TelecelAuditEngine", "./audit-engine.js");
  const Followup = () => load("TelecelAuditFollowup", "./audit-followup.js");
  const Reimbursement = () => load("TelecelAuditReimbursement", "./audit-reimbursement.js");
  const normalize = value => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const digits = value => String(value ?? "").replace(/\D/g, "");

  // Cores por situação (verde = aprovado, vermelho = erro, laranja = pendente).
  const CATEGORY_COLORS = { released: "168454", error: "C83F42", pending: "C47A12" };
  const CATEGORY_LABELS = { released: "Aprovado", error: "Erro", pending: "Pendente" };
  const SHEET_ACTIONS = ["Manter", "Ocultar", "Excluir"];

  const statusLabel = status => normalize(status) === "green" ? "Liberado (Green)" : String(status || "");
  const join = (values, separator = " | ") => [...new Set((values || []).filter(value => String(value ?? "").trim()))].join(separator);

  function cbcfEvidence(row, cbcfByGsm) {
    return row.cbcfBatch || (cbcfByGsm || {})[digits(row.gsm)] || null;
  }

  // Colunas comuns às abas de vendas: identificação, origem, resultado e ação.
  const SALE_HEADERS = [
    "ID auditoria", "Situação", "Resultado detalhado", "Motivo / evidência", "Ação recomendada",
    "Cliente", "Linha do cliente (GSM)", "CPF/CNPJ do cliente", "Contrato do cliente", "Loja", "Vendedor", "Vendedor provável (matrícula no Thalles)",
    "Operação", "Operação principal", "Plano", "Produto(s) do pedido", "Protocolo / ordem Siebel", "Pedido de venda (Datasys)", "ID do pacote Thalles", "Data da venda",
    "IMEI do aparelho", "Serial do acessório", "ICCID",
    "Status Thalles", "Linhas Thalles verdes", "Validação GSM", "Validação plano", "Validação serial",
    "Documentação exigida", "Documentação no Thalles (regra 4)", "CBCF exigido", "Situação CBCF", "Evidência CBCF (contrato, início e motivo)",
    "Início da fidelização (CBCF)", "Motivo da fidelização (CBCF)", "Fidelização do aparelho/acessório (CBCF)", "Motivo da fidelização do aparelho/acessório (CBCF)", "Contrato CBCF", "Janela de 15 dias (CBCF)", "Buscas CBCF realizadas",
    "Origem", "Método do vínculo",
    "Linhas Datasys de origem", "Linhas Thalles de origem", "Abas de origem",
    "Comparação com a auditoria anterior", "Situação da correção", "Responsável pela correção",
    "Ação na planilha", "Observação do usuário"
  ];

  // Método de vínculo Datasys × Thalles em linguagem do operador (prioridade: Siebel/Protocolo, depois
  // combinações únicas de GSM, CPF/CNPJ, IMEI, contrato e plano). Código desconhecido aparece como está.
  const MATCH_METHOD_LABELS = {
    transaction: "Siebel/Protocolo (mesmo pedido nas duas fontes)",
    transaction_group: "Siebel/Protocolo (pedido com várias linhas)",
    imei_unique: "IMEI do aparelho (único nas duas fontes)",
    gsm_cpf_plan_date: "GSM + CPF/CNPJ + plano + data (únicos)",
    cpf_plan_date: "CPF/CNPJ + plano + data (únicos; uma fonte sem GSM)",
    customer_gsm_unique: "GSM + CPF/CNPJ (únicos; último recurso)",
    contract_unique: "Número do contrato (único nas duas fontes)",
    gsm_operation_plan_window: "GSM + operação + plano (até 3 dias; único)",
    gsm_cpf_family_window: "GSM + CPF/CNPJ + tipo de operação (janela de datas; único)",
    cpf_fiber_window: "CPF/CNPJ da Fibra (janela de datas; único)",
    package_resubmitted: "Pacote reenviado: o pacote liberado que bate com a venda (cliente, linha, tipo e plano) substitui o não liberado ou o de plano errado",
    customer_line_plan_differs: "Mesmo cliente, linha e tipo de operação, com plano diferente (até 3 dias): conferir o plano da baixa",
    customer_plan_window: "Mesmo cliente e linha + tipo de operação + nome do plano, sem a numeração (até 15 dias)",
    customer_plan_other_line: "Mesmo cliente (CPF) e plano, com número de linha diferente (até 3 dias, pacote único): conferir o número na baixa",
    datasys_only: "Somente Datasys (operação que não exige Thalles)",
    unmatched: "Sem vínculo entre Datasys e Thalles"
  };
  const matchMethodLabel = method => {
    const codes = String(method || "").split(/,\s*/).filter(Boolean);
    return codes.length ? codes.map(code => MATCH_METHOD_LABELS[code] || code).join(" | ") : MATCH_METHOD_LABELS.unmatched;
  };
  // Regra 4: pacote aprovado e documentação enviada são requisitos; pacote green sozinho não prova envio.
  const DOCUMENTATION_LABELS = {
    enviada: "Documentação liberada no histórico do Thalles",
    nao_enviada: "Documentação não enviada (histórico do Thalles)",
    ambigua: "Registros de documentação contraditórios — conferir",
    sem_registro: "Sem registro de envio no histórico do Thalles"
  };
  function documentationLabel(result) {
    if (!(Number(result.thallesRowCount) > 0)) return "Não aplicável (sem pacote Thalles)";
    const label = DOCUMENTATION_LABELS[result.documentationEvidence] || "Sem registro de envio no histórico do Thalles";
    return result.documentationPolicy === "green_comprova" && result.documentationEvidence !== "enviada"
      ? label + " · política alternativa da gerência: pacote green aceito como envio" : label;
  }

  const BR_DATE = iso => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "";
  const ASSOCIATION_LABELS = {
    exact_contract: "número do contrato exato", exact_contract_in_page: "número do contrato na conta aberta",
    unique_gsm_single_sale: "único contrato do GSM", unique_portability_gsm_single_sale: "único contrato do GSM portado",
    unique_phone_row: "única linha do telefone", unique_line_contract: "contrato único da linha",
    unique_fiber_row: "única conta de Fibra", unique_fiber_row_by_document: "única conta de Fibra do CPF/CNPJ",
    unique_fiber_fidelity_in_window: "único contrato de Fibra do cliente com a fidelização no prazo",
    all_fiber_without_fidelity: "todos os contratos de Fibra do cliente lidos; nenhum com a fidelização da venda"
  };
  // Evidência usada na decisão CBCF: tipo e forma de associação do contrato, início e motivo da fidelização.
  function cbcfDecisionEvidence(result) {
    const evidence = result.cbcfSaleCheck?.evidence;
    if (!evidence || typeof evidence !== "object") return "";
    const parts = [];
    if (evidence.contractType) parts.push("contrato " + ({ fiber: "Fibra", mobile: "móvel" }[evidence.contractType] || "tipo não identificado") +
      (evidence.associationMethod ? " (" + (ASSOCIATION_LABELS[evidence.associationMethod] || evidence.associationMethod) + ")" : ""));
    if (evidence.windowStart && evidence.windowEnd) parts.push("janela " + BR_DATE(evidence.windowStart) + " a " + BR_DATE(evidence.windowEnd) +
      (evidence.windowFrom === "package" ? " (contada da data do pacote)" : ""));
    if (evidence.fidelityStart) parts.push("início " + BR_DATE(evidence.fidelityStart) + (evidence.fidelityDay ? " (dia " + evidence.fidelityDay + ")" : ""));
    if (evidence.fidelityReason) parts.push("motivo: " + evidence.fidelityReason);
    if (evidence.latestFidelityStart) parts.push("fidelização mais recente: " + BR_DATE(evidence.latestFidelityStart) +
      (evidence.latestFidelityReason ? " (" + evidence.latestFidelityReason + ")" : ""));
    if (evidence.consultedOn) parts.push("consulta em " + BR_DATE(evidence.consultedOn));
    if (result.cbcfSaleCheck.reusedFrom) parts.push("aprovação já comprovada em auditoria anterior, sem nova consulta");
    return parts.join("; ");
  }
  // Buscas realizadas no CBCF para a venda (GSM e CPF/CNPJ), sem documentos nem números.
  function cbcfSearchesSummary(batch) {
    if (!batch) return "";
    const parts = ["GSM: " + Number(batch.contractsAvailable || 0) + " contrato(s)/conta(s) listado(s), " + Number(batch.contractsRead || 0) + " lido(s)"];
    (Array.isArray(batch.personSearches) ? batch.personSearches : []).forEach(search => {
      parts.push("CPF/CNPJ" + (search.purpose === "fibra" ? " (Fibra)" : "") + ": " +
        (search.status === "completed" ? "concluída, " + Number(search.clientCount || 0) + " cadastro(s)" : "não concluída"));
    });
    return parts.join("; ");
  }

  // Pedido de venda do Datasys (coluna "Pedido", ex.: SV-/PV-) das linhas Datasys da venda.
  function salesOrdersOf(result) {
    return join(((result.sourceEvidence || {}).datasys || []).map(item => item.order));
  }
  // Dados da fidelização usada na decisão CBCF, em colunas próprias: início (data da fidelização), motivo,
  // contrato CBCF e janela de 15 dias. Sem fidelização no prazo, mostra a mais recente encontrada (identificada).
  function cbcfFidelityColumns(result) {
    const evidence = result.cbcfRequired ? result.cbcfSaleCheck?.evidence : null;
    if (!evidence || typeof evidence !== "object") return ["", "", "", ""];
    const start = evidence.fidelityStart ? BR_DATE(evidence.fidelityStart) + (evidence.fidelityDay ? " (dia " + evidence.fidelityDay + ")" : "")
      : evidence.latestFidelityStart ? BR_DATE(evidence.latestFidelityStart) + " (mais recente, fora do prazo)" : "";
    const reason = evidence.fidelityReason || evidence.latestFidelityReason || "";
    const window = evidence.windowStart && evidence.windowEnd ? BR_DATE(evidence.windowStart) + " a " + BR_DATE(evidence.windowEnd) : "";
    return [start, reason, String(evidence.contractCode || ""), window];
  }

  // Data e motivo da fidelização do aparelho ou acessório (informação; não decide a venda).
  function deviceFidelityColumns(result, cbcfByGsm) {
    const M = Match(), batch = M.isDeviceLookup(result) ? result.cbcfBatch : cbcfEvidence(result, cbcfByGsm);
    return [M.deviceFidelityText(result, batch), M.deviceFidelity(result, batch)?.reason || ""];
  }

  // ID do pacote de cada linha Thalles vinculada à venda (vários pacotes separados por " | ").
  function packageIdsOf(result) {
    // Só os pacotes que decidem a venda; os substituídos (mais antigos ou não aprovados) saem do ID.
    const all = (result.sourceEvidence || {}).thalles || [];
    const effective = all.filter(item => !item.superseded);
    return join((effective.length ? effective : all).map(item => item.packageId || item.order));
  }

  function saleRow(result, context = {}) {
    const M = Match();
    const E = Engine(), followup = Followup();
    const state = E.resultState(result, context.cbcfByGsm || {});
    const category = state.category;
    const diagnostic = M.describeAuditResult(result);
    const evidence = result.sourceEvidence || {};
    const allEvidence = [...(evidence.datasys || []), ...(evidence.thalles || [])];
    const imeis = join(allEvidence.map(item => item.imei));
    const accessorySerials = join(allEvidence.map(item => item.accessorySerial));
    const iccids = join(allEvidence.map(item => item.iccid));
    const sheets = join(allEvidence.map(item => (item.source || "") + (item.sheet ? ": " + item.sheet : "")));
    const packageIds = packageIdsOf(result);
    const checks = result.fieldChecks || {};
    return [
      result.id || "",
      CATEGORY_LABELS[category],
      state.label,
      diagnostic.reason,
      diagnostic.action,
      result.customer || "",
      result.gsm || "",
      result.cpfCnpj || (result.cpfCnpjAmbiguous ? "Ambíguo" : ""),
      result.contract || (result.contractAmbiguous ? "Ambíguo" : ""),
      result.store || "",
      Engine().sellerLabel(result),
      result.packageCreator ? [result.sellerSuggestion, "matrícula " + result.packageCreator].filter(Boolean).join(" · ") : "",
      Engine().operationLabel(result.operation),
      result.primaryOperation || "",
      result.plan || "",
      (result.products || []).join(" | "),
      result.protocol || result.groupTransaction || "",
      salesOrdersOf(result),
      packageIds,
      result.saleDate || (result.saleDateAmbiguous ? "Ambígua" : ""),
      imeis || (result.serialType === "imei" ? result.imei || "" : ""),
      accessorySerials || (result.serialType === "accessory_serial" ? result.imei || "" : ""),
      iccids,
      Object.entries(result.thallesStatuses || {}).map(([status, count]) => statusLabel(status) + " (" + count + ")").join(" | "),
      (result.thallesGreenCount ?? 0) + "/" + (result.thallesRowCount ?? 0),
      checks.gsmStatus || "sem dados",
      checks.planStatus || "sem dados",
      checks.serialStatus || "sem dados",
      (result.documentationTypes || []).join(", ") || "Não exigida",
      documentationLabel(result),
      result.cbcfRequired ? "Sim" : result.confirmPlan ? "Só para conferir o plano" : "Não",
      [M.linePlanText(result), result.cbcfRequired ? (result.cbcfSaleCheck?.label || "Aguardando consulta CBCF") : ""].filter(Boolean).join(" · ") || "Não aplicável",
      result.cbcfRequired ? cbcfDecisionEvidence(result) : "",
      ...cbcfFidelityColumns(result).toSpliced(2, 0, ...deviceFidelityColumns(result, context.cbcfByGsm)),
      result.cbcfRequired ? cbcfSearchesSummary(cbcfEvidence(result, context.cbcfByGsm)) : "",
      result.source || "",
      matchMethodLabel(result.mergeMethod),
      (result.sourceRows?.datasys || []).join(", ") + ((result.sourceRows?.datasysAssociated || []).length
        ? " (plano associado ao produto: " + result.sourceRows.datasysAssociated.join(", ") + ")" : ""),
      (result.sourceRows?.thalles || []).join(", "),
      sheets,
      followup.CHANGE_LABELS[followup.changeOf(category, context.previousById?.get(String(result.id)), context.previousById?.size > 0)] || "",
      followup.FOLLOWUP_LABELS[followup.followupState(result, category, context.auditCreatedAt)] || "",
      result.followup?.owner || "",
      "Manter",
      result.followup?.note || ""
    ];
  }

  // Reembolso da TIM: colunas e aba só existem quando há tabela da TIM ou planilha de reembolsos. Entram depois do ICCID.
  const reimbursementOf = context => (context.reimbursement?.entries || []).length ? context.reimbursement : null;
  const VALUES_AT = SALE_HEADERS.indexOf("ICCID") + 1;
  const saleHeaders = context => reimbursementOf(context) ? SALE_HEADERS.toSpliced(VALUES_AT, 0, ...Reimbursement().VALUE_HEADERS) : SALE_HEADERS;
  function saleCells(row, context) {
    const cells = saleRow(row, context), reimbursement = reimbursementOf(context);
    if (!reimbursement) return cells;
    const values = Reimbursement().valuesOf(reimbursement.bySale.get(String(row.id)));
    return cells.toSpliced(VALUES_AT, 0, values.type, values.price ?? "", values.priceBack ?? "");
  }
  function reimbursementSheet(results, context) {
    const reimbursement = reimbursementOf(context);
    if (!reimbursement) return null;
    const E = Engine(), sales = new Map((results || []).map(row => [String(row.id), row]));
    return { name: "Reembolsos", headers: Reimbursement().ENTRY_HEADERS, kind: "reimbursement", rows: reimbursement.entries.map(entry => {
      const sale = sales.get(entry.saleId), state = sale && E.resultState(sale, context.cbcfByGsm || {});
      return [entry.serial, entry.product, entry.order, BR_DATE(entry.date), sale ? deviceFidelityColumns(sale, context.cbcfByGsm)[0] : "", entry.store, entry.type, entry.price ?? "", entry.priceBack ?? "", entry.origin,
        state ? CATEGORY_LABELS[state.category] : "Não está na auditoria", state ? state.label : ""];
    }) };
  }

  const DUPLICATE_HEADERS = ["Fonte", "Aba", "Linha", "Chave repetida", "GSM", "Pedido/Protocolo", "Operação",
    "Status original", "Campos divergentes", "Observação", "Ação na planilha", "Observação do usuário"];
  function duplicateRow(item) {
    const row = item.original || item;
    return [
      item.source || "", item.sourceSheet || "", item.sourceRow || "", item.packageKey || "",
      row.gsm || "", row.transactionId || row.saleId || row.protocol || "", Engine().operationLabel(row.operation || row.modality),
      statusLabel(row.status), (item.conflictFields || []).join(", "),
      item.reason || "Chave repetida; conferir sem descartar a linha.", "Manter", ""
    ];
  }

  const IGNORED_LABELS = () => ({ ...Match().SCOPE_REASON_LABELS, loja_nao_identificada: "Loja não identificada (sem nome de loja válido)" });

  // Linhas fora da auditoria (devoluções, trocas de chip, pacotes de outro período...). Sem nome, CPF ou telefone.
  const IGNORED_HEADERS = ["Fonte", "Aba", "Linha", "Pedido", "Protocolo", "ID do pacote", "Data", "Operação", "Produto / plano",
    "Status Thalles", "Motivo", "Descrição do motivo"];
  function ignoredRow(item) {
    return [item.source || "", item.sheet || "", item.row || "", item.order || "", item.protocol || "", item.packageId || "",
      BR_DATE(item.date) || item.date || "", Engine().operationLabel(item.operation), item.product || "", item.status ? statusLabel(item.status) : "",
      item.reason || "", item.reasonLabel || ""];
  }

  // Relatório de conferência completo: Resumo + 7 abas de auditoria + Instruções.
  function buildTwoSourceReport({ results, duplicateRecords = [], ignoredList = [], sourceSummary = {}, cbcfByGsm = {}, generatedAt, previousById, auditCreatedAt, reimbursement }) {
    const E = Engine();
    const rows = Array.isArray(results) ? results : [];
    const summary = E.summarizeResults(rows, cbcfByGsm);
    const category = row => E.categoryOf(row, cbcfByGsm);
    const context = { cbcfByGsm, previousById, auditCreatedAt, reimbursement };
    const headers = saleHeaders(context), values = reimbursementSheet(rows, context);
    const approved = rows.filter(row => category(row) === "released");
    const errors = rows.filter(row => category(row) === "error");
    const pending = rows.filter(row => category(row) === "pending");
    const linked = rows.filter(row => row.transactionMatched === true);
    const exclusiveDatasys = rows.filter(row => (row.sourceRows?.datasys || []).length && !(row.sourceRows?.thalles || []).length);
    const exclusiveThalles = rows.filter(row => !(row.sourceRows?.datasys || []).length && (row.sourceRows?.thalles || []).length);
    const ignoredReasons = sourceSummary.ignoredReasons || {};
    const labels = IGNORED_LABELS();
    const summaryRows = [
      ["Indicador", "Quantidade"],
      ["Data de geração", generatedAt || new Date().toISOString()],
      ["Versão das regras", sourceSummary.rulesVersion || E.RULES_VERSION],
      ["Documentação do Thalles (regra 4)", (sourceSummary.documentationPolicy || E.DEFAULT_DOCUMENTATION_POLICY) === "green_comprova"
        ? "Política alternativa da gerência: pacote green aceito como envio"
        : "Estrita: pacote aprovado + registro de documentação liberada (green sozinho não prova envio)"],
      ["Vendas auditadas (após exclusões)", summary.total],
      ["Aprovadas", summary.released],
      ["Com erro", summary.error],
      ["Pendentes (não é reprovação)", summary.pending],
      ["Vínculos Datasys × Thalles confirmados", linked.length],
      ["Vendas que exigem CBCF", summary.cbcfRequired],
      ["Vendas com fidelização CBCF avaliada (decisão final)", summary.cbcfConfirmed],
      ["Vendas com CBCF ainda pendente", summary.cbcfPending],
      ["Exclusivos Datasys", exclusiveDatasys.length],
      ["Exclusivos Thalles", exclusiveThalles.length],
      ["Linhas repetidas preservadas", duplicateRecords.length],
      ["Vendas só Datasys (Express/Controle Fit, aparelho pré da aba Diversos)", rows.filter(row => row.auditPath === "datasys_only").length],
      ["Possíveis vendas repetidas (pendentes, nada descartado)", rows.filter(row => row.possibleDuplicate).length],
      ["Vendas para CNPJ (pendentes de classificação)", rows.filter(row => row.cnpjSale).length],
      ["Linhas Datasys lidas", sourceSummary.datasysRead ?? sourceSummary.datasys ?? 0],
      ["Linhas Datasys auditáveis", sourceSummary.datasys ?? 0],
      ["Linhas Thalles lidas em todas as abas", sourceSummary.thallesRows ?? 0],
      ["IDs Thalles únicos após deduplicação", sourceSummary.thallesUnique ?? 0],
      ["Linhas fora do escopo (IGNORADO, não entram nos totais)", Object.values(ignoredReasons).reduce((sum, value) => sum + Number(value || 0), 0)],
      ...Object.entries(ignoredReasons).map(([reason, count]) => ["  Ignorado — " + (labels[reason] || reason), count])
    ];
    const sales = list => list.map(row => saleCells(row, context));
    const sheets = [
      { name: "Resumo", rows: summaryRows, kind: "summary" },
      { name: "Vendas conferidas", headers, rows: sales(approved), source: approved, kind: "sales" },
      { name: "Divergências", headers, rows: sales(errors), source: errors, kind: "sales" },
      { name: "Pendências", headers, rows: sales(pending), source: pending, kind: "sales" },
      { name: "Registros exclusivos Datasys", headers, rows: sales(exclusiveDatasys), source: exclusiveDatasys, kind: "sales" },
      { name: "Registros exclusivos Thalles", headers, rows: sales(exclusiveThalles), source: exclusiveThalles, kind: "sales" },
      { name: "Duplicidades", headers: DUPLICATE_HEADERS, rows: duplicateRecords.map(duplicateRow), kind: "duplicates" },
      { name: "Ignorados", headers: IGNORED_HEADERS, rows: (Array.isArray(ignoredList) ? ignoredList : []).map(ignoredRow), kind: "ignored" },
      ...(values ? [values] : [])
    ];
    return { sheets, summary, guide: userGuideRows() };
  }

  // Relatório "Auditoria completa" / "Somente erros" / "Liberadas" (uma aba).
  function buildFullReport({ results, mode = "full", cbcfByGsm = {}, previousById, auditCreatedAt, reimbursement }) {
    const E = Engine();
    const rows = (Array.isArray(results) ? results : []).filter(row => mode === "errors"
      ? E.categoryOf(row, cbcfByGsm) === "error"
      : mode === "released" ? E.categoryOf(row, cbcfByGsm) === "released" : true);
    const context = { cbcfByGsm, previousById, auditCreatedAt, reimbursement };
    const saleColumns = saleHeaders(context);
    const extraHeaders = ["Contratos encontrados no GSM", "Contratos consultados", "Fidelizações lidas", "Falhas de leitura CBCF", "Divergências", "Cruzamento"];
    const headers = saleColumns.slice(0, -2).concat(extraHeaders, saleColumns.slice(-2));
    const data = rows.map(row => {
      const base = saleCells(row, context);
      const batch = cbcfEvidence(row, cbcfByGsm);
      const extra = [
        batch ? Number(batch.contractsAvailable || 0) : 0,
        batch ? Number(batch.contractsRead || 0) : 0,
        batch ? Number(batch.fidelityRows || 0) : 0,
        batch ? Number(batch.readErrors || 0) : 0,
        (row.errors || []).join(" | "),
        row.matchType || ""
      ];
      return base.slice(0, -2).concat(extra, base.slice(-2));
    });
    const sheetName = mode === "errors" ? "Somente erros" : mode === "released" ? "Liberadas" : "Auditoria completa";
    return { sheetName, headers, rows: data, source: rows, reimbursement: mode === "full" ? reimbursementSheet(rows, context) : null, guide: userGuideRows() };
  }

  function userGuideRows() {
    return [
      ["PERSONALIZAÇÃO DO RELATÓRIO"],
      ["Coluna", "Como usar"],
      ["Situação", "Aprovado (verde): venda conferida sem impedimento. Erro (vermelho): divergência comprovada. Pendente (laranja): falta informação ou confirmação; não é reprovação."],
      ["Ignorados", "Linhas fora da auditoria (devolução, troca de chip isolada, pacote de outro período...). Não entram nos totais e aparecem só na aba Ignorados, com o motivo."],
      ["Evidência CBCF", "Contrato associado, janela de 15 dias corridos (dia da venda = dia 1; se o pacote do Thalles é de 1 a 3 dias antes, dia do pacote = dia 1), início e motivo da fidelização usada na decisão e data da consulta."],
      ["Buscas CBCF realizadas", "Contratos listados pelo GSM e buscas por CPF/CNPJ feitas pelo agente local. Sem busca completa por CPF, contrato ausente fica pendente."],
      ["Ação na planilha", "Em cada venda, altere o valor padrão Manter para Ocultar ou Excluir."],
      ["Manter", "Mantém o registro no relatório."],
      ["Ocultar", "Use o filtro da coluna Ação na planilha para desmarcar Ocultar. O registro permanece salvo no arquivo."],
      ["Excluir", "Filtre Excluir, selecione as linhas visíveis e use Excluir Linhas no Excel para remover definitivamente."],
      ["Situação da correção", "O que foi marcado no app: A corrigir, Cobrado ou Corrigido. Resolvida: a auditoria confirmou a correção."],
      ["Comparação com a auditoria anterior", "O que mudou na venda desde a última auditoria em que ela apareceu."],
      ["Observação do usuário", "Traz a observação anotada no app; também pode ser editada aqui."],
      ["Reembolso (ADM/Price), Valor Price e Valor Price Back", "Aparecem quando há tabela de preços da TIM ou planilha de reembolsos. São informativos e não mudam a situação da venda. A aba Reembolsos traz um IMEI por linha e de onde veio o valor."],
      ["Linhas de origem", "As colunas de linhas Datasys/Thalles indicam a linha da planilha original para conferência."],
      ["Importante", "Essas alterações afetam somente a cópia do Excel. Não alteram os arquivos Datasys/Thalles nem o histórico original da auditoria."]
    ];
  }

  return { MATCH_METHOD_LABELS, matchMethodLabel, documentationLabel, SALE_HEADERS, DUPLICATE_HEADERS, IGNORED_HEADERS, ignoredRow, cbcfDecisionEvidence, deviceFidelityColumns, cbcfSearchesSummary, CATEGORY_COLORS, CATEGORY_LABELS, SHEET_ACTIONS, saleRow, packageIdsOf, salesOrdersOf, cbcfFidelityColumns, duplicateRow, buildTwoSourceReport, buildFullReport, userGuideRows };
});
