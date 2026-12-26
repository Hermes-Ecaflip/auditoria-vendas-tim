// Documento do financeiro: status da documentação, perda, percentuais, fórmulas e regional das lojas. Só dados fictícios.
"use strict";
const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");
const Engine = require("../src/audit-engine.js");
const Finance = require("../src/audit-finance.js");

const cases = [], test = (title, fn) => cases.push([title, fn]);
const luhn = body => { const sum = body.split("").reverse().reduce((acc, c, i) => { let d = Number(c); if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } return acc + d; }, 0); return body + ((10 - sum % 10) % 10); };
let sequence = 0;
// Venda montada como o motor grava; cada teste muda só o que interessa.
function sale(over = {}) {
  const n = sequence += 1, { status = "green", datasys = true, thalles = true, plan = "TIM BLACK A 9.0", operation = "UPGRADE PÓS-PÓS", ...rest } = over;
  const evidence = { gsm: "6190000" + (5000 + n), store: over.store || "LOJA UM", plan, imei: "", accessorySerial: "", contract: "7000" + n };
  return { id: "s" + n, store: "LOJA UM", seller: "Vendedor A", customer: "Cliente " + n, gsm: evidence.gsm, saleDate: "03/12/2026", plan, operation, eligibleKind: "plano", transactionMatched: true, errors: [],
    cbcfRequired: true, cbcfSaleCheck: { status: "fidelity_in_window", evidence: { fidelityStart: "2026-12-05" } }, products: [], sourceRows: { datasys: datasys ? [n] : [], thalles: thalles ? [n] : [] },
    sourceEvidence: { datasys: datasys ? [{ ...evidence, operation, order: "SV-" + n }] : [], thalles: thalles ? [{ ...evidence, operation: "trc_plano", status, packageId: "97000" + n, movedAt: "05/12/2026 10:00:00" }] : [] }, ...rest };
}
const device = over => sale({ eligibleKind: "aparelho", operation: "TROCA DE APARELHO", products: ["aparelho: FONE A 128GB-PRETO"], imei: luhn("35000000000" + String(100 + sequence)), ...over });
const noFidelity = { cbcfSaleCheck: { status: "no_fidelity_in_window" } };
const entryOf = (row, options = {}) => { const built = Finance.build({ results: [row], ...options }); return (built.rows[0] || built.missing[0]); };
const docOf = row => entryOf(row).doc;
const money = (id, price, priceBack) => [id, [{ saleId: id, serial: "x", type: "Price Oferta", price, priceBack }]];

test("status da documentação usa as palavras do documento original", () => {
  assert.equal(docOf(sale()), "LIBERADO");
  assert.equal(docOf(sale({ status: "red", errors: ["Pacote reprovado no Thalles: status red"] })), "ANOMALIA DEFINITIVA");
  assert.equal(docOf(sale({ status: "red", errors: ["Documentação não enviada (registrada no Thalles; pacote red)"] })), "ANOMALIA DEFINITIVA");
  assert.equal(docOf(sale({ status: "black", errors: ["Pacote reprovado no Thalles: status black"] })), "FRAUDE");
  assert.equal(docOf(sale({ status: "DISABLED" })), "PACOTE INATIVADO");
  assert.equal(docOf(sale({ thalles: false, transactionMatched: false, unmatchedConclusion: "sem_pacote_thalles", errors: ["Documentação não enviada"] })), "DOC. NÃO ENVIADA");
  assert.equal(docOf(sale({ thalles: false, transactionMatched: false, auditPath: "datasys_only", datasysOnlyReason: "plano_express_fit", plan: "TIM CONTROLE PRO EXPRESS" })), "EXPRESS");
  assert.equal(docOf(sale({ thalles: false, transactionMatched: false, auditPath: "datasys_only", datasysOnlyReason: "plano_express_fit", plan: "TIM CONTROLE FIT MENSAL 1.0", operation: "ATIVAÇÃO EXPRESS" })), "FIT");
  assert.equal(docOf(sale({ duplicateOccurrence: true })), "VENDA DUPLICADA");
  assert.equal(docOf(sale({ status: "AbandonedTIM" })), "A CONFERIR", "pacote que não foi concluído não vira liberado nem anomalia");
});

test("red aparece na tela como anomalia definitiva; outra reprovação mantém o nome", () => {
  const label = errors => Engine.resultState(sale({ status: "red", errors }), {}).label;
  assert.equal(label(["Pacote reprovado no Thalles: status red"]), "Anomalia definitiva no Thalles");
  assert.equal(label(["Documentação não enviada (registrada no Thalles; pacote red)"]), "Anomalia definitiva no Thalles");
  assert.equal(label(["Pacote reprovado no Thalles: status black"]), "Fraude no Thalles");
  assert.equal(label(["Pacote reprovado no Thalles: status CPF_NOTFOUND"]), "Pacote reprovado no Thalles");
});

test("OBS2 junta documentação e fidelização; só aparelho e acessório contam como perda", () => {
  const note = row => { const entry = entryOf(row); return [entry.note, entry.loss]; };
  assert.deepEqual(note(sale()), ["-", 0]);
  assert.deepEqual(note(sale(noFidelity)), ["PLANO NÃO FIDELIZADO", 0]);
  assert.deepEqual(note(device()), ["OK", 0]);
  assert.deepEqual(note(device({ cbcfSaleCheck: { status: "pending" } })), ["AGUARDANDO CBCF", 0]);
  assert.deepEqual(note(device(noFidelity)), ["APARELHO NÃO FIDELIZADO", 1]);
  assert.deepEqual(note(device({ ...noFidelity, eligibleKind: "acessorio_tim" })), ["ACESSÓRIO NÃO FIDELIZADO", 1]);
  assert.deepEqual(note(device({ cbcfSaleCheck: { status: "contract_cancelled" } })), ["LINHA DESATIVADA", 1]);
  assert.deepEqual(note(device({ cbcfSaleCheck: { status: "no_contract_found" } })), ["LINHA NÃO LOCALIZADA", 1]);
  assert.deepEqual(note(device({ ...noFidelity, thalles: false, transactionMatched: false, unmatchedConclusion: "sem_pacote_thalles", errors: ["Documentação não enviada"] })), ["DOC. NÃO ENVIADA E APARELHO NÃO FIDELIZADO", 1]);
  assert.deepEqual(note(device({ cbcfRequired: false, cbcfSaleCheck: { status: "not_required" } })), ["OK", 0], "aparelho em linha dependente não precisa de fidelidade");
});

const cell = (sheet, ref) => sheet[ref]?.v;
const line = (sheet, r, columns) => columns.split("").map(c => cell(sheet, c + r));

test("resumos por regional, reembolso, perda e percentual; totais são fórmulas ligadas à base", () => {
  const missing = device({ thalles: false, transactionMatched: false, unmatchedConclusion: "sem_pacote_thalles", errors: ["Documentação não enviada"], saleDate: "20/12/2026" });
  const loose = device(noFidelity), other = sale({ store: "LOJA DOIS", seller: "Vendedor B" }), none = sale({ datasys: false, transactionMatched: false, unmatchedConclusion: "nao_lancada_datasys", errors: ["Não lançada"] });
  const reimbursement = { entries: [1], bySale: new Map([money(missing.id, 100.5, -200), money(loose.id, 50, -30)]) };
  const built = Finance.build({ results: [sale(), sale(), missing, loose, other, none], reimbursement, groups: { "LOJA UM": "Norte", "LOJA DOIS": "Valor" } });
  assert.deepEqual(built.sheets.map(item => item.name), ["RESUMO NORTE", "RESUMO VALOR", "RESUMO POR LOJA E CONSULTOR", "BASE DE VENDAS", "SEM BAIXA NO DATASYS"]);
  assert.equal(built.period, "03 A 20/12/26");
  const north = built.sheets[0].sheet;
  assert.equal(cell(north, "B2"), "STATUS DOCUMENTAÇÃO - 03 A 20/12/26");
  assert.deepEqual(line(north, 4, "BCDE"), ["LOJA", "LIBERADO", "DOC. NÃO ENVIADA", "TOTAL"]);
  assert.deepEqual(line(north, 5, "BCDE"), ["LOJA UM", 3, 1, 4]);
  assert.deepEqual(line(north, 6, "BCDE"), ["TOTAL", 3, 1, 4]);
  assert.equal(cell(north, "B9"), "STATUS DOCUMENTAÇÃO COM REEMBOLSO - 03 A 20/12/26");
  assert.deepEqual(line(north, 12, "BCD"), ["LOJA UM", 100.5, 100.5]);
  assert.equal(cell(north, "B16"), "PERDA ERRO OPERACIONAL - 03 A 20/12/26");
  assert.deepEqual(line(north, 19, "BCDE"), ["LOJA UM", 2, 150.5, -230]);
  assert.match(north.C5.f, /^COUNTIFS\('BASE DE VENDAS'!\$C:\$C,\$B5,'BASE DE VENDAS'!\$N:\$N,C\$4\)$/);
  assert.equal(north.C6.f, "SUM(C5:C5)");
  const people = built.sheets[2].sheet;
  assert.deepEqual(line(people, 6, "BCDEF"), ["LOJA DOIS", 0, 1, 0, 1]);
  assert.deepEqual(line(people, 7, "BCDEF"), ["LOJA UM", 1, 3, 0.25, 0.75]);
  assert.equal(people.E7.s.font.color.rgb, "C00000", "2% ou mais de pendência fica em vermelho");
  assert.deepEqual([8, 9].map(r => cell(people, "H" + r)), ["LOJA UM", "Vendedor A"]);
  const base = built.sheets[3].sheet, header = XLSX.utils.sheet_to_json(base, { header: 1 })[0];
  assert.ok(!header.some(name => /CPF|TELEFONE/i.test(name)), "o CPF do cliente não vai no documento");
  assert.equal(base["!autofilter"].ref, "A1:AA6");
  assert.deepEqual(built.missing.map(row => row.status), ["LIBERADO"]);
});

test("o arquivo gravado abre com os valores, as fórmulas e as regionais", () => {
  const built = Finance.build({ results: [sale(), sale({ store: "LOJA DOIS" })], groups: { "LOJA UM": "NORTE" } }), workbook = XLSX.utils.book_new();
  built.sheets.forEach(item => XLSX.utils.book_append_sheet(workbook, item.sheet, item.name));
  const bytes = new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" })), read = XLSX.read(bytes, { type: "array" });
  assert.deepEqual(read.SheetNames.slice(0, 2), ["RESUMO NORTE", "RESUMO SEM REGIONAL"]);
  assert.equal(read.Sheets["RESUMO NORTE"].C5.v, 1);
  assert.deepEqual(built.withoutGroup, ["LOJA DOIS"]);
  assert.deepEqual(Finance.readGroups(XLSX, bytes), { "LOJA UM": "NORTE" }, "lê de volta só as lojas que têm regional");
});

test("as lojas já vêm com regional; o que foi mudado no computador vale no lugar", () => {
  const [store, group] = Object.entries(Finance.DEFAULT_GROUPS)[0];
  assert.equal(Object.keys(Finance.DEFAULT_GROUPS).length, 21);
  assert.equal(Finance.groupOf({}, store.toLowerCase()), group);
  assert.equal(Finance.groupOf({ [store]: "OUTRA" }, store), "OUTRA");
  assert.equal(Finance.groupOf({ [store]: "" }, store), Finance.NO_GROUP);
  assert.deepEqual(Finance.changedGroups({ [store]: group, "LOJA NOVA": "NORTE", "LOJA VAZIA": "" }), { "LOJA NOVA": "NORTE" }, "só guarda o que difere do padrão");
  assert.equal(Finance.build({ results: [sale({ store })] }).sheets[0].name, "RESUMO " + group);
});

test("sem regional informada sai um resumo só; sem valores avisa; sem vendas não gera", () => {
  const built = Finance.build({ results: [sale()] });
  assert.equal(built.sheets[0].name, "RESUMO GERAL");
  assert.ok(Object.values(built.sheets[0].sheet).some(item => /^Sem valores de ADM\/Price/.test(item?.v || "")));
  assert.deepEqual(Finance.build({ results: [] }).sheets, []);
});

let failed = 0;
cases.forEach(([title, fn]) => { try { fn(); console.log("ok - " + title); } catch (error) { failed += 1; console.error("FALHOU - " + title + "\n" + error.message); } });
console.log((cases.length - failed) + "/" + cases.length + " testes do documento do financeiro passaram.");
process.exitCode = failed ? 1 : 0;
