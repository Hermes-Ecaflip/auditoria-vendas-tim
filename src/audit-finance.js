// DOCUMENTO DO FINANCEIRO (Excel): mesmo desenho do documento que a auditoria manual enviava todo mês.
// Um resumo por regional (documentação, reembolso das pendentes e perda por erro operacional), o percentual
// pendente por loja e consultor e a base de vendas. Os totais são fórmulas ligadas à base: mudou a base, muda o resumo.
// Dados puros, sem DOM: a tela só grava o arquivo e os testes em Node usam as mesmas funções.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditFinance = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const load = (globalName, path) => {
    if (typeof globalThis !== "undefined" && globalThis[globalName]) return globalThis[globalName];
    if (typeof require === "function") return require(path);
    throw new Error("Módulo " + globalName + " não carregado.");
  };
  const Match = () => load("TelecelAuditMatch", "./audit-match.js");
  const Engine = () => load("TelecelAuditEngine", "./audit-engine.js");
  const Report = () => load("TelecelAuditReport", "./audit-report.js");
  const Reimbursement = () => load("TelecelAuditReimbursement", "./audit-reimbursement.js");
  const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const keyOf = value => clean(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  const isoOf = value => {
    const text = clean(value), br = text.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    return br ? br[3] + "-" + br[2] + "-" + br[1] : (text.match(/^\d{4}-\d{2}-\d{2}/) || [""])[0];
  };
  const byName = (a, b) => a.localeCompare(b, "pt-BR");

  // ------------------------------------------------------------ 1. Situação de cada venda
  // Status da documentação, na ordem das colunas do resumo. Conferido com os pacotes do documento de novembro:
  // green = LIBERADO, red = ANOMALIA DEFINITIVA, DISABLED = PACOTE INATIVADO.
  const DOC = { released: "LIBERADO", express: "EXPRESS", anomaly: "ANOMALIA DEFINITIVA", fraud: "FRAUDE", notSent: "DOC. NÃO ENVIADA", fit: "FIT", disabled: "PACOTE INATIVADO",
    noContract: "CONTRATO NÃO GERADO", duplicate: "VENDA DUPLICADA", exempt: "NÃO EXIGE", check: "A CONFERIR" };
  const DOC_ORDER = Object.values(DOC);
  // Conta como OK no percentual. FIT conta como pendente, como no documento original.
  const DOC_OK = [DOC.released, DOC.express, DOC.exempt];
  const DOC_LOSS = [DOC.anomaly, DOC.fraud, DOC.notSent, DOC.disabled, DOC.noContract];
  const WAITING = "AGUARDANDO CBCF", NO_LOSS = ["-", "OK", WAITING, DOC.check, "PLANO NÃO FIDELIZADO", "FIBRA NÃO FIDELIZADA"];

  function documentationStatus(row, label) {
    if (row.duplicateOccurrence === true) return DOC.duplicate;
    if (row.auditPath === "datasys_only") {
      if (row.datasysOnlyReason !== "plano_express_fit") return DOC.exempt;
      return /(^|[^a-z])fit([^a-z]|$)/i.test([row.plan, row.operation].join(" ")) ? DOC.fit : DOC.express;
    }
    if (row.unmatchedConclusion === "dependente_no_titular") return DOC.released;
    if (row.thallesWaived) return DOC.exempt;
    const packages = ((row.sourceEvidence || {}).thalles || []).filter(item => !item.superseded).map(item => keyOf(item.status).replace(/[^A-Z]/g, ""));
    // Black é fraude (responsável, 24/12/2026).
    if (packages.includes("BLACK")) return DOC.fraud;
    // Red é anomalia definitiva mesmo com registro de documentação não enviada (decisão do responsável, 24/12/2026).
    if (packages.includes("RED") || label === "Pacote reprovado no Thalles") return DOC.anomaly;
    if (row.unmatchedConclusion === "sem_pacote_thalles" || label === "Documentação não enviada") return DOC.notSent;
    if (packages.includes("DISABLED")) return DOC.disabled;
    if (label === "Contrato não gerado no Thalles") return DOC.noContract;
    // Dados divergentes (ex.: número da linha) e pacotes que o app não conseguiu decidir pedem conferência.
    if (row.transactionMatched !== true || (row.errors || []).length || row.duplicateConflict || row.cnpjSale || row.thallesTruncated || row.packageOrderUndetermined) return DOC.check;
    return packages.length && packages.every(status => status === "GREEN") ? DOC.released : DOC.check;
  }

  // OBS2: o que gera perda no aparelho ou acessório (documentação + fidelização). "-" = venda sem produto.
  function lossNote(row, doc) {
    const M = Match(), check = row.cbcfSaleCheck?.status, product = ["aparelho", "acessorio_tim"].includes(row.eligibleKind);
    if (doc === DOC.duplicate) return "-";
    const missing = row.cbcfRequired === true && M.isFidelityNotCreatedStatus(check);
    if (!product) return !missing ? "-" : row.eligibleKind === "fibra" || row.fiberLine === true ? "FIBRA NÃO FIDELIZADA" : "PLANO NÃO FIDELIZADO";
    const parts = DOC_LOSS.includes(doc) ? [doc] : [];
    if (check === "contract_cancelled") parts.push("LINHA DESATIVADA");
    else if (M.linePlanCheck(row)?.status === "different") parts.push("PLANO LANÇADO ERRADO");
    if (missing && !row.productBundle) parts.push(["no_contract_found", "line_not_found"].includes(check) ? "LINHA NÃO LOCALIZADA"
      : row.eligibleKind === "aparelho" ? "APARELHO NÃO FIDELIZADO" : "ACESSÓRIO NÃO FIDELIZADO");
    if (parts.length) return parts.join(" E ");
    if (row.cbcfRequired === true && !M.isCbcfApprovalStatus(check)) return WAITING;
    return doc === DOC.check ? DOC.check : "OK";
  }
  function lineStatus(row) {
    const check = row.cbcfSaleCheck?.status;
    if (row.cbcfRequired !== true || !check) return "";
    if (check === "contract_cancelled") return "DESATIVADO";
    if (["no_contract_found", "line_not_found"].includes(check)) return "NÃO LOCALIZADO";
    return Match().isCbcfFinalStatus(check) ? "ATIVO" : "";
  }

  function saleEntry(row, { cbcfByGsm = {}, reimbursement, groups = {} }) {
    const state = Engine().resultState(row, cbcfByGsm), doc = documentationStatus(row, state.label), note = lossNote(row, doc);
    const evidence = row.sourceEvidence || {}, thalles = (evidence.thalles || []).filter(item => !item.superseded), all = [...(evidence.datasys || []), ...thalles];
    const values = Reimbursement().valuesOf(reimbursement?.bySale.get(String(row.id)));
    const one = list => [...new Set(list.map(clean).filter(Boolean))].join(" | ");
    const store = clean(row.store) || "LOJA NÃO IDENTIFICADA";
    const waiting = state.category === "pending" && row.cbcfRequired === true && doc === DOC.released;
    return { date: isoOf(row.saleDate), order: Report().salesOrdersOf(row), store, customer: clean(row.customer), gsm: clean(row.gsm), ported: row.portability ? clean(row.portedGsm) : "",
      contract: clean(row.contract), operation: one((evidence.datasys || []).map(item => item.operation)) || clean(row.operation), plan: one((evidence.datasys || []).map(item => item.plan)) || clean(row.plan),
      serial: one(all.flatMap(item => [item.imei, item.accessorySerial])), product: (row.products || []).map(item => clean(item).replace(/^[a-z_]+:\s*/, "")).join(" | "),
      seller: clean(Engine().sellerLabel(row)), price: values.price, doc, remark: state.category === "released" || waiting ? "-" : state.label,
      planFidelity: Match().planFidelityDate(row, row.cbcfBatch || cbcfByGsm[clean(row.gsm).replace(/\D/g, "")]), deviceFidelity: isoOf(Report().deviceFidelityColumns(row, cbcfByGsm)[0]),
      line: lineStatus(row), note, priceBack: values.priceBack, packageId: Report().packageIdsOf(row), movedAt: one(thalles.map(item => item.movedAt)), reason: one(thalles.map(item => item.operation)),
      group: groupOf(groups, store), status: one(thalles.map(item => ({ GREEN: DOC.released, RED: DOC.anomaly, BLACK: DOC.fraud, DISABLED: DOC.disabled })[keyOf(item.status)] || item.status)), launched: (evidence.datasys || []).length > 0,
      pending: DOC_OK.includes(doc) ? 0 : 1, loss: NO_LOSS.includes(note) ? 0 : 1 };
  }

  // ------------------------------------------------------------ 2. Regional das lojas
  const NO_GROUP = "SEM REGIONAL";
  // Regional de fábrica: já vem pronta em todos os computadores (pedido do responsável, 25/12/2026).
  const DEFAULT_GROUPS = Object.fromEntries(Object.entries({
    NORTE: ["BOULEVARD SHOPPING", "CASTANHEIRA SHOPPING", "IT CENTER", "METROPOLE", "PARQUE BELEM", "PATIO BELEM", "PATIO BELEM SUBSOLO"],
    VALOR: ["AGUAS CLARAS", "BRASILIA SHOPPING", "CONJUNTO NACIONAL 2", "CONJUNTO NACIONAL 3", "CONJUNTO NACIONAL SHOPPING", "MANHATTAN", "TERRACO SHOPPING"],
    VOLUME: ["AGUAS LINDAS", "ALAMEDA", "GAMA SHOPPING", "JK SHOPPING", "JK SHOPPING 2", "PLANALTINA", "TAGUATINGA SHOPPING"]
  }).flatMap(([group, stores]) => stores.map(store => [store, group])));
  // groups: só o que foi mudado neste computador; "" tira a loja da regional de fábrica.
  const groupOf = (groups, store) => { const key = keyOf(store); return keyOf((groups || {})[key] ?? DEFAULT_GROUPS[key]) || NO_GROUP; };
  const changedGroups = groups => Object.fromEntries(Object.entries(groups || {}).filter(([store, group]) => keyOf(group) !== (DEFAULT_GROUPS[store] || "")));
  // Lê a regional de cada loja de um documento pronto (abas com as colunas Filial/Loja e Grupo).
  function readGroups(XLSX, bytes) {
    const names = XLSX.read(bytes, { type: "array", bookSheets: true }).SheetNames || [], base = names.filter(name => keyOf(name) === "BASE DE VENDAS");
    const workbook = XLSX.read(bytes, { type: "array", cellFormula: false, cellHTML: false, ...(base.length ? { sheets: base } : {}) }), groups = {};
    (base.length ? base : names).forEach(name => {
      const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: true });
      const top = matrix.slice(0, 10).findIndex(line => line.some(cell => ["GRUPO", "REGIONAL"].includes(keyOf(cell))) && line.some(cell => ["FILIAL", "LOJA"].includes(keyOf(cell))));
      if (top < 0) return;
      const find = titles => matrix[top].findIndex(cell => titles.includes(keyOf(cell))), store = find(["FILIAL", "LOJA"]), group = find(["GRUPO", "REGIONAL"]);
      matrix.slice(top + 1).forEach(line => {
        const loja = keyOf(line[store]), regional = keyOf(line[group]);
        if (loja && regional && regional !== NO_GROUP && !regional.startsWith("#")) groups[loja] = regional;
      });
    });
    return groups;
  }

  // ------------------------------------------------------------ 3. Planilhas
  const BLUE = "2F5597", LIGHT = "8FAADC", INK = "003366", MONEY = '_-"R$" * #,##0.00_-;-"R$" * #,##0.00_-;_-"R$" * "-"??_-;_-@_-', COUNT = "0;-0;;@";
  const font = extra => ({ name: "Calibri", sz: 10, color: { rgb: INK }, ...extra }), fill = rgb => ({ patternType: "solid", fgColor: { rgb } });
  const thin = { style: "thin", color: { rgb: "BFC9DA" } }, line = { style: "medium", color: { rgb: BLUE } };
  const STYLE = {
    title: { font: font({ sz: 14, bold: true, color: { rgb: "FFFFFF" } }), fill: fill(BLUE), alignment: { horizontal: "center", vertical: "center" } },
    head: { font: font({ bold: true, color: { rgb: "FFFFFF" } }), fill: fill(BLUE), alignment: { horizontal: "center", vertical: "center", wrapText: true } },
    text: { font: font(), border: { bottom: thin } }, cell: { font: font(), alignment: { horizontal: "center" }, border: { bottom: thin } },
    total: { font: font({ bold: true }), alignment: { horizontal: "center" }, border: { top: line } }, totalText: { font: font({ bold: true }), border: { top: line } },
    store: { font: font({ bold: true }), fill: fill(LIGHT), alignment: { horizontal: "center" } }, storeText: { font: font({ bold: true }), fill: fill(LIGHT) },
    note: { font: font({ italic: true, color: { rgb: "7F7F7F" } }) }, base: { font: font() }
  };
  const RED = { rgb: "C00000" };
  const letter = index => { let text = ""; for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + (n - 1) % 26) + text; return text; };
  function sheetOf(widths) {
    const cells = {}, sheet = { "!cols": widths.map(wch => wch ? { wch } : { hidden: true, wch: 9 }), "!merges": [], "!rows": [] };
    let last = 0, right = 0;
    const put = (r, c, value, style, format, formula) => {
      const number = typeof value === "number";
      const cell = { t: number ? "n" : "s", v: value ?? "", s: { ...style, ...(format ? { numFmt: format } : {}) } };
      if (format) cell.z = format;
      if (formula) cell.f = formula;
      cells[letter(c) + (r + 1)] = cell;
      last = Math.max(last, r); right = Math.max(right, c);
    };
    const title = (r, from, to, text) => {
      for (let c = from; c <= to; c += 1) put(r, c, c === from ? text : "", STYLE.title);
      sheet["!merges"].push({ s: { r, c: from }, e: { r, c: to } }); sheet["!rows"][r] = { hpt: 24 };
    };
    return { put, title, done: () => Object.assign(sheet, cells, { "!ref": "A1:" + letter(right) + (last + 1) }) };
  }

  const NAME = "BASE DE VENDAS";
  const BASE = [
    ["Data Venda", "date", 12], ["Pedido", "order", 17], ["Filial", "store", 28], ["Cliente", "customer", 40], ["GSM", "gsm", 14], ["Portado", "ported", 14], ["Contrato", "contract", 14],
    ["Modalidade", "operation", 34], ["Plano Operadora", "plan", 32], ["IMEI", "serial", 19], ["Aparelho", "product", 40], ["Vendedor", "seller", 34], ["ADM/ PRICE", "price", 14],
    ["STATUS DA DOCUMENTAÇÃO", "doc", 27], ["OBSERVAÇÃO", "remark", 40], ["OK", "ok", 6], ["PENDENTE", "pending", 11], ["DT. FIDEL. PLANO", "planFidelity", 17], ["DT. FIDEL. APARELHO", "deviceFidelity", 20],
    ["STATUS DA LINHA", "line", 18], ["OBS2", "note", 44], ["PRICE BACK", "priceBack", 14], ["ID DO PACOTE", "packageId", 15], ["DATA MOVIMENTAÇÃO", "movedAt", 21], ["MOTIVO DE ENVIO", "reason", 30], ["GRUPO", "group", 14], ["PERDA", "loss", 9]
  ];
  const column = field => letter(BASE.findIndex(item => item[1] === field));
  const range = field => "'" + NAME + "'!$" + column(field) + ":$" + column(field);
  const serialDay = iso => Math.round((Date.parse(iso + "T00:00:00Z") - Date.UTC(1899, 11, 30)) / 86400000);
  const anyOf = (ref, list) => "OR(" + list.map(value => ref + '="' + value + '"').join(",") + ")";

  function baseSheet(rows) {
    const page = sheetOf(BASE.map(item => item[2]));
    BASE.forEach(([title], c) => page.put(0, c, title, STYLE.head));
    rows.forEach((row, index) => BASE.forEach(([, field], c) => {
      const n = index + 2, value = field === "ok" ? 1 - row.pending : row[field];
      if (["date", "planFidelity", "deviceFidelity"].includes(field)) page.put(index + 1, c, value ? serialDay(value) : "", STYLE.base, value ? "dd/mm/yyyy" : "");
      else if (["price", "priceBack"].includes(field)) page.put(index + 1, c, value ?? "", STYLE.base, MONEY);
      else if (field === "ok") page.put(index + 1, c, value, STYLE.base, "", "IF(" + anyOf(column("doc") + n, DOC_OK) + ",1,0)");
      else if (field === "pending") page.put(index + 1, c, value, STYLE.base, "", "IF(" + column("ok") + n + "=1,0,1)");
      else if (field === "loss") page.put(index + 1, c, value, STYLE.base, "", "IF(" + anyOf(column("note") + n, NO_LOSS) + ",0,1)");
      else page.put(index + 1, c, value, STYLE.base);
    }));
    const sheet = page.done();
    sheet["!autofilter"] = { ref: "A1:" + letter(BASE.length - 1) + (rows.length + 1) };
    return sheet;
  }

  const sum = (rows, field) => Math.round(rows.reduce((total, row) => total + (Number(row[field]) || 0), 0) * 100) / 100;
  // Quadro com lojas nas linhas. columns: [título, formato, linhas da célula → valor, fórmula(loja, título)].
  function block(page, top, title, stores, columns, rowsOf) {
    page.title(top, 1, columns.length + 1, title);
    const head = top + 2, first = head + 1, total = first + stores.length;
    page.put(head, 1, "LOJA", STYLE.head);
    columns.forEach((item, i) => page.put(head, i + 2, item.title, STYLE.head));
    stores.forEach((store, r) => {
      page.put(first + r, 1, store, STYLE.text);
      columns.forEach((item, i) => page.put(first + r, i + 2, item.value(rowsOf(store)), STYLE.cell, item.format, item.formula("$B" + (first + r + 1), letter(i + 2) + "$" + (head + 1), first + r + 1, i)));
    });
    page.put(total, 1, "TOTAL", STYLE.totalText);
    const every = stores.flatMap(rowsOf);
    columns.forEach((item, i) => page.put(total, i + 2, item.value(every), STYLE.total, item.format, stores.length ? "SUM(" + letter(i + 2) + (first + 1) + ":" + letter(i + 2) + total + ")" : ""));
    return total + 3;
  }
  const across = (r, from, count) => "SUM(" + letter(from) + r + ":" + letter(from + count - 1) + r + ")";

  function regionalSheet(rows, period, hasValues) {
    const page = sheetOf([3, 30, ...Array(13).fill(18)]);
    const storesOf = list => [...new Set(list.map(row => row.store))].sort(byName), rowsOf = list => store => list.filter(row => row.store === store);
    const statuses = DOC_ORDER.filter(doc => doc === DOC.released || rows.some(row => row.doc === doc));
    let top = block(page, 1, "STATUS DOCUMENTAÇÃO - " + period, storesOf(rows), [
      ...statuses.map(doc => ({ title: doc, format: COUNT, value: list => list.filter(row => row.doc === doc).length, formula: (store, head) => "COUNTIFS(" + range("store") + "," + store + "," + range("doc") + "," + head + ")" })),
      { title: "TOTAL", format: "0", value: list => list.length, formula: (store, head, r) => across(r, 2, statuses.length) }], rowsOf(rows));
    const pendingRows = rows.filter(row => DOC_LOSS.includes(row.doc)), pendingStatuses = DOC_LOSS.filter(doc => pendingRows.some(row => row.doc === doc));
    if (pendingRows.length) top = block(page, top, "STATUS DOCUMENTAÇÃO COM REEMBOLSO - " + period, storesOf(pendingRows), [
      ...pendingStatuses.map(doc => ({ title: doc, format: MONEY, value: list => sum(list.filter(row => row.doc === doc), "price"), formula: (store, head) => "SUMIFS(" + range("price") + "," + range("store") + "," + store + "," + range("doc") + "," + head + ")" })),
      { title: "TOTAL", format: MONEY, value: list => sum(list, "price"), formula: (store, head, r) => across(r, 2, pendingStatuses.length) }], rowsOf(pendingRows));
    const lossRows = rows.filter(row => row.loss), lossOf = field => store => "SUMIFS(" + range(field) + "," + range("store") + "," + store + "," + range("loss") + ",1)";
    if (lossRows.length) top = block(page, top, "PERDA ERRO OPERACIONAL - " + period, storesOf(lossRows), [
      { title: "QTD", format: "0", value: list => list.length, formula: store => "COUNTIFS(" + range("store") + "," + store + "," + range("loss") + ",1)" },
      { title: "ADM/ PRICE", format: MONEY, value: list => sum(list, "price"), formula: lossOf("price") },
      { title: "PRICE BACK", format: MONEY, value: list => sum(list, "priceBack"), formula: lossOf("priceBack") }], rowsOf(lossRows));
    if (!hasValues) page.put(top, 1, "Sem valores de ADM/Price e Price Back: importe a tabela da TIM ou a planilha de reembolsos e gere de novo.", STYLE.note);
    return page.done();
  }

  // Percentual pendente por loja e, ao lado, por consultor dentro da loja. Vermelho a partir de 2%, como no original.
  function consultantSheet(rows, period) {
    const page = sheetOf([3, 30, 0, 0, 12, 12, 4, 42, 0, 0, 12, 12]);
    page.title(1, 1, 11, "ENVIO DOCUMENTAÇÃO - " + period);
    [1, 7].forEach(c => ["LOJA", " PENDENTE", " OK", "PENDENTE", "OK"].forEach((title, i) => page.put(4, c + i, c === 7 && !i ? "LOJA / CONSULTOR" : title, STYLE.head)));
    const write = (r, c, name, list, styles, criteria) => {
      const pending = sum(list, "pending"), ok = list.length - pending, n = r + 1, rate = list.length ? pending / list.length : 0, p = letter(c + 1) + n, o = letter(c + 2) + n;
      page.put(r, c, name, styles[0]);
      page.put(r, c + 1, pending, styles[1], "0", criteria("pending"));
      page.put(r, c + 2, ok, styles[1], "0", criteria("ok"));
      page.put(r, c + 3, rate, rate >= 0.02 ? { ...styles[1], font: { ...styles[1].font, color: RED, bold: true } } : styles[1], "0%", "IF(" + p + "+" + o + "=0,0," + p + "/(" + p + "+" + o + "))");
      page.put(r, c + 4, 1 - rate, styles[1], "0%", "IF(" + p + "+" + o + "=0,0," + o + "/(" + p + "+" + o + "))");
    };
    const stores = [...new Set(rows.map(row => row.store))].sort(byName);
    let right = 5;
    stores.forEach((store, index) => {
      const list = rows.filter(row => row.store === store), byStore = ref => field => "SUMIFS(" + range(field) + "," + range("store") + "," + ref + ")";
      write(5 + index, 1, store, list, [STYLE.text, STYLE.cell], byStore("$B" + (6 + index)));
      const ref = "$H$" + (right + 1);
      write(right++, 7, store, list, [STYLE.storeText, STYLE.store], byStore(ref));
      [...new Set(list.map(row => row.seller))].sort(byName).forEach(seller => {
        const cell = "$H" + (right + 1);
        write(right++, 7, seller, list.filter(row => row.seller === seller), [STYLE.text, STYLE.cell], field => "SUMIFS(" + range(field) + "," + range("store") + "," + ref + "," + range("seller") + "," + cell + ")");
      });
    });
    const end = 5 + stores.length;
    write(end, 1, "TOTAL", rows, [STYLE.totalText, STYLE.total], field => "SUM(" + (field === "pending" ? "C6:C" : "D6:D") + end + ")");
    return page.done();
  }

  // Pacotes do Thalles sem a venda lançada no Datasys: não estão na base (que é do Datasys), mas são erro da loja.
  const MISSING = [["Data", "date", 12], ["Loja", "store", 28], ["Vendedor", "seller", 36], ["Cliente", "customer", 40], ["GSM", "gsm", 14], ["Motivo de envio", "reason", 24], ["Plano", "plan", 32], ["IMEI", "serial", 19],
    ["ID do pacote", "packageId", 15], ["Status no Thalles", "status", 18], ["Grupo", "group", 14]];
  function missingSheet(rows) {
    const page = sheetOf(MISSING.map(item => item[2]));
    MISSING.forEach(([title], c) => page.put(0, c, title, STYLE.head));
    rows.forEach((row, r) => MISSING.forEach(([, field], c) => field === "date" && row.date ? page.put(r + 1, c, serialDay(row.date), STYLE.base, "dd/mm/yyyy") : page.put(r + 1, c, row[field], STYLE.base)));
    const sheet = page.done();
    sheet["!autofilter"] = { ref: "A1:" + letter(MISSING.length - 1) + (rows.length + 1) };
    return sheet;
  }

  function periodOf(rows) {
    const dates = rows.map(row => row.date).filter(Boolean).sort();
    if (!dates.length) return "PERÍODO NÃO INFORMADO";
    const [first, last] = [dates[0], dates[dates.length - 1]], end = last.slice(8) + "/" + last.slice(5, 7) + "/" + last.slice(2, 4);
    return first === last ? end : first.slice(8) + (first.slice(0, 7) === last.slice(0, 7) ? "" : "/" + first.slice(5, 7) + (first.slice(0, 4) === last.slice(0, 4) ? "" : "/" + first.slice(2, 4))) + " A " + end;
  }
  const tabName = group => ("RESUMO " + group).replace(/[\[\]:*?/\\]/g, " ").slice(0, 31);

  function build({ results = [], cbcfByGsm = {}, reimbursement, groups = {} }) {
    const entries = results.map(row => saleEntry(row, { cbcfByGsm, reimbursement, groups })), order = (a, b) => byName(a.store, b.store) || a.date.localeCompare(b.date);
    const rows = entries.filter(row => row.launched).sort(order), missing = entries.filter(row => !row.launched).sort(order), period = periodOf(rows), used = new Set();
    // Sem nenhuma regional informada, um resumo só, com todas as lojas.
    const named = rows.some(row => row.group !== NO_GROUP), list = named ? [...new Set(rows.map(row => row.group))].sort((a, b) => (a === NO_GROUP) - (b === NO_GROUP) || byName(a, b)) : [""];
    const sheets = !rows.length ? [] : [
      ...list.map(group => {
        let name = tabName(group || "GERAL");
        for (let n = 2; used.has(name); n += 1) name = tabName(group).slice(0, 28) + " " + n;
        used.add(name);
        return { name, sheet: regionalSheet(group ? rows.filter(row => row.group === group) : rows, period, Boolean((reimbursement?.entries || []).length)) };
      }),
      { name: "RESUMO POR LOJA E CONSULTOR", sheet: consultantSheet(rows, period) },
      { name: NAME, sheet: baseSheet(rows) },
      ...(missing.length ? [{ name: "SEM BAIXA NO DATASYS", sheet: missingSheet(missing) }] : [])];
    return { sheets, rows, missing, period, withoutGroup: [...new Set(rows.filter(row => row.group === NO_GROUP).map(row => row.store))].sort(byName), waiting: rows.filter(row => row.note === WAITING).length };
  }

  return { build, readGroups, groupOf, changedGroups, DEFAULT_GROUPS, sheetOf, STYLE, keyOf, documentationStatus, lossNote, DOC, NO_GROUP };
});
