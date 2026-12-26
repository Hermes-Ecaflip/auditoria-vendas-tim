// REGRAS OFICIAIS DA GERÊNCIA (PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md): cenários T01–T28 no motor JS.
// A avaliação da janela de 15 dias e do motivo da fidelização (feita pelo agente CBCF) está em
// tests/test_regras_gerencia_cbcf.py; aqui fica a classificação, os totais, o Excel e o histórico.
// Todos os dados são fictícios e gerados neste arquivo: CPF/CNPJ com dígito verificador INVÁLIDO de propósito
// (nunca coincidem com um documento real), telefones 61 9 0000-xxxx, IMEI/ICCID sintéticos com dígito de Luhn,
// contratos 70xxxxxx. O verificador scripts/check_sensitive_data.py confere essa convenção no CI.
"use strict";

const assert = require("node:assert/strict");
const Engine = require("../src/audit-engine.js");
const Match = require("../src/audit-match.js");
const Report = require("../src/audit-report.js");

// ---------------------------------------------------------------------------
// Geradores de dados fictícios
// ---------------------------------------------------------------------------
// O primeiro dígito verificador é deslocado (+1) de propósito: o documento fica INVÁLIDO e não existe.
function cpf(n) {
  const base = String(900000000 + n).slice(-9).split("").map(Number);
  const dv = digits => { const sum = digits.reduce((acc, d, i) => acc + d * (digits.length + 1 - i), 0); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base);
  return base.join("") + ((d1 + 1) % 10) + dv([...base, d1]);
}
function cnpj(n) {
  const base = ("900000" + String(n).padStart(2, "0") + "0001").split("").map(Number);
  const dv = (digits, weights) => { const r = digits.reduce((acc, d, i) => acc + d * weights[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return base.join("") + ((d1 + 1) % 10) + dv([...base, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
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

// Regra 4: pacote aprovado (green) só comprova a venda com registro de envio da documentação. Por padrão o pacote
// green fictício traz "Documento liberado" no histórico; os cenários sem registro passam history: "".
const DOC_RELEASED = "alterado por Analista Ficticio em 10/11/2026 10:05 Documento liberado, Contrato de adesão sem pendência";
const defaultHistory = status => String(status).toLowerCase() === "green" ? DOC_RELEASED : "";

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
    "LOJA TESTE CENTRO", item.contract ?? contract, item.date || "2026-11-10 10:00:00", item.history ?? defaultHistory(item.status ?? "green")
  ]);
  return { n, name, gsm, protocol, document, ds, th, sheet: spec.sheet };
}
function run(sales, options = {}) {
  const datasys = [DS, ...sales.flatMap(item => item.ds)];
  const original = [TH, ...sales.flatMap(item => item.sheet === "copy" ? [] : item.th)];
  const thallesSheets = [{ sheetName: "Original", matrix: original }];
  const copies = options.copySheet || [];
  if (copies.length) thallesSheets.push({ sheetName: "Cópia", matrix: [TH, ...copies] });
  const audit = Engine.runAudit({ datasysSheet: { sheetName: "relPlanilhaVendasTimExport", matrix: datasys }, thallesSheets,
    ...(options.policy ? { policy: { documentation: options.policy } } : {}) });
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
  assert.equal(category(only(audit2, missingThalles)), "error", "dependente deve constar no Thalles (Documentação não enviada)");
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
  const s = sale({ datasys: [{ ...DEVICE(1), operation: "", modality: "APARELHO | ACESSÓRIOS  | GARANTIA/SEGURO", plan: "TIM PRÉ TOP", serial: iccidOf(5) }], thalles: [] });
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
  assert.equal(state(only(audit, green)).label, "Pacote aprovado, mas o histórico do Thalles registra documentação não enviada — conferir");
  assert.equal(category(only(audit, red)), "error");
  assert.equal(state(only(audit, red)).label, "Anomalia definitiva no Thalles");
  // Pacote green sem número de contrato e contrato do Datasys fora do Thalles: a venda não gerou contrato no
  // Thalles — erro (decisão do responsável, 17/12/2026).
  const empty = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, contract: "" }] });
  const audit2 = run([empty], { cbcf: IN_WINDOW });
  assert.equal(category(only(audit2, empty)), "error");
  assert.equal(state(only(audit2, empty)).label, "Contrato não gerado no Thalles");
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
  assert.equal(state(only(audit, red)).label, "Fraude no Thalles");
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
test("T20", "Aparelho vendido na base: sem fidelização do aparelho é erro (decisão de 24/12/2026); sem pacote é erro (17/12/2026)", () => {
  const withPackage = sale({ datasys: [DEVICE(20)], thalles: [TH_DEVICE(20)] });
  const audit = run([withPackage], { cbcf: IN_WINDOW });
  assert.equal(only(audit, withPackage).cbcfRequired, true);
  assert.equal(category(only(audit, withPackage)), "released");
  assert.equal(state(only(run([withPackage]), withPackage)).label, "Aguardando consulta CBCF");
  ["no_fidelity_rows", "no_fidelity_in_window", "fidelity_reason_incompatible"].forEach(status => {
    const row = only(run([withPackage], { cbcf: status }), withPackage);
    assert.deepEqual([category(row), state(row).label], ["error", "Produto sem fidelidade"], status);
    assert.match(Match.describeAuditResult(row).reason, /^Produto sem fidelidade — /);
  });
  assert.equal(category(only(run([withPackage], { cbcf: "fidelity_window_open" }), withPackage)), "pending", "prazo de 15 dias aberto");
  // Linha Dependente e Express não geram fidelização: só falta o CBCF confirmar que o plano é esse mesmo.
  ["TIM BLACK DEPENDENTE", "TIM BLACK A EXPRESS 5.1"].forEach((plan, index) => {
    const exempt = sale({ datasys: [{ ...DEVICE(60 + index), plan }], thalles: [TH_DEVICE(60 + index)] });
    const row = only(run([exempt], { cbcf: neverCbcf }), exempt);
    assert.deepEqual([row.cbcfRequired, state(row).label], [false, WAITING_PLAN], plan);
    assert.ok(Match.isDeviceLookup(row), "a data continua sendo procurada, só como informação");
  });
  const noPackage = sale({ datasys: [DEVICE(21)], thalles: [] });
  const audit2 = run([noPackage]);
  assert.equal(category(only(audit2, noPackage)), "error");
  assert.equal(state(only(audit2, noPackage)).label, "Documentação não enviada");
  assert.equal(only(audit2, noPackage).missingRecordFrom, "sem_pacote_produto_base");
});
const WAITING_PLAN = "Aguardando o CBCF confirmar o plano da linha";
// Resposta simulada do CBCF para um produto: o plano da linha (Plano Tarifário) e a conferência da fidelização.
// fidelities: [aba, motivo, criação, finalização].
const answerPlan = (audit, row, tariffPlan, status, extra = {}, fidelities = [], contractStatus = "completed") => Engine.applyCbcfBatchResponse({ auditId: "a", batchId: "b", results: audit.results, cbcfByGsm: {} },
  { consultedOn: "2026-12-30", results: [{ item: 1, status: "completed", contracts: tariffPlan === null ? [] : [{ contractType: "mobile", status: contractStatus, tariffPlan, matchedSaleIds: [String(row.id)],
      fidelities: Object.fromEntries(["current", "terminated"].map(tab => [tab, [{ rows: fidelities.filter(item => item[0] === tab).map(([, reason, start, finished]) =>
        ({ Categoria: "Benefício", Motivo: reason, "Criação": start, "Detalhes da fidelização": { "Data de Finalização": finished || "" } })) }]])) }], ...extra }],
    saleChecks: [{ saleId: String(row.id), status, label: "teste" }] }, { auditId: "a", batchId: "b", gsms: [String(row.gsm).replace(/\D/g, "")], saleIds: [String(row.id)] });
test("T20d", "Produto lançado em Dependente/Express: o CBCF confirma o plano verdadeiro da linha (decisão de 24/12/2026)", () => {
  const launch = (n, plan = "TIM BLACK DEPENDENTE") => { const item = sale({ datasys: [{ ...DEVICE(n), plan }], thalles: [{ ...TH_DEVICE(n), plan }] }), audit = run([item]); return [audit, only(audit, item)]; };
  const outcome = (plan, status, n = 110, ...more) => { const [audit, row] = launch(n); answerPlan(audit, row, plan, status, ...more); return row; };
  [["TIM BLACK DEPENDENTE", "TIM Black Dependente"], ["TIM MAIS D - DEPENDENTE", "TIM Mais D 9 0 Dependente"], ["TIM BLACK A EXPRESS 9.1", "TIM Black A Express 5 1"], ["TIM CONTROLE EXPRESS B", "TIM Controle B Express 5 1"]].forEach(([sold, plan]) => {
    const [audit, row] = launch(110, sold); answerPlan(audit, row, plan, "no_fidelity_rows");
    assert.deepEqual([row.cbcfRequired, state(row).label], [false, "Aprovada na auditoria"], sold + " x " + plan);
  });
  // Outro plano dependente: plano errado, sem cobrar a fidelização do produto.
  const other = outcome("TIM Mais C 9 0 Dependente", "no_fidelity_rows");
  assert.deepEqual([other.cbcfRequired, category(other), state(other).label], [false, "error", "Plano lançado errado"]);
  assert.match(Match.describeAuditResult(other).reason, /Nesse plano o produto não precisa de fidelização/);
  // No CBCF a linha é titular do Família: a venda passa a exigir a fidelização do produto.
  const wrong = outcome("TIM Black Familia 9 0", "no_fidelity_in_window");
  assert.deepEqual([wrong.cbcfRequired, category(wrong), state(wrong).label], [true, "error", "Plano lançado errado e produto sem fidelidade"]);
  assert.match(Match.describeAuditResult(wrong).reason, /lançada como TIM BLACK DEPENDENTE, mas no CBCF a linha é TIM Black Familia 9 0/);
  const loyal = outcome("TIM Black A 9 0", "fidelity_in_window");
  assert.deepEqual([category(loyal), state(loyal).label], ["error", "Plano lançado errado"], "erro mesmo com o produto fidelizado");
  assert.match(Match.describeAuditResult(loyal).reason, /TIM Black A 9 0 e não há mudança de plano depois da venda/);
  assert.equal(state(outcome("TIM Black A 9 0", "contract_cancelled")).label, "PROBLEMA: linha desativada no CBCF");
  // Venda em 10/11/2026. O cliente pode ter mudado de plano depois: vale o plano do dia da venda.
  const NEW = ["current", "Multa TIM Black", "28/11/2026"];
  [[[NEW, ["terminated", "Multa TIM Black Express", "10/11/2026", "28/11/2026"]], "Aprovada na auditoria", "o plano da venda está em Terminadas"],
    [[NEW], "Cliente mudou de plano depois da venda — conferir em Terminadas", "mudou depois e o plano da venda não aparece"],
    [[NEW, ["terminated", "Multa TIM Controle", "07/07/2026", "27/11/2026"]], "Plano lançado errado", "já era outro plano no dia da venda"],
    [[NEW, ["terminated", "Multa TIM Controle", "07/07/2025", "01/03/2026"]], "Cliente mudou de plano depois da venda — conferir em Terminadas", "plano encerrado antes da venda não prova"],
    [[NEW, ["terminated", "Multa TIM Controle", "07/07/2026"]], "Cliente mudou de plano depois da venda — conferir em Terminadas", "sem data de finalização não prova"],
    [[["current", "Multa TIM Black", "10/11/2026"]], "Plano lançado errado", "plano criado no dia da venda"],
    [[["current", "Multa Desc Aparelho", "12/11/2026"]], "Plano lançado errado", "fidelização do aparelho não é mudança de plano"]
  ].forEach(([fidelities, expected, why]) => assert.equal(state(outcome("TIM Black A 9 0", "fidelity_in_window", 110, {}, fidelities)).label, expected, why));
  assert.equal(state(outcome("TIM Black A 9 0", "fidelity_read_incomplete", 110, {}, [], "partial")).label, "Plano da linha não conferido no CBCF — conferir", "aba não lida: não dá erro");
  // Sem o plano na tela, ou com falha na consulta: nunca aprova nem reprova.
  [outcome("", "no_fidelity_rows"), outcome(null, "contract_not_matched")].forEach(row => assert.equal(state(row).label, "Plano da linha não conferido no CBCF — conferir"));
  const failed = outcome(null, "cbcf_lookup_error", 111, { status: "error" });
  assert.equal(state(failed).label, WAITING_PLAN);
  assert.ok(Match.deviceLookupMissing(failed), "falha técnica: continua no botão de retomar");
  // Consulta repetida depois da correção no CBCF volta a aprovar.
  const [audit, row] = launch(112);
  assert.equal(Engine.auditSituation([row]).missing, 1);
  answerPlan(audit, row, "TIM Black A 9 0", "no_fidelity_rows");
  answerPlan(audit, row, "TIM Black Dependente", "no_fidelity_rows");
  assert.deepEqual([row.cbcfRequired, state(row).label, Engine.auditSituation([row]).missing], [false, "Aprovada na auditoria", 0]);
});
test("T20e", "Produto de qualquer plano: a linha no CBCF precisa ser do plano lançado (decisão de 24/12/2026)", () => {
  const launch = (plan, extra = []) => { const item = sale({ datasys: [{ ...DEVICE(120), plan }, ...extra], thalles: [{ ...TH_DEVICE(120), plan }] }), audit = run([item]); return [audit, only(audit, item)]; };
  const outcome = (plan, tariff, fidelities = [], status = "fidelity_in_window", extra = []) => { const [audit, row] = launch(plan, extra); answerPlan(audit, row, tariff, status, {}, fidelities); return row; };
  // O número não conta; nome genérico ou cortado pelo relatório em 20 letras também não prova erro.
  [["TIM BLACK A 6.0", "TIM Black A 9 0"], ["TIM BLACK FAMÍLIA VIP 2.0", "TIM Black Família Vip"], ["TIM BLACK 2.0", "TIM Black 2 0 (Port In)"], ["TIM CONTROLE", "TIM Controle Redes Sociais 9 0"], ["TIM CONTROLE LIGAÇÕE", "TIM Controle Ligações Ilimitadas 9 0"]]
    .forEach(([plan, tariff]) => assert.equal(state(outcome(plan, tariff)).label, "Aprovada na auditoria", plan + " x " + tariff));
  // "É erro, tem que bater com o plano certo" (responsável, 24/12/2026): outro nome é outro plano, mesmo na mesma família.
  [["TIM BLACK FAMÍLIA PREMIUM 2.0", "TIM Black Família Vip"], ["TIM CONTROLE SMART 9.0", "TIM Controle Redes Sociais 9 0"], ["TIM BLACK FAMÍLIA VIP", "TIM Black Família 2 0"], ["TIM BLACK FAMÍLIA", "TIM Black Multi D 9 0"], ["TIM BLACK C HERO", "TIM Black C Ultra 9 0"], ["TIM BLACK A 6.0", "TIM Black A Light 9 0"]]
    .forEach(([plan, tariff]) => assert.equal(state(outcome(plan, tariff)).label, "Plano lançado errado", plan + " x " + tariff));
  const wrong = outcome("TIM BLACK A 6.0", "TIM Controle Smart 9 0");
  assert.deepEqual([category(wrong), state(wrong).label], ["error", "Plano lançado errado"]);
  assert.match(Match.describeAuditResult(wrong).reason, /lançada como TIM BLACK A 6\.0, mas no CBCF a linha é TIM Controle Smart 9 0/);
  assert.equal(state(outcome("TIM BLACK A 6.0", "TIM Controle Smart 9 0", [], "no_fidelity_in_window")).label, "Plano lançado errado e produto sem fidelidade");
  // O CBCF escreve o Família por extenso: Black no lugar de Black Família é outro plano, nos dois sentidos.
  assert.equal(state(outcome("TIM BLACK FAMÍLIA", "TIM Black A 9 0")).label, "Plano lançado errado");
  assert.equal(state(outcome("TIM BLACK A 6.0", "TIM Black Família Vip")).label, "Plano lançado errado");
  assert.equal(state(outcome("TIM BLACK A 6.0", "TIM Black Dependente")).label, "Plano lançado errado");
  // Todos os planos família dos relatórios são reconhecidos (lembrete do responsável, 24/12/2026).
  ["TIM Black Família 2 0", "TIM BLACK FAMILIA PLUS 2.0", "TIM Black Família Premium 2 0", "TIM BLACK FAMÍLIA VIP", "TIM BLACK FAMÍLIA C", "TIM BLACK MULTI A ONE 9.0", "TIM Black Multi C One 9 0", "TIM BLACK MULTI D 7 0", "TIM MAIS C", "TIM Mais D 9 0"]
    .forEach(plan => assert.ok(Match.planKinds(plan).includes("familia"), plan));
  ["TIM BLACK DEPENDENTE", "TIM Mais C 9 0 Dependente", "TIM MAIS D - DEPENDENTE"].forEach(plan => assert.deepEqual(Match.planKinds(plan), ["sem_fidelidade"], plan));
  assert.deepEqual([Match.planKinds("TIM MAIS CONTROLE C"), Match.planKinds("TIM BLACK PREMIUM 2.0")], [["controle"], ["black"]]);
  // Linha como nas telas do CBCF: aparelho e plano fidelizados no dia, Controle e outro desconto em Terminadas.
  const screen = [["current", "Fidelização Aparelho Pós Loja", "10/11/2026"], ["current", "Super Desc Fidel", "10/11/2026"],
    ["terminated", "Multa TIM Controle", "18/11/2024", "04/09/2025"], ["terminated", "Super Desc Fidel", "04/09/2025"]];
  assert.equal(state(outcome("TIM BLACK FAMÍLIA VIP 6.0", "TIM Black Família Vip", screen)).label, "Aprovada na auditoria");
  assert.equal(state(outcome("TIM CONTROLE", "TIM Black Família Vip", screen)).label, "Plano lançado errado", "o Controle terminou antes da venda");
  assert.equal(state(outcome("TIM BLACK FAMÍLIA", "TIM Black A 9 0", [["current", "Multa TIM Black", "07/07/2026"]])).label, "Plano lançado errado", "nada mudou depois da venda: vale o plano da tela");
  assert.equal(state(outcome("TIM BLACK FAMÍLIA VIP", "TIM Controle Smart 9 0", [["current", "Multa TIM Controle", "27/11/2026"], ["terminated", "Multa TIM Black", "07/07/2026", "27/11/2026"]])).label, "Aprovada na auditoria", "a multa de Black em Terminadas vale para o Família");
  // Venda em 10/11/2026; o cliente mudou de Controle para Black em 27/11 e o plano antigo ficou em Terminadas.
  const NOW = ["current", "Super Desc Fidel", "27/11/2026"], OLD = ["terminated", "Multa TIM Controle", "07/07/2026", "27/11/2026"];
  assert.equal(state(outcome("TIM CONTROLE SMART", "TIM Black A 9 0", [NOW, OLD])).label, "Aprovada na auditoria", "o plano da venda está em Terminadas");
  assert.equal(state(outcome("TIM BLACK FAMÍLIA", "TIM Black A 9 0", [NOW, OLD])).label, "Plano lançado errado", "no dia da venda era Controle");
  const unnamed = outcome("TIM CONTROLE SMART", "TIM Black A 9 0", [NOW, ["terminated", "Super Desc Fidel", "07/07/2026", "27/11/2026"]]);
  assert.equal(state(unnamed).label, "Aprovada na auditoria", "mudou depois da venda: nada prova erro");
  assert.match(Match.describeAuditResult(unnamed).reason, /mudou de plano depois da venda/);
  // Plano que o CBCF não mostra, ou de nome desconhecido, não atrapalha produto já fidelizado.
  ["", "TIM Beta"].forEach(tariff => assert.equal(state(outcome("TIM BLACK A 6.0", tariff)).label, "Aprovada na auditoria"));
  // Produto junto com troca de plano: até o fim do prazo o CBCF pode mostrar o plano antigo.
  const [audit, row] = launch("TIM BLACK A 6.0", [{ operation: "TROCA DE PLANO", modality: "TROCA DE PLANO", plan: "TIM BLACK A 6.0" }]);
  const answer = consultedOn => { answerPlan(audit, row, "TIM Controle Smart 9 0", "fidelity_in_window"); row.cbcfBatch.consultedOn = consultedOn; return state(row).label; };
  assert.equal(row.baseProduct, false);
  assert.equal(answer("2026-11-12"), "Plano ainda diferente no CBCF — consultar de novo depois dos 15 dias");
  assert.ok(Match.cbcfNeedsQuery(row) && Engine.auditSituation([row]).missing === 0);
  assert.equal(answer("2026-12-30"), "Plano lançado errado");
});
test("T20c", "Aparelho ou acessório em linha Dependente, Express ou Fit: exige Datasys e Thalles, sem fidelização (decisão de 24/12/2026)", () => {
  ["TIM BLACK DEPENDENTE", "TIM BLACK A EXPRESS 5.1", "TIM CONTROLE FIT MENSAL 1.0"].forEach((plan, index) => {
    const both = sale({ datasys: [{ ...DEVICE(80 + index), plan }], thalles: [{ ...TH_DEVICE(80 + index), plan }] });
    const noPackage = sale({ datasys: [{ ...DEVICE(84 + index), plan }], thalles: [] });
    const notLaunched = ["Venda de aparelho", "fid_base"].map((operation, n) => sale({ datasys: [], thalles: [{ ...TH_DEVICE(88 + 2 * index + n), operation, plan }] }));
    const audit = run([both, noPackage, ...notLaunched], { cbcf: neverCbcf });
    const label = item => audit.results.filter(row => row.protocol === item.protocol).map(row => state(row).label);
    assert.deepEqual(label(both), [WAITING_PLAN], plan);
    answerPlan(audit, only(audit, both), plan, "no_fidelity_rows");
    assert.deepEqual(label(both), ["Aprovada na auditoria"], plan);
    // Acessório: igual ao aparelho. Vendido junto com o plano, conta uma vez, pelo produto.
    const operation = { operation: "Ativação " + plan, modality: "Ativação " + plan, plan };
    [[{ ...ACCESSORY, ...operation }], [ACCESSORY, operation], [DEVICE(100 + index), operation]].forEach((datasys, n) => {
      const thalles = n === 2 ? TH_DEVICE(100 + index) : TH_ACCESSORY;
      const item = sale({ datasys, thalles: [{ ...thalles, plan }] }), one = run([item], { cbcf: neverCbcf }), row = only(one, item);
      assert.equal(state(row).label, WAITING_PLAN, plan + " " + n);
      answerPlan(one, row, plan, "no_fidelity_rows");
      assert.deepEqual([row.cbcfRequired, row.products.length, state(row).label], [false, 1, "Aprovada na auditoria"], plan + " " + n);
      assert.ok(Match.isDeviceLookup(row));
    });
    const noAccessoryPackage = sale({ datasys: [{ ...ACCESSORY, plan }], thalles: [] });
    assert.deepEqual([state(only(run([noAccessoryPackage]), noAccessoryPackage)).label], ["Documentação não enviada"], plan);
    assert.deepEqual(label(noPackage), ["Documentação não enviada"], plan);
    notLaunched.forEach(item => assert.deepEqual(label(item), ["Não lançada no Datasys"], plan));
  });
});
test("T20b", "Aparelho ou acessório vendido pela Fibra (Ultra Fibra): consulta pelo CPF, no contrato da Fibra", () => {
  const FIBER = { operation: "TROCA DE APARELHO ULTRA FIBRA", modality: "TROCA DE APARELHO ULTRA FIBRA", plan: "TIM FIBRA 1GB P 24" };
  const device = sale({ gsm: "", contract: "", datasys: [{ ...DEVICE(70), ...FIBER }], thalles: [{ ...TH_DEVICE(70), gsm: "" }] });
  const accessory = sale({ gsm: "", contract: "", datasys: [{ ...ACCESSORY, ...FIBER, operation: "TROCA DE ACESSORIO ULTRA FIBRA", modality: "TROCA DE ACESSORIO ULTRA FIBRA" }], thalles: [{ ...TH_ACCESSORY, gsm: "" }] });
  [device, accessory].forEach(item => {
    const row = only(run([item]), item);
    assert.deepEqual([row.fiberLine, row.cbcfRequired, Match.cbcfLookupIdentifier(row)], [true, true, "cpf"]);
    assert.equal(state(row).label, "Aguardando consulta CBCF", "sem telefone não trava: a busca é pelo CPF");
    assert.equal(Match.filterEligibleCbcfSales([row]).length, 1);
    assert.equal(state(only(run([item], { cbcf: "no_contract_found" }), item)).label, "Fibra não localizada no CBCF");
    assert.equal(state(only(run([item], { cbcf: "fidelity_reason_incompatible" }), item)).label, "Produto sem fidelidade");
  });
  const fiberCover = sale({ datasys: [{ ...ACCESSORY, description: "CAPA FIBRA DE CARBONO" }], thalles: [TH_ACCESSORY] });
  assert.equal(only(run([fiberCover]), fiberCover).fiberLine, undefined, "fibra na descrição do produto não é venda pela Fibra");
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
  // Mesmo GSM, plano, operação e data em pedidos diferentes (decisão de 17/12/2026): uma ocorrência segue a
  // auditoria normal e a outra fica marcada "Venda duplicada"; nenhuma linha é eliminada.
  const a = sale({ datasys: [{ operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }], thalles: [] });
  const b = sale({ gsm: a.gsm, cpf: a.document, name: "Cliente Ficticio repetido",
    datasys: [{ operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }], thalles: [] });
  const repeated = run([a, b]);
  assert.equal(repeated.results.length, 2, "nada é eliminado");
  repeated.results.forEach(row => assert.equal(row.possibleDuplicate, true));
  assert.deepEqual(repeated.results.map(row => state(row).label).sort(), ["Aprovada — Express/Controle Fit (sem Thalles e CBCF)", "Venda duplicada"]);
  assert.equal(repeated.results.filter(row => row.duplicateOccurrence).length, 1);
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
// MISSÃO 16/12/2026 — regras confirmadas (§3) e problemas B–G (§4). Dados fictícios; CBCF simulado.
// ---------------------------------------------------------------------------
const AT = (day, time) => "alterado por Analista Ficticio em " + day + "/11/2026 " + time + " ";
test("M01", "Regra 4 / item B (política estrita, opcional): seis estados do Thalles — só aprovado + documentação enviada aprova", () => {
  const sent = sale({ datasys: [ATIV], thalles: [TH_ATIV] });                                     // aprovado + doc enviada
  const noRecord = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: "" }] });                // aprovado sem informação conclusiva
  const emptyContract = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, contract: "", history: "" }] }); // contrato vazio
  const notSent = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: AT(10, "10:05") + "documento do cliente não enviado" }] });
  const notApproved = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "Pending" }] });       // não aprovado
  const missing = sale({ datasys: [ATIV], thalles: [] });                                            // inexistente
  const audit = run([sent, noRecord, emptyContract, notSent, notApproved, missing], { cbcf: IN_WINDOW, policy: "estrita" });
  assert.equal(only(audit, sent).documentationEvidence, "enviada");
  assert.equal(category(only(audit, sent)), "released");
  assert.equal(only(audit, noRecord).documentationEvidence, "sem_registro");
  assert.equal(state(only(audit, noRecord)).label, "Pacote aprovado sem registro de envio da documentação");
  assert.equal(state(only(audit, emptyContract)).label, "Contrato não gerado no Thalles", "pacote sem contrato: a venda não gerou contrato");
  assert.equal(category(only(audit, notSent)), "pending", "green com não envio registrado: contradição, conferir");
  assert.equal(state(only(audit, notApproved)).label, "Pacote não aprovado no Thalles");
  assert.equal(state(only(audit, missing)).label, "Documentação não enviada");
  assert.equal(category(only(audit, missing)), "error");
  assert.equal(audit.sourceSummary.documentationWithoutEvidence, 3);
});
test("M02", "Regra 4: vale o registro de documentação mais recente; registros contraditórios sem hora ficam pendentes", () => {
  const releasedLater = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: AT(10, "10:05") + "documento do cliente não enviado " + AT(11, "09:00") + "Documento liberado" }] });
  const notSentLater = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: AT(10, "10:05") + "Documento liberado " + AT(11, "09:00") + "documento do cliente não enviado" }] });
  const noTime = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: "alterado por X: Documento liberado alterado por Y: documento do cliente não enviado" }] });
  const audit = run([releasedLater, notSentLater, noTime], { cbcf: IN_WINDOW });
  assert.equal(only(audit, releasedLater).documentationEvidence, "enviada");
  assert.equal(category(only(audit, releasedLater)), "released");
  assert.equal(only(audit, notSentLater).documentationEvidence, "nao_enviada");
  assert.equal(category(only(audit, notSentLater)), "pending");
  assert.equal(only(audit, noTime).documentationEvidence, "ambigua");
  assert.equal(state(only(audit, noTime)).label, "Histórico do Thalles com registros de documentação contraditórios — conferir");
});
test("M03", "Regra 4 (decisão de 17/12/2026): pacote green do pacote certo comprova a liberação; a política estrita continua opcional e registrada", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: "" }] });
  const byDefault = run([s], { cbcf: IN_WINDOW });
  assert.equal(byDefault.sourceSummary.documentationPolicy, "green_comprova", "padrão: green comprova");
  assert.equal(category(only(byDefault, s)), "released");
  const notSent = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, history: AT(10, "10:05") + "documento do cliente não enviado" }] });
  assert.equal(category(only(run([notSent], { cbcf: IN_WINDOW }), notSent)), "pending", "registro explícito de não envio continua pendente");
  const strict = run([s], { cbcf: IN_WINDOW, policy: "estrita" });
  assert.equal(strict.sourceSummary.documentationPolicy, "estrita");
  assert.equal(category(only(strict, s)), "pending");
  const audit = { results: strict.results, sourceSummary: strict.sourceSummary, documentationPolicy: "estrita" };
  const change = Engine.setDocumentationPolicy(audit, "green_comprova", "2026-12-16T12:00:00Z");
  assert.equal(change.applied, true);
  assert.equal(category(only(audit, s)), "released");
  assert.deepEqual(audit.policyLog, [{ at: "2026-12-16T12:00:00Z", field: "documentation", from: "estrita", to: "green_comprova" }]);
  assert.match(Match.describeAuditResult(only(audit, s)).reason, /decisão da gerência/);
  assert.equal(Engine.setDocumentationPolicy(audit, "qualquer").applied, false, "valor desconhecido é recusado");
  // Auditoria antiga reaberta (regras anteriores, resultado gravado) não muda com a política.
  const old = { documentationPolicy: "green_comprova", results: [{ ...only(strict, s), documentationPolicy: "estrita", useFrozenState: true, frozenState: { label: "Aprovada na auditoria", className: "ok", released: true, category: "released" } }] };
  Engine.setDocumentationPolicy(old, "estrita");
  assert.equal(old.results[0].documentationPolicy, "estrita");
});
test("M04", "Item C / regra 18: cancelamento e reativação ficam pendentes, nunca erro", () => {
  const thCancelled = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "Cancelado", plan: "TIM Controle" }] });
  const dsCancel = sale({ datasys: [{ ...ATIV, orderType: "Cancelamento" }], thalles: [] });
  const reactivation = sale({ datasys: [{ operation: "REATIVACAO", modality: "Reativação de linha", plan: "TIM Black" }], thalles: [] });
  const onlyThalles = sale({ datasys: [], thalles: [{ ...TH_ATIV, status: "Cancelado" }] });
  const audit = run([thCancelled, dsCancel, reactivation, onlyThalles], { cbcf: IN_WINDOW });
  assert.equal(state(only(audit, thCancelled)).label, "Pacote cancelado no Thalles — regra de cancelamento aguardando a gerência");
  assert.equal(state(only(audit, dsCancel)).label, "Cancelamento — regra comercial aguardando a gerência");
  assert.equal(state(only(audit, reactivation)).label, "Reativação — regra comercial aguardando a gerência");
  const thRow = audit.results.find(row => row.source === "Thalles" && row.protocol === onlyThalles.protocol);
  assert.ok(thRow, "pacote cancelado sem venda continua listado");
  assert.equal(thRow.unmatchedConclusion, "pacote_cancelado_sem_venda");
  assert.deepEqual(thRow.errors, [], "não vira 'Não lançada no Datasys'");
  assert.equal(category(thRow), "pending");
  for (const status of ["contract_cancelled", "fidelity_cancelled"]) {
    const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
    const cbcf = run([s], { cbcf: status });
    assert.equal(category(only(cbcf, s)), "pending", status + " não é erro nem aprovação");
    assert.match(state(only(cbcf, s)).label, /cancelad|^PROBLEMA: linha desativada no CBCF$/);
    if (status === "contract_cancelled") assert.match(Match.describeAuditResult(only(cbcf, s)).reason, /^PROBLEMA: linha desativada\./);
  }
});
test("M05", "Item C: falha técnica no Thalles não é reprovação comercial", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "Erro técnico na validação" }] });
  const audit = run([s], { cbcf: IN_WINDOW });
  assert.deepEqual(only(audit, s).errors, []);
  assert.equal(state(only(audit, s)).label, "Falha técnica no Thalles — reprocessar e conferir");
  const pendingOnly = sale({ datasys: [], thalles: [{ ...TH_ATIV, status: "Pending" }] });
  const audit2 = run([pendingOnly]);
  const row = audit2.results.find(item => item.protocol === pendingOnly.protocol);
  assert.equal(row.unmatchedConclusion, "pacote_nao_aprovado_sem_venda", "pacote não aprovado sem venda não é 'não lançada'");
  assert.equal(category(row), "pending");
});
test("M06", "Item D / regra 16: repetição em até 15 dias — uma ocorrência é auditada e a outra vira \"Venda duplicada\"; nada é eliminado", () => {
  const gsm = gsmOf(9101), document = cpf(9101);
  const first = sale({ gsm, cpf: document, date: "10/11/2026 09:00", datasys: [ATIV], thalles: [TH_ATIV] });
  const second = sale({ gsm, cpf: document, date: "16/11/2026 15:30", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-16 15:40:00" }] });
  const far = sale({ gsm: gsmOf(9102), cpf: cpf(9102), date: "01/11/2026", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-01 10:00:00" }] });
  const farLater = sale({ gsm: gsmOf(9102), cpf: cpf(9102), date: "25/11/2026", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-25 10:00:00" }] });
  const audit = run([first, second, far, farLater], { cbcf: IN_WINDOW });
  assert.equal(audit.results.length, 4, "nenhuma ocorrência é descartada");
  assert.equal(only(audit, first).possibleDuplicateLatest, false);
  assert.equal(only(audit, second).possibleDuplicateLatest, true);
  // Os dois têm pacote aprovado: fica o primeiro lançamento; o outro é a venda duplicada (erro).
  assert.equal(category(only(audit, first)), "released");
  assert.equal(state(only(audit, second)).label, "Venda duplicada");
  assert.equal(category(only(audit, second)), "error");
  assert.equal(only(audit, second).duplicateKeeperId, only(audit, first).id);
  assert.ok(/Venda duplicada/.test(Match.describeAuditResult(only(audit, second)).reason));
  assert.equal(only(audit, far).possibleDuplicate, undefined, "24 dias de diferença: vendas legítimas, não marcadas");
  assert.equal(category(only(audit, farLater)), "released");
  const sameDayA = sale({ gsm: gsmOf(9103), cpf: cpf(9103), date: "12/11/2026", datasys: [ATIV], thalles: [TH_ATIV] });
  const sameDayB = sale({ gsm: gsmOf(9103), cpf: cpf(9103), date: "12/11/2026", datasys: [ATIV], thalles: [TH_ATIV] });
  const audit2 = run([sameDayA, sameDayB], { cbcf: IN_WINDOW });
  assert.equal(only(audit2, sameDayA).possibleDuplicateLatest, undefined, "mesma data sem hora: mais recente indefinida");
  assert.deepEqual([only(audit2, sameDayA), only(audit2, sameDayB)].map(row => state(row).label).sort(), ["Aprovada na auditoria", "Venda duplicada"]);
  // Fica a ocorrência com pacote aprovado, mesmo que seja o lançamento mais recente.
  const noPackage = sale({ gsm: gsmOf(9104), cpf: cpf(9104), date: "05/11/2026 09:00", datasys: [ATIV], thalles: [] });
  const withPackage = sale({ gsm: gsmOf(9104), cpf: cpf(9104), date: "08/11/2026 09:00", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-08 09:10:00" }] });
  const audit3 = run([noPackage, withPackage], { cbcf: IN_WINDOW });
  assert.equal(category(only(audit3, withPackage)), "released");
  assert.equal(state(only(audit3, noPackage)).label, "Venda duplicada");
});
test("M07", "Regra 16: pacote reenviado no mesmo protocolo — vale o liberado, mesmo com reprovado depois (decisão de 22/12/2026); sem liberado, o mais recente", () => {
  const fixed = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "red", history: "", date: "2026-11-10 10:00:00" }, { ...TH_ATIV, date: "2026-11-10 12:00:00" }] });
  const broke = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-10 10:00:00" }, { ...TH_ATIV, status: "red", history: "", date: "2026-11-10 12:00:00" }] });
  const tie = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "red", history: "", date: "2026-11-10 10:00:00" }, { ...TH_ATIV, date: "2026-11-10 10:00:00" }] });
  const audit = run([fixed, broke, tie], { cbcf: IN_WINDOW });
  assert.equal(category(only(audit, fixed)), "released", "o pacote red anterior foi substituído pelo green mais recente");
  assert.equal(only(audit, fixed).supersededPackages.length, 1);
  assert.equal(only(audit, fixed).sourceRows.thalles.length, 2, "o pacote anterior fica como evidência");
  assert.equal(category(only(audit, broke)), "released", "reprovado depois do liberado não derruba a venda");
  assert.equal(category(only(audit, tie)), "released", "mesma hora: o liberado comprova a venda");
  assert.deepEqual(only(audit, tie).errors, []);
});
test("M08", "Item E: aparelho + acessório TIM do mesmo pedido sem protocolo contam uma vez, com os dois produtos", () => {
  const s = sale({ datasys: [{ ...DEVICE(31), protocol: " " }, { ...ACCESSORY, protocol: " " }], thalles: [] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(row.productBundle, true);
  assert.equal(row.products.length, 2);
  assert.equal(row.groupItemCount, 2);
  assert.notEqual(category(row), "released");
});
test("M09", "Item F: só o aparelho pré-pago da aba Diversos é exceção; sem evidência ou pós-pago segue a regra de aparelho", () => {
  const diversos = { ...DEVICE(41), operation: "", modality: "APARELHO | ACESSÓRIOS  | GARANTIA/SEGURO" };
  const noEvidence = sale({ datasys: [diversos], thalles: [] });
  const postpaid = sale({ datasys: [{ ...diversos, serial: imeiOf(42), plan: "TIM Black" }], thalles: [] });
  const withPackage = sale({ datasys: [{ ...diversos, serial: imeiOf(43) }], thalles: [TH_DEVICE(43)] });
  const audit = run([noEvidence, postpaid, withPackage], { cbcf: IN_WINDOW });
  assert.notEqual(only(audit, noEvidence).auditPath, "datasys_only");
  assert.equal(only(audit, noEvidence).diversosWithoutPrepaid, true);
  assert.equal(state(only(audit, noEvidence)).label, "Aparelho da aba Diversos sem indicação de pré-pago e sem pacote no Thalles — conferir");
  assert.equal(category(only(audit, postpaid)), "pending", "pós-pago sem pacote: nunca aprovado sem evidência");
  assert.deepEqual(only(audit, postpaid).errors, []);
  assert.equal(category(only(audit, withPackage)), "released", "com pacote aprovado e fidelização, aprova pela regra de aparelho");
});
test("M10", "Pacote liberado a mais: da mesma linha é venda refeita (não conta, 22/12/2026); de outra linha do cliente é Não lançada (17/12/2026)", () => {
  const gsm = gsmOf(9201), document = cpf(9201);
  const linked = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [TH_ATIV] });
  const redone = sale({ gsm, cpf: document, datasys: [], thalles: [{ ...TH_ATIV, date: "2026-11-12 10:00:00" }] });
  const extra = sale({ gsm: gsmOf(9211), cpf: document, datasys: [], thalles: [{ ...TH_ATIV, date: "2026-11-14 10:00:00" }] });
  const late = sale({ gsm: gsmOf(9202), cpf: cpf(9202), datasys: [ATIV], thalles: [TH_ATIV] });
  const lateExtra = sale({ gsm: gsmOf(9202), cpf: cpf(9202), datasys: [], thalles: [{ ...TH_ATIV, date: "2026-11-30 10:00:00" }] });
  // Outra venda no fim do mês: o período do Datasys cobre as datas dos pacotes (senão seriam "fora do período").
  const endOfMonth = sale({ date: "30/11/2026", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-30 09:00:00" }] });
  const audit = run([linked, redone, extra, late, lateExtra, endOfMonth], { cbcf: IN_WINDOW });
  assert.equal(audit.results.some(row => row.protocol === redone.protocol), false);
  assert.equal(audit.ignoredList.some(row => row.reason === "pacote_refeito"), true);
  const extraRow = audit.results.find(row => row.protocol === extra.protocol);
  assert.equal(extraRow.unmatchedConclusion, "nao_lancada_datasys");
  assert.equal(extraRow.repeatedPackageOfLinkedSale, true);
  assert.equal(category(extraRow), "error");
  assert.equal(state(extraRow).label, "Não lançada no Datasys");
  assert.equal(audit.sourceSummary.possibleRepeatedPackages, 1);
  const lateRow = audit.results.find(row => row.protocol === lateExtra.protocol);
  assert.equal(lateRow.unmatchedConclusion, "nao_lancada_datasys", "20 dias depois: não é repetição");
  assert.equal(category(lateRow), "error");
});
test("M11", "Item G: venda e pacote do mesmo cliente, linha, tipo e nome de plano (protocolos diferentes, até 15 dias) são vinculados (decisão de 18/12/2026); outra linha do CPF não", () => {
  const gsm = gsmOf(9301), document = cpf(9301);
  const ds = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [] });
  const th = sale({ gsm, cpf: document, datasys: [], thalles: [{ ...TH_ATIV, date: "2026-11-18 10:00:00" }] });
  const audit = run([ds, th], { cbcf: IN_WINDOW });
  const rows = audit.results.filter(row => [ds.protocol, th.protocol].includes(row.protocol));
  assert.equal(rows.length, 1, "o par não é contado duas vezes");
  assert.equal(rows[0].mergeMethod, "customer_plan_window");
  assert.equal(rows[0].transactionMatched, true);
  assert.ok(/mesmo nome de plano/.test(rows[0].matchType));
  assert.equal(Engine.summarizeResults(audit.results).total, audit.results.length);
  // Mesmo CPF, mas outra linha (GSM diferente): o pacote não é desta venda — continua "Documentação não enviada".
  const other = sale({ gsm: gsmOf(9302), cpf: cpf(9302), datasys: [ATIV], thalles: [] });
  const otherLine = sale({ gsm: gsmOf(9303), cpf: cpf(9302), datasys: [], thalles: [{ ...TH_ATIV, date: "2026-11-18 10:00:00" }] });
  const audit2 = run([other, otherLine], { cbcf: IN_WINDOW });
  const otherRow = only(audit2, other);
  assert.equal(state(otherRow).label, "Documentação não enviada");
  assert.equal(otherRow.missingRecordFrom, "pacote_candidato");
  assert.ok(/pacote do mesmo cliente encontrado no Thalles/.test(otherRow.errors.join(" ")), "o pacote candidato aparece no motivo");
  assert.equal(audit2.sourceSummary.pairsFolded, 1);
});
test("M12", "Item A / regra 15: Fibra é consultada pelo CPF mesmo sem GSM; venda móvel exige GSM; dependente não precisa", () => {
  const FIBER = { operation: "ATIV_FIBRA", modality: "Ativação Ultrafibra", plan: "TIM Ultrafibra 500 Mega" };
  const TH_FIBER = { operation: "Ativação", plan: "TIM Ultrafibra 500 Mega" };
  const fiber = sale({ gsm: "", contract: "", datasys: [FIBER], thalles: [{ ...TH_FIBER, gsm: "" }] });
  const fiberNoCpf = sale({ gsm: "", contract: "", datasys: [{ ...FIBER, cpf: " " }], thalles: [{ ...TH_FIBER, gsm: "", cpf: " " }] });
  const audit = run([fiber, fiberNoCpf]);
  const fiberRow = only(audit, fiber);
  assert.equal(fiberRow.eligibleKind, "fibra");
  assert.equal(Match.cbcfLookupIdentifier(fiberRow), "cpf");
  assert.ok(Match.filterEligibleCbcfSales(audit.results).includes(fiberRow), "Fibra sem GSM vai ao CBCF pelo CPF");
  assert.equal(state(fiberRow).label, "Aguardando consulta CBCF");
  const noCpfRow = only(audit, fiberNoCpf);
  assert.equal(noCpfRow.cbcfBlockedReason, "sem_identificador", "motivo explícito em vez de aguardar a consulta sem fim");
  assert.equal(state(noCpfRow).label, "CPF ausente — Fibra é consultada no CBCF pelo CPF");
  const dependent = sale({ gsm: "", datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [{ operation: "Ativação", plan: "TIM Black Dependente", gsm: "" }] });
  const audit2 = run([dependent]);
  assert.equal(category(only(audit2, dependent)), "released", "dependente vinculado não precisa de GSM (não vai ao CBCF)");
});

test("M13", "Item A / Fase 4: resposta CBCF da Fibra consultada só pelo CPF vale por venda; resultado gravado antes sem contrato é reconsultado; no agente atual é erro", () => {
  const FIBER = { operation: "ATIV_FIBRA", modality: "Ativação Ultrafibra", plan: "TIM Ultrafibra 500 Mega" };
  const TH_FIBER = { operation: "Ativação", plan: "TIM Ultrafibra 500 Mega" };
  const fiber = sale({ gsm: "", contract: "", datasys: [FIBER], thalles: [{ ...TH_FIBER, gsm: "" }] });
  const other = sale({ gsm: "", contract: "", datasys: [FIBER], thalles: [{ ...TH_FIBER, gsm: "" }] });
  const audit = run([fiber, other]);
  const fiberRow = only(audit, fiber), otherRow = only(audit, other);
  const target = { auditId: "a-1", batchId: "b-1", results: audit.results, cbcfByGsm: {} };
  const otherBefore = JSON.stringify(otherRow.cbcfSaleCheck);
  const response = {
    auditId: "a-1", batchId: "b-1", results: [], consultedOn: "2026-12-16",
    documentResults: [{ item: 1, lookup: "document", saleIds: [String(fiberRow.id), String(otherRow.id)], status: "no_contract_found",
      contracts: [], personSearches: [{ status: "completed", clientCount: 0, noResultConfirmed: true, documentMasked: "***0108" }] }],
    saleChecks: [{ saleId: String(fiberRow.id), status: "fiber_document_not_found", label: "Nenhum contrato de Fibra pelo CPF/CNPJ" },
      { saleId: String(otherRow.id), status: "fidelity_in_window", label: "não pedida neste lote" }]
  };
  const outcome = Engine.applyCbcfBatchResponse(target, response, { auditId: "a-1", batchId: "b-1", gsms: [], saleIds: [String(fiberRow.id)] });
  assert.deepEqual([outcome.applied, outcome.evidenceApplied, outcome.checksApplied], [true, 1, 1]);
  assert.equal(fiberRow.cbcfBatch.lookup, "document", "evidência gravada na venda, não em cbcfByGsm");
  assert.deepEqual(Object.keys(target.cbcfByGsm), []);
  assert.equal(JSON.stringify(otherRow.cbcfSaleCheck), otherBefore, "venda fora do lote não é alterada");
  assert.equal(otherRow.cbcfBatch, undefined);
  assert.equal(category(fiberRow), "pending", "sem GSM, ausência pelo CPF não é erro (regra 8)");
  assert.equal(state(fiberRow).label, "Fibra: nenhum contrato pelo CPF — consultar de novo");
  assert.ok(Match.cbcfNeedsQuery(fiberRow), "volta para a fila na próxima rodada (a instalação pode demorar)");
  assert.match(Match.describeAuditResult(fiberRow).reason, /regra 8/);
  // Agente atual (decisão de 24/12/2026): Fibra que não aparece pelo CPF é erro.
  fiberRow.cbcfSaleCheck = { status: "no_contract_found", label: "Nenhum cadastro no CBCF pelo CPF/CNPJ do cliente da Fibra" };
  assert.deepEqual([category(fiberRow), state(fiberRow).label], ["error", "Fibra não localizada no CBCF"]);
  assert.match(Match.describeAuditResult(fiberRow).reason, /^Fibra não localizada no CBCF/);
});

test("M14", "Painel: percentual nunca chega a 100% (nem some em 0%) antes da hora", () => {
  assert.equal(Engine.safePercent(0, 0), "0%");
  assert.equal(Engine.safePercent(0, 10), "0%");
  assert.equal(Engine.safePercent(199, 200), "99%", "199 de 200 não é 100%");
  assert.equal(Engine.safePercent(42, 44), "95%");
  assert.equal(Engine.safePercent(1, 500), "<1%", "valor pequeno não vira 0%");
  assert.equal(Engine.safePercent(200, 200), "100%");
  assert.equal(Engine.safePercent(201, 200), "100%");
});

test("M15", "Relatório: método do vínculo e documentação do Thalles em linguagem do operador", () => {
  assert.equal(Report.matchMethodLabel("transaction"), "Siebel/Protocolo (mesmo pedido nas duas fontes)");
  assert.equal(Report.matchMethodLabel("cpf_fiber_window"), "CPF/CNPJ da Fibra (janela de datas; único)");
  assert.equal(Report.matchMethodLabel(""), "Sem vínculo entre Datasys e Thalles");
  assert.equal(Report.matchMethodLabel("codigo_novo"), "codigo_novo", "código desconhecido aparece como está");
  const header = Report.SALE_HEADERS.indexOf("Método do vínculo");
  const docHeader = Report.SALE_HEADERS.indexOf("Documentação no Thalles (regra 4)");
  assert.ok(header > 0 && docHeader > 0);
  const base = { id: "x1", errors: [], thallesRowCount: 1, mergeMethod: "gsm_cpf_plan_date", documentationPolicy: "estrita" };
  assert.equal(Report.saleRow({ ...base, documentationEvidence: "enviada" }, {})[docHeader], "Documentação liberada no histórico do Thalles");
  assert.equal(Report.saleRow({ ...base, documentationEvidence: "sem_registro" }, {})[docHeader], "Sem registro de envio no histórico do Thalles");
  assert.equal(Report.saleRow({ ...base, documentationEvidence: "nao_enviada" }, {})[docHeader], "Documentação não enviada (histórico do Thalles)");
  assert.equal(Report.saleRow({ ...base, thallesRowCount: 0, documentationEvidence: "" }, {})[docHeader], "Não aplicável (sem pacote Thalles)");
  assert.match(Report.saleRow({ ...base, documentationEvidence: "sem_registro", documentationPolicy: "green_comprova" }, {})[docHeader],
    /política alternativa da gerência/, "política alternativa fica explícita no relatório");
  assert.equal(Report.saleRow(base, {})[header], "GSM + CPF/CNPJ + plano + data (únicos)");
});

// ---------------------------------------------------------------------------
let passed = 0;
// ---------------------------------------------------------------------------
// Relatório conferido de 17/12/2026 (decisões do responsável): menos pendências e erros falsos
// ---------------------------------------------------------------------------
const FIBER = { operation: "VENDA_FIBRA", modality: "ATIVAÇÃO LIVE TIM", plan: "TIM Fibra 600M 24" };
test("N01", "Fibra sem nenhum pacote no Thalles: Thalles dispensado, decidida pelo CBCF (pelo CPF)", () => {
  const s = sale({ gsm: "", datasys: [FIBER], thalles: [] });
  const waiting = run([s]);
  const row = only(waiting, s);
  assert.equal(row.thallesWaived, "fibra_sem_pacote");
  assert.deepEqual(row.errors, [], "não é mais erro \"Documentação não enviada\"");
  assert.equal(category(row), "pending");
  assert.equal(Match.filterEligibleCbcfSales([row]).length, 1, "vai ao CBCF pelo CPF");
  const approved = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, contractType: "fiber", fidelityReason: "Fidelização Fibra" } } });
  assert.equal(state(only(approved, s)).label, "Aprovada — Fibra sem pacote no Thalles (CBCF confirmado)");
  assert.match(Match.describeAuditResult(only(approved, s)).reason, /Fibra sem pacote no Thalles/);
  const denied = run([s], { cbcf: "no_fidelity_in_window" });
  assert.equal(category(only(denied, s)), "error");
});
test("N02", "Pacote de Fibra livre do mesmo CPF não deixa a venda móvel \"Pendente de vínculo\"", () => {
  const document = cpf(9401);
  const mobile = sale({ gsm: gsmOf(9401), cpf: document, datasys: [ATIV], thalles: [] });
  const fiber = sale({ gsm: gsmOf(9402), cpf: document, datasys: [], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M 24" }] });
  const audit = run([mobile, fiber]);
  const row = audit.results.find(item => item.protocol === mobile.protocol);
  assert.equal(row.unmatchedConclusion, "sem_pacote_thalles");
  assert.equal(state(row).label, "Documentação não enviada");
});
test("N03", "Venda vinculada a pacote abandonado com pacote aprovado do mesmo cliente sem venda: vale o aprovado (ID do pacote certo)", () => {
  const gsm = gsmOf(9411), document = cpf(9411);
  const s = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-ABANDONADO", status: "AbandonedTIM", date: "2026-11-12 10:00:00" }] });
  const green = sale({ gsm, cpf: document, protocol: "2-99411", contract: contractOf(s.n), datasys: [], thalles: [{ ...TH_ATIV, packageId: "PKG-APROVADO", date: "2026-11-09 10:00:00" }] });
  const audit = run([s, green], { cbcf: IN_WINDOW });
  const rows = audit.results.filter(item => item.gsm === gsm);
  assert.equal(rows.length, 1, "o pacote aprovado não vira \"Não lançada no Datasys\"");
  assert.equal(rows[0].packageReplaced, true);
  assert.equal(category(rows[0]), "released");
  assert.equal(Report.packageIdsOf(rows[0]), "PKG-APROVADO");
  assert.equal(rows[0].supersededPackages[0].packageId, "PKG-ABANDONADO");
});
test("N04", "Pacote desativado sem venda, com pacote aprovado do mesmo cliente até 15 dias: substituído (fora da auditoria)", () => {
  const gsm = gsmOf(9421), document = cpf(9421);
  const linked = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [TH_ATIV] });
  const disabled = sale({ gsm, cpf: document, protocol: "2-99421", datasys: [], thalles: [{ ...TH_ATIV, status: "DISABLED", date: "2026-11-15 10:00:00" }] });
  const endOfMonth = sale({ date: "30/11/2026", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-30 09:00:00" }] });
  const audit = run([linked, disabled, endOfMonth], { cbcf: IN_WINDOW });
  assert.equal(audit.results.filter(item => item.gsm === gsm).length, 1);
  assert.ok(audit.ignoredList.some(item => item.reason === "pacote_substituido"));
});
test("N05", "Venda de plano sem pacote próprio cujo pacote do cliente comprova outra venda: erro; dependente fica pendente", () => {
  const gsm = gsmOf(9431), document = cpf(9431);
  const main = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [TH_ATIV] });
  const other = sale({ gsm, cpf: document, datasys: [{ operation: "TRC_PLANO", modality: "UPGRADE PÓS-PÓS", plan: "TIM Black A" }], thalles: [] });
  const dependent = sale({ gsm: gsmOf(9432), cpf: document, datasys: [{ operation: "DEP_FAM", modality: "DEPENDENTE FAMILIA + CHIP", plan: "TIM Black Dependente" }], thalles: [] });
  const audit = run([main, other, dependent], { cbcf: IN_WINDOW });
  const otherRow = audit.results.find(item => item.protocol === other.protocol && item.operation === "TRC_PLANO");
  assert.equal(state(otherRow).label, "Documentação não enviada");
  assert.equal(otherRow.sharedPackageOfOtherSale, true);
  const depRow = audit.results.find(item => item.gsm === gsmOf(9432));
  assert.equal(category(depRow), "pending");
});
test("N06", "Upgrade para Família: migração no Thalles × troca de plano no Datasys da mesma linha não é \"Não lançada\"", () => {
  const gsm = gsmOf(9441), document = cpf(9441);
  const upgrade = sale({ gsm, cpf: document, datasys: [{ ...DEVICE(9441), modality: "UPGRADE PÓS PURO + AP", plan: "TIM Black Família 2.0" }], thalles: [TH_DEVICE(9441)] });
  const migration = sale({ gsm, cpf: document, protocol: "2-99441", datasys: [], thalles: [{ operation: "migr_pre_pos_fat", plan: "TIM Black Família 2 0", date: "2026-11-10 11:00:00" }] });
  const audit = run([upgrade, migration], { cbcf: IN_WINDOW });
  assert.ok(!audit.results.some(item => item.protocol === migration.protocol && item.unmatchedConclusion === "nao_lancada_datasys"));
  assert.ok(audit.ignoredList.some(item => item.reason === "upgrade_familia_migracao"));
});
test("N07", "Plano com nome genérico no Datasys (\"TIM CONTROLE\" × \"TIM Controle Smart\") vincula e não é divergência", () => {
  assert.equal(Match.plansCompatible("TIM CONTROLE", "TIM Controle Smart 9 0"), true);
  assert.equal(Match.plansCompatible("TIM FIBRA 600M M 24", "TIM Fibra 600M 24-2"), true);
  assert.equal(Match.plansCompatible("TIM BLACK A LIGHT 9.0", "TIM Black A 9 0"), false, "Black A Light e Black A são planos diferentes");
  assert.equal(Match.plansCompatible("TIM Controle", "TIM Black"), false);
  const gsm = gsmOf(9451), document = cpf(9451);
  const ds = sale({ gsm, cpf: document, datasys: [{ operation: "UPGRADE", modality: "UPGRADE PÓS-PÓS", plan: "TIM CONTROLE" }], thalles: [] });
  const th = sale({ gsm, cpf: document, protocol: "2-99451", datasys: [], thalles: [{ operation: "trc_plano", plan: "TIM Controle Smart 9 0" }] });
  const audit = run([ds, th], { cbcf: IN_WINDOW });
  const rows = audit.results.filter(item => item.gsm === gsm);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].transactionMatched, true);
  assert.ok(!rows[0].errors.some(error => /Plano diverge/.test(error)));
});
test("N08", "CBCF: benefício avulso no prazo é erro de fidelidade; resultado antigo do agente é reinterpretado", () => {
  const old = { status: "fidelity_reason_unverified", label: "motivo não comprovado",
    evidence: { windowStart: "2026-11-10", windowEnd: "2026-11-24", consultedOn: "2026-12-16", fidelityReason: "Benefício Desconto Avulso" } };
  const fixed = Match.reinterpretCbcfCheck(old, "plano");
  assert.equal(fixed.status, "fidelity_reason_incompatible");
  assert.equal(Match.isFidelityNotCreatedStatus(fixed.status), true);
  assert.equal(Match.reinterpretCbcfCheck({ ...old, evidence: { ...old.evidence, fidelityReason: "Fidelização de plano" } }, "acessorio_tim").status,
    "fidelity_reason_incompatible", "produto só com a fidelização do plano: produto sem fidelidade (24/12/2026)");
  assert.equal(Match.reinterpretCbcfCheck({ ...old, evidence: { ...old.evidence, fidelityReason: "Multa Desc Aparelho" } }, "acessorio_tim").status,
    "fidelity_reason_unverified", "acessório com fidelização de aparelho: conferir");
  assert.equal(Match.fidelityReasonCompatible("aparelho", "Fidelização de plano"), false);
  assert.equal(Match.fidelityReasonCompatible("aparelho", "Fidelizacao Aparelho TIM Controle Loja"), true);
  assert.equal(Match.fidelityReasonCompatible("aparelho", "Multa Aparelho Ultra Fibra"), false);
  assert.equal(Match.fidelityReasonCompatible("aparelho", "Multa Aparelho Ultra Fibra", true), true, "venda pela Fibra");
  const open = Match.reinterpretCbcfCheck({ ...old, evidence: { ...old.evidence, consultedOn: "2026-11-12" } }, "plano");
  assert.equal(open.status, "fidelity_reason_incompatible");
  assert.equal(Match.cbcfNeedsQuery({ cbcfSaleCheck: open }), true, "janela aberta: consulta de novo");
  assert.equal(Match.cbcfNeedsQuery({ cbcfSaleCheck: fixed }), false);
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: { status: "fidelity_reason_incompatible", evidence: old.evidence } });
  assert.equal(state(only(audit, s)).label, "Erro de fidelidade — só benefício/motivo incompatível em até 15 dias");
  const missing = run([s], { cbcf: "line_not_found" });
  assert.equal(state(only(missing, s)).label, "Linha não localizada no CBCF");
});
test("N09", "Excel: Pedido de venda do Datasys e dados da fidelização do CBCF em colunas próprias", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, contractCode: "70009999" } } });
  const row = Report.saleRow(only(audit, s), {});
  const col = name => row[Report.SALE_HEADERS.indexOf(name)];
  assert.equal(row.length, Report.SALE_HEADERS.length);
  assert.equal(col("Pedido de venda (Datasys)"), "PV" + s.n);
  assert.equal(col("Início da fidelização (CBCF)"), "12/11/2026 (dia 3)");
  assert.equal(col("Motivo da fidelização (CBCF)"), "Fidelização de plano");
  assert.equal(col("Contrato CBCF"), "70009999");
  assert.equal(col("Janela de 15 dias (CBCF)"), "10/11/2026 a 24/11/2026");
});
test("N10", "Relatório RelTotalAtivacoes: \"Plano Operadora\" é o plano vendido; \"Plano Antigo\" nunca o substitui; TIM Play fica fora", () => {
  const header = ["Pedido", "Data Venda", "GSM", "CPF", "Cliente", "Filial", "Vendedor", "Modalidade", "Plano Operadora", "Plano Antigo", "Contrato"];
  const matrix = [header,
    ["SV-1", "10/11/2026", gsmOf(9461), cpf(9461), "Cliente Ficticio 9461", "LOJA TESTE CENTRO", "Vendedor Ficticio", "MIGRAÇÃO PRÉ-PÓS", "TIM Black", "TIM Pré Top", contractOf(9461)],
    ["SV-2", "10/11/2026", gsmOf(9462), cpf(9462), "Cliente Ficticio 9462", "LOJA TESTE CENTRO", "Vendedor Ficticio", "TIM PLAY", "TIM Play", "", contractOf(9462)]];
  const audit = Engine.runAudit({ datasysSheet: { sheetName: "RelTotalAtivacoes", matrix }, thallesSheets: [{ sheetName: "Original", matrix: [TH] }] });
  const migration = audit.results.find(item => item.gsm === gsmOf(9461));
  assert.ok(migration, "migração pré-pós com plano pós não é ignorada como pré-pago");
  assert.equal(migration.plan, "TIM Black");
  assert.ok(!audit.results.some(item => item.gsm === gsmOf(9462)), "TIM Play não é venda a auditar");
  assert.ok(audit.ignoredList.some(item => item.reason === "servico_sem_venda"));
});

test("N11", "TIM Live vinculada ao pacote de Fibra aprovado: o Thalles sem o número do contrato da Fibra não deixa pendente", () => {
  const s = sale({ gsm: "", datasys: [FIBER], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M 24", contract: "" }] });
  const waiting = run([s]);
  const row = only(waiting, s);
  assert.equal(row.transactionMatched, true);
  assert.equal(row.documentationMissing, false, "contrato da Fibra ausente no pacote não é pendência");
  assert.equal(state(row).label, "Aguardando consulta CBCF");
  assert.equal(Match.filterEligibleCbcfSales([row]).length, 1);
  const approved = run([s], { cbcf: { status: "fidelity_in_window", evidence: { ...IN_WINDOW.evidence, contractType: "fiber", fidelityReason: "Fidelização Fibra" } } });
  assert.equal(category(only(approved, s)), "released");
});
test("N12", "TIM Live com dois pacotes de Fibra do mesmo CPF (sem vínculo seguro): conta uma venda, decidida pelo CBCF", () => {
  const document = cpf(9481);
  const s = sale({ gsm: "", cpf: document, protocol: "2-99481", datasys: [FIBER], thalles: [] });
  const first = sale({ gsm: gsmOf(9481), cpf: document, protocol: "2-99482", datasys: [], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M 24", date: "2026-11-10 09:00:00" }] });
  const second = sale({ gsm: gsmOf(9482), cpf: document, protocol: "2-99483", datasys: [], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M 24", date: "2026-11-12 09:00:00" }] });
  const audit = run([s, first, second]);
  const rows = audit.results.filter(item => item.cpfCnpj === document);
  assert.equal(rows.length, 1, "os pacotes de Fibra sem venda não viram \"Não lançada no Datasys\"");
  assert.equal(rows[0].thallesWaived, "fibra_sem_pacote");
  assert.equal(rows[0].pairCandidates.length, 2, "os pacotes ficam como evidência da venda");
  assert.equal(state(rows[0]).label, "Aguardando consulta CBCF");
  assert.equal(Match.filterEligibleCbcfSales(rows).length, 1);
});
test("N13", "Migração é só do pré-pago para um plano; de um plano para outro é troca de plano/upgrade (Plano Antigo decide)", () => {
  const header = ["Pedido", "Data Venda", "GSM", "CPF", "Cliente", "Filial", "Vendedor", "Modalidade", "Plano Operadora", "Plano Antigo", "Contrato"];
  const line = (n, modality, plan, previous) => ["SV-" + n, "10/11/2026", gsmOf(n), cpf(n), "Cliente Ficticio " + n, "LOJA TESTE CENTRO", "Vendedor Ficticio", modality, plan, previous, contractOf(n)];
  const matrix = [header,
    line(9491, "MIGRAÇÃO PRÉ-PÓS", "TIM Black Família 2.0", "TIM Controle Smart"),
    line(9492, "UPGRADE PÓS-PÓS", "TIM Black", "TIM Pré Top"),
    line(9493, "MIGRAÇÃO PRÉ-PÓS", "TIM Black", "TIM Pré Top"),
    line(9494, "UPGRADE PÓS-PÓS", "TIM Black A", "TIM Controle Smart")];
  const thalles = [TH, ["PKG-F9494", "SV-9494", gsmOf(9494), cpf(9494), "migr_pre_pos_fat", "TIM Black A", "", "", "green", "LOJA TESTE CENTRO", contractOf(9494), "2026-11-10 10:00:00", DOC_RELEASED]];
  const audit = Engine.runAudit({ datasysSheet: { sheetName: "RelTotalAtivacoes", matrix }, thallesSheets: [{ sheetName: "Original", matrix: thalles }] });
  const op = n => audit.results.find(item => item.gsm === gsmOf(n)).primaryOperation;
  assert.equal(op(9491), "Troca de plano", "de controle para Família é troca de plano, mesmo escrito migração");
  assert.equal(op(9492), "Migração pré-pago → pós-pago", "do pré-pago para um plano é migração, mesmo escrito upgrade");
  assert.equal(op(9493), "Migração pré-pago → pós-pago");
  assert.equal(op(9494), "Troca de plano");
  const linked = audit.results.find(item => item.gsm === gsmOf(9494));
  assert.equal(linked.transactionMatched, true);
  assert.equal(linked.contractShowsMigration, true);
  assert.deepEqual(linked.errors, [], "migração no Thalles × troca de plano no Datasys não é divergência");
  assert.match(Match.describeAuditResult(linked).reason, /consta como migração/);
});
test("N14", "Pacote de migração (plano individual) sem venda, com troca de plano da mesma linha no Datasys: não é \"Não lançada\"", () => {
  const gsm = gsmOf(9501), document = cpf(9501);
  const upgrade = sale({ gsm, cpf: document, datasys: [{ operation: "TRC_PLANO", modality: "UPGRADE PÓS-PÓS", plan: "TIM Black A" }], thalles: [{ operation: "trc_plano", plan: "TIM Black A" }] });
  const migration = sale({ gsm, cpf: document, protocol: "2-99501", datasys: [], thalles: [{ operation: "migr_pre_pos_fat", plan: "TIM Black A", date: "2026-11-10 15:00:00" }] });
  const audit = run([upgrade, migration], { cbcf: IN_WINDOW });
  assert.ok(!audit.results.some(item => item.protocol === migration.protocol && item.unmatchedConclusion === "nao_lancada_datasys"));
  assert.ok(audit.ignoredList.some(item => item.reason === "upgrade_familia_migracao"));
});

const CHIP_DS = { operation: "TROCA_CHIP", modality: "TROCA DE CHIP POS", plan: "TIM Black" };
const CHIP_TH = { operation: "trc_chip", plan: "TIM Black" };
test("N15", "Troca de plano feita com troca de chip: o pacote de troca de chip do Thalles comprova a venda (não é erro nem pendente)", () => {
  const s = sale({ datasys: [{ operation: "TRC_PLANO", modality: "UPGRADE PÓS-PÓS", plan: "TIM Black A" }], thalles: [CHIP_TH] });
  const audit = run([s], { cbcf: IN_WINDOW });
  const row = only(audit, s);
  assert.equal(row.transactionMatched, true);
  assert.equal(row.chipSwapEvidence, "thalles");
  assert.equal(row.primaryOperation, "Troca de plano");
  assert.deepEqual(row.errors, []);
  assert.equal(category(row), "released");
  assert.match(Match.describeAuditResult(row).reason, /troca de chip/);
  assert.ok(!audit.ignoredList.some(item => item.reason === "troca_chip"), "o pacote de troca de chip deixa de ser ignorado");
});
test("N16", "Aparelho, acessório, migração e ativação com troca de chip (mesma linha, protocolo diferente, até 3 dias) também contam", () => {
  const n = 9511;
  const device = sale({ gsm: gsmOf(n), cpf: cpf(n), datasys: [DEVICE(n)], thalles: [] });
  const deviceChip = sale({ gsm: gsmOf(n), cpf: cpf(n), protocol: "2-99511", datasys: [], thalles: [{ ...CHIP_TH, date: "2026-11-11 10:00:00" }] });
  const accessory = sale({ datasys: [ACCESSORY], thalles: [CHIP_TH] });
  const migration = sale({ datasys: [{ operation: "MIGR_PRE_POS", modality: "MIGRAÇÃO PRÉ-PÓS", plan: "TIM Black" }], thalles: [CHIP_TH] });
  const activation = sale({ datasys: [ATIV], thalles: [CHIP_TH] });
  const audit = run([device, deviceChip, accessory, migration, activation]);
  const deviceRow = audit.results.find(item => item.gsm === gsmOf(n));
  assert.equal(deviceRow.transactionMatched, true);
  assert.equal(deviceRow.chipSwapEvidence, "thalles");
  assert.equal(deviceRow.eligibleKind, "aparelho");
  assert.deepEqual(deviceRow.errors, [], "o pacote de troca de chip não tem IMEI: os campos não são comparados com ele");
  [accessory, migration, activation].forEach(item => {
    const row = only(audit, item);
    assert.equal(row.chipSwapEvidence, "thalles", item.name);
    assert.notEqual(category(row), "error", item.name);
  });
  assert.equal(only(audit, accessory).eligibleKind, "acessorio_tim");
});
test("N17", "Venda lançada no Datasys só como troca de chip, com pacote de migração no Thalles: conta como a venda (com CBCF)", () => {
  const s = sale({ datasys: [CHIP_DS], thalles: [{ operation: "migr_pre_pos_fat", plan: "TIM Black" }] });
  const waiting = run([s]);
  const row = only(waiting, s);
  assert.equal(row.chipSwapEvidence, "datasys");
  assert.equal(row.transactionMatched, true);
  assert.equal(row.eligibleKind, "plano");
  assert.equal(row.cbcfRequired, true);
  assert.equal(state(row).label, "Aguardando consulta CBCF");
  assert.equal(category(only(run([s], { cbcf: IN_WINDOW }), s)), "released");
});
test("N18", "Troca de chip sozinha (Datasys e Thalles) continua fora da auditoria", () => {
  const s = sale({ datasys: [CHIP_DS], thalles: [CHIP_TH] });
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 0);
  assert.equal(audit.ignoredList.filter(item => item.reason === "troca_chip").length, 2);
});

test("N19", "Mesmo cliente com troca de plano e aparelho no mesmo dia (protocolos diferentes nos dois sistemas): cada venda fica com o próprio pacote", () => {
  const gsm = gsmOf(9521), document = cpf(9521);
  const upgrade = sale({ gsm, cpf: document, datasys: [{ operation: "TRC_PLANO", modality: "UPGRADE PÓS-PÓS", plan: "TIM Controle Redes" }], thalles: [] });
  const device = sale({ gsm, cpf: document, datasys: [{ ...DEVICE(9521), plan: "TIM Controle Redes" }], thalles: [] });
  const planPackage = sale({ gsm, cpf: document, protocol: "2-99521", datasys: [], thalles: [{ packageId: "PKG-PLANO", operation: "trc_plano", plan: "TIM Controle Redes", contract: contractOf(upgrade.n) }] });
  const devicePackage = sale({ gsm, cpf: document, protocol: "2-99522", datasys: [], thalles: [{ packageId: "PKG-APARELHO", operation: "fid_base", plan: "TIM Controle Smart", contract: contractOf(device.n) }] });
  const audit = run([upgrade, device, planPackage, devicePackage], { cbcf: IN_WINDOW });
  const rows = audit.results.filter(item => item.gsm === gsm);
  assert.equal(rows.length, 2, "nenhum pacote sobra como Não lançada e nenhuma venda fica sem pacote");
  const upgradeRow = rows.find(item => item.primaryOperation === "Troca de plano");
  const deviceRow = rows.find(item => item.eligibleKind === "aparelho");
  assert.equal(Report.packageIdsOf(upgradeRow), "PKG-PLANO");
  assert.equal(Report.packageIdsOf(deviceRow), "PKG-APARELHO");
  assert.equal(category(upgradeRow), "released");
});
test("N20", "Venda sem pacote e pacote sem venda são erro (decisão de 17/12/2026); dependente no pacote do titular e Fibra seguem as exceções", () => {
  const document = cpf(9531);
  // Titular com pacote próprio e dependente do mesmo CPF, no mesmo dia, sem pacote: a linha do dependente está junto
  // com a do titular (decisão de 24/12/2026).
  const titular = sale({ gsm: gsmOf(9531), cpf: document, datasys: [{ operation: "ATIV_POS_FAT", modality: "ATIVAÇÃO PÓS PURO", plan: "TIM Black Família" }],
    thalles: [{ operation: "Ativação", plan: "TIM Black Família" }] });
  const dependent = sale({ gsm: gsmOf(9532), cpf: document, datasys: [{ operation: "ATIV_POS_FAT", modality: "DEPENDENTE FAMILIA + CHIP", plan: "TIM Black Dependente" }], thalles: [] });
  // Plano sem nenhum pacote do cliente: erro. Pacote sem nenhuma venda do cliente: erro.
  const noPackage = sale({ gsm: gsmOf(9533), cpf: cpf(9533), datasys: [ATIV], thalles: [] });
  const noSale = sale({ gsm: gsmOf(9534), cpf: cpf(9534), datasys: [], thalles: [TH_ATIV] });
  // Fibra sem pacote: Thalles dispensado; o CBCF (pelo CPF) decide.
  const fiber = sale({ gsm: gsmOf(9535), cpf: cpf(9535), datasys: [FIBER], thalles: [] });
  const audit = run([titular, dependent, noPackage, noSale, fiber], { cbcf: IN_WINDOW });
  assert.equal(category(only(audit, titular)), "released");
  assert.equal(state(only(audit, dependent)).label, "Aprovada — dependente no pacote do titular");
  assert.match(Match.describeAuditResult(only(audit, dependent)).reason, /vendido junto com o titular/);
  assert.deepEqual(only(audit, dependent).errors, []);
  assert.equal(state(only(audit, noPackage)).label, "Documentação não enviada");
  const noSaleRows = audit.results.filter(row => row.gsm === noSale.gsm);
  assert.equal(noSaleRows.length, 1);
  assert.equal(state(noSaleRows[0]).label, "Não lançada no Datasys");
  assert.equal(only(audit, fiber).thallesWaived, "fibra_sem_pacote");
  assert.notEqual(category(only(audit, fiber)), "error");
});

test("N21", "Fibra: fidelização 'Benefício — Taxa Habilitação TIM Live' no prazo é a da Fibra e aprova (correção de 18/12/2026)", () => {
  assert.equal(Match.fidelityReasonCompatible("fibra", "Benefício Taxa Habilitação TIM Live"), true);
  assert.equal(Match.fidelityReasonCompatible("plano", "Benefício Taxa Habilitação TIM Live"), false, "motivo da Fibra não comprova venda móvel");
  assert.equal(Match.fidelityReasonCompatible("fibra", "Benefício Super Desc Fidel"), false);
  // Resultado gravado por agente anterior como motivo incompatível: o motor reinterpreta e aprova.
  const s = sale({ gsm: gsmOf(9541), cpf: cpf(9541), datasys: [FIBER], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M 24" }] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.eligibleKind, "fibra");
  const legacy = { saleId: row.id, status: "fidelity_reason_incompatible", label: "Fidelização do produto vendido não criada",
    evidence: { windowStart: "2026-11-10", windowEnd: "2026-11-24", fidelityStart: "2026-11-13", consultedOn: "2026-12-16",
      fidelityReason: "Benefício Taxa Habilitação TIM Live" } };
  const target = { auditId: "AUD-N21", batchId: "B-N21", results: audit.results };
  const applied = Engine.applyCbcfBatchResponse(target, { saleChecks: [legacy] }, { auditId: "AUD-N21", batchId: "B-N21", saleIds: [row.id], gsms: [] });
  assert.equal(applied.applied, true);
  assert.equal(row.cbcfSaleCheck.status, "fidelity_in_window");
  assert.equal(row.cbcfSaleCheck.evidence.fidelityDay, 4);
  assert.equal(category(row), "released");
  // Benefício sem relação com a Fibra continua erro de fidelidade.
  const other = Match.reinterpretCbcfCheck({ ...legacy, evidence: { ...legacy.evidence, fidelityReason: "Benefício Super Desc Fidel" } }, "fibra");
  assert.equal(other.status, "fidelity_reason_incompatible");
});

test("N24", "CBCF: 'Super Desc Fidel' é a fidelização do plano, em todos os planos (decisão de 22/12/2026)", () => {
  assert.equal(Match.fidelityReasonCompatible("plano", "Benefício Super Desc Fidel"), true);
  ["aparelho", "acessorio_tim", "fibra"].forEach(kind =>
    assert.equal(Match.fidelityReasonCompatible(kind, "Benefício Super Desc Fidel"), false, kind));
  const evidence = { contractType: "mobile", windowStart: "2026-11-10", windowEnd: "2026-11-24", fidelityStart: "2026-11-10",
    consultedOn: "2026-12-16", fidelityReason: "Benefício Super Desc Fidel" };
  // Erro gravado por versão anterior é reinterpretado e aprova.
  const legacy = { status: "fidelity_reason_incompatible", label: "x", evidence };
  assert.equal(Match.reinterpretCbcfCheck(legacy, "plano").status, "fidelity_in_window");
  assert.equal(Match.reinterpretCbcfCheck(legacy, "aparelho").status, "fidelity_reason_incompatible");
  assert.equal(Match.reinterpretCbcfCheck({ ...legacy, evidence: { ...evidence, fidelityStart: "2026-10-01" } }, "plano").status,
    "fidelity_reason_incompatible", "início fora da janela não aprova");
});

test("N25", "Fibra lida no contrato móvel do cliente não é erro: fica pendente e é consultada de novo", () => {
  const evidence = { contractType: "mobile", windowStart: "2026-11-10", windowEnd: "2026-11-24", fidelityStart: "2026-11-10",
    consultedOn: "2026-12-16", fidelityReason: "Benefício Super Desc Fidel" };
  ["fidelity_reason_unverified", "fidelity_reason_incompatible"].forEach(status => {
    const check = Match.reinterpretCbcfCheck({ status, label: "x", evidence }, "fibra");
    assert.equal(check.status, "contract_type_mismatch");
    assert.equal(Match.isFidelityNotCreatedStatus(check.status), false);
    assert.equal(Match.cbcfNeedsQuery({ cbcfSaleCheck: check }), true);
  });
  assert.equal(Match.cbcfNeedsQuery({ cbcfSaleCheck: { status: "contract_type_mismatch" } }), false);
});

test("N26", "Pacote não liberado (qualquer status) com outro pacote green que bate com a venda: vale o green, mesmo dias depois", () => {
  ["black", "red", "CPF_NOTFOUND", "CPF_NOTMATCH", "Cancelado", "DISABLED", "AbandonedTIM", "Erro técnico", "Pendente", "Status Novo", ""].forEach((status, index) => {
    const gsm = gsmOf(9600 + index), document = cpf(9600 + index);
    const s = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-ANTES", status }] });
    const green = sale({ gsm, cpf: document, protocol: "2-" + (99600 + index), contract: contractOf(s.n), datasys: [],
      thalles: [{ ...TH_ATIV, operation: "PF N/A Ativação Sem Venda de Aparelho/Acessório Fidelidade de Plano", packageId: "PKG-CERTO", date: "2026-11-30 10:00:00" }] });
    const rows = run([s, green], { cbcf: IN_WINDOW }).results.filter(item => item.gsm === gsm);
    assert.equal(rows.length, 1, status);
    assert.equal(category(rows[0]), "released", status + ": " + state(rows[0]).label);
    assert.equal(Report.packageIdsOf(rows[0]), "PKG-CERTO", status);
    assert.equal(rows[0].supersededPackages[0].packageId, "PKG-ANTES", status);
  });
});

test("N27", "Green que não bate com a venda do Datasys (linha, plano, cliente, IMEI ou data anterior) não substitui o pacote reprovado", () => {
  const check = (n, change, datasys = ATIV, old = TH_ATIV) => {
    const gsm = gsmOf(n), document = cpf(n);
    const s = sale({ gsm, cpf: document, datasys: [datasys], thalles: [{ ...old, status: "black" }] });
    const green = sale({ gsm, cpf: document, protocol: "2-" + (99000 + n), contract: contractOf(s.n), datasys: [], thalles: [{ ...old, date: "2026-11-12 10:00:00", ...change }] });
    const row = run([s, green], { cbcf: IN_WINDOW }).results.find(item => item.protocol === s.protocol);
    assert.equal(category(row), "error", JSON.stringify(change));
    assert.notEqual(row.packageReplaced, true);
  };
  check(9621, { gsm: gsmOf(9721) });
  check(9622, { plan: "TIM Controle Smart" });
  check(9623, { cpf: cpf(9723) });
  check(9624, { date: "2026-10-01 10:00:00" });
  check(9625, { imei: imeiOf(9725) }, DEVICE(9625), TH_DEVICE(9625));
});

test("N28", "Mesma venda lançada duas vezes: o green com a data da venda reprovada volta para ela e o outro lançamento é duplicado", () => {
  const gsm = gsmOf(9641), document = cpf(9641);
  const first = sale({ gsm, cpf: document, contract: "", datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-BLACK", status: "black" }] });
  const second = sale({ gsm, cpf: document, contract: "", date: "12/11/2026", datasys: [{ ...ATIV, modality: "Portabilidade Pós-pago" }], thalles: [] });
  const green = sale({ gsm, cpf: document, contract: "", protocol: "2-99641", datasys: [], thalles: [{ ...TH_ATIV, packageId: "PKG-GREEN", date: "2026-11-10 10:00:00" }] });
  const audit = run([first, second, green], { cbcf: IN_WINDOW });
  const row = audit.results.find(item => item.protocol === first.protocol), other = audit.results.find(item => item.protocol === second.protocol);
  assert.equal(Report.packageIdsOf(row), "PKG-GREEN");
  assert.notEqual(category(row), "error");
  assert.equal(state(other).label, "Venda duplicada");
  assert.equal(audit.results.filter(item => item.gsm === gsm).length, 2);
});

test("N29", "Pacote de 1 a 3 dias antes do Datasys: a janela da fidelização conta da data do pacote (decisão de 22/12/2026)", () => {
  const withPackage = (date, status = "green") => sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, date, status }] });
  const items = [["2026-11-09 10:00:00", "2026-11-09"], ["2026-11-07 10:00:00", "2026-11-07"], ["2026-11-10 10:00:00", undefined],
    ["2026-11-06 10:00:00", undefined], ["2026-11-12 10:00:00", undefined]].map(([date, expected]) => ({ item: withPackage(date), expected }));
  const notGreen = withPackage("2026-11-09 10:00:00", "red");
  const audit = run([...items.map(entry => entry.item), notGreen]);
  items.forEach(({ item, expected }) => {
    assert.equal(only(audit, item).packageDate, expected);
    assert.equal(only(audit, item).saleDate, "2026-11-10", "a data da venda não muda");
  });
  assert.equal(only(audit, notGreen).packageDate, undefined, "pacote não liberado não define a janela");
});

test("N30", "Pacote reprovado que foi reenviado e aprovado na mesma venda não vira 'Não lançada no Datasys'", () => {
  const check = (n, change, excluded, greenDate = "2026-11-10 12:00:00") => {
    const gsm = gsmOf(n), document = cpf(n);
    const s = sale({ gsm, cpf: document, datasys: [ATIV], thalles: [{ ...TH_ATIV, date: greenDate }] });
    const old = sale({ gsm, cpf: document, protocol: "2-" + (99000 + n), contract: "", datasys: [],
      thalles: [{ ...TH_ATIV, status: "red", date: "2026-11-10 10:00:00", ...change }] });
    const audit = run([s, old], { cbcf: IN_WINDOW });
    assert.equal(category(audit.results.find(row => row.protocol === s.protocol)), "released");
    const left = audit.results.filter(row => row.protocol === old.protocol);
    assert.equal(left.length, excluded ? 0 : 1, JSON.stringify(change));
    if (excluded) assert.equal(audit.ignoredList.some(row => row.reason === "pacote_substituido"), true);
    else assert.equal(state(left[0]).label, "Não lançada no Datasys");
  };
  check(9651, {}, true);
  check(9652, { status: "black" }, true);
  check(9653, { plan: "TIM Controle Smart" }, true);
  check(9654, { gsm: gsmOf(9754) }, false);
  check(9656, { date: "2026-11-10 15:00:00" }, true);
});

// Venda com pacote errado e pacote certo: a venda conta uma vez, pelo certo, e o errado não vira outro erro.
function wrongAndRight(n, own, others, datasys = [ATIV]) {
  const gsm = gsmOf(n), document = cpf(n);
  const pack = (id, status, hour, change = {}) => ({ ...TH_ATIV, packageId: id, status, date: "2026-11-10 " + hour + ":00:00", ...change });
  const s = sale({ gsm, cpf: document, contract: "", datasys, thalles: own.map(item => pack(...item)) });
  const rest = others.map((item, index) => sale({ gsm, cpf: document, contract: "", protocol: "2-" + (97000 + n * 3 + index), datasys: [], thalles: [pack(...item)] }));
  const audit = run([s, ...rest], { cbcf: IN_WINDOW });
  return { audit, rows: audit.results.map(row => state(row).label + " " + Report.packageIdsOf(row)) };
}
const OTHER_PLAN = { plan: "TIM Controle Smart" };

test("N32", "Pacote errado e pacote certo no mesmo protocolo: vale o liberado que bate com o Datasys, em qualquer ordem", () => {
  const ok = ["Aprovada na auditoria CERTO"];
  assert.deepEqual(wrongAndRight(9661, [["ERRADO", "red", "10", OTHER_PLAN], ["CERTO", "green", "12"]], []).rows, ok);
  assert.deepEqual(wrongAndRight(9662, [["ERRADO", "green", "10", OTHER_PLAN], ["CERTO", "green", "12"]], []).rows, ok);
  assert.deepEqual(wrongAndRight(9663, [["CERTO", "green", "10"], ["ERRADO", "red", "12"]], []).rows, ok);
  // Só o de outro plano liberado e o da venda reprovado: o pacote da venda continua reprovado.
  assert.equal(wrongAndRight(9664, [["ERRADO", "green", "10", OTHER_PLAN], ["VENDA", "red", "12"]], []).rows[0].startsWith("Anomalia definitiva"), true);
  // Cancelamento depois da liberação continua aguardando a regra da gerência.
  assert.notEqual(wrongAndRight(9665, [["CERTO", "green", "10"], ["FIM", "Cancelado", "12"]], []).rows[0], ok[0]);
});

test("N33", "Pacote errado e pacote certo em protocolos diferentes: uma venda, com o ID do certo, e o errado fora da contagem", () => {
  const ok = ["Aprovada na auditoria CERTO"];
  [[9671, [["CERTO", "green", "12"]], [["ERRADO", "red", "10", OTHER_PLAN]]], [9672, [["CERTO", "green", "12"]], [["ERRADO", "green", "10", OTHER_PLAN]]],
    [9673, [["ERRADO", "green", "10", OTHER_PLAN]], [["CERTO", "green", "12"]]], [9674, [["CERTO", "green", "10"]], [["REFEITO", "red", "12"]]],
    [9675, [["CERTO", "green", "10"]], [["REFEITO", "green", "12"]]]]
    .forEach(([n, own, others]) => assert.deepEqual(wrongAndRight(n, own, others).rows, ok, "cenário " + n));
  const { audit } = wrongAndRight(9676, [["CERTO", "green", "12"]], [["ERRADO", "green", "10", OTHER_PLAN]]);
  assert.ok(/não contado: ERRADO/.test(audit.results[0].matchType), "o pacote errado fica citado na venda");
});

test("N34", "Pacote a mais que é outra venda continua erro: outra linha, outra operação, outro aparelho ou mais de 15 dias", () => {
  const labels = (n, change, own = [], datasys = [ATIV]) => wrongAndRight(n, [["CERTO", "green", "12", ...own]], [["OUTRO", "green", "10", change]], datasys).rows;
  assert.equal(labels(9681, { gsm: gsmOf(9781) }).includes("Não lançada no Datasys OUTRO"), true);
  assert.equal(labels(9682, { operation: "trc_plano", ...OTHER_PLAN }).includes("Não lançada no Datasys OUTRO"), true);
  assert.equal(labels(9683, { ...TH_DEVICE(9783) }, [TH_DEVICE(9683)], [DEVICE(9683)]).includes("Não lançada no Datasys OUTRO"), true);
});

test("N35", "Baixa no Datasys com plano diferente do único pacote liberado da linha: uma venda só, com aviso para conferir", () => {
  const { audit, rows } = wrongAndRight(9691, [], [["LIBERADO", "green", "12", OTHER_PLAN]]);
  assert.deepEqual(rows, ["Aprovada na auditoria LIBERADO"]);
  assert.equal(audit.results[0].mergeMethod, "customer_line_plan_differs");
  assert.match(Match.describeAuditResult(audit.results[0]).reason, /conferir a baixa/);
  // Pacote reprovado, de outra linha ou de mais de 3 dias não comprova a baixa.
  [["red", {}], ["green", { gsm: gsmOf(9792) }], ["green", { date: "2026-11-05 10:00:00" }]].forEach(([status, change], index) => {
    const result = wrongAndRight(9692 + index, [], [["X", status, "12", { ...OTHER_PLAN, ...change }]]);
    assert.equal(result.audit.results.some(row => category(row) === "released"), false);
  });
});

test("N31", "Alteração de endereço no Thalles não é venda", () => {
  const audit = run([sale({ datasys: [ATIV], thalles: [TH_ATIV] }), sale({ datasys: [], thalles: [{ operation: "alt_endereco", plan: "" }] })]);
  assert.equal(audit.results.length, 1);
  assert.equal(audit.ignoredList.some(row => row.reason === "alteracao_cadastral"), true);
});

test("N22", "Só o nome do plano conta, a numeração não, em todos os planos (decisão de 18/12/2026)", () => {
  const pairs = [["TIM BLACK A 6.0", "TIM Black A 9 0"], ["TIM CONTROLE REDES SOCIAIS 8.0", "TIM Controle Redes Sociais 9 0"],
    ["TIM BLACK FAMÍLIA PREMIUM 2.0", "TIM Black Família Premium 2"], ["TIM CONTROLE SMART 9.0", "TIM Controle Smart"]];
  pairs.forEach(([left, right]) => assert.equal(Match.samePlanIgnoringVersion(left, right), true, left + " × " + right));
  // Nome diferente continua divergência; número de oferta (velocidade da Fibra) faz parte do nome.
  assert.equal(Match.samePlanIgnoringVersion("TIM CONTROLE PLUS 2.0", "TIM Controle Premium 2 0"), false);
  assert.equal(Match.samePlanIgnoringVersion("TIM BLACK A", "TIM BLACK B"), false);
  assert.equal(Match.samePlanIgnoringVersion("TIM FIBRA 1GB EMP 25", "TIM Fibra 600M GP 25"), false);
  // Mesmo protocolo, plano com outra numeração: sem divergência, aprovado.
  const same = sale({ datasys: [{ ...ATIV, plan: "TIM CONTROLE REDES SOCIAIS 8.0" }], thalles: [{ ...TH_ATIV, plan: "TIM Controle Redes Sociais 9 0" }] });
  const audit = run([same], { cbcf: IN_WINDOW });
  assert.deepEqual(only(audit, same).errors, []);
  assert.equal(only(audit, same).fieldChecks.planStatus, "confere (versão diferente)");
  assert.equal(category(only(audit, same)), "released");
  // Protocolos diferentes, mesmo cliente e linha, plano com outra numeração e pacote reenviado: vincula ao pacote
  // aprovado mais próximo da venda; o outro fica como pacote substituído (não é contado).
  const gsm = gsmOf(9551), document = cpf(9551);
  const ds = sale({ gsm, cpf: document, contract: contractOf(9551), datasys: [{ ...ATIV, plan: "TIM BLACK A 6.0" }], thalles: [] });
  const pk = sale({ gsm, cpf: document, contract: contractOf(9551), datasys: [], thalles: [
    { ...TH_ATIV, plan: "TIM Black A 9 0", packageId: "PKG-ANTIGO", protocol: "2-99551", status: "DISABLED", date: "2026-11-04 09:00:00" },
    { ...TH_ATIV, plan: "TIM Black A 9 0", packageId: "PKG-CERTO", protocol: "2-99552", date: "2026-11-15 10:00:00" }] });
  const audit2 = run([ds, pk], { cbcf: IN_WINDOW });
  const rows = audit2.results.filter(row => row.gsm === gsm);
  assert.equal(rows.length, 1, "venda e pacotes contam uma vez");
  assert.equal(rows[0].mergeMethod, "customer_plan_window");
  assert.equal(Report.packageIdsOf(rows[0]), "PKG-CERTO");
  assert.deepEqual(rows[0].supersededPackages.map(item => item.packageId), ["PKG-ANTIGO"]);
  assert.equal(category(rows[0]), "released");
});

test("N23", "Plano diferente entre Datasys e Thalles na venda vinculada não reprova, com nome ou número diferente (decisão de 20/12/2026)", () => {
  const upgrade = sale({ datasys: [{ ...ATIV, plan: "TIM CONTROLE PLUS 2.0" }], thalles: [{ ...TH_ATIV, plan: "TIM Controle Premium 2 0" }] });
  const fiber = sale({ datasys: [{ ...FIBER, plan: "TIM FIBRA 1GB EMP 25" }], thalles: [{ operation: "ativ_fibra_pf", plan: "TIM Fibra 600M GP 25" }] });
  const audit = run([upgrade, fiber], { cbcf: IN_WINDOW });
  [upgrade, fiber].forEach(item => {
    const row = only(audit, item);
    assert.equal(row.transactionMatched, true);
    assert.equal(row.fieldChecks.planStatus, "diverge");
    assert.deepEqual(row.errors, [], "plano diferente não é erro");
    assert.equal(row.planDiffersAccepted, true);
    assert.match(Match.describeAuditResult(row).reason, /Plano diferente entre as fontes .*não reprova/);
  });
  assert.equal(category(only(audit, upgrade)), "released");
  assert.notEqual(category(only(audit, fiber)), "error");
});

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
