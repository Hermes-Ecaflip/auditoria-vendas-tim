// E-mail das lojas: quem recebe, o que vai na planilha, motivo claro e nada repetido. Só dados fictícios.
"use strict";
const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");
const Mail = require("../src/audit-mail.js");

const cases = [], test = (title, fn) => cases.push([title, fn]);
let sequence = 0;
function sale(over = {}) {
  const n = sequence += 1, { status = "green", datasys = true, thalles = true, ...rest } = over, store = "store" in over ? over.store : "LOJA UM";
  const evidence = { gsm: "6190000" + (5000 + n), store, plan: "TIM CONTROLE A 9.0", imei: "350000000000019", accessorySerial: "", contract: "7000" + n };
  return { id: "s" + n, store, seller: "Vendedor A", customer: "Cliente " + n, cpfCnpj: "90000088100", gsm: evidence.gsm, saleDate: "2026-12-03", plan: evidence.plan, operation: "TROCA DE APARELHO", eligibleKind: "plano",
    transactionMatched: true, errors: [], cbcfRequired: true, cbcfSaleCheck: { status: "fidelity_in_window", evidence: { fidelityStart: "2026-12-05" } }, products: [], sourceRows: { datasys: datasys ? [n] : [], thalles: thalles ? [n] : [] },
    sourceEvidence: { datasys: datasys ? [{ ...evidence, operation: "TROCA DE APARELHO", order: "SV-" + (8000 + n) }] : [], thalles: thalles ? [{ ...evidence, operation: "acc_1", status, packageId: "97000" + n }] : [] },
    greenConfirmed: true, documentationEvidence: "enviada", ...rest };
}
const noPackage = over => sale({ thalles: false, transactionMatched: false, unmatchedConclusion: "sem_pacote_thalles", errors: ["Documentação não enviada: nenhum pacote."], ...over });
const notLaunched = over => sale({ datasys: false, transactionMatched: false, unmatchedConclusion: "nao_lancada_datasys", errors: ["Venda não lançada no Datasys: x"], ...over });
const black = over => sale({ status: "black", errors: ["Pacote reprovado no Thalles: status black"], ...over });
const emails = { "LOJA UM": "loja.um@example.com", "LOJA DOIS": "loja.dois@example.com" };
const build = (results, options = {}) => Mail.build({ results, emails, ...options });
const texts = item => { const sheet = Mail.workbook(XLSX, item).Sheets.ERROS; return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }); };

test("cada loja recebe só os próprios erros; aprovada e pendente ficam de fora", () => {
  const plan = build([noPackage(), sale(), sale({ cbcfSaleCheck: { status: "pending" } }), noPackage({ store: "Loja Dois" })]);
  assert.deepEqual(plan.ready.map(item => [item.store, item.email, item.rows.length]), [["LOJA DOIS", "loja.dois@example.com", 1], ["LOJA UM", "loja.um@example.com", 1]]);
  for (const item of plan.ready) assert.ok(texts(item).slice(1).every(line => line[1] === item.store));
});

test("planilha tem as colunas do exemplo, o motivo e o que fazer em palavras simples", () => {
  const [head, line] = texts(build([noPackage()]).ready[0]);
  assert.deepEqual(head, ["DATA", "LOJA", "CPF", "CLIENTE", "LINHA", "PORTADO", "MODALIDADE", "PLANO", "IMEI", "VENDEDOR", "MOTIVO DO ERRO", "O QUE FAZER", "PEDIDO", "ID DO PACOTE", "SITUAÇÃO"]);
  assert.equal(line[0], "03/12/2026"); assert.equal(line[2], "90000088100"); assert.equal(line[6], "TROCA DE APARELHO"); assert.equal(line[9], "Vendedor A");
  assert.equal(line[10], "Documentação não enviada no Thalles: a venda tem baixa no Datasys, mas não tem pacote"); assert.match(line[11], /Enviar o pacote/); assert.match(line[12], /^SV-/); assert.equal(line[14], "NOVO");
});

test("fraude (black) também vai, com o motivo escrito", () => {
  const [, line] = texts(build([black()]).ready[0]);
  assert.match(line[10], /^Fraude: /);
});

test("todo erro tem motivo e orientação, sem códigos de linha da planilha", () => {
  const rows = [noPackage(), notLaunched(), black(), sale({ status: "red", errors: ["Pacote reprovado no Thalles: status red"] }), sale({ errors: ["GSM diverge entre Datasys e Thalles"] }), sale({ duplicateOccurrence: true }),
    sale({ status: "CPF_NOTFOUND", errors: ["Pacote reprovado no Thalles: status CPF_NOTFOUND"] }), ...["no_fidelity_in_window", "no_contract_found", "line_not_found", "no_fidelity_rows", "fidelity_reason_incompatible"].map(status => sale({ cbcfSaleCheck: { status } }))];
  const item = build(rows).ready[0];
  assert.equal(item.rows.length, rows.length);
  item.rows.forEach(row => { assert.ok(row.reason.length > 10 && row.action.length > 10, row.label); assert.doesNotMatch(row.reason, /linha\(s\)|undefined/); });
});

test("loja sem e-mail, sem Datasys importado ou não identificada não recebe nada", () => {
  const plan = build([noPackage({ store: "LOJA TRES" }), notLaunched(), notLaunched({ store: "" })]);
  assert.deepEqual(plan.ready, []);
  assert.deepEqual(plan.stores.map(item => [item.store, item.blocked]), [["LOJA TRES", "sem e-mail"], ["LOJA UM", "nenhuma venda desta loja no Datasys importado"]]);
  assert.equal(plan.noStore, 1);
});

test("o que já foi avisado não gera outro e-mail; erro novo ou motivo novo gera", () => {
  const first = noPackage(), results = [first], sentRecord = Mail.sentRecord(build(results).ready[0], {}, results), sent = { "LOJA UM": sentRecord };
  assert.deepEqual(build(results, { sent }).ready, []);
  const again = build([first, black()], { sent }).ready[0];
  assert.deepEqual([again.rows.length, again.fresh], [2, 1]);
  assert.deepEqual(texts(again).slice(1).map(line => line[14]), ["NOVO", "JÁ AVISADO"], "os novos vêm primeiro");
  assert.equal(build([{ ...first, unmatchedConclusion: "", errors: ["GSM diverge entre Datasys e Thalles"] }], { sent }).ready[0].fresh, 1);
});

test("venda corrigida sai do registro; a de outro período continua", () => {
  const a = noPackage(), b = noPackage(), results = [a, b], before = Mail.sentRecord(build(results).ready[0], {}, results);
  const fixed = { ...a, errors: [], unmatchedConclusion: "", transactionMatched: true };
  const after = Mail.sentRecord({ rows: [] }, before, [fixed]);
  assert.equal(Object.keys(before).length, 2); assert.equal(Object.keys(after).length, 1);
});

test("e-mail completo: resumo por motivo e cada venda com o erro e o que fazer; CPF e IMEI só na planilha", () => {
  const item = build([noPackage(), black({ customer: "Cliente <b>&" })]).ready[0], { subject, html, filename } = Mail.message(item, "26/12/2026");
  assert.match(subject, /LOJA UM - 2 vendas com erro/); assert.equal(filename, "erros-loja-um.xlsx");
  item.rows.forEach(row => {
    [row.gsm, row.seller, row.reason, row.action, "03/12/2026"].forEach(value => assert.ok(html.includes(value), value));
    [row.cpf, row.serial].forEach(value => assert.ok(!html.includes(value)));
    assert.ok(!subject.includes(row.gsm));
  });
  assert.ok(html.includes("Cliente &lt;b&gt;&amp;") && !html.includes("Cliente <b>"), "nome do cliente não vira código no e-mail");
});

test("no e-mail, só os erros novos ficam em amarelo quando já houve aviso", () => {
  const first = noPackage(), sent = { "LOJA UM": Mail.sentRecord(build([first]).ready[0]) }, yellow = html => html.split("<tr>").filter(line => line.includes("#fff59d")).length;
  assert.equal(yellow(Mail.message(build([first]).ready[0], "x").html), 0);
  assert.equal(yellow(Mail.message(build([first, black()], { sent }).ready[0], "x").html), 1);
});

test("lê a lista de e-mails e mostra as lojas que ficaram em branco", () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Loja", "E-mail"], ["Loja Um", " Loja.Um@Example.com "], ["LOJA DOIS", ""], ["LOJA TRÊS", "sem arroba"]]), "Lojas");
  assert.deepEqual(Mail.readList(XLSX, XLSX.write(book, { bookType: "xlsx", type: "array" })), { emails: { "LOJA UM": "loja.um@example.com" }, skipped: ["LOJA DOIS", "LOJA TRES"] });
});

let failed = 0;
for (const [title, fn] of cases) { try { fn(); console.log("ok - " + title); } catch (error) { failed += 1; console.error("FALHOU - " + title + "\n" + error.stack); } }
console.log((cases.length - failed) + "/" + cases.length + " verificações");
process.exit(failed ? 1 : 0);
