// ACOMPANHAMENTO DAS VENDAS ENTRE AUDITORIAS (dados puros, sem DOM e sem banco).
// Reconhece a mesma venda em auditorias diferentes e, a partir disso: compara com a auditoria anterior,
// leva a situação da correção adiante, reaproveita aprovações do CBCF e monta a agenda dos 15 dias.
// Nada aqui muda o resultado calculado pelas regras da auditoria.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditFollowup = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const load = (globalName, path) => {
    if (typeof globalThis !== "undefined" && globalThis[globalName]) return globalThis[globalName];
    if (typeof require === "function") return require(path);
    throw new Error("Módulo " + globalName + " não carregado.");
  };
  const Match = () => load("TelecelAuditMatch", "./audit-match.js");
  const Ranking = () => load("TelecelAuditRanking", "./audit-ranking.js");
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const code = value => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const isIso = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  const dayNumber = iso => Date.parse(iso + "T00:00:00Z") / 86400000;
  const addDays = (iso, days) => new Date((dayNumber(iso) + days) * 86400000).toISOString().slice(0, 10);

  // Números que identificam a venda nas fontes: pacote do Thalles (inclusive o substituído), pedido do Datasys e
  // protocolo. Não usa nome, CPF nem telefone. Números curtos não identificam nada e ficam de fora.
  function saleKeys(row) {
    const evidence = row?.sourceEvidence || {}, keys = new Set();
    const add = (type, value) => String(value ?? "").split(/[|,;]/).forEach(part => { if (code(part).length >= 4) keys.add(type + ":" + code(part)); });
    (evidence.thalles || []).forEach(item => add("pacote", item.packageId || item.order));
    (row?.supersededPackages || []).forEach(item => add("pacote", item.packageId));
    (evidence.datasys || []).forEach(item => add("pedido", item.order));
    add("protocolo", row?.protocol || row?.groupTransaction);
    return [...keys];
  }
  // Índice número → venda. Número que aparece em mais de uma venda da mesma auditoria não identifica nenhuma delas.
  function indexByKey(items, keysOf) {
    const index = new Map(), repeated = new Set();
    items.forEach(item => keysOf(item).forEach(key => {
      if (index.has(key) && index.get(key) !== item) repeated.add(key);
      index.set(key, item);
    }));
    repeated.forEach(key => index.delete(key));
    return index;
  }

  // Resumo de uma auditoria salva: só o necessário para comparar, para a agenda e para reaproveitar o CBCF.
  function summarizeAudit(audit, categoryOf) {
    return {
      id: String(audit.id || ""), createdAt: String(audit.createdAt || ""), updatedAt: String(audit.updatedAt || ""), readOnly: audit.rulesOutdated === true,
      sales: (audit.results || []).map(row => ({
        ...Ranking().rankingFields(row, audit.cbcfByGsm || {}), // motivos e responsável, para o ranking do mês
        id: String(row.id), keys: saleKeys(row), category: categoryOf(row, audit.cbcfByGsm || {}), customer: row.customer || "", gsm: digits(row.gsm), cpfCnpj: digits(row.cpfCnpj),
        contract: digits(row.contract), seller: row.seller || "", sellerSuggestion: row.sellerSuggestion || "", packageCreator: row.packageCreator || "",
        saleDate: row.saleDate || "", packageDate: row.packageDate || "", eligibleKind: row.eligibleKind || "", cbcfRequired: row.cbcfRequired === true, planRecent: Match().linePlanCheck(row)?.status === "recent",
        cbcfSaleCheck: row.cbcfSaleCheck, cbcfBatch: Match().isCbcfApprovalStatus(row.cbcfSaleCheck?.status) || Match().isDeviceLookup(row) ? row.cbcfBatch : undefined
      }))
    };
  }

  // Situação anterior de cada venda: a auditoria mais recente, entre as anteriores, que tem a mesma venda.
  // "since" é a data da primeira auditoria da sequência em que a venda já aparecia com erro.
  function previousStates(results, summaries, createdAt) {
    const found = new Map(), chainOpen = new Set();
    const index = indexByKey(results, saleKeys);
    summaries.filter(audit => audit.createdAt && (!createdAt || audit.createdAt < createdAt))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .forEach(audit => {
        const here = new Map(), old = indexByKey(audit.sales, sale => sale.keys);
        old.forEach((sale, key) => {
          const row = index.get(key);
          if (!row) return;
          // Dois registros antigos da mesma venda (ex.: pacote sem baixa e pedido sem pacote): vale o que tinha problema.
          const current = here.get(row);
          if (!current || (current.category === "released" && sale.category !== "released") || (current.category === "pending" && sale.category === "error")) here.set(row, sale);
        });
        here.forEach((sale, row) => {
          const id = String(row.id);
          if (!found.has(id)) {
            found.set(id, { category: sale.category, date: audit.createdAt, since: audit.createdAt, sale });
            if (sale.category === "error") chainOpen.add(id);
          } else if (chainOpen.has(id)) {
            if (sale.category === "error") found.get(id).since = audit.createdAt;
            else chainOpen.delete(id);
          }
        });
      });
    return found;
  }

  const CHANGE_LABELS = {
    corrigida: "Corrigida", melhorou: "Saiu do erro, ainda pendente", concluida: "Estava pendente e foi aprovada", persiste: "Continua com erro",
    voltou: "Estava aprovada e agora tem erro", nova: "Erro novo"
  };
  // O que mudou na venda desde a auditoria anterior. "" = nada a destacar.
  function changeOf(category, previous, hasHistory) {
    if (!previous) return category === "error" && hasHistory ? "nova" : "";
    if (category === "released") return { error: "corrigida", pending: "concluida" }[previous.category] || "";
    if (category === "pending") return previous.category === "error" ? "melhorou" : "";
    return previous.category === "error" ? "persiste" : previous.category === "released" ? "voltou" : "nova";
  }

  // Erros da auditoria anterior que não estão neste relatório, embora a loja e o período sejam os mesmos
  // (ex.: venda cancelada ou tirada do relatório). É só um aviso: não quer dizer que foram corrigidos.
  function missingErrors(results, summaries, createdAt) {
    const index = new Set(results.flatMap(saleKeys)), stores = new Set(results.map(row => row.store));
    const dates = results.map(row => row.saleDate).filter(isIso).sort();
    const audit = summaries.filter(item => item.createdAt && (!createdAt || item.createdAt < createdAt) && item.sales.some(sale => sale.keys.some(key => index.has(key))))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!audit || !dates.length) return 0;
    return audit.sales.filter(sale => sale.category === "error" && stores.has(sale.store) && sale.saleDate >= dates[0] && sale.saleDate <= dates[dates.length - 1] &&
      sale.keys.length && !sale.keys.some(key => index.has(key))).length;
  }

  // Reaproveita a aprovação do CBCF já comprovada numa auditoria anterior, para não consultar de novo. Só vale para a
  // mesma venda, com os mesmos dados usados na consulta, e com a evidência gravada conferida pela tabela de motivos atual.
  // Erro e pendência nunca são reaproveitados: são sempre consultados de novo.
  // O id da venda muda de uma auditoria para outra: o contrato guardado passa a apontar para o id de agora.
  function batchFor(row, sale) {
    const contracts = (sale.cbcfBatch.contracts || []).map(contract => ({ ...contract,
      matchedSaleIds: (contract.matchedSaleIds || []).map(String).includes(sale.id) ? [String(row.id)] : [] }));
    return { ...sale.cbcfBatch, contracts };
  }
  function reuseApprovals(results, previousById) {
    const M = Match();
    let reused = 0;
    M.filterEligibleCbcfSales(results).forEach(row => {
      const previous = previousById.get(String(row.id)), sale = previous?.sale, check = sale?.cbcfSaleCheck, evidence = check?.evidence;
      if (!M.cbcfNeedsQuery(row) || row.cbcfSaleCheck?.status && row.cbcfSaleCheck.status !== "pending") return;
      if (!evidence || !M.isCbcfApprovalStatus(check.status)) return;
      if (["gsm", "cpfCnpj", "contract"].some(key => digits(row[key]) !== sale[key])) return;
      // Fibra: a data do pacote só amplia o começo do prazo; a data da fidelização é conferida logo abaixo.
      if (["saleDate", "packageDate", "eligibleKind"].some(key => !(key === "packageDate" && row.eligibleKind === "fibra") && String(row[key] || "") !== sale[key])) return;
      const start = row.packageDate || row.saleDate;
      if (![start, evidence.fidelityStart].every(isIso) || evidence.fidelityStart < start || evidence.fidelityStart > windowEndOf(row)) return;
      if (M.fidelityReasonCompatible(row.eligibleKind, evidence.fidelityReason, row.fiberLine) !== true) return;
      // Aparelho e acessório: a aprovação só vale com o plano da linha já conferido no CBCF.
      const batch = sale.cbcfBatch && batchFor(row, sale), linePlan = M.linePlanCheck(row, batch);
      if (linePlan && !["confirmed", "changed"].includes(linePlan.status)) return;
      row.cbcfSaleCheck = { ...check, reusedFrom: check.reusedFrom || previous.date };
      if (batch) row.cbcfBatch = batch;
      row.cbcf = "yes";
      row.cbcfSnapshot = { ...(row.cbcfSnapshot || {}), status: "yes", label: check.label, saleCheckStatus: check.status };
      reused += 1;
    });
    // Aparelho da base: a data de fidelização já encontrada também não é procurada de novo.
    results.filter(row => M.isDeviceLookup(row) && !row.cbcfBatch).forEach(row => {
      const sale = previousById.get(String(row.id))?.sale;
      if (!sale?.cbcfBatch || ["gsm", "cpfCnpj", "contract"].some(key => digits(row[key]) !== sale[key]) || String(row.saleDate || "") !== sale.saleDate) return;
      const batch = batchFor(row, sale);
      // Linha lançada como Dependente/Express/Fit: só reaproveita se o CBCF já confirmou o plano.
      if (row.confirmPlan ? M.linePlanCheck(row, batch).status === "confirmed" : M.deviceFidelity(row, batch)?.inWindow) row.cbcfBatch = batch;
    });
    return reused;
  }

  // CONTROLE DE CORREÇÃO --------------------------------------------------------------------------------------------
  const FOLLOWUP_LABELS = { a_corrigir: "A corrigir", cobrado: "Cobrado", corrigido: "Corrigido", nao_confirmado: "Marcado corrigido, mas o erro continua", resolvida: "Resolvida" };
  const FOLLOWUP_CHOICES = ["a_corrigir", "cobrado", "corrigido"];
  // Situação mostrada: junta o que a pessoa marcou com o que a auditoria comprovou.
  function followupState(row, category, auditCreatedAt) {
    const mark = row?.followup;
    if (category === "released") return mark ? "resolvida" : "";
    if (category === "error" && mark?.status === "corrigido" && mark.statusAt && auditCreatedAt && mark.statusAt < auditCreatedAt) return "nao_confirmado";
    if (mark) return FOLLOWUP_CHOICES.includes(mark.status) ? mark.status : "a_corrigir";
    return category === "error" ? "a_corrigir" : "";
  }
  // Aplica uma alteração (situação, responsável, observação) e devolve o registro a gravar.
  function updateFollowup(row, changes, now) {
    const before = row.followup || { status: "a_corrigir", owner: "", note: "", statusAt: now };
    const mark = { ...before, updatedAt: now };
    if (FOLLOWUP_CHOICES.includes(changes.status) && (changes.status !== before.status || changes.confirm)) { mark.status = changes.status; mark.statusAt = now; }
    if (changes.owner !== undefined) mark.owner = String(changes.owner).slice(0, 80);
    if (changes.note !== undefined) mark.note = String(changes.note).slice(0, 600);
    row.followup = mark;
    const keys = saleKeys(row);
    return keys.length ? { id: keys[0], keys, ...mark } : null;
  }
  // Leva para as vendas da tela as marcações guardadas (deste computador ou vindas com a auditoria): vale a mais recente.
  function attachFollowups(results, records) {
    const byKey = new Map();
    (records || []).forEach(record => (record.keys || []).forEach(key => {
      if (!byKey.has(key) || String(byKey.get(key).updatedAt) < String(record.updatedAt)) byKey.set(key, record);
    }));
    const shared = new Set(), seen = new Set();
    results.forEach(row => saleKeys(row).forEach(key => (seen.has(key) ? shared : seen).add(key)));
    results.forEach(row => saleKeys(row).filter(key => !shared.has(key)).forEach(key => {
      const record = byKey.get(key);
      if (!record || (row.followup && String(row.followup.updatedAt) >= String(record.updatedAt))) return;
      row.followup = { status: record.status, owner: record.owner || "", note: record.note || "", statusAt: record.statusAt, updatedAt: record.updatedAt };
    }));
    return results;
  }

  // AGENDA DOS 15 DIAS ----------------------------------------------------------------------------------------------
  const WINDOW_DAYS = 15, SOON_DAYS = 3;
  // Último dia aceito para o início da fidelização (o dia da venda, ou o do pacote de até 3 dias antes, é o dia 1).
  function windowEndOf(row) {
    const saved = row.cbcfSaleCheck?.evidence?.windowEnd;
    if (isIso(saved)) return saved;
    const start = row.eligibleKind === "fibra" ? row.saleDate : row.packageDate || row.saleDate;
    return isIso(start) ? addDays(start, WINDOW_DAYS - 1) : "";
  }
  // Vendas já consultadas que ainda esperam a fidelização certa aparecer no CBCF.
  function waitsFidelity(row) {
    const status = row.cbcfSaleCheck?.status;
    return row.cbcfRequired === true && (["fidelity_window_open", "fiber_document_not_found"].includes(status) || row.planRecent === true || Match().linePlanCheck(row)?.status === "recent" ||
      (status === "fidelity_reason_incompatible" && Match().cbcfNeedsQuery(row)));
  }
  // audits: da mais nova para a mais antiga. A mesma venda em várias auditorias conta uma vez, pela mais nova.
  function buildAgenda(audits, today) {
    const seen = new Set(), items = [];
    audits.forEach(audit => {
      const keysHere = [];
      audit.sales.forEach(sale => {
        const keys = sale.keys || saleKeys(sale);
        const known = keys.some(key => seen.has(key));
        keysHere.push(...keys);
        if (known || !waitsFidelity(sale) || (sale.category === "error" && sale.cbcfSaleCheck.status !== "fidelity_reason_incompatible")) return;
        const deadline = windowEndOf(sale);
        if (!deadline) return;
        const daysLeft = dayNumber(deadline) - dayNumber(today);
        items.push({ auditId: audit.id, auditDate: audit.createdAt, readOnly: audit.readOnly === true, sale, deadline, daysLeft, group: daysLeft < 0 ? "vencida" : daysLeft <= SOON_DAYS ? "perto" : "prazo" });
      });
      keysHere.forEach(key => seen.add(key));
    });
    return items.sort((a, b) => a.daysLeft - b.daysLeft);
  }

  return { saleKeys, summarizeAudit, previousStates, changeOf, missingErrors, CHANGE_LABELS, reuseApprovals, FOLLOWUP_LABELS, FOLLOWUP_CHOICES,
    followupState, updateFollowup, attachFollowups, windowEndOf, buildAgenda };
});
