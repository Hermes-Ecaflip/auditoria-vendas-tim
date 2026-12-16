// REGRAS OFICIAIS DA GERÊNCIA (PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md): cenários T01–T28 no motor JS.
// A avaliação da janela de 15 dias e do motivo da fidelização (feita pelo agente CBCF) está em
// tests/test_regras_gerencia_cbcf.py; aqui fica a classificação, os totais, o Excel e o histórico.
// Todos os dados são fictícios e gerados neste arquivo: CPF/CNPJ com dígito verificador válido,
// telefones 61 9 0000-xxxx, IMEI/ICCID com dígito de Luhn, contratos 70xxxxxx.
"use strict";

const assert = require("node:assert/strict");
const Engine = require("../src/audit-engine.js");
const Match = require("../src/audit-match.js");
const Report = require("../src/audit-report.js");

// ---------------------------------------------------------------------------
// Geradores de dados fictícios
// ---------------------------------------------------------------------------
function cpf(n) {
  const base = String(900000000 + n).slice(-9).split("").map(Number);
  const dv = digits => { const sum = digits.reduce((acc, d, i) => acc + d * (digits.length + 1 - i), 0); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base);
  return base.join("") + d1 + dv([...base, d1]);
}
function cnpj(n) {
  const base = ("900000" + String(n).padStart(2, "0") + "0001").split("").map(Number);
  const dv = (digits, weights) => { const r = digits.reduce((acc, d, i) => acc + d * weights[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return base.join("") + d1 + dv([...base, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}
function luhn(body) {
  const sum = body.split("").reverse().reduce((acc, c, i) => { let d = Number(c); if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } return acc + d; }, 0);
  return body + ((10 - sum % 10) % 10);
}
const gsmOf = n => "6190000" + String(n).padStart(4, "0");
const imeiOf = n => luhn("35000000" + String(n).padStart(6, "0"));
const iccidOf = n => luhn("8955000000000" + String(n).padStart(6, "0"));
const contractOf = n => "70" + String(n).padStart(6, "0");
const TIM_ACCESSORY_CODE = "4014927"; // código da tabela oficial de acessórios TIM (catálogo do projeto)

// ---------------------------------------------------------------------------
// Montagem dos relatórios fictícios (Datasys + Thalles) e execução do motor
// ---------------------------------------------------------------------------
const DS = ["Pedido", "Número da Ordem Siebel", "Data Pedido", "GSM", "Nome Cliente", "CPF Cliente", "CNPJ", "Loja", "Nome Vendedor",
  "Operação", "Modalidade de Venda", "Plano Habilitação", "Grupo Estoque", "Tipo Produto", "Cod Produto", "Descrição", "Serial",
  "Número do Contrato", "Tipo Pedido", "Fidelização Plano"];
const TH = ["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "IMEI", "Serial Acessório", "Status", "Loja",
  "Número do Contrato", "Data da transação", "Histórico de Alterações"];

let sequence = 0;
function sale(spec) {
  sequence += 1;
  const n = sequence;
  const protocol = spec.protocol || "2-" + (80000 + n);
  const gsm = spec.gsm || gsmOf(n);
  const document = spec.cpf || cpf(n);
  const date = spec.date || "10/11/2026";
  const contract = spec.contract === undefined ? contractOf(n) : spec.contract;
  const name = spec.name || "Cliente Ficticio " + String(n).padStart(3, "0");
  const ds = (spec.datasys || []).map(item => [
    "PV" + n, item.protocol || protocol, item.date || date, item.gsm ?? gsm, name, item.cnpj ? "" : (item.cpf || document),
    item.cnpj || "", "LOJA TESTE CENTRO", "Vendedor Ficticio", item.operation || "", item.modality || "", item.plan || "",
    item.stock || "", item.type || "", item.code || "", item.description || "", item.serial || "", item.contract ?? contract,
    item.orderType || "Venda", item.fidelityPlan || ""
  ]);
  const th = (spec.thalles || []).map((item, index) => [
    item.packageId || "PKG-F" + n + "-" + index, item.protocol || protocol, item.gsm ?? gsm, item.cpf || document,
    item.operation || "", item.plan || "", item.imei || "", item.accessorySerial || "", item.status ?? "green",
    "LOJA TESTE CENTRO", item.contract ?? contract, item.date || "2026-11-10 10:00:00", item.history || ""
  ]);
  return { n, name, gsm, protocol, document, ds, th, sheet: spec.sheet };
}
function run(sales, options = {}) {
  const datasys = [DS, ...sales.flatMap(item => item.ds)];
  const original = [TH, ...sales.flatMap(item => item.sheet === "copy" ? [] : item.th)];
  const thallesSheets = [{ sheetName: "Original", matrix: original }];
  const copies = options.copySheet || [];
  if (copies.length) thallesSheets.push({ sheetName: "Cópia", matrix: [TH, ...copies] });
  const audit = Engine.runAudit({ datasysSheet: { sheetName: "relPlanilhaVendasTimExport", matrix: datasys }, thallesSheets });
  if (options.cbcf) applyCbcf(audit.results, options.cbcf);
  return audit;
}
// CBCF SIMULADO: grava a decisão por venda como o agente devolveria (não é homologação real).
function applyCbcf(results, statusForSale) {
  Match.filterEligibleCbcfSales(results).forEach(row => {
    const spec = typeof statusForSale === "function" ? statusForSale(row) : statusForSale;
    if (!spec) return;
    const { status, evidence } = typeof spec === "string" ? { status: spec } : spec;
    row.cbcfSaleCheck = { status, label: "CBCF simulado: " + status, ...(evidence ? { evidence } : {}) };
    row.cbcf = Match.isCbcfApprovalStatus(status) ? "yes" : Match.isFidelityNotCreatedStatus(status) ? "no" : "pending";
  });
}
const neverCbcf = () => { throw new Error("esta venda não pode ser enviada ao CBCF"); };
const byName = (audit, item) => audit.results.filter(row => row.customer === item.name);
function only(audit, item) {
  const rows = byName(audit, item);
  assert.equal(rows.length, 1, item.name + ": esperado 1 resultado, obtido " + rows.length);
  return rows[0];
}
const state = row => Engine.resultState(row, {});
const category = row => state(row).category;

const ATIV = { operation: "ATIV_POS_FAT", modality: "Ativação Pós-pago", plan: "TIM Black" };
const TH_ATIV = { operation: "Ativação", plan: "TIM Black" };
const DEVICE = n => ({ operation: "VENDA_APARELHO", modality: "Venda de aparelho", stock: "APARELHOS", type: "AP", description: "SMARTPHONE FICTICIO", serial: imeiOf(n) });
const TH_DEVICE = n => ({ operation: "Venda de aparelho", imei: imeiOf(n) });
const ACCESSORY = { operation: "VENDA_ACESSORIO", modality: "Venda de acessório", stock: "ACESSORIOS", type: "AC", code: TIM_ACCESSORY_CODE, description: "ACESSORIO TIM", serial: "ACS-FIC-01" };
const TH_ACCESSORY = { operation: "Venda de acessório", accessorySerial: "ACS-FIC-01" };
const IN_WINDOW = { status: "fidelity_in_window", evidence: { associationMethod: "exact_contract", contractType: "mobile", windowStart: "2026-11-10",
  windowEnd: "2026-11-24", fidelityStart: "2026-11-12", fidelityDay: 3, fidelityReason: "Fidelização de plano", consultedOn: "2026-12-16" } };

const cases = [];
const test = (id, title, fn) => cases.push({ id, title, fn });

// ---------------------------------------------------------------------------
// 2.1 Dependentes
// ---------------------------------------------------------------------------
test("T01", "Dependente conciliado (portabilidade dependente × ativação pós) é aprovado sem CBCF; nome de plano diferente não reprova", () => {
  const s = sale({ datasys: [{ operation: "PORT_POS", modality: "PORTABILIDADE DEPENDENTE FAMÍLIA", plan: "TIM BLACK DEPENDENTE" }],
    thalles: [{ operation: "ativ_pos_fat", plan: "PLANO FAMILIA DEP 2.0" }] });
  const audit = run([s], { cbcf: neverCbcf });
  const row = only(audit, s);
  assert.equal(row.transactionMatched, true, "vinculado pelo protocolo");
  assert.equal(row.cbcfRequired, false, "dependente não vai ao CBCF");
  assert.deepEqual(row.errors, [], "diferença de nomenclatura não é erro");
  assert.equal(row.fieldChecks.planStatus, "diverge");
  assert.equal(row.planNamingNote, true);
  assert.equal(category(row), "released");
  assert.match(Match.describeAuditResult(row).reason, /nomenclatura diferente/);
});
test("T02", "Dependente sem fidelização no CBCF continua aprovado: não é consultado e não gera erro de fidelidade", () => {
  const s = sale({ datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [{ operation: "Ativação", plan: "TIM Black Dependente" }] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.cbcfRequired, false);
  assert.equal(Match.filterEligibleCbcfSales(audit.results).length, 0);
  row.cbcfSaleCheck = { status: "no_fidelity_rows", label: "sem fidelização" };
  assert.equal(category(row), "released", "status CBCF não afeta venda que não exige CBCF");
  const missingThalles = sale({ datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [] });
  const audit2 = run([missingThalles]);
  assert.equal(category(only(audit2, missingThalles)), "error", "dependente deve constar no Thalles (Sem pacote no Thalles)");
});

// ---------------------------------------------------------------------------
// 2.2 / 2.3 Vendas só Datasys
// ---------------------------------------------------------------------------
const datasysOnly = (id, title, item, reason) => test(id, title, () => {
  const s = sale({ datasys: [item], thalles: [] });
  const audit = run([s], { cbcf: neverCbcf });
  const row = only(audit, s);
  assert.equal(row.auditPath, "datasys_only");
  assert.equal(row.datasysOnlyReason, reason);
  assert.equal(row.cbcfRequired, false);
  assert.equal(row.documentationRequired, false);
  assert.deepEqual(row.errors, [], "sem erro de documentação ou fidelidade");
  assert.equal(category(row), "released");
  assert.equal(Engine.summarizeResults(audit.results).total, 1, "conta no total de vendas");
  return { audit, row };
});
datasysOnly("T03", "Express conta como venda, sem Thalles e sem CBCF", { operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }, "plano_express_fit");
datasysOnly("T04", "Controle Fit conta como venda, sem Thalles e sem CBCF", { operation: "ATIV_CONT_FAT", modality: "Ativação", plan: "TIM Controle Fit" }, "plano_express_fit");
test("T05", "Aparelho pré-pago da aba Diversos conta sem Thalles e CBCF; ICCID (8955…) não é tratado como IMEI", () => {
  const s = sale({ datasys: [{ ...DEVICE(1), operation: "", modality: "APARELHO | ACESSÓRIOS  | GARANTIA/SEGURO", serial: iccidOf(5) }], thalles: [] });
  const audit = run([s], { cbcf: neverCbcf });
  const row = only(audit, s);
  assert.equal(row.datasysOnlyReason, "aparelho_pre_diversos");
  assert.equal(category(row), "released");
  assert.equal(Match.classifySerialIdentifier(iccidOf(5), "aparelho"), "iccid");
  assert.equal(Match.classifySerialIdentifier(imeiOf(5), "aparelho"), "imei");
  const report = Report.saleRow(row, {});
  assert.equal(report[Report.SALE_HEADERS.indexOf("IMEI do aparelho")], "", "ICCID não aparece como IMEI");
  assert.equal(report[Report.SALE_HEADERS.indexOf("ICCID")], iccidOf(5));
});
test("T05b", "Aparelho + acessório TIM no mesmo pedido: um registro, produtos listados, nunca aprovado nem reprovado pela fidelização", () => {
  const s = sale({ datasys: [DEVICE(2), ACCESSORY], thalles: [TH_DEVICE(2), TH_ACCESSORY] });
  const audit = run([s], { cbcf: "no_fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.productBundle, true);
  assert.equal(row.products.length, 2, JSON.stringify(row.products));
  assert.equal(category(row), "pending", "sem erro de fidelidade enquanto a regra não for definida");
  const approved = run([s], { cbcf: IN_WINDOW });
  assert.equal(category(only(approved, s)), "pending", "nunca aprovado automaticamente");
  assert.match(state(only(approved, s)).label, /Aparelho \+ acessório/);
});

// ---------------------------------------------------------------------------
// 2.4 Validação do Thalles
// ---------------------------------------------------------------------------
test("T06", "Pacote green com documentação liberada e fidelização na janela: aprovado", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: "10/11/2026 10:05 - Documento liberado, Contrato de adesão" }] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(row.greenConfirmed, true);
  assert.equal(row.documentNotSentGreen, false);
  assert.equal(state(row).label, "Aprovada na auditoria");
});
test("T07", "Documentação não enviada: green com registro de não envio fica pendente; pacote reprovado com o registro é erro", () => {
  const green = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: "10/11/2026 10:05 - documento do cliente não enviado" }] });
  const red = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "red", history: "10/11/2026 10:05 - documento do cliente não enviado" }] });
  const audit = run([green, red], { cbcf: IN_WINDOW });
  assert.equal(only(audit, green).documentNotSentGreen, true);
  assert.equal(category(only(audit, green)), "pending", "green sem documentação comprovada não aprova");
  assert.equal(state(only(audit, green)).label, "Pacote green com documentação não enviada no histórico — conferir");
  assert.equal(category(only(audit, red)), "error");
  assert.equal(state(only(audit, red)).label, "Documentação não enviada");
  // Contrato do Datasys ausente no pacote (campo vazio) não é erro por si só.
  const empty = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, contract: "" }] });
  const audit2 = run([empty], { cbcf: IN_WINDOW });
  assert.equal(category(only(audit2, empty)), "pending");
  assert.deepEqual(only(audit2, empty).errors, []);
});
test("T08", "Pacote localizado mas não aprovado fica pendente (não é aprovado pela existência); reprovado é erro", () => {
  const items = ["Pending", "AbandonedAPP", "DISABLED", ""].map(status => sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status }] }));
  const red = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "black" }] });
  const audit = run([...items, red], { cbcf: IN_WINDOW });
  items.forEach(item => {
    assert.equal(category(only(audit, item)), "pending", item.name);
    assert.equal(state(only(audit, item)).label, "Pacote não aprovado no Thalles");
    assert.match(Match.describeAuditResult(only(audit, item)).reason, /não aprovado no Thalles/);
  });
  assert.equal(category(only(audit, red)), "error");
  assert.equal(state(only(audit, red)).label, "Pacote reprovado no Thalles");
});

// ---------------------------------------------------------------------------
// 2.5–2.8 CBCF (classificação da decisão do agente)
// ---------------------------------------------------------------------------
test("T09", "Datasys 'Fidelização Plano = NÃO' não dispensa a consulta CBCF", () => {
  const s = sale({ datasys: [{ ...ATIV, fidelityPlan: "NÃO" }], thalles: [TH_ATIV] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.cbcfRequired, true);
  assert.equal(Match.filterEligibleCbcfSales(audit.results).length, 1, "vai ao CBCF");
  assert.equal(category(row), "pending", "sem consulta não é aprovado");
});
test("T10", "Fidelização antiga ou com motivo incompatível não aprova", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const old = run([s], { cbcf: { status: "no_fidelity_in_window", evidence: { windowStart: "2026-11-10", windowEnd: "2026-11-24", latestFidelityStart: "2025-03-01", latestFidelityReason: "Plano", consultedOn: "2026-12-16" } } });
  assert.equal(category(only(old, s)), "error");
  assert.match(Report.cbcfDecisionEvidence(only(old, s)), /fidelização mais recente: 01\/03\/2025/);
  const incompatible = run([s], { cbcf: "fidelity_reason_unverified" });
  assert.equal(category(only(incompatible, s)), "pending", "motivo não comprovado: pendente, nunca aprovado");
  const legacy = run([s], { cbcf: "fidelity_active_on_sale_date" });
  assert.equal(category(only(legacy, s)), "pending", "vigência na data (regra antiga) não aprova");
});
test("T11", "Fidelização compatível iniciada em até 15 dias aprova e a evidência vai para o relatório", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(category(row), "released");
  const evidence = Report.saleRow(row, {})[Report.SALE_HEADERS.indexOf("Evidência CBCF (contrato, início e motivo)")];
  assert.match(evidence, /janela 10\/11\/2026 a 24\/11\/2026/);
  assert.match(evidence, /início 12\/11\/2026 \(dia 3\)/);
  assert.match(evidence, /motivo: Fidelização de plano/);
  assert.match(evidence, /consulta em 16\/12\/2026/);
});
test("T12", "Último dia aceito (dia 15) aprova", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, fidelityStart: "2026-11-24", fidelityDay: 15 } } });
  assert.equal(category(only(audit, s)), "released");
  assert.match(Report.cbcfDecisionEvidence(only(audit, s)), /dia 15/);
});
test("T13", "Fora da janela é erro só com a janela encerrada; janela aberta fica pendente e será reconsultada", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const outside = run([s], { cbcf: "no_fidelity_in_window" });
  assert.equal(category(only(outside, s)), "error");
  assert.equal(state(only(outside, s)).label, "Erro de fidelidade — não criada em até 15 dias");
  const open = run([s], { cbcf: "fidelity_window_open" });
  assert.equal(category(only(open, s)), "pending");
  assert.equal(Match.cbcfNeedsQuery(only(open, s)), true, "retomada consulta de novo depois do prazo");
  assert.equal(Match.cbcfNeedsQuery(only(outside, s)), false, "decisão final não é reconsultada");
});
test("T14", "Sem contrato pelo GSM: sem busca completa por CPF não há erro (CPF com cadastro fica pendente)", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  for (const status of ["person_search_missing", "person_records_unlinked", "person_search_incomplete", "search_result_unrecognized"]) {
    const audit = run([s], { cbcf: status });
    assert.equal(category(only(audit, s)), "pending", status);
  }
  // O CPF segue para o agente no lote (busca obrigatória quando o GSM não tem contrato).
  assert.equal(Match.filterEligibleCbcfSales(run([s]).results)[0].cpfCnpj, s.document);
});
test("T15", "Sem contrato depois da busca completa por GSM e CPF é erro de fidelidade", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: "no_contract_found" });
  const row = only(audit, s);
  assert.equal(category(row), "error");
  assert.equal(state(row).label, "Erro de fidelidade — sem contrato no CBCF (GSM e CPF)");
  assert.match(Match.describeAuditResult(row).reason, /busca completa por GSM e CPF/);
});
test("T16", "Falha técnica do CBCF fica pendente e pode ser retomada (nunca vira ausência)", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  for (const status of ["cbcf_lookup_error", "cbcf_not_queried", "fidelity_read_incomplete", "person_search_incomplete", "pending"]) {
    const audit = run([s], { cbcf: status });
    assert.equal(category(only(audit, s)), "pending", status);
    assert.equal(Match.cbcfNeedsQuery(only(audit, s)), true, status);
    assert.equal(Match.isFidelityNotCreatedStatus(status), false, status);
  }
});

// ---------------------------------------------------------------------------
// 2.9–2.11 Devolução, portabilidade e troca de plano
// ---------------------------------------------------------------------------
test("T17", "Devolução é ignorada: não conta, não vai ao Thalles/CBCF e aparece na lista de ignorados com o motivo", () => {
  const ret = sale({ datasys: [{ ...ACCESSORY, orderType: "Devolução" }], thalles: [] });
  const audit = run([ret], { cbcf: neverCbcf });
  assert.equal(byName(audit, ret).length, 0, "nunca entra como venda (nem aprovada nem erro)");
  assert.equal(audit.sourceSummary.ignoredReasons.devolucao, 1);
  const listed = audit.ignoredList.filter(item => item.reason === "devolucao");
  assert.equal(listed.length, 1);
  assert.match(listed[0].reasonLabel, /Devolução/);
  assert.equal(Engine.summarizeResults(audit.results).total, 0);
  // A aba Ignorados do Excel não leva nome, CPF ou telefone do cliente.
  const report = Report.buildTwoSourceReport({ results: audit.results, ignoredList: audit.ignoredList, sourceSummary: audit.sourceSummary });
  const ignoredSheet = report.sheets.find(sheet => sheet.name === "Ignorados");
  assert.equal(ignoredSheet.rows.length, audit.ignoredList.length);
  const flat = JSON.stringify(ignoredSheet.rows);
  [ret.name, ret.document, ret.gsm].forEach(value => assert.ok(!flat.includes(value), "dado pessoal fora da aba Ignorados"));
});
test("T18", "Portabilidade tem os mesmos requisitos da ativação (pacote green, documentação e CBCF)", () => {
  const port = { operation: "PORT_POS", modality: "Portabilidade", plan: "TIM Black" };
  const s = sale({ datasys: [port], thalles: [{ operation: "Portabilidade", plan: "TIM Black" }] });
  const waiting = run([s]);
  const row = only(waiting, s);
  assert.equal(row.cbcfRequired, true);
  assert.ok(row.documentationTypes.length >= 1, "documentação exigida");
  assert.equal(category(row), "pending");
  assert.equal(category(only(run([s], { cbcf: IN_WINDOW }), s)), "released");
  assert.equal(category(only(run([s], { cbcf: "no_fidelity_rows" }), s)), "error");
  const red = sale({ datasys: [port], thalles: [{ operation: "Portabilidade", plan: "TIM Black", status: "red" }] });
  assert.equal(category(only(run([red], { cbcf: IN_WINDOW }), red)), "error");
});
test("T19", "Troca de plano conta como venda e exige CBCF", () => {
  const s = sale({ datasys: [{ operation: "TRC_PLANO", modality: "Troca de plano", plan: "TIM Controle Smart" }], thalles: [{ operation: "Troca de plano", plan: "TIM Controle Smart" }] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(row.cbcfRequired, true);
  assert.equal(category(row), "released");
  assert.equal(Engine.summarizeResults(audit.results).total, 1);
});

// ---------------------------------------------------------------------------
// 2.12–2.15 Produtos e Fibra
// ---------------------------------------------------------------------------
test("T20", "Aparelho vendido na base: sem CBCF; com pacote green aprova; sem pacote fica pendente (regra a confirmar)", () => {
  const withPackage = sale({ datasys: [DEVICE(20)], thalles: [TH_DEVICE(20)] });
  const audit = run([withPackage], { cbcf: neverCbcf });
  assert.equal(only(audit, withPackage).cbcfRequired, false);
  assert.equal(category(only(audit, withPackage)), "released");
  const noPackage = sale({ datasys: [DEVICE(21)], thalles: [] });
  const audit2 = run([noPackage]);
  assert.equal(category(only(audit2, noPackage)), "pending");
  assert.equal(state(only(audit2, noPackage)).label, "Produto da base sem pacote no Thalles — regra a confirmar");
  assert.deepEqual(only(audit2, noPackage).errors, []);
});
test("T21", "Acessório TIM exige fidelização compatível: na janela aprova; motivo não comprovado fica pendente", () => {
  const s = sale({ datasys: [ACCESSORY], thalles: [TH_ACCESSORY] });
  const audit = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, fidelityReason: "Acessório TIM" } } });
  assert.equal(only(audit, s).cbcfRequired, true);
  assert.equal(only(audit, s).eligibleKind, "acessorio_tim");
  assert.equal(category(only(audit, s)), "released");
  assert.equal(category(only(run([s], { cbcf: "fidelity_reason_unverified" }), s)), "pending");
});
test("T22", "Acessório que não é da tabela TIM fica fora da auditoria", () => {
  const s = sale({ datasys: [{ ...ACCESSORY, code: "9990001", description: "CAPA GENERICA" }], thalles: [{ ...TH_ACCESSORY }] });
  const audit = run([s], { cbcf: neverCbcf });
  assert.equal(byName(audit, s).length, 0);
  assert.equal(audit.sourceSummary.ignoredReasons.acessorio_terceiro >= 1, true);
});
test("T23", "Fibra exige CBCF próprio e segue ao agente com o CPF (busca da conta de Fibra pelo documento)", () => {
  const s = sale({ datasys: [{ operation: "VENDA_FIBRA", modality: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }], thalles: [{ operation: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.eligibleKind, "fibra");
  assert.equal(row.cbcfRequired, true);
  assert.equal(Match.filterEligibleCbcfSales(audit.results)[0].cpfCnpj, s.document);
  const byDocument = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, associationMethod: "unique_fiber_row_by_document", contractType: "fiber", fidelityReason: "Fidelização Fibra" } } });
  assert.equal(category(only(byDocument, s)), "released");
  assert.match(Report.cbcfDecisionEvidence(only(byDocument, s)), /contrato Fibra \(única conta de Fibra do CPF\/CNPJ\)/);
});
test("T24", "Contrato móvel não aprova Fibra (pendente)", () => {
  const s = sale({ datasys: [{ operation: "VENDA_FIBRA", modality: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }], thalles: [{ operation: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }] });
  const audit = run([s], { cbcf: "contract_type_mismatch" });
  assert.equal(category(only(audit, s)), "pending");
  assert.equal(state(only(audit, s)).label, "Contrato de outro tipo (Fibra × móvel)");
});

// ---------------------------------------------------------------------------
// 2.16 / 2.17 Repetições e CNPJ
// ---------------------------------------------------------------------------
test("T25", "Duplicidade comprovada (mesmo ID de pacote, mesmos dados) conta uma vez, mantém a linha mais recente e preserva a outra", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-DUP-1", status: "Pending", date: "10/11/2026 09:00" }] });
  const newer = sale({ datasys: [], thalles: [{ ...TH_ATIV, packageId: "PKG-DUP-1", status: "green", date: "10/11/2026 15:30" }],
    protocol: s.protocol, gsm: s.gsm, cpf: s.document, contract: s.ds[0][DS.indexOf("Número do Contrato")] });
  const audit = run([s], { cbcf: IN_WINDOW, copySheet: newer.th });
  const row = only(audit, s);
  assert.equal(row.thallesRowCount, 1, "o pacote conta uma vez");
  assert.equal(row.greenConfirmed, true, "a linha mais recente (green) foi mantida");
  assert.equal(audit.duplicateRecords.length, 1, "a outra linha fica preservada como evidência");
  assert.equal(audit.duplicateRecords[0].keptMostRecent, true);
  assert.equal(audit.duplicateRecords[0].sourceSheet, "Original");
  assert.equal(category(row), "released");
  assert.equal(Engine.summarizeResults(audit.results).total, 1);
});
test("T26", "Duas vendas legítimas do mesmo CPF/GSM contam as duas; repetição sem prova fica pendente sem eliminar nada", () => {
  const first = sale({ datasys: [DEVICE(26)], thalles: [TH_DEVICE(26)] });
  const second = sale({ gsm: first.gsm, cpf: first.document, name: "Cliente Ficticio 026b",
    datasys: [{ operation: "TRC_PLANO", modality: "Troca de plano", plan: "TIM Controle Smart" }], thalles: [{ operation: "Troca de plano", plan: "TIM Controle Smart" }] });
  const audit = run([first, second], { cbcf: IN_WINDOW });
  assert.equal(audit.results.length, 2);
  assert.ok(audit.results.every(row => !row.possibleDuplicate), "operações diferentes não são repetição");
  assert.equal(Engine.summarizeResults(audit.results).released, 2);
  // Mesmo GSM, plano, operação e data em pedidos diferentes, sem prova: os dois ficam pendentes.
  const a = sale({ datasys: [{ operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }], thalles: [] });
  const b = sale({ gsm: a.gsm, cpf: a.document, name: "Cliente Ficticio repetido",
    datasys: [{ operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }], thalles: [] });
  const repeated = run([a, b]);
  assert.equal(repeated.results.length, 2, "nada é eliminado sem prova");
  repeated.results.forEach(row => {
    assert.equal(row.possibleDuplicate, true);
    assert.equal(category(row), "pending");
  });
  assert.equal(repeated.sourceSummary.possibleDuplicates, 2);
});
test("T26b", "Venda para CNPJ nunca é tratada como venda normal de CPF (pendente para classificação)", () => {
  const s = sale({ datasys: [{ ...ATIV, cnpj: cnpj(1) }], thalles: [{ ...TH_ATIV, cpf: cnpj(1) }] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(row.cnpjSale, true);
  assert.equal(category(row), "pending");
  assert.equal(state(row).label, "Venda para CNPJ — aguardando classificação da gerência");
});

// ---------------------------------------------------------------------------
// Etapa 5 / 6 Respostas atrasadas e histórico
// ---------------------------------------------------------------------------
test("T27", "Resposta CBCF de outra auditoria ou de lote antigo não altera a auditoria aberta", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const auditA = run([s]);
  const auditB = run([s]);
  const idA = "audit-A", idB = "audit-B";
  const sameId = only(auditA, s).id;
  assert.equal(only(auditB, s).id, sameId, "IDs de venda se repetem entre auditorias");
  const response = { auditId: idA, batchId: "lote-1", consultedOn: "2026-12-16",
    results: [{ item: 1, status: "completed", contracts: [] }], saleChecks: [{ saleId: sameId, status: "no_fidelity_in_window", label: "x" }] };
  // A auditoria aberta agora é a B: a resposta pedida pela A é descartada sem alterar nada.
  const targetB = { auditId: idB, batchId: "lote-9", results: auditB.results, cbcfByGsm: {} };
  const before = JSON.stringify(auditB.results);
  assert.deepEqual(Engine.applyCbcfBatchResponse(targetB, response, { auditId: idA, batchId: "lote-1", gsms: [s.gsm], saleIds: [sameId] }),
    { applied: false, reason: "stale_request" });
  assert.equal(JSON.stringify(auditB.results), before);
  assert.deepEqual(targetB.cbcfByGsm, {});
  // Mesma auditoria, mas lote antigo (um lote mais novo já começou): descartada.
  const targetA = { auditId: idA, batchId: "lote-2", results: auditA.results, cbcfByGsm: {} };
  assert.equal(Engine.applyCbcfBatchResponse(targetA, response, { auditId: idA, batchId: "lote-1", gsms: [s.gsm], saleIds: [sameId] }).reason, "stale_request");
  // Resposta que devolve outro identificador: descartada.
  const current = { auditId: idA, batchId: "lote-1", results: auditA.results, cbcfByGsm: {} };
  assert.equal(Engine.applyCbcfBatchResponse(current, { ...response, batchId: "lote-0" }, { auditId: idA, batchId: "lote-1", gsms: [s.gsm], saleIds: [sameId] }).reason, "mismatched_response");
  assert.equal(only(auditA, s).cbcfSaleCheck.status, "pending");
  // Resposta correta: aplica só às vendas enviadas no lote.
  const outcome = Engine.applyCbcfBatchResponse(current, response, { auditId: idA, batchId: "lote-1", gsms: [s.gsm], saleIds: [sameId] });
  assert.equal(outcome.applied, true);
  assert.equal(only(auditA, s).cbcfSaleCheck.status, "no_fidelity_in_window");
  assert.equal(only(auditA, s).cbcfSaleCheck.consultedOn, "2026-12-16");
  assert.equal(only(auditB, s).cbcfSaleCheck.status, "pending", "a outra auditoria continua intacta");
  const other = { auditId: idA, batchId: "lote-3", results: auditA.results, cbcfByGsm: {} };
  Engine.applyCbcfBatchResponse(other, { ...response, batchId: "lote-3", saleChecks: [{ saleId: sameId, status: "fidelity_in_window", label: "y" }] },
    { auditId: idA, batchId: "lote-3", gsms: [s.gsm], saleIds: [] });
  assert.equal(only(auditA, s).cbcfSaleCheck.status, "no_fidelity_in_window", "venda fora do lote não é alterada");
});
test("T28", "Auditoria concluída permanece no histórico: reaberta com regras novas mostra o resultado gravado e não é alterada", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: IN_WINDOW });
  Engine.freezeResultStates(audit.results, {});
  const stored = { id: "audit-hist", status: "complete", schemaVersion: Engine.SCHEMA_VERSION, rulesVersion: "2026.11.01-r1",
    results: audit.results, cbcfByGsm: {}, sourceSummary: audit.sourceSummary, ignoredList: audit.ignoredList };
  const snapshot = JSON.stringify(stored);
  const migrated = Engine.migrateAuditRecord(stored);
  assert.equal(JSON.stringify(stored), snapshot, "o registro gravado não é modificado");
  assert.equal(migrated.rulesOutdated, true);
  const row = migrated.results[0];
  assert.equal(row.useFrozenState, true);
  // Mesmo que a regra atual classificasse diferente, o histórico mostra o resultado da época.
  row.cbcfSaleCheck = { status: "fidelity_active_on_sale_date", label: "regra antiga" };
  assert.equal(Engine.resultState(row, {}).label, "Aprovada na auditoria");
  assert.equal(Engine.resultState(row, {}).frozen, true);
  assert.equal(Engine.summarizeResults(migrated.results).released, 1);
  // Registro antigo sem resultado gravado: recalculado só para exibição e contado como tal.
  const legacy = Engine.migrateAuditRecord({ ...JSON.parse(snapshot), results: JSON.parse(snapshot).results.map(({ frozenState, ...rest }) => rest) });
  assert.equal(legacy.frozenStatesMissing, 1);
  // Auditoria com as regras atuais continua sendo avaliada normalmente (pode ser retomada).
  const current = Engine.migrateAuditRecord({ ...JSON.parse(snapshot), rulesVersion: Engine.RULES_VERSION });
  assert.equal(current.rulesOutdated, false);
  assert.equal(current.results[0].useFrozenState, false);
});

// ---------------------------------------------------------------------------
// Totais (etapa 6): ignorados fora, Express dentro, soma fecha
// ---------------------------------------------------------------------------
test("X01", "Totais: devolução e acessório de terceiro fora; Express e dependente dentro; aprovadas + erros + pendentes = total", () => {
  const items = [
    sale({ datasys: [{ ...ACCESSORY, orderType: "Devolução" }], thalles: [] }),
    sale({ datasys: [{ ...ACCESSORY, code: "9990001", description: "CAPA GENERICA" }], thalles: [] }),
    sale({ datasys: [{ operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }], thalles: [] }),
    sale({ datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [{ operation: "Ativação", plan: "TIM Black Dependente" }] }),
    sale({ datasys: [ATIV], thalles: [TH_ATIV] })
  ];
  const audit = run(items, { cbcf: IN_WINDOW });
  const summary = Engine.summarizeResults(audit.results);
  assert.equal(summary.total, 3);
  assert.equal(summary.released + summary.error + summary.pending, summary.total);
  assert.equal(summary.released, 3);
  assert.ok(audit.ignoredList.length >= 2);
  const report = Report.buildTwoSourceReport({ results: audit.results, ignoredList: audit.ignoredList, sourceSummary: audit.sourceSummary });
  const resumo = Object.fromEntries(report.sheets[0].rows);
  assert.equal(resumo["Vendas auditadas (após exclusões)"], 3);
  assert.equal(resumo["Vendas só Datasys (Express/Controle Fit, aparelho pré da aba Diversos)"], 1);
});

// ---------------------------------------------------------------------------
let passed = 0;
for (const item of cases) {
  try {
    item.fn();
    passed += 1;
    console.log("ok   " + item.id.padEnd(4) + " " + item.title);
  } catch (error) {
    console.log("FAIL " + item.id.padEnd(4) + " " + item.title + "\n     " + String(error.message).split("\n").slice(0, 6).join("\n     "));
  }
}
console.log(passed + "/" + cases.length + " cenários das regras oficiais passaram.");
if (passed !== cases.length) process.exit(1);
console.log("Official management rules tests passed.");
