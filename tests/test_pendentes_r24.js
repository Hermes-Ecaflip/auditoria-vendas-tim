// Regras r24 (24/12/2026): menos pendentes sem esconder venda. Só dados fictícios: CPF com dígito inválido de propósito,
// linhas 6190000xxxx, contratos 70xxxxxx.
"use strict";
const assert = require("node:assert/strict");
const Engine = require("../src/audit-engine.js");
const Match = require("../src/audit-match.js");

const DS = ["Pedido", "Número da Ordem Siebel", "Data Pedido", "GSM", "Portado", "Nome Cliente", "CPF Cliente", "Loja", "Nome Vendedor", "Operação", "Modalidade de Venda", "Plano Habilitação", "Número do Contrato"];
const TH = ["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "Data da transação", "Usuário criador do pacote", "Número do Contrato", "Histórico de Alterações", "Status", "Loja"];
const DOC = "alterado por Analista Ficticio em 10/11/2026 10:05 Documento liberado, Contrato de adesão sem pendência";
const gsm = n => "6190000" + String(n).padStart(4, "0");
const cpf = n => "900000" + String(n).padStart(3, "0") + "00";
const iso = day => day.split("/").reverse().join("-");
let seq = 0;
const ds = o => { seq += 1; return ["PV" + seq, o.protocol || "", o.date || "10/11/2026", o.gsm, o.ported || "", "Cliente " + o.cpf, o.cpf, o.store || "LOJA TESTE CENTRO",
  o.seller || "Vendedor Ficticio", o.operation || "ATIV_POS_FAT", o.modality || "ATIVAÇÃO PÓS PURO", o.plan || "TIM BLACK 2.0", o.contract || ""]; };
const th = o => { seq += 1; return [o.id || String(5000 + seq), o.protocol || "9-" + seq, o.gsm, o.cpf, o.operation || "ativ_pos_fat", o.plan || "TIM Black 2 0", iso(o.date || "10/11/2026"),
  o.creator || "t9000001", o.contract || "", DOC, o.status || "green", o.store || "LOJA TESTE CENTRO"]; };
const run = (sales, packages) => Engine.runAudit({ datasysSheet: { sheetName: "RELTOTALATIVACOES", matrix: [DS, ...sales] }, thallesSheets: [{ sheetName: "pacotes", matrix: [TH, ...packages] }] });
const label = row => Engine.resultState(row, {}).label;
const category = row => Engine.resultState(row, {}).category;
const sold = (audit, order) => audit.results.find(row => row.sourceRows.datasys.length && String(row.saleId || "").includes(order[0])) || audit.results.find(row => row.gsm === order[3]);
const cases = [];
const test = (title, fn) => cases.push([title, fn]);
const CUT = "Pacote cortado no arquivo do Thalles — importar o arquivo original";

test("CSV do Thalles salvo no Excel: ';;' do fim da linha sai; CSV normal não muda", () => {
  const saved = Engine.splitCsv("A|B|C|D;;\n1|2|3|4;;\n");
  assert.deepEqual(saved.slice(0, 2), [["A", "B", "C", "D"], ["1", "2", "3", "4"]]);
  assert.deepEqual(Engine.splitCsv("A|B|C|D\n1|2|x;y|4\n").slice(0, 2), [["A", "B", "C", "D"], ["1", "2", "x;y", "4"]]);
  assert.deepEqual(Engine.splitCsv("A;B;C\n1;;\n").slice(0, 2), [["A", "B", "C"], ["1", "", ""]]);
});

test("pacote cortado pelo Excel fica pendente com o que fazer, nunca como sem pacote ou reprovado", () => {
  const before = th({ id: "7001", gsm: gsm(1), cpf: cpf(1) }), after = th({ id: "7003", gsm: gsm(2), cpf: cpf(2) });
  const cut = ["7002", "9-CORTE", gsm(3), cpf(3), "migr_pre_cont_fat"];
  const sales = [ds({ gsm: gsm(1), cpf: cpf(1) }), ds({ gsm: gsm(2), cpf: cpf(2) }),
    ds({ gsm: gsm(3), cpf: cpf(3), operation: "MIGR", modality: "MIGRAÇÃO PRÉ-PÓS", plan: "TIM CONTROLE SMART" })];
  const audit = run(sales, [before, cut, after]);
  assert.equal(audit.sourceSummary.thallesTruncated, 1);
  const rows = audit.results.filter(row => row.gsm === gsm(3));
  assert.equal(rows.length, 1, "venda e pacote cortado contam uma vez");
  assert.equal(label(rows[0]), CUT);
  assert.equal(category(rows[0]), "pending");
  assert.deepEqual(rows[0].errors, []);
  assert.match(Match.describeAuditResult(rows[0]).action, /sem abrir no Excel/);
  assert.equal(run(sales, [before, after]).sourceSummary.thallesTruncated, 0);
  assert.equal(category(run(sales, [before, after]).results.find(row => row.gsm === gsm(3))), "error", "sem pacote continua erro");
});

test("número de linha diferente: o pacote aprovado e único do mesmo cliente e plano é o da venda", () => {
  const sale = extra => ds({ gsm: gsm(10), cpf: cpf(10), ...extra });
  const pack = extra => th({ gsm: gsm(77), cpf: cpf(10), ...extra });
  const linked = run([sale()], [pack()]);
  assert.equal(linked.results.length, 1);
  assert.equal(linked.results[0].mergeMethod, "customer_plan_other_line");
  assert.equal(linked.results[0].gsm, gsm(77), "vale a linha do pacote liberado");
  assert.deepEqual(linked.results[0].errors, []);
  assert.match(Match.describeAuditResult(linked.results[0]).reason, /linha/i);
  const notLinked = (packages, sales = [sale()]) => assert.ok(!run(sales, packages).results.some(row => row.mergeMethod === "customer_plan_other_line"));
  notLinked([pack({ status: "yellow" })]);
  notLinked([pack({ date: "15/11/2026" })]);
  notLinked([pack({ plan: "TIM Controle Smart" })]);
  notLinked([pack({ cpf: cpf(11) })]);
  notLinked([pack(), th({ gsm: gsm(78), cpf: cpf(10) })]);
  notLinked([pack()], [sale(), ds({ gsm: gsm(77), cpf: cpf(12) })]);
});

test("coluna 'Portado' do Datasys é o número portado: pacote com o portado ou com o provisório é a mesma linha", () => {
  const port = { gsm: gsm(20), ported: gsm(21), cpf: cpf(20), protocol: "1-20", operation: "PORT_POS", modality: "PORTABILIDADE PÓS PURO" };
  [gsm(20), gsm(21)].forEach(line => {
    const audit = run([ds(port)], [th({ gsm: line, cpf: cpf(20), protocol: "1-20" })]);
    assert.equal(audit.results.length, 1);
    assert.equal(audit.results[0].portedGsm, gsm(21));
    assert.deepEqual(audit.results[0].errors, []);
  });
  const wrong = run([ds(port)], [th({ gsm: gsm(29), cpf: cpf(20), protocol: "1-20" })]);
  assert.ok(wrong.results[0].errors.some(error => /GSM diverge/.test(error)), "linha que não é a provisória nem a portada diverge");
});

const FAMILY = "TIM BLACK FAMÍLIA 2.0", DEP = "TIM BLACK DEPENDENTE";
test("titular e dependentes no mesmo protocolo: cada venda recebe o pacote da própria linha", () => {
  const holder = ds({ gsm: gsm(30), cpf: cpf(30), protocol: "1-30", plan: FAMILY });
  const dependent = ds({ gsm: gsm(31), cpf: cpf(30), modality: "DEPENDENTE FAMILIA + CHIP", plan: DEP });
  const packages = [th({ gsm: gsm(30), cpf: cpf(30), protocol: "1-30", plan: "TIM Black Família 2 0" }), th({ gsm: gsm(31), cpf: cpf(30), protocol: "1-30", plan: "TIM Black Dependente" })];
  const audit = run([holder, dependent], packages);
  assert.equal(audit.results.length, 2);
  audit.results.forEach(row => { assert.equal(row.transactionMatched, true); assert.deepEqual(row.errors, []); assert.equal(row.sourceRows.thalles.length, 1); });
  assert.equal(category(audit.results.find(row => row.gsm === gsm(31))), "released");
  // Sem lançamento próprio, vendido junto: conta na mesma venda e fica registrado.
  const together = run([holder], packages);
  assert.equal(together.results.length, 1);
  assert.deepEqual(together.results[0].errors, []);
  assert.equal(together.results[0].companionPackages.length, 1);
  assert.match(Match.describeAuditResult(together.results[0]).reason, /dependente/);
});

test("dependente lançado sem pacote próprio: aprovado só com o pacote do titular; pacote de dependente sem baixa é erro", () => {
  const dependent = date => ds({ gsm: gsm(41), cpf: cpf(40), date, modality: "DEPENDENTE FAMILIA + CHIP", plan: DEP });
  const holder = ds({ gsm: gsm(40), cpf: cpf(40), protocol: "1-40", plan: FAMILY });
  const pack = status => th({ gsm: gsm(40), cpf: cpf(40), protocol: "1-40", plan: "TIM Black Família 2 0", status });
  const find = audit => audit.results.find(row => row.gsm === gsm(41));
  assert.equal(label(find(run([holder, dependent()], [pack()]))), "Aprovada — dependente no pacote do titular");
  assert.notEqual(category(find(run([holder, dependent()], [pack("yellow")]))), "released", "pacote do titular não aprovado");
  assert.notEqual(category(find(run([holder, dependent("16/11/2026")], [pack()]))), "released", "mais de 3 dias");
  assert.equal(category(find(run([dependent()], []))), "error", "sem titular");
  const alone = run([holder], [pack(), th({ gsm: gsm(41), cpf: cpf(40), plan: "TIM Black Dependente" })]);
  assert.equal(label(find(alone)), "Não lançada no Datasys", "protocolo separado e sem baixa");
});

test("loja só com código no Thalles: vale a loja das vendas de quem criou o pacote", () => {
  const launched = (n, store) => [ds({ gsm: gsm(n), cpf: cpf(n), protocol: "1-" + n, store }), th({ gsm: gsm(n), cpf: cpf(n), protocol: "1-" + n, store: "TB01_TESTE_X1" })];
  const missing = th({ gsm: gsm(59), cpf: cpf(59), store: "TB99_TESTE_X9" });
  const build = stores => { const pairs = stores.map((store, i) => launched(50 + i, store)); return run(pairs.map(p => p[0]), [...pairs.map(p => p[1]), missing]); };
  const same = build(["LOJA TESTE NORTE", "LOJA TESTE NORTE", "LOJA TESTE NORTE"]).results.find(row => row.gsm === gsm(59));
  assert.equal(same.store, "LOJA TESTE NORTE");
  assert.equal(same.storeFromSeller, true);
  assert.equal(label(same), "Não lançada no Datasys");
  const mixed = build(["LOJA TESTE NORTE", "LOJA TESTE SUL", "LOJA TESTE SUL"]).results.find(row => row.gsm === gsm(59));
  assert.ok(!mixed || !mixed.storeFromSeller, "quem vende em duas lojas não define a loja");
});

test("'LIVE TIM' aparece como TIM FIBRA; as outras operações não mudam", () => {
  assert.equal(Engine.operationLabel("ATIVAÇÃO LIVE TIM"), "ATIVAÇÃO TIM FIBRA");
  assert.equal(Engine.operationLabel("Ativação TIM Live"), "Ativação TIM FIBRA");
  assert.equal(Engine.operationLabel("MIGRAÇÃO PRÉ-PÓS"), "MIGRAÇÃO PRÉ-PÓS");
});

let failed = 0;
cases.forEach(([title, fn]) => {
  try { fn(); console.log("ok - " + title); } catch (error) { failed += 1; console.log("FALHOU - " + title + "\n" + error.stack.split("\n").slice(0, 14).join("\n")); }
});
console.log((cases.length - failed) + "/" + cases.length + " testes das regras r24 passaram.");
if (failed) process.exit(1);
