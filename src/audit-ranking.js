// RANKING, COBRANÇA E RESUMO DA GERÊNCIA (dados puros, sem DOM).
// Conta os resultados que a auditoria já deu; não muda nenhum deles.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditRanking = api;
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
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const isIso = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  const brDay = iso => iso.slice(8, 10) + "/" + iso.slice(5, 7);
  const addDays = (iso, days) => new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

  // Motivos de uma venda com erro ou pendente, pelo título (o texto antes dos dois-pontos), sem repetir.
  function reasonsOf(row, category, label) {
    if (category === "released") return [];
    const texts = category === "error" && row.errors?.length ? row.errors : [label];
    return [...new Set(texts.map(text => {
      const [title, detail] = String(text).split(/:\s*/, 2);
      return detail && /^status /i.test(detail) ? title + ": " + detail : title;
    }))];
  }
  // Quem responde pela venda. O vendedor sugerido pela matrícula do Thalles conta para a pessoa, mas marcado como provável.
  function personOf(row) {
    return { person: row.sellerSuggestion || Engine().sellerLabel(row), probable: Boolean(row.sellerSuggestion) };
  }
  // O que o ranking usa de cada venda.
  function rankingFields(row, cbcfByGsm) {
    const state = Engine().resultState(row, cbcfByGsm || {});
    return { ...personOf(row), category: state.category, store: row.store || "Loja não identificada", saleDate: row.saleDate || "", reasons: reasonsOf(row, state.category, state.label) };
  }

  // Vendas de um mês somando as auditorias salvas: cada venda conta uma vez, pela auditoria mais nova em que aparece.
  function monthSales(audits, month) {
    const seen = new Set(), sales = [];
    [...audits].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).forEach(audit => {
      const here = [];
      audit.sales.forEach(sale => {
        const known = sale.keys.some(key => seen.has(key));
        here.push(...sale.keys);
        if (!known && String(sale.saleDate).startsWith(month)) sales.push(sale);
      });
      here.forEach(key => seen.add(key));
    });
    return sales;
  }
  const monthsOf = audits => [...new Set(audits.flatMap(audit => audit.sales.map(sale => String(sale.saleDate).slice(0, 7))).filter(month => /^\d{4}-\d{2}$/.test(month)))].sort().reverse();

  // Semanas de segunda a domingo, pela data da venda.
  function weekStart(iso) {
    const day = new Date(iso + "T00:00:00Z").getUTCDay();
    return addDays(iso, -((day + 6) % 7));
  }
  function weeksOf(sales) {
    const weeks = new Map();
    sales.forEach(sale => {
      if (!isIso(sale.saleDate)) return;
      const start = weekStart(sale.saleDate), week = weeks.get(start) || { start, end: addDays(start, 6), total: 0, error: 0 };
      week.total += 1;
      if (sale.category === "error") week.error += 1;
      weeks.set(start, week);
    });
    return [...weeks.values()].sort((a, b) => a.start.localeCompare(b.start)).map(week => ({ ...week, share: week.error / week.total }));
  }
  function topOf(values) {
    const counts = new Map();
    values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
    return [...counts].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "pt-BR"));
  }

  const MIN_FOR_SHARE = 10; // com menos vendas que isso, a porcentagem engana: vai para o fim da ordem por %
  // field: "person" ou "store"; order: "errors" ou "share".
  function rank(sales, field, order = "errors") {
    const groups = new Map();
    sales.forEach(sale => { const name = sale[field]; if (!groups.has(name)) groups.set(name, []); groups.get(name).push(sale); });
    const lines = [...groups].map(([name, items]) => {
      const errors = items.filter(item => item.category === "error"), top = topOf(errors.flatMap(item => item.reasons))[0];
      return { name, total: items.length, error: errors.length, released: items.filter(item => item.category === "released").length,
        pending: items.filter(item => item.category === "pending").length, probable: errors.filter(item => item.probable).length,
        share: errors.length / items.length, few: items.length < MIN_FOR_SHARE, topReason: top?.text || "", topCount: top?.count || 0,
        store: field === "person" ? topOf(items.map(item => item.store))[0].text : "", weeks: weeksOf(items) };
    });
    const byErrors = (a, b) => b.error - a.error || b.share - a.share || a.name.localeCompare(b.name, "pt-BR");
    return lines.sort(order === "share" ? (a, b) => a.few - b.few || b.share - a.share || byErrors(a, b) : byErrors);
  }
  function totalsOf(sales) {
    const totals = { total: sales.length, released: 0, error: 0, pending: 0 };
    sales.forEach(sale => { totals[sale.category] += 1; });
    return totals;
  }

  // COBRANÇA PRONTA --------------------------------------------------------------------------------------------------
  // Só o necessário para o vendedor achar a venda: primeiro nome, final do telefone e número do pedido ou do pacote.
  // Nunca leva CPF/CNPJ, telefone inteiro, contrato, IMEI nem o nome completo do cliente.
  function shortCustomer(name) {
    const words = String(name || "").trim().split(/\s+/).filter(word => /\p{L}/u.test(word));
    if (!words.length || /^n[aã]o (informad|identificad)/i.test(name)) return "Cliente não informado";
    const first = words[0].charAt(0).toUpperCase() + words[0].slice(1).toLowerCase();
    return words.length > 1 ? first + " " + words[words.length - 1].charAt(0).toUpperCase() + "." : first;
  }
  function saleLine(row) {
    const gsm = digits(row.gsm), first = value => String(value || "").split(" | ")[0];
    const order = first(Report().salesOrdersOf(row)), pack = first(Report().packageIdsOf(row));
    return [isIso(row.saleDate) ? brDay(row.saleDate) : "sem data", shortCustomer(row.customer), gsm.length >= 8 ? "final " + gsm.slice(-4) : "",
      order ? "pedido " + order : pack ? "pacote " + pack : row.protocol ? "protocolo " + first(row.protocol) : ""].filter(Boolean).join(" · ");
  }
  // Texto para colar no WhatsApp. Por vendedor, agrupa pelo motivo; por loja, agrupa pelo vendedor.
  // Fica de fora o que já foi marcado como corrigido e ainda não passou por uma nova auditoria.
  function chargeMessage({ rows, field, name, cbcfByGsm, auditCreatedAt, auditDate }) {
    const items = rows.map(row => ({ row, ...rankingFields(row, cbcfByGsm) })).filter(item => item.category === "error" && item[field] === name);
    const included = items.filter(item => Followup().followupState(item.row, "error", auditCreatedAt) !== "corrigido");
    const lines = ["*Vendas com erro para corrigir*", (field === "store" ? "Loja: " : "Vendedor: ") + name,
      "Auditoria de " + auditDate + " · " + included.length + (included.length === 1 ? " venda" : " vendas")];
    const groups = new Map();
    included.sort((a, b) => a.saleDate.localeCompare(b.saleDate)).forEach(item => {
      const key = field === "store" ? item.person : item.reasons[0];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "pt-BR")).forEach(([title, group]) => {
      lines.push("", "*" + title + "* (" + group.length + ")");
      group.forEach((item, index) => {
        const others = field === "store" ? item.reasons : item.reasons.slice(1);
        lines.push((index + 1) + ". " + saleLine(item.row) + (others.length ? " · " + (field === "store" ? "" : "também: ") + others.join("; ") : "") + (item.probable ? " (confirmar o vendedor)" : ""));
      });
      const actions = [...new Set(group.map(item => Match().describeAuditResult(item.row).action))];
      // A orientação genérica ("corrigir a divergência indicada") não ajuda na mensagem: o motivo já é o título.
      if (field !== "store" && actions.length === 1 && !/^corrigir a diverg[êe]ncia indicada/i.test(actions[0])) lines.push("O que fazer: " + actions[0]);
    });
    return { text: lines.join("\n"), rows: included.map(item => item.row), skipped: items.length - included.length, probable: included.filter(item => item.probable).length };
  }

  // RESUMO DE UMA PÁGINA ---------------------------------------------------------------------------------------------
  // Só totais, lojas e vendedores: nenhum dado de cliente.
  function managementSummary(sales) {
    const dates = sales.map(sale => sale.saleDate).filter(isIso).sort(), errors = sales.filter(sale => sale.category === "error");
    return { ...totalsOf(sales), from: dates[0] || "", to: dates[dates.length - 1] || "", weeks: weeksOf(sales), probable: errors.filter(sale => sale.probable).length,
      reasons: topOf(errors.flatMap(sale => sale.reasons)), stores: rank(sales, "store"), people: rank(sales, "person") };
  }

  return { reasonsOf, personOf, rankingFields, monthSales, monthsOf, weeksOf, rank, totalsOf, shortCustomer, chargeMessage, managementSummary, MIN_FOR_SHARE };
});
