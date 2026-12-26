// TESTES DE INTEGRAÇÃO: matriz das 36 regras obrigatórias no fluxo completo
// DATASYS → NORMALIZAÇÃO → FILTRO → THALLES → CRUZAMENTO → VALIDAÇÃO → CBCF (simulado) → CLASSIFICAÇÃO → EXCEL.
// Todos os dados são sintéticos e anonimizados (CPFs de teste com dígito verificador válido).
"use strict";

const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");
const Engine = require("../src/audit-engine.js");
const Report = require("../src/audit-report.js");

const DS_HEADERS = ["Pedido", "Número da Ordem Siebel", "Data Pedido", "GSM", "Nome Cliente", "CPF Cliente", "Loja", "Nome Vendedor",
  "Operação", "Modalidade de Venda", "Plano Habilitação", "Grupo Estoque", "Tipo Produto", "Cod Produto", "Descrição", "Serial", "Número do Contrato"];
const TH_HEADERS = ["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "IMEI", "Serial Acessório", "Status", "Loja",
  "Número do Contrato", "Data da transação", "Histórico de Alterações"];
// Regra 4: pacote green só comprova a venda com registro de envio da documentação ("Documento liberado").
const DOC_RELEASED = "alterado por Analista Ficticio em 10/11/2026 10:05 Documento liberado";
// CPFs fictícios com dígito verificador inválido de propósito: nunca coincidem com um CPF real.
const CPF = ["90000000100", "90000000200", "90000000300", "90000000400", "90000000500", "90000000600", "90000000700", "90000000800"];
const TIM_ACCESSORY_CODE = "4014927";

let sequence = 0;
// Uma venda = linhas Datasys + linhas Thalles com o mesmo protocolo.
function sale(spec) {
  sequence += 1;
  const n = String(sequence).padStart(3, "0");
  const protocol = spec.protocol || "1-" + (5000 + sequence);
  const gsm = spec.gsm || "6199" + String(1000000 + sequence).slice(1);
  const cpf = spec.cpf || CPF[sequence % CPF.length];
  const store = spec.store === undefined ? "LOJA CENTRO" : spec.store;
  const date = spec.date || "10/11/2026";
  const contract = spec.contract === undefined ? "7" + String(100000 + sequence) : spec.contract;
  const name = spec.name || "Cliente " + n;
  const ds = (spec.datasys || []).map(item => [
    "PV" + n, item.protocol || protocol, item.date || date, item.gsm ?? gsm, name, item.cpf || cpf, item.store ?? store, "Vendedor A",
    item.operation || "", item.modality || "", item.plan || "", item.stock || "", item.type || "", item.code || "", item.description || "",
    item.serial || "", item.contract ?? contract
  ]);
  const th = (spec.thalles || []).map((item, index) => [
    item.packageId || "PKG" + n + "-" + index, item.protocol || protocol, item.gsm ?? gsm, item.cpf || cpf, item.operation || "",
    item.plan || "", item.imei || "", item.accessorySerial || "", item.status ?? "Green", item.store ?? store,
    item.contract ?? contract, item.date || "2026-11-10", item.history ?? (/^green$/i.test(String(item.status ?? "Green")) ? DOC_RELEASED : "")
  ]);
  return { name, gsm, protocol, ds, th, sheet: spec.sheet };
}

function run(sales, options = {}) {
  const datasys = [DS_HEADERS, ...sales.flatMap(item => item.ds)];
  const thallesOriginal = [TH_HEADERS, ...sales.flatMap(item => item.sheet === "copy" ? [] : item.th)];
  const thallesSheets = [{ sheetName: "Original", matrix: thallesOriginal }];
  const copies = sales.filter(item => item.sheet === "copy" || item.sheet === "both");
  if (copies.length) thallesSheets.push({ sheetName: "Cópia", matrix: [TH_HEADERS, ...copies.flatMap(item => item.th)] });
  if (options.extraColumns) [datasys, ...thallesSheets.map(sheet => sheet.matrix)].forEach(matrix =>
    matrix.forEach((line, index) => { matrix[index] = line.concat(options.extraColumns.map(name => index ? "texto" : name)); }));
  const audit = Engine.runAudit({ datasysSheet: { sheetName: "RELTOTALATIVACOESExport", matrix: datasys }, thallesSheets });
  if (options.cbcf) applyCbcf(audit.results, options.cbcf);
  return audit;
}

// CBCF SIMULADO: aplica o resultado da avaliação por venda como o agente faria. Não é homologação real.
function applyCbcf(results, statusForSale) {
  const Match = require("../src/audit-match.js");
  Match.filterEligibleCbcfSales(results).forEach(row => {
    const status = typeof statusForSale === "function" ? statusForSale(row) : statusForSale;
    if (!status) return;
    row.cbcfSaleCheck = { status, label: "CBCF simulado: " + status };
    row.cbcf = Match.isCbcfApprovalStatus(status) ? "yes" : Match.isFidelityNotCreatedStatus(status) ? "no" : "pending";
  });
}

const byName = (audit, item) => audit.results.filter(row => row.customer === item.name);
function only(audit, item) {
  const rows = byName(audit, item);
  assert.equal(rows.length, 1, item.name + ": esperado 1 resultado, obtido " + rows.length);
  return rows[0];
}
const category = (audit, row) => Engine.categoryOf(row, {});
const reasons = audit => audit.sourceSummary.ignoredReasons || {};

const ATIV = { operation: "ATIV_POS_FAT", modality: "Ativação Pós-pago", plan: "TIM Black" };
const MIGR = { operation: "MIGR_PRE_POS_FAT", modality: "Migração Pré-Pós", plan: "TIM Black" };
const TH_ATIV = { operation: "Ativação", plan: "TIM Black" };
const TH_MIGR = { operation: "Migração", plan: "TIM Black" };
const DEVICE = { operation: "VENDA_APARELHO", modality: "Venda de aparelho", stock: "APARELHOS", type: "AP", description: "SMARTPHONE MODELO X", serial: "350000035643804" };
const TH_DEVICE = { operation: "Venda de aparelho", imei: "350000035643804" };
const ACCESSORY = { operation: "VENDA_ACESSORIO", modality: "Venda de acessório", stock: "ACESSORIOS", type: "AC", code: TIM_ACCESSORY_CODE, description: "ACESSORIO TIM", serial: "ACS-77AB01" };
const TH_ACCESSORY = { operation: "Venda de acessório", accessorySerial: "ACS-77AB01" };

const cases = [];
const test = (id, title, fn) => cases.push({ id, title, fn });

test(1, "Ativação TIM Black sem aparelho entra e exige CBCF", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.cbcfRequired, true);
  assert.deepEqual(row.documentationTypes, ["Plano faturado"]);
  assert.equal(category(audit, row), "released");
});
test(2, "Migração para TIM Black sem aparelho entra", () => {
  const s = sale({ datasys: [MIGR], thalles: [TH_MIGR] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  assert.equal(only(audit, s).cbcfRequired, true);
  assert.equal(category(audit, only(audit, s)), "released");
});
const ignoredCase = (id, title, dsItem, thItem, reason) => test(id, title, () => {
  const s = sale({ datasys: [dsItem], thalles: [thItem] });
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 0, "não pode aparecer nos resultados");
  assert.ok(reasons(audit)[reason] >= 1, "motivo " + reason + " em " + JSON.stringify(reasons(audit)));
});
// Dependente: deve constar no Datasys e no Thalles (auditado e cruzado); não vai ao CBCF porque não gera fidelidade.
const dependentCase = (id, title, dsItem, thItem) => test(id, title, () => {
  const s = sale({ datasys: [dsItem], thalles: [thItem] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.transactionMatched, true, "cruzou Datasys × Thalles");
  assert.equal(row.cbcfRequired, false, "Dependente não exige CBCF");
  assert.equal(require("../src/audit-match.js").filterEligibleCbcfSales(audit.results).length, 0, "não é enviado ao CBCF");
  assert.equal(reasons(audit).plano_dependente, undefined, "não é ignorado");
  assert.equal(category(audit, row), "released");
});
dependentCase(3, "Ativação dependente entra, sem CBCF", { operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }, { operation: "Ativação", plan: "TIM Black Dependente" });
dependentCase(4, "Migração dependente entra, sem CBCF", { operation: "MIGR_PRE_POS_FAT", modality: "Migração", plan: "TIM Black Família Dep." }, { operation: "Migração", plan: "TIM Black Família Dep." });
dependentCase(10, "Troca de plano dependente entra, sem CBCF", { operation: "TRC_PLANO", modality: "Troca de plano", plan: "TIM Black Dep" }, { operation: "Troca de plano", plan: "TIM Black Dep" });
dependentCase(19, "Portabilidade dependente entra, sem CBCF", { operation: "PORT_POS", modality: "Portabilidade Dependente Família", plan: "TIM Black Dependente" }, { operation: "Portabilidade", plan: "TIM Black Dependente" });
test("R11", "Datasys real: Modalidade Venda é a operação e DEPENDENTE FAMILIA + CHIP entra sem CBCF", () => {
  const Match = require("../src/audit-match.js");
  const matrix = [["GSM", "Número Ordem Siebel", "Data Pedido", "Tipo Pedido", "Modalidade Venda", "Descrição Comercial", "Plano Habilitação", "Filial", "CPF Cliente", "Nome Cliente", "Contrato", "Grupo Estoque", "Tipo Produto", "Serial"],
    ["61990000001", "2026900000001", "2026-12-02", "Venda", "DEPENDENTE FAMILIA + CHIP", "TIMCHIP PLANO POS TRIPLO 4G HLR 460", "TIM BLACK DEPENDENTE", "LOJA CENTRO", "90000000100", "Cliente R11", "", "CHIP", "CH", "'89550000000932930469"],
    ["61990000002", "2026900000002", "2026-12-02", "Serviço", "UPGRADE PÓS-PÓS", "", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000001000100", "Cliente R11b", "71000099", "Serviço", "SV", ""]];
  const parsed = Engine.convertSheet(matrix, "Datasys", "relPlanilhaVendasTimExport");
  const [dependent, upgrade] = parsed.rows;
  assert.equal(dependent.modality, "DEPENDENTE FAMILIA + CHIP", "Modalidade Venda lida como modalidade, não a descrição do chip");
  assert.equal(upgrade.modality, "UPGRADE PÓS-PÓS");
  assert.equal(Match.scopeExclusionReason(dependent), "");
  assert.equal(Match.operationKinds(dependent).activation, true);
  assert.equal(Match.requiresCbcfForSale(dependent), false);
  assert.equal(Match.requiresCbcfForSale(upgrade), true);
  assert.equal(Match.operationKinds(upgrade).planChange, true);
});
test("R12", "Thalles 'Sem Venda de Aparelho/Acessório' não vira venda de aparelho", () => {
  const th = [["MSISDN", "CPF|CNPJ", "ID do pacote", "Operação", "Nome do Plano", "IMEI", "Status detalhado", "Código da Loja", "Protocolo", "Número do Contrato"],
    ["61990000003", "90000000100", "90001", "PF N/A Ativação Sem Venda de Aparelho/Acessório Fidelidade de Plano", "TIM CONTROLE SMART 9.0", "", "green", "LOJA CENTRO", "2026900000003", "81000003"]];
  const parsed = Engine.convertSheet(th, "Thalles", "pacotes");
  const row = parsed.rows[0];
  assert.notEqual(row.itemCategory, "aparelho");
  assert.equal(require("../src/audit-match.js").isDeviceSale(row), false);
});
test("R13", "Datasys real: 'Contrato' igual ao número da linha (ou protocolo) não é tratado como contrato", () => {
  const matrix = [["GSM", "Número Ordem Siebel", "Data Pedido", "Modalidade Venda", "Plano Habilitação", "Filial", "CPF Cliente", "Contrato"],
    ["61990000004", "", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "90000004"],
    ["61990000005", "", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "61990000005"],
    ["61990000006", "2026900000006", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "2026900000006"],
    ["61990000007", "", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "71000099"]];
  const rows = Engine.convertSheet(matrix, "Datasys", "rel").rows;
  assert.deepEqual(rows.map(row => row.contractKey), ["", "", "", "71000099"], "somente contrato real é mantido");
  assert.deepEqual(rows.map(row => row.contractNotContract || ""), ["gsm", "gsm", "protocolo", ""]);
  assert.equal(rows[0].contractReported, "90000004", "valor original preservado");
  const th = [["MSISDN", "CPF", "ID do pacote", "Operação", "Nome do Plano", "Status detalhado", "Código da Loja", "Protocolo", "Data da Transação"],
    ["61990000004", "90000000100", "90004", "trc_plano", "TIM Controle Smart 9 0", "green", "LOJA CENTRO", "2026900000104", "02122026"]];
  const audit = Engine.runAudit({ datasysSheet: { matrix: [matrix[0], matrix[1]] }, thallesSheets: [{ matrix: th }] });
  const result = audit.results.find(row => row.sourceRows.datasys.length);
  assert.ok(result, "venda Datasys presente");
  assert.equal(result.documentationMissing, false, "não gera Documentação não enviada por um contrato que é o número da linha");
  assert.equal(result.contract, "");
  assert.ok(/número da linha/.test(result.matchType), "cruzamento registra o valor desconsiderado");
});
test("R14", "Thalles: tentativas sem pacote e alteração cadastral ficam fora das vendas, com motivo", () => {
  const Match = require("../src/audit-match.js");
  const th = [["MSISDN", "CPF", "ID do pacote", "Operação", "Nome do Plano", "Status detalhado", "Código da Loja", "Protocolo"],
    ["", "90000000100", "91001", "", "", "AbandonedAPP", "LOJA CENTRO", ""],
    ["", "90000000100", "91002", "", "", "NOT_SAMEPERSON", "LOJA CENTRO", ""],
    ["", "90000000100", "91003", "", "", "LIVENESS_ERROR", "LOJA CENTRO", ""],
    ["", "90000000100", "91004", "alt_cadastro", "", "green", "LOJA CENTRO", "2026900000201"],
    ["61990000008", "90000000100", "91005", "alt_pfl_fatura", "", "green", "LOJA CENTRO", "2026900000202"],
    ["61990000009", "90000000100", "91006", "trc_plano", "TIM Controle Smart 9 0", "AbandonedTIM", "LOJA CENTRO", "2026900000203"]];
  const rows = Engine.convertSheet(th, "Thalles", "pacotes").rows;
  assert.deepEqual(rows.map(Match.scopeExclusionReason),
    ["tentativa_sem_pacote", "tentativa_identidade_reprovada", "tentativa_identidade_reprovada", "alteracao_cadastral", "alteracao_cadastral", ""]);
  const ds = [["GSM", "Número Ordem Siebel", "Data Pedido", "Modalidade Venda", "Plano Habilitação", "Filial"],
    ["61990000010", "2026900000300", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO"]];
  const audit = Engine.runAudit({ datasysSheet: { matrix: ds }, thallesSheets: [{ matrix: th }] });
  const r = reasons(audit);
  assert.equal(r.tentativa_sem_pacote, 1);
  assert.equal(r.tentativa_identidade_reprovada, 2);
  assert.equal(r.alteracao_cadastral, 2);
  // Pacote real abandonado não é "tentativa": sem venda no Datasys, sai como pacote abandonado.
  assert.equal(r.pacote_abandonado, 1, "pacote real abandonado sem venda no Datasys");
  // Linha Datasys sem operação nunca é tratada como tentativa do Thalles.
  assert.equal(Match.scopeExclusionReason({ source: "Datasys", operation: "", plan: "" }), "");
});
test("R15", "Vínculos alternativos: mesmo IMEI, mesmo contrato e upgrade com até 3 dias de diferença", () => {
  const ds = [["GSM", "Número Ordem Siebel", "Data Pedido", "Modalidade Venda", "Plano Habilitação", "Filial", "CPF Cliente", "Nome Cliente", "Contrato", "Serial", "Tipo Produto", "Grupo Estoque"],
    ["61990000011", "2026900000011", "2026-12-05", "TROCA DE APARELHO", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "Cliente Imei", "", "350000066565579", "AP", "APARELHOS"],
    ["61990000011", "2026900000012", "2026-12-05", "ATIVAÇÃO CONTROLE", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "Cliente Imei", "", "", "SV", "Serviço"],
    ["", "", "2026-12-07", "ATIVAÇÃO LIVE TIM", "TIM FIBRA 600M GP 25", "LOJA CENTRO", "90000000200", "Cliente Fibra", "00006127", "", "SV", "Serviço"],
    ["61990000013", "", "2026-12-10", "UPGRADE PÓS-PÓS", "TIM BLACK FAMÍLIA PLUS 2.0", "LOJA CENTRO", "90000000800", "Cliente Upgrade", "90000013", "", "SV", "Serviço"]];
  const DOC = "alterado por Analista Ficticio em 05/12/2026 10:00 Documento liberado";
  const th = [["MSISDN", "CPF", "ID do pacote", "Operação", "Nome do Plano", "IMEI", "Status detalhado", "Código da Loja", "Protocolo", "Número do Contrato", "Data da Transação", "Histórico de Alterações"],
    ["61990000011", "90000000100", "92001", "fid_base", "TIM Controle Smart 9 0", "350000066565579", "green", "C1", "2026900000099", "", "05122026", DOC],
    ["61990000011", "90000000100", "92002", "ativ_cont_fat", "TIM Controle Smart 9 0", "", "green", "C1", "2026900000012", "", "05122026", DOC],
    ["61990000012", "90000000200", "92003", "PF N/A Ativação Sem Venda de Aparelho/Acessório Fidelidade de Plano", "TIM FIBRA 600M GP 25", "", "green", "C1", "2026900000098", "00006127", "03/12/2026", DOC],
    ["61990000013", "90000000800", "92004", "migr_pre_pos_fat", "TIM Black Família Plus 2 0", "", "green", "C1", "2026900000097", "", "08122026", DOC],
    ["61990000013", "90000000800", "92005", "fid_base", "TIM Controle Plus 2 0", "350000079124612", "green", "C1", "2026900000096", "", "08122026", DOC]];
  const audit = Engine.runAudit({ datasysSheet: { matrix: ds }, thallesSheets: [{ matrix: th }] });
  const byMethod = method => audit.results.filter(row => row.mergeMethod === method);
  assert.equal(byMethod("imei_unique").length, 1, "troca de aparelho vinculada ao fid_base pelo IMEI");
  assert.equal(byMethod("transaction").length, 1, "ativação vinculada pelo protocolo");
  const fiber = byMethod("contract_unique");
  assert.equal(fiber.length, 1, "Fibra vinculada pelo contrato");
  assert.equal(fiber[0].gsm, "61990000012", "GSM vem do pacote Thalles quando o Datasys não tem");
  const upgrade = byMethod("gsm_operation_plan_window");
  assert.equal(upgrade.length, 1, "upgrade com 2 dias de diferença vinculado ao pacote do mesmo plano");
  assert.ok(/Família Plus/i.test(upgrade[0].plan) || /familia plus/i.test(upgrade[0].plan.normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
  const notLaunched = audit.results.filter(row => row.unmatchedConclusion === "nao_lancada_datasys");
  assert.equal(notLaunched.length, 1, "fid_base com aparelho sem venda no Datasys");
  assert.equal(Engine.resultState(notLaunched[0], {}).label, "Não lançada no Datasys");
  assert.equal(notLaunched[0].customer, "Cliente Upgrade", "nome buscado no Datasys pelo CPF");
  assert.equal(audit.results.filter(row => Engine.categoryOf(row, {}) === "pending" && !row.cbcfRequired).length, 0, "nenhuma pendência sem CBCF");
});
test("R16", "Sem par: fora do período sai; sem pacote é erro; candidato que não confere (plano e data) é erro dos dois lados (decisão de 17/12/2026)", () => {
  const ds = [["GSM", "Número Ordem Siebel", "Data Pedido", "Modalidade Venda", "Plano Habilitação", "Filial", "CPF Cliente", "Nome Cliente"],
    ["61990000021", "2026900000021", "2026-12-02", "UPGRADE PÓS-PÓS", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000100", "Com par"],
    ["61990000022", "", "2026-12-01", "UPGRADE PÓS-PÓS", "TIM BLACK PREMIUM 2.0", "LOJA CENTRO", "90000000200", "Sem pacote"],
    ["61990000023", "", "2026-12-10", "UPGRADE PÓS-PÓS", "TIM BLACK PREMIUM 2.0", "LOJA CENTRO", "90000000800", "Ambíguo"]];
  const th = [["MSISDN", "CPF", "ID do pacote", "Operação", "Nome do Plano", "Status detalhado", "Código da Loja", "Protocolo", "Data da Transação"],
    ["61990000021", "90000000100", "93001", "trc_plano", "TIM Controle Smart 9 0", "green", "C1", "2026900000021", "02122026"],
    ["61990000024", "90000010300", "93002", "PF N/A Troca de Aparelho Reembolso", "TIM BLACK A 9 0", "green", "C1", "2026900000094", "18/11/2026"],
    ["61990000023", "90000000800", "93003", "trc_plano", "TIM Controle Smart 9 0", "green", "C1", "2026900000093", "01122026"]];
  const audit = Engine.runAudit({ datasysSheet: { matrix: ds }, thallesSheets: [{ matrix: th }] });
  assert.equal(reasons(audit).fora_do_periodo, 1, "pacote de 18/11 fora do período 02–10/12");
  const noPackage = audit.results.find(row => row.customer === "Sem pacote");
  assert.equal(Engine.resultState(noPackage, {}).label, "Documentação não enviada");
  // Mesmo GSM/CPF dos dois lados, mas plano e data diferentes: não há vínculo. Decisão do responsável (17/12/2026):
  // venda sem pacote no Thalles e pacote sem venda no Datasys são erro.
  const ambiguous = audit.results.filter(row => row.customer === "Ambíguo");
  assert.equal(ambiguous.length, 2);
  assert.deepEqual(ambiguous.map(row => Engine.resultState(row, {}).label).sort(), ["Documentação não enviada", "Não lançada no Datasys"]);
});
// ---- Correções do relatório real nº 2 (dados sintéticos com o mesmo formato) ----
const DS2 = ["GSM", "Número Ordem Siebel", "Data Pedido", "Modalidade Venda", "Plano Habilitação", "Filial", "CPF Cliente", "Nome Cliente", "Contrato", "Fone Cliente", "Tipo Produto", "Grupo Estoque", "Cod Produto", "Serial"];
const TH2 = ["MSISDN", "CPF", "ID do pacote", "Operação", "Nome do Plano", "Status detalhado", "Código da Loja", "Protocolo", "Número do Contrato", "Data de Criação", "Data da Transação"];
const audit2 = (ds, th) => Engine.runAudit({ datasysSheet: { matrix: [DS2, ...ds] }, thallesSheets: [{ matrix: [TH2, ...th] }] });
const byCustomer = (audit, name) => audit.results.filter(row => row.customer === name);
test("N1", "Mesmo protocolo e plano só com outra versão no Datasys (6.0 × 9 0) não é divergência", () => {
  const audit = audit2(
    [["61990000101", "2026900000101", "2026-11-20", "UPGRADE PÓS-PÓS", "TIM BLACK A 6.0", "LOJA CENTRO", "90000000100", "Versão", "", "", "", "", "", ""]],
    [["61990000101", "90000000100", "95101", "trc_plano", "TIM Black A 9 0", "green", "C1", "2026900000101", "", "20/11/2026 10:00", "20112026"]]);
  const [row] = byCustomer(audit, "Versão");
  assert.equal(row.mergeMethod, "transaction");
  assert.deepEqual(row.errors, []);
  assert.equal(row.fieldChecks.planStatus, "confere (versão diferente)");
  assert.equal(Engine.categoryOf(row, {}), "pending", "segue para o CBCF, sem erro");
  const Match = require("../src/audit-match.js");
  assert.equal(Match.samePlanIgnoringVersion("TIM CONTROLE PLUS 2.0", "TIM Controle A Plus 9 0"), false, "plano diferente continua diferente");
  assert.equal(Match.planBaseKey("TIM Fibra 600M 24-2"), Match.planBaseKey("TIM FIBRA 600M 24"));
});
test("N2", "Thalles com 'Data da Transação' vazia usa 'Data de Criação'; venda fora do período do Thalles fica pendente", () => {
  const audit = audit2(
    [["61990000102", "", "2026-11-03", "UPGRADE PÓS-PÓS", "TIM BLACK FAMÍLIA VIP 2.0", "LOJA CENTRO", "90000000200", "Antes do Thalles", "2026811111111", "", "", "", "", ""],
     ["61990000103", "", "2026-11-12", "UPGRADE PÓS-PÓS", "TIM BLACK FAMÍLIA VIP 2.0", "LOJA CENTRO", "90000000300", "Dentro do período", "", "", "", "", "", ""],
     ["61990000104", "", "2026-11-12", "UPGRADE PÓS-PÓS", "TIM BLACK 2.0", "LOJA CENTRO", "90000000400", "Com pacote", "", "", "", "", "", ""]],
    [["61990000104", "90000000400", "95102", "trc_plano", "TIM Black 2 0", "green", "C1", "2026900000902", "", "12/11/2026 09:00", ""],
     ["61990000199", "90000000500", "95103", "trc_plano", "TIM Black 2 0", "green", "C1", "2026900000903", "", "10/11/2026 09:00", ""],
     ["61990000198", "90000000600", "95104", "trc_plano", "TIM Black 2 0", "green", "C1", "2026900000904", "", "20/11/2026 09:00", "31102026"]]);
  assert.equal(byCustomer(audit, "Com pacote")[0].saleDate, "2026-11-12");
  assert.notEqual(byCustomer(audit, "Com pacote")[0].mergeMethod, "unmatched", "a data de criação permite o vínculo por GSM + CPF + plano + data");
  const before = byCustomer(audit, "Antes do Thalles")[0];
  assert.equal(Engine.resultState(before, {}).label, "Fora do período do Thalles");
  assert.equal(before.documentationMissing, false, "contrato não procurado num relatório que não cobre a data");
  assert.deepEqual(audit.sourceSummary.thallesPeriod, { start: "2026-11-10", end: "2026-11-20" }, "período pela data de criação, não pela transação isolada de 31/10");
  assert.equal(Engine.resultState(byCustomer(audit, "Dentro do período")[0], {}).label, "Documentação não enviada");
});
test("N3", "Protocolo do Thalles digitado no campo Contrato do Datasys vira a chave de vínculo", () => {
  const audit = audit2(
    [["61990000105", "1-77001", "2026-11-12", "MIGRAÇÃO PRÉ-PÓS", "TIM CONTROLE REDES SOCIAIS 9.0", "LOJA CENTRO", "90000000700", "Protocolo no contrato", "2026900000105", "", "", "", "", ""]],
    [["61990000105", "90000000700", "95105", "migr_pre_cont_fat", "TIM Controle Redes Sociais 9 0", "green", "C1", "2026900000105", "", "12/11/2026 10:00", "12112026"]]);
  const [row] = byCustomer(audit, "Protocolo no contrato");
  assert.equal(row.mergeMethod, "transaction");
  assert.equal(row.contract, "");
  assert.equal(row.documentationMissing, false);
  assert.ok(/vínculo pelo protocolo do Thalles informado no campo Contrato/.test(row.matchType));
});
test("N4", "Fibra: Contrato do Datasys igual ao telefone do cliente não gera 'Documentação não enviada'", () => {
  const audit = audit2(
    [["", "", "2026-11-14", "ATIVAÇÃO LIVE TIM", "TIM FIBRA 1GB P 24", "LOJA CENTRO", "90000000800", "Fibra telefone", "61900004567", "", "", "", "", ""]],
    [["61900004567", "90000000800", "95106", "ativ_fibra_pf", "TIM Fibra 1GB P 24", "green", "C1", "2026900000906", "", "12/11/2026 10:00", "12112026"]]);
  const [row] = byCustomer(audit, "Fibra telefone");
  assert.equal(row.mergeMethod, "cpf_fiber_window", "Fibra lançada 2 dias depois do pacote: vínculo por CPF e tipo Fibra");
  assert.equal(row.documentationMissing, false);
  assert.deepEqual(row.errors, []);
  assert.equal(row.gsm, "61900004567", "GSM do pacote Thalles vinculado");
});
test("N5", "Troca de acessório no Datasys × fid_base no Thalles, protocolos diferentes: vínculo pelo cliente e tipo", () => {
  const audit = audit2(
    [["61990000107", "2026800000107", "2026-11-11", "TROCA DE ACESSORIO", "TIM BLACK FAMÍLIA VIP 2.0", "LOJA CENTRO", "90000000100", "Acessório base", "", "", "AC", "ACESSORIOS TIM", "4014927", ""],
     ["61990000107", "2026800000108", "2026-11-11", "MIGRAÇÃO PRÉ-PÓS", "TIM BLACK FAMÍLIA VIP 2.0", "LOJA CENTRO", "90000000100", "Acessório base", "", "", "", "", "", ""]],
    [["61990000107", "90000000100", "95107", "fid_base", "TIM Black Família Vip 2 0", "green", "C1", "2026900000907", "", "11/11/2026 10:00", "11112026"],
     ["61990000107", "90000000100", "95108", "migr_pre_pos_fat", "TIM Black Família Vip 2 0", "green", "C1", "2026900000908", "", "11/11/2026 10:00", "11112026"]]);
  const rows = byCustomer(audit, "Acessório base");
  assert.equal(rows.length, 2, "duas vendas, cada uma com seu pacote");
  rows.forEach(row => assert.notEqual(row.mergeMethod, "unmatched"));
  const accessory = rows.find(row => row.thallesOperations.includes("fid_base"));
  assert.ok(accessory && accessory.sourceEvidence.datasys.some(item => /ACESSORIO/.test(item.operation)), "fid_base ficou com a troca de acessório");
});
test("N6", "Pacote Thalles combinado (migração + troca de chip) continua no escopo", () => {
  const audit = audit2(
    [["61990000109", "", "2026-11-12", "MIGRAÇÃO CONTROLE + TC", "TIM CONTROLE REDES SOCIAIS 9.0", "LOJA CENTRO", "90000000200", "Combinado", "", "", "", "", "", ""]],
    [["61990000109", "90000000200", "95109", "migr_pre_cont_fat;trc_chip", "TIM Controle Redes Sociais 9 0", "green", "C1", "2026900000909", "", "12/11/2026 10:00", "12112026"]]);
  const [row] = byCustomer(audit, "Combinado");
  assert.notEqual(row.mergeMethod, "unmatched");
  assert.equal(require("../src/audit-match.js").isChipSwapOperation({ operation: "trc_chip" }), true, "troca de chip pura continua fora");
});
test("N7", "Sem pacote livre e o pacote do cliente no mesmo dia já comprova outra venda: erro Documentação não enviada (decisão de 17/12/2026)", () => {
  const audit = audit2(
    [["61990000110", "2026800000110", "2026-11-12", "PORTABILIDADE CONTROLE", "TIM CONTROLE SMART 9.0", "LOJA CENTRO", "90000000300", "Mesmo atendimento", "", "", "", "", "", ""],
     ["", "2026800000111", "2026-11-12", "ACESSÓRIOS TIM", "", "LOJA CENTRO", "90000000300", "Mesmo atendimento", "", "", "AC", "ACESSORIOS TIM", "4014927", ""],
     ["", "2026800000112", "2026-11-12", "GARANTIAS E SEGUROS", "", "LOJA CENTRO", "90000000400", "Seguro", "", "", "", "", "", ""]],
    [["61990000110", "90000000300", "95110", "ativ_cont_fat", "TIM Controle Smart 9 0", "green", "C1", "2026800000110", "", "12/11/2026 10:00", "12112026"],
     ["61990000150", "90000000500", "95111", "trc_plano", "TIM Black 2 0", "green", "C1", "2026900000950", "", "10/11/2026 10:00", "10112026"]]);
  const accessory = byCustomer(audit, "Mesmo atendimento").find(row => row.mergeMethod === "unmatched");
  assert.equal(Engine.resultState(accessory, {}).label, "Documentação não enviada");
  assert.equal(accessory.missingRecordFrom, "pacote_vinculado_outra_venda");
  assert.equal(byCustomer(audit, "Seguro").length, 0, "garantia/seguro fica fora da auditoria");
  assert.equal(audit.sourceSummary.ignoredReasons.garantia_seguro, 1);
});
test("N8", "Garantia/seguro (empresa parceira) fica fora da auditoria; troca de chip em garantia continua troca de chip", () => {
  const Match = require("../src/audit-match.js");
  const rows = Engine.convertSheet([DS2,
    ["61990000120", "1-1", "2026-11-12", "GARANTIAS E SEGUROS", "", "LOJA CENTRO", "90000000100", "A", "", "", "SE", "SEGURO", "", ""],
    ["61990000121", "1-2", "2026-11-12", "GARANTIAS E SEGUROS", "", "LOJA CENTRO", "90000000100", "B", "", "", "", "", "", ""],
    ["61990000122", "1-3", "2026-11-12", "TROCA DE CHIP EM GARANTIA", "", "LOJA CENTRO", "90000000100", "C", "", "", "", "", "", ""],
    ["61990000123", "1-4", "2026-11-12", "TROCA DE APARELHO", "TIM BLACK 2.0", "LOJA CENTRO", "90000000100", "D", "", "", "AP", "APARELHOS", "", "350000035643804"]], "Datasys", "rel").rows;
  assert.deepEqual(rows.map(Match.scopeExclusionReason), ["garantia_seguro", "garantia_seguro", "troca_chip", ""]);
});
test("R10", "Dependente só no Datasys (sem nenhum pacote no Thalles) é erro 'Documentação não enviada'", () => {
  const s = sale({ datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [] });
  const audit = run([s]);
  assert.equal(category(audit, only(audit, s)), "error");
  assert.equal(Engine.resultState(only(audit, s), {}).label, "Documentação não enviada");
});
// Regra oficial 2.2: Express/Controle Fit contam como venda (só Datasys), sem Thalles e sem CBCF.
// O pacote do Thalles, quando existe, não é usado: fica na lista de ignorados com o motivo.
const datasysOnlyCase = (id, title, dsItem, thItem) => test(id, title, () => {
  const s = sale({ datasys: [dsItem], thalles: [thItem] });
  const audit = run([s], { cbcf: () => { throw new Error("Express/Controle Fit não vai ao CBCF"); } });
  const row = only(audit, s);
  assert.equal(row.auditPath, "datasys_only");
  assert.equal(row.datasysOnlyReason, "plano_express_fit");
  assert.equal(row.cbcfRequired, false);
  assert.deepEqual(row.errors, []);
  assert.equal(category(audit, row), "released");
  assert.match(Engine.resultState(row).label, /Express\/Controle Fit/);
  assert.equal(reasons(audit).plano_express_fit, 1, "pacote Thalles Express/Fit listado como ignorado");
  assert.ok(audit.ignoredList.some(item => item.source === "Thalles" && item.reason === "plano_express_fit"));
});
datasysOnlyCase(5, "Ativação Express conta como venda, sem Thalles e CBCF", { operation: "ATIV_POS_EXP", modality: "Ativação Express", plan: "TIM Controle Express" }, { operation: "Ativação", plan: "TIM Controle Express" });
datasysOnlyCase(6, "Migração Express conta como venda, sem Thalles e CBCF", { operation: "MIGR_PRE_CONT_EXP", modality: "Migração", plan: "TIM Controle Express" }, { operation: "Migração", plan: "TIM Controle Express" });
datasysOnlyCase(7, "Ativação Fit conta como venda, sem Thalles e CBCF", { operation: "ATIV_CONT_FAT", modality: "Ativação", plan: "TIMCONTROLEFIT" }, { operation: "Ativação", plan: "TIM Controle Fit" });
datasysOnlyCase(8, "Migração Fit conta como venda, sem Thalles e CBCF", { operation: "MIGR_PRE_POS_FIT", modality: "Migração", plan: "TIM Pós Fit" }, { operation: "Migração", plan: "TIM Pós Fit" });
test(9, "Troca de plano comum entra", () => {
  const s = sale({ datasys: [{ operation: "TRC_PLANO", modality: "Troca de plano", plan: "TIM Black" }], thalles: [{ operation: "Troca de plano", plan: "TIM Black" }] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  assert.equal(only(audit, s).cbcfRequired, true);
  assert.equal(category(audit, only(audit, s)), "released");
});
const productCase = (id, title, product, thProduct, planItem, thPlan, expectedOperation) => test(id, title, () => {
  const s = sale({ datasys: [product, planItem], thalles: [thProduct, thPlan] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.primaryOperation, expectedOperation);
  assert.equal(row.productSale, true);
  assert.equal(row.cbcfRequired, true, "aparelho e acessório TIM exigem fidelização própria no CBCF");
  assert.equal(row.fieldChecks.planStatus, "não aplicável", "plano associado ao produto não é comparado");
  assert.equal(row.sourceRows.datasys.length, 1, "somente o produto é contado");
  assert.equal(row.sourceRows.datasysAssociated.length, 1, "linha do plano preservada como associada");
  assert.ok(reasons(audit).associado_a_produto >= 1);
});
productCase(11, "Aparelho + ativação: somente aparelho", DEVICE, TH_DEVICE, ATIV, TH_ATIV, "Venda de aparelho");
productCase(12, "Aparelho + migração: somente aparelho", DEVICE, TH_DEVICE, MIGR, TH_MIGR, "Venda de aparelho");
productCase(13, "Acessório TIM + ativação: somente acessório", ACCESSORY, TH_ACCESSORY, ATIV, TH_ATIV, "Venda de acessório TIM");
productCase(14, "Acessório TIM + migração: somente acessório", ACCESSORY, TH_ACCESSORY, MIGR, TH_MIGR, "Venda de acessório TIM");
ignoredCase(15, "Acessório de terceiro ignorado",
  { operation: "VENDA_ACESSORIO", modality: "Venda de acessório", stock: "ACESSORIOS", type: "AC", code: "9990001", description: "CAPA GENERICA OUTRA MARCA", serial: "X1" },
  { operation: "Venda de acessório", accessorySerial: "X1" }, "acessorio_terceiro");
test(16, "Troca de chip + produto no mesmo protocolo: produto preservado", () => {
  const s = sale({ datasys: [DEVICE, { operation: "TRC_CHIP", modality: "Troca de chip" }], thalles: [TH_DEVICE, { operation: "Troca de chip" }] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.primaryOperation, "Venda de aparelho");
  assert.ok(reasons(audit).troca_chip >= 1);
  assert.equal(category(audit, row), "released");
});
test(17, "Troca de titularidade + migração comum: migração preservada", () => {
  const s = sale({ datasys: [MIGR, { operation: "TROCA_TIT", modality: "Troca de titularidade" }], thalles: [TH_MIGR, { operation: "troca_tit" }] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.primaryOperation, "Migração pré-pago → pós-pago");
  assert.ok(reasons(audit).troca_titularidade >= 1);
  assert.equal(category(audit, row), "released");
});
test(18, "Portabilidade comum entra", () => {
  const s = sale({ datasys: [{ operation: "PORT_POS", modality: "Portabilidade Pós", plan: "TIM Black" }], thalles: [{ operation: "Portabilidade", plan: "TIM Black" }] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.primaryOperation, "Portabilidade");
  assert.equal(row.cbcfRequired, true);
});
ignoredCase(20, "Pré-pago puro ignorado", { operation: "ATIV_PRE", modality: "Ativação Pré-pago", plan: "TIM Pré Top" }, { operation: "Ativação pré", plan: "TIM Pré Top" }, "pre_pago");
test(21, "Migração de pré-pago para pós-pago comum entra", () => {
  const s = sale({ datasys: [{ operation: "MIGR_PRE_POS_FAT", modality: "Migração Pré-Pago para Pós-Pago", plan: "TIM Pós 50GB" }], thalles: [{ operation: "Migração", plan: "TIM Pós 50GB" }] });
  const audit = run([s]);
  assert.equal(only(audit, s).primaryOperation, "Migração pré-pago → pós-pago");
  assert.equal(only(audit, s).cbcfRequired, true);
});
test(22, "GSM igual com protocolo diferente não é associado arbitrariamente", () => {
  // Mesmo GSM e CPF, protocolos diferentes, plano diferente e pacote 9 dias antes: sem corroboração → sem vínculo.
  // (Até 3 dias é a mesma venda com plano errado em um dos sistemas: ver N35.)
  const a = sale({ gsm: "61988887777", cpf: CPF[0], datasys: [{ ...ATIV, plan: "TIM Controle" }], thalles: [] });
  const b = sale({ gsm: "61988887777", cpf: CPF[0], datasys: [], thalles: [{ ...TH_ATIV, protocol: "1-99999", date: "2026-11-01 10:00:00" }] });
  // Mesmo GSM, CPF diferente: nunca associa.
  const c = sale({ gsm: "61988887777", cpf: CPF[1], datasys: [ATIV], thalles: [] });
  const audit = run([a, b, c]);
  const rows = audit.results.filter(row => row.gsm === "61988887777");
  assert.equal(rows.length, 3, "nenhuma venda é fundida pelo GSM");
  rows.forEach(row => {
    assert.notEqual(row.transactionMatched, true, "vínculo só por GSM é proibido");
    assert.notEqual(category(audit, row), "released");
  });
  // Com GSM + CPF + plano + data únicos nas duas fontes, o vínculo alternativo é aceito e justificado.
  const d = sale({ gsm: "61977776666", cpf: CPF[2], datasys: [ATIV], thalles: [] });
  const e = sale({ gsm: "61977776666", cpf: CPF[2], datasys: [], thalles: [{ ...TH_ATIV, protocol: "1-88888" }] });
  const linked = run([d, e]).results.filter(row => row.gsm === "61977776666");
  assert.equal(linked.length, 1);
  assert.equal(linked[0].mergeMethod, "gsm_cpf_plan_date");
  assert.ok(/vínculo alternativo/.test(linked[0].matchType) && linked[0].fallbackEvidence, "justificativa preservada");
});
test(23, "Mesmo protocolo com várias linhas vira uma venda", () => {
  const s = sale({ datasys: [ATIV, { ...ATIV, gsm: "" }], thalles: [TH_ATIV, { ...TH_ATIV, packageId: "PKG-EXTRA" }] });
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 1);
  const row = only(audit, s);
  assert.equal(row.sourceRows.datasys.length, 2);
  assert.equal(row.sourceRows.thalles.length, 2);
  assert.equal(Engine.summarizeResults(audit.results).total, audit.results.length);
});
test(24, "Thalles duplicado sem conflito: linha Original prevalece e cópia é registrada", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-DUP" }], sheet: "both" });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.duplicateConflict, false);
  assert.ok(audit.duplicateRecords.some(item => item.packageKey === "PKG-DUP" && item.sourceSheet === "Cópia"));
  assert.equal(category(audit, row), "released");
});
test(25, "Thalles duplicado com conflito fica pendente", () => {
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, packageId: "PKG-CONF" }] });
  const copy = { ...s, th: s.th.map(values => values.map((value, index) => index === TH_HEADERS.indexOf("Número do Contrato") ? "999999" : value)) };
  const audit = run([s, { ...copy, ds: [], sheet: "copy", name: "x" }], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.duplicateConflict, true);
  assert.ok(row.duplicateConflictFields.includes("contractKey"));
  assert.equal(category(audit, row), "pending");
});
// Regra oficial 2.4: a ausência do número do contrato no Thalles não é erro por si só (pendente para conferência).
// "Documentação não enviada" só é erro quando o Thalles registra o não envio (tests/test_regras_gerencia.js).
test(26, "Pacote green sem contrato e contrato do Datasys fora do Thalles: erro 'Contrato não gerado'; contrato diferente fica pendente", () => {
  // Decisão do responsável (17/12/2026): a venda que não gera contrato no Thalles é erro.
  const s = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, contract: "" }] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.documentationMissing, true);
  assert.equal(row.contractNotGenerated, true);
  assert.equal(category(audit, row), "error");
  assert.equal(Engine.resultState(row).label, "Contrato não gerado no Thalles");
  // O pacote traz outro número de contrato: o contrato foi gerado; a diferença fica para conferência.
  const other = sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, contract: "70999999" }] });
  const auditOther = run([other], { cbcf: "fidelity_in_window" });
  const rowOther = only(auditOther, other);
  assert.deepEqual(rowOther.errors, []);
  assert.equal(Engine.resultState(rowOther).label, "Contrato do pacote no Thalles diferente do Datasys — conferir");
});
test(27, "Falha técnica de CBCF fica pendente", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  for (const status of ["cbcf_lookup_error", "cbcf_not_queried", "fidelity_read_incomplete", "search_result_unrecognized", "person_search_incomplete", "period_indeterminate"]) {
    const audit = run([s], { cbcf: status });
    assert.equal(category(audit, only(audit, s)), "pending", status);
  }
});
test(28, "Fidelização compatível iniciada em até 15 dias aprova quando os demais critérios atendem", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  assert.equal(Engine.resultState(only(audit, s)).label, "Aprovada na auditoria");
  // Resultado da regra antiga (vigência na data da venda) não aprova: precisa de nova consulta.
  const legacy = run([s], { cbcf: "fidelity_active_on_sale_date" });
  assert.equal(category(legacy, only(legacy, s)), "pending");
  assert.equal(Engine.resultState(only(legacy, s)).label, "Resultado CBCF de versão anterior — reconsultar");
});
test(29, "Sem fidelização na janela (consulta completa) é erro quando CBCF é obrigatório", () => {
  const s = sale({ datasys: [ATIV], thalles: [TH_ATIV] });
  for (const status of ["no_fidelity_in_window", "no_contract_found", "no_fidelity_rows"]) {
    const audit = run([s], { cbcf: status });
    assert.equal(category(audit, only(audit, s)), "error", status);
  }
  // Contrato não localizado não prova falta de fidelização (o número do Datasys pode não ser o do CBCF);
  // janela aberta, motivo não comprovado, busca por CPF ausente ou CPF com cadastro sem vínculo também não.
  for (const status of ["contract_not_matched", "contract_not_found_in_client_pages", "no_fidelity_on_sale_date", "fidelity_window_open",
    "fidelity_reason_unverified", "person_search_missing", "person_records_unlinked"]) {
    const audit = run([s], { cbcf: status });
    assert.equal(category(audit, only(audit, s)), "pending", status);
  }
});
test(30, "Venda sem necessidade de CBCF não exige fidelidade nem é enviada ao CBCF", () => {
  const s = sale({ datasys: [{ operation: "ATIV_POS_FAT", modality: "Ativação", plan: "TIM Black Dependente" }], thalles: [{ operation: "Ativação", plan: "TIM Black Dependente" }] });
  const audit = run([s], { cbcf: () => { throw new Error("Dependente não pode ir ao CBCF"); } });
  const row = only(audit, s);
  assert.equal(row.cbcfRequired, false);
  assert.equal(category(audit, row), "released");
});
test("30b", "Aparelho exige a fidelização do aparelho no CBCF, na base ou com operação de plano (decisão de 24/12/2026)", () => {
  const base = sale({ datasys: [DEVICE], thalles: [TH_DEVICE] });
  const audit = run([base], { cbcf: "fidelity_in_window" });
  assert.equal(only(audit, base).cbcfRequired, true);
  assert.equal(category(audit, only(audit, base)), "released");
  const upgrade = sale({ datasys: [DEVICE, { operation: "UPGRADE_POS", modality: "UPGRADE PÓS-PÓS", plan: "TIM Black" }], thalles: [TH_DEVICE, { operation: "trc_plano", plan: "TIM Black" }] });
  const waiting = run([upgrade]);
  assert.equal(only(waiting, upgrade).cbcfRequired, true);
  assert.equal(category(waiting, only(waiting, upgrade)), "pending", "sem consulta CBCF não é liberado");
  const missing = run([upgrade], { cbcf: "no_fidelity_in_window" });
  assert.equal(category(missing, only(missing, upgrade)), "error");
});
test("30c", "Aparelho pré-pago da aba Diversos conta como venda, sem Thalles e CBCF (regra oficial 2.3)", () => {
  // Item F: a exceção exige evidência de pré-pago (aqui, o plano pré-pago informado no Datasys).
  const s = sale({ datasys: [{ ...DEVICE, operation: "", modality: "APARELHO | ACESSÓRIOS  | GARANTIA/SEGURO", plan: "TIM PRÉ TOP" }], thalles: [] });
  const audit = run([s], { cbcf: () => { throw new Error("aparelho pré da aba Diversos não vai ao CBCF"); } });
  const row = only(audit, s);
  assert.equal(row.auditPath, "datasys_only");
  assert.equal(row.datasysOnlyReason, "aparelho_pre_diversos");
  assert.equal(row.cbcfRequired, false);
  assert.equal(category(audit, row), "released");
  assert.equal(reasons(audit).aparelho_pre_diversos, undefined, "não é ignorado");
});
test(31, "Loja não identificada fica fora dos totais", () => {
  const s = sale({ store: "", datasys: [ATIV], thalles: [TH_ATIV] });
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 0);
  assert.equal(audit.sourceSummary.ignoredReasons.loja_nao_identificada, 1);
  assert.equal(Engine.summarizeResults(audit.results).total, 0);
});
test(32, "Serial de acessório divergente é erro (Serial Datasys × Serial Acessório Thalles)", () => {
  const ok = sale({ datasys: [ACCESSORY], thalles: [TH_ACCESSORY] });
  const bad = sale({ datasys: [ACCESSORY], thalles: [{ ...TH_ACCESSORY, accessorySerial: "ACS-OUTRO" }] });
  const audit = run([ok, bad], { cbcf: "fidelity_in_window" });
  assert.equal(only(audit, ok).fieldChecks.accessorySerialStatus, "confere");
  assert.equal(only(audit, ok).imei, "ACS-77AB01");
  assert.equal(only(audit, ok).serialType, "accessory_serial");
  assert.equal(category(audit, only(audit, ok)), "released");
  assert.equal(only(audit, bad).fieldChecks.accessorySerialStatus, "diverge");
  assert.ok(only(audit, bad).errors.some(error => /acessório/i.test(error)));
  assert.equal(category(audit, only(audit, bad)), "error");
});
test(33, "Contrato ambíguo fica pendente", () => {
  const s = sale({ datasys: [ATIV, { ...ATIV, contract: "7999991" }], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.ok(row.contractAmbiguous || row.documentationAmbiguous);
  assert.equal(category(audit, row), "pending");
});
test(34, "Data de venda ambígua fica pendente", () => {
  const s = sale({ datasys: [ATIV, { ...ATIV, date: "11/11/2026" }], thalles: [TH_ATIV] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.equal(row.saleDateAmbiguous, true);
  assert.equal(category(audit, row), "pending");
});
test(35, "Status Thalles diferente de Green não aprova; falha comprovada é erro", () => {
  const analysis = sale({ datasys: [DEVICE], thalles: [{ ...TH_DEVICE, status: "Em análise" }] });
  const empty = sale({ datasys: [DEVICE], thalles: [{ ...TH_DEVICE, status: "" }] });
  const red = sale({ datasys: [DEVICE], thalles: [{ ...TH_DEVICE, status: "Reprovado" }] });
  const partial = sale({ datasys: [DEVICE], thalles: [TH_DEVICE, { ...TH_DEVICE, packageId: "PKG-P2", status: "Pendente" }] });
  const audit = run([analysis, empty, red, partial], { cbcf: "fidelity_in_window" });
  assert.equal(category(audit, only(audit, analysis)), "pending");
  assert.equal(category(audit, only(audit, empty)), "pending");
  assert.equal(category(audit, only(audit, red)), "error");
  assert.equal(category(audit, only(audit, partial)), "released", "mesmo item reenviado: vale o pacote Green (decisão de 22/12/2026)");
});
test(36, "Fibra: documentação Fibra e fidelização própria no CBCF (decisão de 14/12/2026)", () => {
  const s = sale({ datasys: [{ operation: "VENDA_FIBRA", modality: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }], thalles: [{ operation: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }] });
  const audit = run([s], { cbcf: "fidelity_in_window" });
  const row = only(audit, s);
  assert.deepEqual(row.documentationTypes, ["Fibra"]);
  assert.equal(row.cbcfRequired, true);
  assert.equal(row.eligibleKind, "fibra", "o tipo segue para o agente CBCF escolher o contrato de Fibra");
  assert.equal(row.primaryOperation, "Venda de Fibra");
  assert.equal(category(audit, row), "released");
  const missing = run([s], { cbcf: "no_fidelity_in_window" });
  assert.equal(category(missing, only(missing, s)), "error");
});

// ---------------------------------------------------------------------------
// Regressões e regras complementares
// ---------------------------------------------------------------------------
test("R1", "Operação não classificada nunca é aprovada automaticamente", () => {
  const s = sale({ datasys: [{ operation: "AJUSTE_CADASTRAL", modality: "Ajuste" }], thalles: [{ operation: "Ajuste" }] });
  const audit = run([s]);
  assert.equal(category(audit, only(audit, s)), "pending");
});
test("R7", "Data da venda vem do Datasys quando o Thalles registra outra data", () => {
  const s = sale({ date: "10/11/2026", datasys: [ATIV], thalles: [{ ...TH_ATIV, date: "2026-11-14" }] });
  const audit = run([s]);
  const row = only(audit, s);
  assert.equal(row.saleDate, "2026-11-10");
  assert.notEqual(row.saleDateAmbiguous, true, "data do Thalles não torna a data da venda ambígua");
});
test("R8", "Troca de plano e portabilidade para Express/Controle Fit contam sem Thalles e CBCF (regra oficial 2.2)", () => {
  const trc = sale({ datasys: [{ operation: "TRC_PLANO", modality: "Troca de plano", plan: "TIM Controle Express" }], thalles: [{ operation: "Troca de plano", plan: "TIM Controle Express" }] });
  const port = sale({ datasys: [{ operation: "PORT_POS", modality: "Portabilidade", plan: "TIM Pós Fit" }], thalles: [{ operation: "Portabilidade", plan: "TIM Pós Fit" }] });
  const audit = run([trc, port]);
  for (const item of [trc, port]) {
    const row = only(audit, item);
    assert.equal(row.auditPath, "datasys_only", item.name);
    assert.equal(category(audit, row), "released", item.name);
  }
  assert.equal(reasons(audit).plano_express_fit, 2, "os 2 pacotes Thalles ficam como ignorados: " + JSON.stringify(reasons(audit)));
  assert.equal(require("../src/audit-match.js").filterEligibleCbcfSales(audit.results).length, 0);
});
test("R9", "Registro só no Thalles com falha comprovada é erro (decisão D04)", () => {
  const s = sale({ datasys: [], thalles: [{ ...TH_ATIV, status: "Red" }] });
  const audit = run([s]);
  const rows = audit.results.filter(row => row.protocol === s.protocol);
  assert.equal(rows.length, 1);
  assert.equal(category(audit, rows[0]), "error");
});
test("R2", "Linha sem GSM entra no grupo do protocolo (sem venda duplicada)", () => {
  const s = sale({ datasys: [{ ...DEVICE, gsm: "" }], thalles: [TH_DEVICE] });
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 1);
  assert.equal(only(audit, s).transactionMatched, true);
});
test("R3", "Thalles sem par com várias linhas vira um único registro exclusivo", () => {
  const s = sale({ datasys: [], thalles: [TH_DEVICE, { ...TH_ATIV, packageId: "PKG-R3" }] });
  const audit = run([s]);
  const rows = audit.results.filter(row => row.protocol === s.protocol);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sourceRows.thalles.length, 2);
});
test("R4", "CPF/CNPJ divergente entre fontes é erro", () => {
  const s = sale({ datasys: [DEVICE], thalles: [{ ...TH_DEVICE, cpf: CPF[7] }] });
  s.ds[0][DS_HEADERS.indexOf("CPF Cliente")] = CPF[6];
  const audit = run([s]);
  assert.ok(only(audit, s).errors.some(error => /CPF/.test(error)));
});
test("R5", "IMEI divergente é erro e ICCID nunca vira IMEI", () => {
  const s = sale({ datasys: [DEVICE], thalles: [{ ...TH_DEVICE, imei: "353918058362458" }] });
  const chip = sale({ datasys: [{ ...ATIV, serial: "8955000000345678901" }], thalles: [TH_ATIV] });
  const audit = run([s, chip]);
  assert.equal(only(audit, s).fieldChecks.deviceSerialStatus, "diverge");
  assert.equal(category(audit, only(audit, s)), "error");
  assert.equal(only(audit, chip).serialType, "iccid");
});
test("R6", "Totais do painel, Excel e servidor coincidem", () => {
  const items = [sale({ datasys: [DEVICE], thalles: [TH_DEVICE] }), sale({ datasys: [ATIV], thalles: [] }),
    sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "Reprovado" }] })];
  const audit = run(items);
  const summary = Engine.summarizeResults(audit.results);
  const report = Report.buildTwoSourceReport({ results: audit.results, duplicateRecords: audit.duplicateRecords, sourceSummary: audit.sourceSummary });
  const summaryRows = Object.fromEntries(report.sheets[0].rows);
  assert.equal(summaryRows["Vendas auditadas (após exclusões)"], summary.total);
  assert.equal(summaryRows["Aprovadas"], report.sheets[1].rows.length);
  assert.equal(summaryRows["Com erro"], report.sheets[2].rows.length);
  assert.equal(summaryRows["Pendentes (não é reprovação)"], report.sheets[3].rows.length);
  assert.equal(summary.released + summary.error + summary.pending, summary.total);
});

// ---------------------------------------------------------------------------
// Excel gerado de ponta a ponta (gravado e lido de volta pela biblioteca)
// ---------------------------------------------------------------------------
test("X1", "Excel completo: Resumo + 8 abas (inclui Ignorados) + Instruções, colunas exigidas, filtros e Manter/Ocultar/Excluir", () => {
  const items = [sale({ datasys: [DEVICE], thalles: [TH_DEVICE] }), sale({ datasys: [ATIV], thalles: [] }),
    sale({ datasys: [ATIV], thalles: [{ ...TH_ATIV, status: "Reprovado" }] })];
  const audit = run(items);
  const report = Report.buildTwoSourceReport({ results: audit.results, duplicateRecords: audit.duplicateRecords, ignoredList: audit.ignoredList, sourceSummary: audit.sourceSummary });
  const workbook = XLSX.utils.book_new();
  report.sheets.forEach(sheet => {
    const ws = XLSX.utils.aoa_to_sheet(sheet.kind === "summary" ? sheet.rows : [sheet.headers, ...sheet.rows]);
    ws["!autofilter"] = { ref: ws["!ref"] };
    XLSX.utils.book_append_sheet(workbook, ws, sheet.name);
  });
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(report.guide), "Instruções");
  const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" });
  const read = XLSX.read(buffer, { type: "buffer" });
  assert.deepEqual(read.SheetNames, ["Resumo", "Vendas conferidas", "Divergências", "Pendências", "Registros exclusivos Datasys",
    "Registros exclusivos Thalles", "Duplicidades", "Ignorados", "Instruções"]);
  const headers = XLSX.utils.sheet_to_json(read.Sheets["Vendas conferidas"], { header: 1 })[0];
  for (const column of ["Cliente", "Linha do cliente (GSM)", "CPF/CNPJ do cliente", "Contrato do cliente", "Loja", "Vendedor", "Operação",
    "Plano", "Protocolo / ordem Siebel", "ID do pacote Thalles", "IMEI do aparelho", "Serial do acessório", "Situação", "Motivo / evidência", "Ação recomendada",
    "Linhas Datasys de origem", "Linhas Thalles de origem", "Ação na planilha", "Observação do usuário",
    "ICCID", "Produto(s) do pedido", "Situação CBCF", "Evidência CBCF (contrato, início e motivo)", "Buscas CBCF realizadas", "Método do vínculo"]) {
    assert.ok(headers.includes(column), "coluna ausente: " + column);
  }
  const ignoredHeaders = XLSX.utils.sheet_to_json(read.Sheets["Ignorados"], { header: 1 })[0];
  assert.deepEqual(ignoredHeaders, Report.IGNORED_HEADERS);
  ["Cliente", "CPF", "GSM", "MSISDN", "Nome"].forEach(column => assert.ok(!ignoredHeaders.includes(column), "aba Ignorados sem dado pessoal: " + column));
  const guide = XLSX.utils.sheet_to_json(read.Sheets["Instruções"], { header: 1 }).flat().join(" ");
  ["Manter", "Ocultar", "Excluir"].forEach(word => assert.ok(guide.includes(word)));
  // ID do pacote Thalles de cada venda vinculada (coluna própria).
  const rowsRead = XLSX.utils.sheet_to_json(read.Sheets["Vendas conferidas"], { header: 1 });
  const packageColumn = rowsRead[0].indexOf("ID do pacote Thalles");
  assert.ok(rowsRead.slice(1).every(row => /^PKG/.test(String(row[packageColumn] || ""))), JSON.stringify(rowsRead.slice(1).map(row => row[packageColumn])));
  const full = Report.buildFullReport({ results: audit.results, mode: "errors" });
  assert.equal(full.rows.length, Engine.summarizeResults(audit.results).error);
});

// ---------------------------------------------------------------------------
// Variações de importação (Bug 8)
// ---------------------------------------------------------------------------
test("I1", "Cabeçalho em outra linha, nomes alternativos, máscaras e datas variadas", () => {
  const matrix = [["RELATÓRIO DE VENDAS - EMITIDO EM 01/12/2026"], [], ["Filtro: todas as lojas"],
    ["Nº Pedido", "Ordem Siebel", "Data da Venda", "Telefone", "Cliente", "CPF/CNPJ", "Filial", "Consultor", "Tipo de Operação", "Plano", "Contrato"],
    ["1", "1-700", "10.11.2026", "(61) 90000-5432", "Cliente Máscara", "900.000.001-00", "LOJA NORTE", "Vend", "ATIV_POS_FAT", "TIM Black", "71.000.001"],
    ["2", "1-701", "20261110", "+55 61 90000-5433", "Cliente ISO", "90.000.001/0001-00", "LOJA NORTE", "Vend", "ATIV_POS_FAT", "TIM Black", "71000002"],
    ["3", "1-702", "31/02/2026", "6190000543", "Cliente Data Inválida", "90000000300", "LOJA NORTE", "Vend", "ATIV_POS_FAT", "TIM Black", "71000003"]];
  const parsed = Engine.convertSheet(matrix, "Datasys", "Base");
  assert.equal(parsed.headerRow, 4);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].gsmKey, "61900005432");
  assert.equal(parsed.rows[1].gsmKey, "61900005433", "DDI 55 removido");
  assert.equal(parsed.rows[0].cpfCnpjKey, "90000000100");
  assert.equal(parsed.rows[1].cpfCnpjKey, "90000001000100");
  assert.equal(parsed.rows[0].saleDateISO, "2026-11-10");
  assert.equal(parsed.rows[1].saleDateISO, "2026-11-10");
  assert.equal(parsed.rows[2].saleDateISO, "", "data impossível não é inventada");
  assert.equal(parsed.rows[0].contractKey, "71000001");
});
test("I2", "CSV com ; , e tabulação, UTF-8 com BOM e Windows-1252", () => {
  const rows = [["GSM", "Cliente", "Protocolo"], ["61999990001", "José Ação", "1-1"]];
  for (const separator of [";", ",", "\t"]) {
    const text = rows.map(row => row.join(separator)).join("\r\n");
    assert.deepEqual(Engine.splitCsv(text), rows, "separador " + JSON.stringify(separator));
  }
  assert.deepEqual(Engine.splitCsv('GSM;Obs\n61999990001;"texto; com ""aspas"""\n'), [["GSM", "Obs"], ["61999990001", 'texto; com "aspas"']]);
  const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Cliente;José Ação", "utf8")]);
  assert.equal(Engine.decodeText(utf8), "Cliente;José Ação");
  const latin1 = Buffer.from([0x4a, 0x6f, 0x73, 0xe9, 0x20, 0x41, 0xe7, 0xe3, 0x6f]);
  assert.equal(Engine.decodeText(latin1), "José Ação");
});
test("I3", "Pasta com abas extras/vazias: Datasys pela melhor aba, Thalles em todas as abas compatíveis", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Instruções"], ["Nada aqui"]]), "Capa");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[]]), "Vazia");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([TH_HEADERS, ["P1", "1-1", "61999990001", "", "Ativação", "TIM Black", "", "", "Green", "LOJA", "", ""]]), "Original");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([TH_HEADERS, ["P2", "1-2", "61999990002", "", "Ativação", "TIM Black", "", "", "Green", "LOJA", "", ""]]), "Lote 2");
  const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" });
  const thalles = Engine.readWorkbook(XLSX, new Uint8Array(bytes), "thalles.xlsx", "Thalles");
  assert.deepEqual(thalles.sheets.map(sheet => sheet.sheetName), ["Original", "Lote 2"]);
  const ds = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(ds, XLSX.utils.aoa_to_sheet([["Resumo"], ["Total", 10]]), "Resumo");
  XLSX.utils.book_append_sheet(ds, XLSX.utils.aoa_to_sheet([DS_HEADERS, ["1", "1-1", "10/11/2026", "61999990001"]]), "Dados");
  const datasys = Engine.readWorkbook(XLSX, new Uint8Array(XLSX.write(ds, { bookType: "xlsx", type: "buffer" })), "datasys.xlsx", "Datasys");
  assert.equal(datasys.sheets[0].sheetName, "Dados");
});
test("I4", "Data nativa do Excel vira AAAA-MM-DD sem inversão dia/mês", () => {
  const ws = XLSX.utils.aoa_to_sheet([["GSM", "Protocolo", "Data Pedido"], ["61999990001", "1-1", 46000]]);
  ws.C2.z = "m/d/yy";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Dados");
  const read = Engine.readWorkbook(XLSX, new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "buffer" })), "d.xlsx", "Datasys");
  assert.equal(read.sheets[0].matrix[1][2], "2025-12-09");
});
test("I5", "Arquivo inválido é recusado (extensão, tamanho, assinatura)", () => {
  assert.throws(() => Engine.validateUploadFile({ name: "virus.exe", size: 10 }), /Formato/);
  assert.throws(() => Engine.validateUploadFile({ name: "a.xlsx", size: 0 }), /vazio/);
  assert.throws(() => Engine.validateUploadFile({ name: "a.xlsx", size: 70 * 1024 * 1024 }), /limite/);
  assert.throws(() => Engine.readWorkbook(XLSX, new Uint8Array(Buffer.from("<html>")), "a.xlsx", "Datasys"), /não corresponde/);
});
test("I6", "Linhas Datasys copiadas não contam duas vezes", () => {
  const s = sale({ datasys: [DEVICE], thalles: [TH_DEVICE] });
  s.ds.push([...s.ds[0]]);
  const audit = run([s]);
  assert.equal(byName(audit, s).length, 1);
  assert.equal(only(audit, s).sourceRows.datasys.length, 1);
  assert.equal(audit.sourceSummary.datasysCopies, 1);
});

test("H1", "Histórico antigo é migrado sem perder vendas e marcado para reprocessamento", () => {
  const legacy = { id: "x", results: [
    { id: "d1", gsm: "61999990001", errors: [], thallesRowCount: 1, mergeMethod: "transaction", greenConfirmed: true, cbcfRequired: true, cbcf: "yes" },
    { id: "d2", gsm: "", thallesRowCount: 0, matchType: "Sem vínculo" }
  ] };
  const migrated = Engine.migrateAuditRecord(legacy);
  assert.equal(migrated.schemaVersion, Engine.SCHEMA_VERSION);
  assert.equal(migrated.rulesOutdated, true);
  assert.equal(migrated.results.length, 2);
  assert.equal(migrated.results[0].transactionMatched, true);
  assert.equal(migrated.results[0].cbcfSaleCheck.status, "fidelity_active_on_sale_date");
  assert.equal(migrated.results[1].transactionMatched, false);
  assert.deepEqual(migrated.results[1].errors, []);
  assert.equal(Engine.categoryOf(migrated.results[1]), "pending");
  assert.equal(Engine.migrateAuditRecord(migrated).results.length, 2, "migração idempotente");
});

// ---------------------------------------------------------------------------
// Volume, desempenho e execução concorrente
// ---------------------------------------------------------------------------
test("V1", "20.000 vendas (≈40.000 linhas) processadas em tempo aceitável e sem contagem dupla", () => {
  const items = [];
  for (let index = 0; index < 20000; index++) {
    const kind = index % 4;
    items.push(sale({
      datasys: kind === 0 ? [DEVICE, ATIV] : kind === 1 ? [ATIV] : kind === 2 ? [MIGR] : [{ operation: "TRC_CHIP", modality: "Troca de chip" }],
      thalles: kind === 0 ? [TH_DEVICE] : kind === 3 ? [] : [kind === 1 ? TH_ATIV : TH_MIGR]
    }));
  }
  const started = process.hrtime.bigint();
  const audit = run(items);
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  assert.equal(audit.results.length, 15000, "trocas de chip fora; produto + plano = 1 venda");
  const summary = Engine.summarizeResults(audit.results);
  assert.equal(summary.released + summary.error + summary.pending, 15000);
  assert.ok(seconds < 30, "auditoria lenta demais: " + seconds.toFixed(1) + "s");
  console.log("  volume: 20.000 vendas em " + seconds.toFixed(2) + "s");
});
test("V3", "Muitos pacotes sem venda e planilha com muitas colunas não deixam a auditoria lenta", () => {
  const items = [];
  for (let index = 0; index < 3000; index++) items.push(sale({ cpf: "111" + String(index).padStart(8, "0"), datasys: index % 2 ? [] : [ATIV], thalles: [TH_ATIV] }));
  const extraColumns = Array.from({ length: 60 }, (_, index) => "Coluna de observação nº " + index);
  const started = process.hrtime.bigint();
  const audit = run(items, { extraColumns });
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  assert.equal(audit.results.length, 3000);
  assert.ok(seconds < 12, "auditoria lenta demais: " + seconds.toFixed(1) + "s");
  console.log("  pacotes sem venda: 3.000 em " + seconds.toFixed(2) + "s");
});
test("V2", "Auditorias simultâneas não compartilham estado", async () => {
  const a = [sale({ datasys: [DEVICE], thalles: [TH_DEVICE] })];
  const b = [sale({ datasys: [ATIV], thalles: [] }), sale({ datasys: [ATIV], thalles: [] })];
  const [first, second] = await Promise.all([Promise.resolve().then(() => run(a)), Promise.resolve().then(() => run(b))]);
  const again = run(a);
  assert.equal(first.results.length, 1);
  assert.equal(second.results.length, 2);
  assert.deepEqual(again.results.map(row => Engine.categoryOf(row)), first.results.map(row => Engine.categoryOf(row)));
});

(async () => {
  let failed = 0;
  for (const item of cases) {
    try {
      await item.fn();
      console.log("ok  " + String(item.id).padStart(3) + "  " + item.title);
    } catch (error) {
      failed += 1;
      console.error("FAIL " + String(item.id).padStart(3) + "  " + item.title + "\n     " + (error && error.message));
    }
  }
  const mandatory = cases.filter(item => typeof item.id === "number").length;
  console.log(cases.length - failed + "/" + cases.length + " casos passaram (" + mandatory + " obrigatórios da matriz).");
  if (failed) process.exit(1);
  assert.equal(mandatory, 36);
  console.log("Audit pipeline integration tests passed.");
})();
