// Reembolso da TIM (ADM/Price e Price Back) por IMEI e situação da auditoria no histórico. Só dados fictícios.
"use strict";
const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");
const Engine = require("../src/audit-engine.js");
const Report = require("../src/audit-report.js");
const Match = require("../src/audit-match.js");
const Followup = require("../src/audit-followup.js");
const R = require("../src/audit-reimbursement.js");

const luhn = body => { const sum = body.split("").reverse().reduce((acc, c, i) => { let d = Number(c); if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } return acc + d; }, 0); return body + ((10 - sum % 10) % 10); };
const imei = n => luhn("35000000" + String(n).padStart(6, "0")), gsm = n => "6190000" + String(n).padStart(4, "0"), cpf = n => "900000" + String(n).padStart(3, "0") + "00";
const cases = [], test = (title, fn) => cases.push([title, fn]);

const TABLE_HEAD = ["Regra Reembolso Pós Fidelizado", "CATEGORIA MKT", "CÓDIGO", "DESCRIÇÃO COMERCIAL", "DESCRIÇÃO SAP", "PRÉ", "PREÇO BASE FATURAMENTO RETAIL",
  "CONTROLE NÃO FIDELIZADO - TODOS (FIDELIZADO)", "PÓS PAGO NÃO FIDELIZADO - VIDE ABA REGRAS", "TIM CONTROLE", "TIM BLACK"];
const tableSheets = (start, base = 1000) => [
  { name: "TRADE IN", matrix: [["", "", "DATA INÍCIO:", start], TABLE_HEAD, ["ADM", "", "9000001", "FONE A", "FONE A 128GB-PRETO", 1, 1, 1, 1]] },
  { name: "REV", matrix: [["OFERTAS"], [], ["CANAL:", "REVENDAS", "DATA INÍCIO:", start], TABLE_HEAD,
    ["Price Oferta", "21X", "9000001", "FONE A", "FONE A 128GB-PRETO", 2000, base, 1300, 1200], ["ADM", "21X", "9000002", "FONE B", "FONE B 256GB-AZUL", 3000, 2000, 2500, 2400], []] },
  { name: "ACESSÓRIOS REV", matrix: [["", "", "DATA INÍCIO:", start], TABLE_HEAD.slice(1).map((name, i) => i ? name : ""), ["", "9000003", "CAIXA C", "CAIXA C-PRETO", 500, 400, 500, 500]] }];
const table = (start, base) => R.parsePriceTable(tableSheets(start, base));

test("tabela da TIM: lê data, regra e preços por código; a aba Trade In não entra", () => {
  const read = table("23/12/2026");
  assert.equal(read.start, "2026-12-23");
  assert.deepEqual(Object.keys(read.prices), ["9000001", "9000002", "9000003"]);
  assert.deepEqual(read.prices["9000001"], { product: "FONE A 128GB-PRETO", adm: false, base: 1000, control: 1300, postpaid: 1200 });
  assert.equal(read.prices["9000002"].adm, true);
  assert.equal(R.parsePriceTable([{ name: "x", matrix: [["A", "B"], [1, 2]] }]), null);
});

test("vale a tabela da semana da venda; sem nenhuma da época, usa a mais antiga e avisa", () => {
  const tables = [table("23/12/2026"), table("09/12/2026"), table("16/12/2026")];
  assert.equal(R.tableFor(tables, "2026-12-17").table.start, "2026-12-16");
  assert.equal(R.tableFor(tables, "2026-12-23").table.start, "2026-12-23");
  assert.deepEqual([R.tableFor(tables, "2026-12-01").table.start, R.tableFor(tables, "2026-12-01").otherWeek], ["2026-12-09", true]);
  assert.equal(R.tableFor([], "2026-12-01"), null);
});

const DS = ["Pedido", "Número da Ordem Siebel", "Data Venda", "GSM", "Cliente", "CPF", "Filial", "Vendedor", "Modalidade", "Plano Operadora", "IMEI", "Aparelho", "Valor Compra", "Valor Plano", "Base Faturamento Compra", "Base Faturamento Venda"];
const sale = (n, product, plan, extra = {}) => ["PV-90" + n, "1-90" + n, extra.date || "24/12/2026", gsm(n), "Cliente Ficticio " + n, cpf(n), "LOJA TESTE", "Vendedor Ficticio", extra.modality || "TROCA DE APARELHO", plan,
  extra.imei || imei(n), product, "$R$700.00", extra.sold || "$R$900.00", "$R$1000.00", "$R$1100.00"];
const audit = rows => Engine.runAudit({ datasysSheet: { sheetName: "RELTOTALATIVACOES", matrix: [DS, ...rows] },
  thallesSheets: [{ sheetName: "pacotes", matrix: [["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "IMEI", "Status", "Loja", "Data da transação"]] }] });
const build = (rows, options = {}) => { const result = audit(rows); return { result, ...R.build({ results: result.results, items: R.saleItems(result.results, result.datasysRows), tables: [table("23/12/2026")], ...options }) }; };

test("calcula como a planilha: margem do custo, 9,25% de imposto, ADM só fora do Controle", () => {
  const { entries, result } = build([sale(1, "FONE A 128GB-PRETO", "TIM BLACK A"), sale(2, "FONE B 256GB-AZUL", "TIM BLACK A"), sale(3, "FONE B 256GB-AZUL", "TIM CONTROLE SMART"),
    sale(4, "FONE SEM PRECO", "TIM BLACK A"), sale(5, "FONE A 128GB-PRETO", "TIM BLACK A", { modality: "UPGRADE PÓS PURO + AP" })]);
  const of = n => entries.find(entry => entry.serial === imei(n));
  // (1000 - 900) x 0,7 x 0,9075 = 63,53 e (1100 - 1200) x 0,7 x 0,9075 = -63,53
  assert.deepEqual([of(1).type, of(1).price, of(1).priceBack], ["Price Oferta", 63.53, -63.53]);
  assert.deepEqual([of(2).type, of(2).price], ["ADM", 0]);
  assert.deepEqual([of(3).type, of(3).priceBack], ["Price Oferta", -889.35]);
  assert.deepEqual([of(4).type, of(4).price], ["", null]);
  assert.match(of(4).origin, /fora da tabela/);
  assert.equal(of(5).type, "Price Oferta", "plano vendido com aparelho também entra");
  assert.match(of(1).origin, /23\/12\/2026$/);
  assert.ok(result.results.every(row => row.reimbursement === undefined), "não altera a venda");
});

const SHEET_HEAD = ["Filial", "Número PV", "Data Pedido", "Tipo Pedido", "Descrição", "Serial", "Nome Cliente", "CPF Cliente", "Valor Pre", "TIPO DE REMUNERAÇÃO ", "VLR PRICE", "PAGO PRICE", "VALOR PRICE BACK"];
const sheetRow = (n, type, price, back, order = "PV-90" + n, kind = "Venda") => ["LOJA TESTE", order, "2026-12-24 10:00:00", kind, "FONE A", Number(imei(n)), "Cliente Ficticio", cpf(n), 1, type, price, 0, back];
test("planilha de reembolsos: vale no lugar do cálculo, sem guardar dado do cliente e sem contar duas vezes", () => {
  const sheet = R.parseReimbursementSheet([SHEET_HEAD, sheetRow(1, "ADM", 0, -12.345678), sheetRow(1, "ADM", 0, -5, "PV-900", "Devolução"), sheetRow(8, "Price Oferta", 10, 20)]);
  assert.deepEqual(Object.keys(sheet[0]).sort(), ["date", "order", "price", "priceBack", "product", "returned", "serial", "store", "type"]);
  assert.ok(!JSON.stringify(sheet).includes("Cliente") && !JSON.stringify(sheet).includes(cpf(1)));
  const built = build([sale(1, "FONE A 128GB-PRETO", "TIM BLACK A"), sale(2, "FONE A 128GB-PRETO", "TIM BLACK A")], { sheet });
  const first = built.result.results.find(row => row.gsm === gsm(1)), second = built.result.results.find(row => row.gsm === gsm(2));
  assert.deepEqual(R.valuesOf(built.bySale.get(String(first.id))), { type: "ADM", price: 0, priceBack: -12.35, origin: "Planilha de reembolsos" });
  assert.match(R.valuesOf(built.bySale.get(String(second.id))).origin, /^Calculado/);
  assert.deepEqual([built.entries.length, built.linked], [4, 2]);
  const only = build([sale(1, "FONE A 128GB-PRETO", "TIM BLACK A")], { sheet, tables: [] });
  assert.equal(only.linked, 1, "a planilha funciona sem a tabela");
});

test("reconhece os dois arquivos e recusa os outros", () => {
  const bytes = sheets => { const book = XLSX.utils.book_new(); sheets.forEach(({ name, matrix }) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(matrix), name)); return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })); };
  assert.equal(R.detect(XLSX, bytes(tableSheets("23/12/2026"))), "tabela");
  assert.equal(R.detect(XLSX, bytes([{ name: "REEMBOLSOS", matrix: [SHEET_HEAD, sheetRow(1, "ADM", 0, 1)] }])), "planilha");
  const datasys = bytes([{ name: "RELTOTALATIVACOES", matrix: [DS, sale(1, "FONE A", "TIM BLACK A")] }]);
  assert.equal(R.detect(XLSX, datasys), "");
  assert.throws(() => R.readFile(XLSX, datasys, "x.xlsx"), /Não reconheci/);
  assert.equal(R.readFile(XLSX, bytes(tableSheets("23/12/2026")), "t.xlsx").table.start, "2026-12-23");
});

test("números do Datasys e valores na tela", () => {
  assert.deepEqual(["$R$3899.00", "1657.349", "1.234,56", "1,234.56", "-10,5", "", "abc", 0].map(R.numberOf), [3899, 1657.349, 1234.56, 1234.56, -10.5, null, null, 0]);
  assert.deepEqual([-2793.99, 0, 1234567.8, null].map(R.formatMoney), ["-R$ 2.793,99", "R$ 0,00", "R$ 1.234.567,80", "Sem valor"]);
});

test("Excel: colunas e aba só com tabela ou planilha; o resto do relatório não muda", () => {
  const built = build([sale(1, "FONE A 128GB-PRETO", "TIM BLACK A")]), results = built.result.results;
  const plain = Report.buildFullReport({ results }), full = Report.buildFullReport({ results, reimbursement: built });
  assert.equal(plain.reimbursement, null);
  assert.ok(!plain.headers.includes("Valor Price Back"));
  full.rows.forEach(row => assert.equal(row.length, full.headers.length));
  assert.equal(full.rows[0][full.headers.indexOf("Valor Price Back")], -63.53);
  const keep = full.headers.map((name, i) => [name, full.rows[0][i]]).filter(([name]) => !R.VALUE_HEADERS.includes(name));
  assert.deepEqual(keep, plain.headers.map((name, i) => [name, plain.rows[0][i]]));
  const sheets = Report.buildTwoSourceReport({ results, reimbursement: built }).sheets;
  const sheet = sheets.find(item => item.name === "Reembolsos");
  assert.equal(sheet.rows.length, 1);
  assert.equal(sheet.rows[0].length, sheet.headers.length);
  assert.ok(sheet.headers.includes("Fidelização do aparelho/acessório (CBCF)"));
  assert.ok(!Report.buildTwoSourceReport({ results }).sheets.some(item => item.name === "Reembolsos"));
});

test("todo método de vínculo do motor tem nome em português no Excel", () => {
  const source = require("node:fs").readFileSync(require.resolve("../src/audit-engine.js"), "utf8");
  const methods = [...source.matchAll(/mergeMethod(?::| =) "([a-z_]+)"/g)].map(match => match[1]);
  assert.ok(methods.includes("customer_plan_other_line"));
  methods.forEach(method => assert.ok(Report.MATCH_METHOD_LABELS[method], method));
});

test("situação no histórico: esperar o prazo de 15 dias não deixa a auditoria incompleta", () => {
  const row = (id, status) => ({ id, gsm: gsm(id), cpfCnpj: cpf(id), contract: "7000000" + id, saleDate: "2026-12-10", eligibleKind: "plano", transactionMatched: true, greenConfirmed: true, cbcfRequired: true, errors: [],
    operation: "Ativação", plan: "TIM Black", ...(status ? { cbcfSaleCheck: { status } } : {}) });
  const label = rows => Engine.situationLabel(Engine.auditSituation(rows));
  assert.equal(label([row(1), row(2)]), "CBCF não consultado");
  assert.equal(label([row(1), row(2, "fidelity_in_window")]), "falta 1 consulta no CBCF");
  assert.equal(label([row(1, "cbcf_lookup_error"), row(2), row(3, "fidelity_in_window")]), "faltam 2 consultas no CBCF");
  assert.match(label([row(1, "fidelity_window_open"), row(2, "fidelity_in_window")]), /^concluída/);
  assert.equal(Engine.situationLabel({ consultable: 5, missing: 0, pending: 1 }), "concluída · 1 pendente");
  assert.equal(label([]), "concluída");
});

test("Fibra: o pacote até 15 dias antes da venda abre o prazo da fidelização; nas outras vendas, até 3 dias", () => {
  const TH = ["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "IMEI", "Status", "Loja", "Data da transação"];
  const packageDate = (kind, plan, modality, day) => Engine.runAudit({
    datasysSheet: { sheetName: "RELTOTALATIVACOES", matrix: [DS, sale(7, "", plan, { date: "10/12/2026", modality, imei: " " })] },
    thallesSheets: [{ sheetName: "pacotes", matrix: [TH, ["770007", "1-907", gsm(7), cpf(7), kind, plan, "", "green", "LOJA TESTE", day]] }] }).results[0].packageDate;
  assert.equal(packageDate("ativ_fibra_pf", "TIM FIBRA 1GB P 24", "ATIVAÇÃO LIVE TIM", "2026-12-04"), "2026-12-04");
  assert.equal(packageDate("ativ_pos_fat", "TIM BLACK A", "ATIVAÇÃO PÓS PURO", "2026-12-04"), undefined);
  assert.equal(packageDate("ativ_pos_fat", "TIM BLACK A", "ATIVAÇÃO PÓS PURO", "2026-12-08"), "2026-12-08");
});

// Resposta simulada do CBCF: contrato associado à venda, com as fidelizações [motivo, criação, aba].
const cbcfBatch = (id, fidelities, extra = {}) => ({ status: "completed", consultedOn: "2026-12-30", contracts: [{ contractType: "mobile", status: "completed", matchedSaleIds: [String(id)],
  fidelities: Object.fromEntries(["current", "terminated"].map(tab => [tab, [{ rows: fidelities.filter(item => (item[2] || "current") === tab).map(([reason, start]) => ({ Categoria: "Multa", Motivo: reason, "Criação": start })) }]])) }], ...extra });
const deviceSale = extra => ({ id: 1, gsm: gsm(1), cpfCnpj: cpf(1), contract: "", saleDate: "2026-12-10", eligibleKind: "aparelho", operation: "Venda de aparelho", transactionMatched: true, greenConfirmed: true,
  cbcfRequired: false, cbcfSaleCheck: { status: "not_required" }, errors: [], protocol: "1-9070", ...extra });

test("data da fidelização do aparelho: a do prazo, separada da do plano", () => {
  const text = (row, ...items) => Match.deviceFidelityText(row, cbcfBatch(1, items));
  const row = deviceSale();
  assert.equal(text(row, ["Multa TIM Black", "10/12/2026"], ["Multa Desc Aparelho", "11/12/2026"], ["Multa Desc Aparelho", "02/03/2025", "terminated"]), "11/12/2026");
  assert.equal(text(row, ["Multa Desc Aparelho", "02/03/2025", "terminated"]), "02/03/2025 (fora do prazo desta venda)");
  assert.equal(text(row, ["Multa TIM Black", "10/12/2026"]), "Não encontrada no contrato");
  assert.equal(text(deviceSale({ packageDate: "2026-12-08" }), ["Multa Desc Aparelho", "08/12/2026"]), "08/12/2026");
  assert.equal(Match.deviceFidelityText(row, cbcfBatch(2, [["Multa Desc Aparelho", "11/12/2026"]])), "Contrato não identificado no CBCF", "contrato de outra venda não vale");
  assert.equal(Match.deviceFidelityText(row, undefined), "Aguardando consulta do CBCF");
  assert.equal(Match.deviceFidelityText(row, { status: "error" }), "Consulta não concluída");
  const plan = deviceSale({ eligibleKind: "plano", cbcfRequired: true });
  assert.equal(text(plan, ["Multa Desc Aparelho", "11/12/2026"]), "11/12/2026", "plano vendido com aparelho");
  assert.equal(text(plan, ["Multa Desc Aparelho", "02/03/2025"]), "", "aparelho antigo não aparece na venda só de plano");
  assert.equal(text(deviceSale({ eligibleKind: "acessorio_tim", cbcfRequired: true }), ["Multa Acessório", "12/12/2026"]), "12/12/2026");
});

test("aparelho da base é consultado só pela data: a decisão não muda e a data não é procurada de novo", () => {
  const row = deviceSale(), before = JSON.stringify([row.cbcf, row.cbcfSaleCheck]), situation = Engine.auditSituation([row]);
  assert.ok(Match.deviceLookupNeeded(row) && !Match.filterEligibleCbcfSales([row]).length);
  assert.equal(situation.missing, 0, "não deixa a auditoria incompleta");
  const target = { auditId: "a", batchId: "b", results: [row], cbcfByGsm: {} }, category = Engine.categoryOf(row, {});
  const answer = (items, consultedOn) => Engine.applyCbcfBatchResponse(target, { consultedOn, results: [{ item: 1, ...cbcfBatch(1, items) }], saleChecks: [{ saleId: "1", status: "no_fidelity_in_window", label: "x" }] },
    { auditId: "a", batchId: "b", gsms: [gsm(1)], saleIds: ["1"] });
  answer([], "2026-12-12");
  assert.equal(JSON.stringify([row.cbcf, row.cbcfSaleCheck]), before);
  assert.equal(Engine.categoryOf(row, target.cbcfByGsm), category);
  assert.ok(Match.deviceLookupNeeded(row) && !Match.deviceLookupMissing(row), "prazo aberto: procura de novo na próxima consulta, sem botão de retomar");
  answer([], "2026-12-30");
  assert.ok(!Match.deviceLookupNeeded(row), "prazo encerrado: não procura mais");
  answer([["Multa Desc Aparelho", "11/12/2026"]], "2026-12-12");
  assert.ok(!Match.deviceLookupNeeded(row));
  const cells = Report.saleRow(row, { cbcfByGsm: target.cbcfByGsm }), col = name => cells[Report.SALE_HEADERS.indexOf(name)];
  assert.equal(cells.length, Report.SALE_HEADERS.length);
  assert.deepEqual([col("Fidelização do aparelho/acessório (CBCF)"), col("Motivo da fidelização do aparelho/acessório (CBCF)"), col("CBCF exigido")], ["11/12/2026", "Multa Desc Aparelho", "Não"]);
  // Mesma venda em outra auditoria: a data vem junto.
  const saved = Followup.summarizeAudit({ id: "a", createdAt: "2026-12-12T10:00:00Z", results: [row] }, Engine.categoryOf), again = deviceSale({ id: 9 });
  assert.equal(Followup.reuseApprovals([again], Followup.previousStates([again], [saved], "2026-12-20T10:00:00Z")), 0, "não conta como aprovação reaproveitada");
  assert.equal(Match.deviceFidelityText(again, again.cbcfBatch), "11/12/2026");
  // Linha lançada como Dependente: o plano já confirmado no CBCF vem junto; outro plano é consultado de novo.
  [["TIM Black Dependente", "confirmed"], ["TIM Black A 9 0", "waiting"]].forEach(([tariffPlan, status]) => {
    const batch = cbcfBatch(1, []); batch.contracts[0].tariffPlan = tariffPlan;
    const old = deviceSale({ confirmPlan: true, cbcfBatch: batch }), now = deviceSale({ id: 9, confirmPlan: true });
    Followup.reuseApprovals([now], Followup.previousStates([now], [Followup.summarizeAudit({ id: "a", createdAt: "2026-12-12T10:00:00Z", results: [old] }, Engine.categoryOf)], "2026-12-20T10:00:00Z"));
    assert.equal(Match.linePlanCheck(now).status, status);
  });
  ["errors", "transactionMatched", "greenConfirmed", "gsm"].forEach(key => assert.ok(!Match.isDeviceLookup(deviceSale({ [key]: { errors: ["x"], gsm: "" }[key] ?? false })), key));
});

test("Thalles salvo pelo Excel com tudo na coluna A: separa as colunas e remonta a linha quebrada no ponto e vírgula", () => {
  const head = "MSISDN|CPF|ID do pacote|Operação|Nome do Plano|Status detalhado|Histórico de Alterações|Protocolo";
  const line = (n, history) => [gsm(n), cpf(n), "77000" + n, "ativ_pos_fat", "TIM BLACK A", "green", history, "1-90" + n].join("|");
  const file = (rows, type = "xlsx") => { const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Original"); return XLSX.write(book, { type: "buffer", bookType: type }); };
  const cut = line(2, "Liberado; conferido; ok").split(";");
  const rows = [[head], [line(1, "Documento liberado")], cut, [], [line(3, "ok;")]];
  const read = Engine.readWorkbook(XLSX, file(rows), "Thalles - Copia.xlsx", "Thalles").sheets[0].matrix;
  assert.deepEqual(read[0], head.split("|"));
  assert.deepEqual(read[2], line(2, "Liberado; conferido; ok").split("|"));
  assert.equal(read.length, 5, "linha vazia continua contando, para o número da linha bater com o Excel");
  assert.equal(read[4][7], "1-903");
  assert.equal(Engine.detectReportSource(XLSX, file(rows), "Thalles - Copia.xlsx"), "Thalles");
  const semicolon = Engine.readWorkbook(XLSX, file([[head.replaceAll("|", ";")], [line(4, "Liberado").replaceAll("|", ";")]]), "a.xlsx", "Thalles").sheets[0].matrix;
  assert.equal(semicolon[1][2], "770004");
  assert.throws(() => Engine.readWorkbook(XLSX, file([["Nome"], ["x"]]), "outro.xlsx", "Thalles"), /Não reconheci outro\.xlsx como relatório do Thalles/);
});

let failed = 0;
cases.forEach(([title, fn]) => { try { fn(); console.log("ok - " + title); } catch (error) { failed += 1; console.log("FALHOU - " + title + "\n" + error.stack.split("\n").slice(0, 16).join("\n")); } });
console.log((cases.length - failed) + "/" + cases.length + " testes de reembolso e situação passaram.");
if (failed) process.exit(1);
