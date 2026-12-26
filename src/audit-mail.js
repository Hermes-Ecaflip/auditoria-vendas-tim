// E-MAIL DAS LOJAS: um Excel por loja só com as vendas com erro, o motivo e o que fazer.
// Dados puros, sem DOM. Os endereços não ficam no código (repositório público): são lidos de uma lista e guardados no computador.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditMail = api;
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
  const Followup = () => load("TelecelAuditFollowup", "./audit-followup.js");
  const Finance = () => load("TelecelAuditFinance", "./audit-finance.js");
  const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const keyOf = value => Finance().keyOf(value);
  const digits = value => String(value ?? "").replace(/\D/g, "");

  // ------------------------------------------------------------ 1. Endereços
  const EMAIL = /^[A-Z0-9._%+-]{1,64}@[A-Z0-9-]+(\.[A-Z0-9-]+)+$/i;
  const validEmail = value => EMAIL.test(clean(value));
  // Lista em Excel ou CSV com as colunas Loja (ou Filial) e E-mail. Linha sem e-mail válido é devolvida em "skipped".
  function readList(XLSX, bytes) {
    const workbook = XLSX.read(bytes, { type: "array", cellHTML: false }), emails = {}, skipped = [];
    workbook.SheetNames.forEach(name => {
      const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: false });
      const isMail = cell => /^E-?MAILS?$/.test(keyOf(cell)), isStore = cell => ["LOJA", "FILIAL"].includes(keyOf(cell));
      const top = matrix.slice(0, 10).findIndex(line => line.some(isMail) && line.some(isStore));
      if (top < 0) return;
      const store = matrix[top].findIndex(isStore), mail = matrix[top].findIndex(isMail);
      matrix.slice(top + 1).forEach(line => {
        const key = keyOf(line[store]);
        if (!key) return;
        if (validEmail(line[mail])) emails[key] = clean(line[mail]).toLowerCase(); else skipped.push(key);
      });
    });
    return { emails, skipped };
  }

  // ------------------------------------------------------------ 2. Motivo e orientação, escritos para a loja
  const TEXT = {
    "Não lançada no Datasys": ["O pacote está no Thalles, mas a venda não tem baixa no Datasys", "Dar baixa da venda no Datasys."],
    "Contrato não gerado no Thalles": ["O pacote está liberado no Thalles, mas não gerou o contrato da venda", "Conferir a venda no Thalles e regularizar o contrato."],
    "Anomalia definitiva no Thalles": ["Anomalia definitiva: pacote reprovado (red) no Thalles", "Ver no Thalles o motivo da reprovação e regularizar a venda."],
    // Vai para a loja também: quem recebe o e-mail é o gerente (decisão do responsável, 26/12/2026).
    "Fraude no Thalles": ["Fraude: pacote marcado como black no Thalles", "Conferir a venda com a gestão antes de qualquer reenvio."],
    "Pacote reprovado no Thalles": ["Pacote reprovado no Thalles", "Ver no Thalles o motivo da reprovação e regularizar a venda."],
    "Documentação não enviada": ["Documentação não enviada no Thalles", "Enviar a documentação da venda no Thalles."],
    "Venda duplicada": ["Venda lançada mais de uma vez no Datasys", "Cancelar o lançamento repetido. Se forem duas vendas de verdade, corrigir os dados do lançamento."],
    "Produto sem fidelidade": ["Aparelho ou acessório sem a fidelização no CBCF", "Criar a fidelização do produto no CBCF."],
    "Fibra não localizada no CBCF": ["Fibra não encontrada no CBCF pelo CPF do cliente", "Conferir se a Fibra foi efetivada na TIM e se o CPF da venda está certo."],
    "Plano lançado errado": ["Plano lançado diferente do plano da linha no CBCF", "Corrigir o plano da venda no Datasys e no Thalles."],
    "Plano lançado errado e produto sem fidelidade": ["Plano lançado diferente do plano da linha no CBCF e produto sem fidelização", "Corrigir o plano no Datasys e no Thalles e criar a fidelização do produto no CBCF."]
  };
  function reasonFor(row, label) {
    const [reason, action] = TEXT[label] || [];
    if (label === "Plano lançado errado" || label === "Plano lançado errado e produto sem fidelidade") {
      const plan = clean(Match().linePlanCheck(row)?.plan);
      return [reason + (plan ? " (no CBCF: " + plan + ")" : ""), action];
    }
    if (row.unmatchedConclusion === "sem_pacote_thalles" && label === "Documentação não enviada") return [reason + ": a venda tem baixa no Datasys, mas não tem pacote", "Enviar o pacote e a documentação da venda no Thalles. Se a venda não aconteceu, corrigir o Datasys."];
    if (label === "Pacote reprovado no Thalles") {
      const status = clean(((row.errors || []).join(" ").match(/status ([\w -]+)/) || [])[1]);
      return [reason + (status ? " (status " + status + ")" : ""), action];
    }
    if (reason) return [reason, action];
    if (label === "Reprovada na auditoria") return [(row.errors || []).map(text => clean(text).replace(/^GSM diverge/, "Número da linha (GSM) diferente")).join("; "), "Corrigir o dado diferente no Datasys ou no Thalles."];
    return [label.replace(/^Erro de fidelidade — /, "Erro de fidelidade: ").replace("não criada", "não criada no CBCF"), "Criar ou regularizar a fidelização da venda no CBCF."];
  }

  // ------------------------------------------------------------ 3. O que vai para cada loja
  // sent: { loja: { chave da venda: motivo } } do que já foi enviado. Só envia a loja que tem erro novo (ou com motivo novo).
  function build({ results = [], cbcfByGsm = {}, auditCreatedAt = "", emails = {}, sent = {} }) {
    const stores = new Map(), launched = new Set();
    let noStore = 0;
    results.forEach(row => {
      const store = keyOf(row.store);
      if (store && (row.sourceEvidence?.datasys || []).length) launched.add(store);
      const state = Engine().resultState(row, cbcfByGsm);
      if (state.category !== "error" || Followup().followupState(row, "error", auditCreatedAt) === "corrigido") return;
      if (!store) { noStore += 1; return; }
      const [reason, action] = reasonFor(row, state.label), keys = Followup().saleKeys(row), key = keys[0] || "id:" + row.id;
      const known = sent[store] || {}, evidence = row.sourceEvidence || {}, side = evidence.datasys?.length ? evidence.datasys : evidence.thalles || [];
      const one = list => [...new Set(list.map(clean).filter(Boolean))].join(" | ");
      if (!stores.has(store)) stores.set(store, { store, email: validEmail(emails[store]) ? emails[store] : "", rows: [] });
      stores.get(store).rows.push({ row, key, label: state.label, fresh: ![key, ...keys].some(item => known[item] === state.label), date: clean(row.saleDate), store,
        cpf: digits(row.cpfCnpj), customer: clean(row.customer), gsm: clean(row.gsm), ported: row.portability ? clean(row.portedGsm) : "",
        operation: evidence.datasys?.length ? one(side.map(item => item.operation)) : clean(row.primaryOperation || row.operation).replace(/^Não classificada.*/, "Não identificada"), plan: one(side.map(item => item.plan)) || clean(row.plan),
        serial: one(side.flatMap(item => [item.imei, item.accessorySerial])), seller: clean(row.sellerSuggestion ? row.sellerSuggestion + " (provável)" : Engine().sellerLabel(row)),
        reason, action, order: Report().salesOrdersOf(row), packageId: Report().packageIdsOf(row) });
    });
    const list = [...stores.values()].sort((a, b) => a.store.localeCompare(b.store, "pt-BR"));
    list.forEach(item => {
      item.rows.sort((a, b) => b.fresh - a.fresh || a.date.localeCompare(b.date));
      item.fresh = item.rows.filter(row => row.fresh).length;
      // Loja sem nenhuma venda no Datasys importado: o arquivo pode estar incompleto e tudo apareceria como "sem baixa".
      item.blocked = !launched.has(item.store) ? "nenhuma venda desta loja no Datasys importado" : !item.email ? "sem e-mail" : "";
    });
    return { stores: list, ready: list.filter(item => !item.blocked && item.fresh), noStore };
  }

  const COLUMNS = [["DATA", "date", 12], ["LOJA", "store", 24], ["CPF", "cpf", 15], ["CLIENTE", "customer", 34], ["LINHA", "gsm", 14], ["PORTADO", "ported", 14], ["MODALIDADE", "operation", 30], ["PLANO", "plan", 30],
    ["IMEI", "serial", 18], ["VENDEDOR", "seller", 34], ["MOTIVO DO ERRO", "reason", 48], ["O QUE FAZER", "action", 48], ["PEDIDO", "order", 17], ["ID DO PACOTE", "packageId", 14], ["SITUAÇÃO", "situation", 13]];
  function workbook(XLSX, item) {
    const { sheetOf, STYLE } = Finance(), page = sheetOf(COLUMNS.map(column => column[2])), wrap = { vertical: "center", wrapText: true };
    const base = { ...STYLE.base, alignment: wrap }, fresh = { font: { ...STYLE.base.font, bold: true, color: { rgb: "000000" } }, fill: { patternType: "solid", fgColor: { rgb: "FFFF00" } }, alignment: wrap };
    COLUMNS.forEach(([title], c) => page.put(0, c, title, STYLE.head));
    item.rows.forEach((row, r) => COLUMNS.forEach(([, field], c) => page.put(r + 1, c, field === "situation" ? (row.fresh ? "NOVO" : "JÁ AVISADO")
      : field === "date" ? brDate(row.date) : row[field], row.fresh ? fresh : base)));
    const sheet = page.done(), book = XLSX.utils.book_new();
    sheet["!autofilter"] = { ref: "A1:" + XLSX.utils.encode_col(COLUMNS.length - 1) + (item.rows.length + 1) };
    XLSX.utils.book_append_sheet(book, sheet, "ERROS");
    return book;
  }
  const plural = (count, one, many) => count + " " + (count === 1 ? one : many);
  // E-mail completo (pedido do responsável, 26/12/2026): mensagem, resumo por motivo e cada venda com o erro e o que fazer.
  // CPF e IMEI ficam só na planilha anexa. Tabelas com estilo em cada célula: o Outlook ignora folha de estilo.
  const BODY = [["Data", "date"], ["Cliente", "customer"], ["Linha", "gsm"], ["Modalidade", "operation"], ["Plano", "plan"], ["Vendedor", "seller"], ["Motivo do erro", "reason"], ["O que fazer", "action"]];
  const BODY_LIMIT = 300;
  const escape = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const brDate = value => value.replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, "$3/$2/$1");
  function table(head, lines, numeric = -1) {
    const cell = (tag, value, style) => "<" + tag + ' style="border:1px solid #c9d2de;padding:5px 8px;font:13px Calibri,Arial,sans-serif;vertical-align:top;' + style + '">' + escape(value) + "</" + tag + ">";
    return '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>' + head.map(title => cell("th", title, "background:#1f3864;color:#ffffff;font-weight:bold;text-align:left")).join("") + "</tr>" +
      lines.map(({ values, color }) => "<tr>" + values.map((value, index) => cell("td", value, (color ? "background:" + color + ";" : "") + "color:#1f2937" + (index === numeric ? ";text-align:right" : ""))).join("") + "</tr>").join("") + "</table>";
  }
  function message(item, auditDate) {
    const reasons = new Map(), total = plural(item.rows.length, "venda com erro", "vendas com erro"), known = item.fresh < item.rows.length;
    item.rows.forEach(row => reasons.set(row.label, (reasons.get(row.label) || 0) + 1));
    const p = (text, style = "") => '<p style="margin:0 0 12px;font:15px Calibri,Arial,sans-serif;color:#1f2937;' + style + '">' + text + "</p>";
    const shown = item.rows.slice(0, BODY_LIMIT);
    return {
      subject: "Auditoria de vendas TIM - " + item.store + " - " + total,
      html: '<html><body style="margin:0;padding:12px">' + p("Olá, equipe " + escape(item.store) + ".") +
        p("A auditoria de " + escape(auditDate) + " encontrou <b>" + total + "</b> na loja" + (known ? ", sendo <b>" + plural(item.fresh, "nova", "novas") + "</b> (em amarelo)" : "") + ". Confira cada uma e corrija conforme a última coluna.") +
        p("<b>Resumo por motivo</b>", "margin-bottom:6px") + table(["Motivo", "Vendas"], [...reasons].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ values: [TEXT[label]?.[0] || label, count] })), 1) +
        p("<b>Vendas para corrigir</b>", "margin:18px 0 6px") + table(BODY.map(column => column[0]), shown.map(row => ({ color: known && row.fresh ? "#fff59d" : "", values: BODY.map(([, field]) => field === "date" ? brDate(row.date) : row[field]) }))) +
        (item.rows.length > shown.length ? p("Mais " + (item.rows.length - shown.length) + " vendas estão na planilha.", "margin-top:8px") : "") +
        p("A planilha em anexo tem a mesma lista com CPF, IMEI, pedido e ID do pacote.", "margin-top:16px") +
        p("Depois de corrigir, a venda sai da lista na próxima auditoria.") +
        p("Este e-mail tem dados de clientes: não encaminhe para fora da loja.<br>Mensagem automática da Auditoria de Vendas.", "font-size:13px;color:#6b7280") + "</body></html>",
      filename: "erros-" + item.store.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".xlsx"
    };
  }
  // O que gravar depois do envio: os erros atuais da loja e os de vendas que não estão nesta auditoria (outro período).
  // Venda corrigida sai; se voltar a dar erro, é nova de novo.
  function sentRecord(item, previous = {}, results = []) {
    const here = new Set(results.flatMap(row => Followup().saleKeys(row)));
    return { ...Object.fromEntries(Object.entries(previous).filter(([key]) => !here.has(key))), ...Object.fromEntries(item.rows.map(row => [row.key, row.label])) };
  }

  return { build, readList, validEmail, workbook, message, sentRecord, reasonFor, TEXT };
});
