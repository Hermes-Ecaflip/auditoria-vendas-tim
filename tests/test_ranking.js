// Ranking, cobrança pronta e PDF da gerência. Todos os dados são fictícios.
const assert = require("node:assert/strict");
const R = require("../src/audit-ranking.js");
const F = require("../src/audit-followup.js");
const Pdf = require("../src/audit-pdf.js");
const Engine = require("../src/audit-engine.js");

const DAY1 = "2026-12-05T12:00:00.000Z", DAY2 = "2026-12-20T12:00:00.000Z";
// Venda já classificada (o resultado congelado é o mesmo que a tela mostra).
const sale = (n, category, extra = {}) => ({
  id: "d" + n, customer: "CLIENTE FICTICIO " + n, gsm: "619000010" + String(n).padStart(2, "0"), cpfCnpj: "111111111" + String(n).padStart(2, "0"), contract: "700000" + String(n).padStart(2, "0"),
  imei: "350000000000" + String(n).padStart(3, "0"), store: "LOJA A", seller: "ANA TESTE", saleDate: "2026-12-0" + (n % 9 + 1), protocol: "", operation: "Ativação", primaryOperation: "Ativação",
  transactionMatched: true, greenConfirmed: true, errors: category === "error" ? ["Documentação não enviada: detalhe " + n] : [],
  useFrozenState: true, frozenState: { category, label: category === "error" ? "Reprovada" : category === "pending" ? "Aguardando CBCF" : "Liberada" },
  sourceEvidence: { datasys: [{ order: "PV-90" + n }], thalles: [] }, ...extra
});
const fields = (person, store, category, saleDate, reasons = ["Documentação não enviada"], probable = false) => ({ person, store, category, saleDate, probable, reasons: category === "error" ? reasons : [] });

const tests = {
  "conta vendas, erros, motivo mais comum e semanas por loja e por vendedor"() {
    const sales = [fields("ANA", "LOJA A", "error", "2026-12-01"), fields("ANA", "LOJA A", "error", "2026-12-08", ["GSM diverge", "Documentação não enviada"]), fields("ANA", "LOJA A", "released", "2026-12-08"),
      fields("BIA", "LOJA B", "pending", "2026-12-06"), fields("BIA", "LOJA B", "error", "2026-12-07", ["GSM diverge"])];
    const [first, second] = R.rank(sales, "person");
    assert.deepEqual([first.name, first.total, first.error, first.released, first.topReason, first.topCount, first.store], ["ANA", 3, 2, 1, "Documentação não enviada", 2, "LOJA A"]);
    assert.deepEqual([second.name, second.pending, second.error], ["BIA", 1, 1]);
    // 06/12/2026 é domingo (semana de 30/11) e 07/12 é segunda (semana seguinte).
    assert.deepEqual(second.weeks.map(week => [week.start, week.end, week.error, week.total]), [["2026-11-30", "2026-12-06", 0, 1], ["2026-12-07", "2026-12-13", 1, 1]]);
    assert.deepEqual(R.totalsOf(sales), { total: 5, released: 1, error: 3, pending: 1 });
  },
  "na ordem por porcentagem, quem tem poucas vendas vai para o fim"() {
    const many = Array.from({ length: 20 }, (_, i) => fields("MUITAS", "LOJA A", i < 8 ? "error" : "released", "2026-12-01"));
    const some = Array.from({ length: 10 }, (_, i) => fields("ALGUMAS", "LOJA A", i < 5 ? "error" : "released", "2026-12-01"));
    const sales = [...many, ...some, fields("UMA", "LOJA A", "error", "2026-12-01")];
    assert.deepEqual(R.rank(sales, "person").map(line => line.name), ["MUITAS", "ALGUMAS", "UMA"]);
    assert.deepEqual(R.rank(sales, "person", "share").map(line => line.name), ["ALGUMAS", "MUITAS", "UMA"]);
  },
  "vendedor provável conta para a pessoa, mas fica marcado"() {
    const row = sale(1, "error", { seller: "Não identificado", sellerSuggestion: "ANA TESTE", packageCreator: "t0000001" });
    assert.deepEqual(R.personOf(row), { person: "ANA TESTE", probable: true });
    assert.deepEqual(R.personOf({ ...row, sellerSuggestion: "" }), { person: "Não identificado", probable: false });
    assert.deepEqual(R.personOf({ ...row, sellerSuggestion: "", sellerCandidates: ["ANA TESTE", "BIA TESTE"] }), { person: "ANA TESTE ou BIA TESTE (conferir)", probable: false });
    const [line] = R.rank([row, sale(2, "error")].map(item => R.rankingFields(item, {})), "person");
    assert.deepEqual([line.name, line.error, line.probable], ["ANA TESTE", 2, 1]);
  },
  "no mês, cada venda conta uma vez, pela auditoria mais nova"() {
    const audit = (id, createdAt, results) => F.summarizeAudit({ id, createdAt, updatedAt: createdAt, results, cbcfByGsm: {} }, Engine.categoryOf);
    const old = audit("a", DAY1, [sale(1, "error"), sale(2, "error"), sale(3, "error", { saleDate: "2026-11-30" })]);
    const recent = audit("b", DAY2, [sale(1, "released"), sale(4, "error")]);
    const sales = R.monthSales([old, recent], "2026-12");
    assert.deepEqual(sales.map(item => [item.id, item.category]).sort(), [["d1", "released"], ["d2", "error"], ["d4", "error"]]);
    assert.deepEqual(R.monthsOf([old, recent]), ["2026-12", "2026-11"]);
    assert.equal(R.rank(sales, "person")[0].topReason, "Documentação não enviada", "o resumo salvo leva os motivos");
    assert.equal(sales[0].store, "LOJA A");
  },
  "a cobrança não leva CPF, telefone inteiro, contrato, IMEI nem nome completo"() {
    const rows = [sale(1, "error"), sale(2, "error", { errors: ["GSM diverge entre Datasys e Thalles: 61900001002", "Documentação não enviada"] }), sale(3, "released"), sale(4, "error", { seller: "BIA TESTE", store: "LOJA B" })];
    for (const [field, name] of [["person", "ANA TESTE"], ["store", "LOJA A"]]) {
      const { text, rows: included } = R.chargeMessage({ rows, field, name, cbcfByGsm: {}, auditCreatedAt: DAY2, auditDate: "20/12/2026" });
      assert.deepEqual(included.map(row => row.id), ["d1", "d2"]);
      rows.forEach(row => ["cpfCnpj", "gsm", "contract", "imei", "customer"].forEach(key => assert.ok(!text.includes(row[key]), key + " apareceu na cobrança")));
      assert.match(text, /02\/12 · Cliente F\. · final 1001 · pedido PV-901/);
      assert.ok(!text.includes("divergência indicada"), "orientação genérica não ajuda na mensagem");
      assert.match(text, /20\/12\/2026 · 2 vendas/);
    }
  },
  "nome curto do cliente"() {
    assert.equal(R.shortCustomer("MARIA DE EXEMPLO"), "Maria E.");
    assert.equal(R.shortCustomer("EMPRESA"), "Empresa");
    assert.equal(R.shortCustomer("Não informado"), "Cliente não informado");
    assert.equal(R.shortCustomer(""), "Cliente não informado");
    assert.equal(R.shortCustomer("MARIA 11111111101"), "Maria", "número no nome não vai para a mensagem");
  },
  "a cobrança pula o que já foi corrigido, volta a cobrar se o erro continuou e avisa do vendedor provável"() {
    const mark = statusAt => ({ status: "corrigido", statusAt, updatedAt: statusAt });
    const rows = [sale(1, "error", { followup: mark("2026-12-21T12:00:00.000Z") }), sale(2, "error", { followup: mark(DAY1) }),
      sale(3, "error", { seller: "Não identificado", sellerSuggestion: "ANA TESTE", errors: ["Venda não lançada no Datasys: x"] })];
    const message = R.chargeMessage({ rows, field: "person", name: "ANA TESTE", cbcfByGsm: {}, auditCreatedAt: DAY2, auditDate: "20/12/2026" });
    assert.deepEqual(message.rows.map(row => row.id).sort(), ["d2", "d3"]);
    assert.deepEqual([message.skipped, message.probable], [1, 1]);
    assert.match(message.text, /\(confirmar o vendedor\)/);
  },
  "o PDF tem uma página, índice correto e nenhum dado de cliente"() {
    const rows = Array.from({ length: 60 }, (_, i) => sale(i + 1, i % 3 ? "error" : "released", { store: "LOJA " + i % 14, seller: "VENDEDOR (" + i % 25 + ") \\ JOÃO CONCEIÇÃO" }));
    const summary = R.managementSummary(rows.map(row => R.rankingFields(row, {})));
    const file = Pdf.buildSummaryPdf({ summary, scope: "Auditoria de 20/12/2026 · 14 lojas", generatedAt: "20/12/2026 10:00", corrections: [{ label: "A corrigir", count: 40 }] });
    assert.ok(file.startsWith("%PDF-1.4") && file.endsWith("%%EOF\n"));
    assert.ok([...file].every(char => char.charCodeAt(0) < 256), "um byte por letra");
    assert.equal(file.match(/\/Type \/Page\b/g).length, 1);
    const offsets = [...file.matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
    assert.equal(offsets.length, 7);
    offsets.forEach((at, index) => assert.ok(file.startsWith(index + 1 + " 0 obj\n", at), "posição do objeto " + (index + 1)));
    assert.equal(Number(file.match(/startxref\n(\d+)/)[1]), file.indexOf("xref\n0 "));
    const stream = file.match(/\/Length (\d+) >>\nstream\n([\s\S]*)\nendstream/);
    assert.equal(stream[2].length, Number(stream[1]));
    [...stream[2].matchAll(/ ([\d.]+) ([\d.]+) Td/g)].forEach(match => assert.ok(match[1] >= 0 && match[1] <= Pdf.PAGE.width && match[2] >= 20 && match[2] <= Pdf.PAGE.height, "texto fora da página"));
    assert.ok(file.includes("VENDEDOR \\050") && file.includes("JO\\303O CONCEI\\307\\303O"), "parênteses e acentos");
    rows.forEach(row => ["cpfCnpj", "gsm", "contract", "customer"].forEach(key => assert.ok(!file.includes(row[key]))));
    assert.ok(Pdf.buildSummaryPdf({ summary: R.managementSummary([]), scope: "", generatedAt: "" }).includes("Nenhuma venda com erro."));
  },
  "texto comprido é cortado para caber"() {
    const text = Pdf.fit("AÇÃO MUITO COMPRIDA ".repeat(5), 9, false, 100);
    assert.ok(text.endsWith("…") && Pdf.widthOf(text, 9, false) <= 100);
    assert.equal(Pdf.widthOf("Ã", 10, false), Pdf.widthOf("A", 10, false));
    assert.equal(Pdf.fit("nome 😀\n", 9, false, 100), "nome ? ");
  },
  "porcentagem exata não perde um ponto"() {
    assert.equal(Engine.safePercent(29, 100), "29%");
    assert.equal(Engine.safePercent(199, 200), "99%");
  }
};
let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  try { test(); console.log("ok - " + name); } catch (error) { failed += 1; console.error("FALHOU - " + name + "\n", error); }
}
if (failed) process.exit(1);
console.log(Object.keys(tests).length + " testes de ranking, cobrança e PDF aprovados.");
