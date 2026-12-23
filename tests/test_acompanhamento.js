// Acompanhamento entre auditorias: mesma venda, comparação, correção, reaproveitamento do CBCF e agenda.
// Todos os dados são fictícios.
const assert = require("node:assert/strict");
const F = require("../src/audit-followup.js");
const Report = require("../src/audit-report.js");
const M = require("../src/audit-match.js");

const sale = (n, extra = {}) => ({
  id: "d" + n, customer: "Cliente " + n, gsm: "6190000100" + n, cpfCnpj: "1111111110" + n, contract: "7000000" + n, store: "LOJA A", seller: "Vendedor A",
  saleDate: "2026-12-01", packageDate: "", eligibleKind: "plano", cbcfRequired: true, transactionMatched: true, greenConfirmed: true, operation: "Ativação", primaryOperation: "Ativação",
  protocol: "1-900000" + n, errors: [], category: "error",
  sourceEvidence: { datasys: [{ order: "PV-000" + n }], thalles: [{ packageId: "PKG-000" + n }] }, ...extra
});
const categoryOf = row => row.category;
const audit = (id, createdAt, results) => F.summarizeAudit({ id, createdAt, updatedAt: createdAt, results }, categoryOf);
const DAY1 = "2026-12-05T12:00:00.000Z", DAY2 = "2026-12-10T12:00:00.000Z", DAY3 = "2026-12-20T12:00:00.000Z";

const tests = {
  "a mesma venda é reconhecida pelo pacote, pedido ou protocolo, nunca por nome, CPF ou telefone"() {
    const keys = F.saleKeys(sale(1, { supersededPackages: [{ packageId: "PKG-OLD1" }] }));
    assert.deepEqual(keys, ["pacote:PKG0001", "pacote:PKGOLD1", "pedido:PV0001", "protocolo:19000001"]);
    // "Não lançada" (só pacote) que depois foi lançada: o pacote liga as duas.
    const before = sale(1, { id: "t9", protocol: "", sourceEvidence: { datasys: [], thalles: [{ packageId: "PKG-0001" }] } });
    const now = sale(1, { category: "released" });
    assert.equal(F.previousStates([now], [audit("a", DAY1, [before])], DAY3).get("d1").category, "error");
    // Mesmo cliente, outro pedido: não é a mesma venda.
    const other = sale(1, { id: "x", protocol: "1-7777777", sourceEvidence: { datasys: [{ order: "PV-7777" }], thalles: [{ packageId: "PKG-7777" }] } });
    assert.equal(F.previousStates([other], [audit("a", DAY1, [before])], DAY3).size, 0);
  },
  "número repetido em duas vendas da mesma auditoria não liga nenhuma"() {
    const a = sale(1, { sourceEvidence: {}, protocol: "1-5555555" }), b = sale(2, { sourceEvidence: {}, protocol: "1-5555555" });
    assert.equal(F.previousStates([a, b], [audit("a", DAY1, [a])], DAY3).size, 0);
  },
  "mostra o que foi corrigido, continua, voltou e é novo"() {
    const old = [sale(1), sale(2), sale(3, { category: "released" }), sale(4, { category: "pending" }), sale(5)];
    const now = [sale(1, { category: "released" }), sale(2), sale(3), sale(4, { category: "released" }), sale(5, { category: "pending" }), sale(6)];
    const previous = F.previousStates(now, [audit("a", DAY1, old)], DAY3);
    assert.deepEqual(now.map(row => F.changeOf(row.category, previous.get(row.id), true)), ["corrigida", "persiste", "voltou", "concluida", "melhorou", "nova"]);
    assert.equal(F.changeOf("error", undefined, false), "", "sem auditoria anterior em comum, nada é 'novo'");
  },
  "compara com a auditoria mais recente e guarda desde quando o erro existe"() {
    const history = [audit("b", DAY2, [sale(1)]), audit("a", DAY1, [sale(1)]), audit("futura", "2026-12-25T00:00:00.000Z", [sale(1, { category: "released" })])];
    const found = F.previousStates([sale(1)], history, DAY3).get("d1");
    assert.deepEqual([found.date, found.since, found.category], [DAY2, DAY1, "error"]);
  },
  "erro antigo que sumiu do relatório é só avisado, dentro da mesma loja e período"() {
    const history = [audit("a", DAY1, [sale(1), sale(2), sale(3), sale(4, { store: "LOJA B" }), sale(5, { saleDate: "2026-11-01" })])];
    const now = [sale(1), sale(6, { saleDate: "2026-12-03" })];
    assert.equal(F.missingErrors(now, history, DAY3), 2);
  },
  "aprovação do CBCF é reaproveitada só com os mesmos dados e evidência válida"() {
    const check = { status: "fidelity_in_window", label: "ok", evidence: { fidelityStart: "2026-12-03", fidelityReason: "Super Desc Fidel", windowStart: "2026-12-01", windowEnd: "2026-12-15" } };
    const run = (oldExtra, newExtra = {}) => {
      const row = sale(1, { category: "pending", ...newExtra });
      const previous = F.previousStates([row], [audit("a", DAY1, [sale(1, { category: "released", cbcfSaleCheck: check, ...oldExtra })])], DAY3);
      return [F.reuseApprovals([row], previous), row];
    };
    const [count, row] = run({});
    assert.equal(count, 1);
    assert.equal(row.cbcf, "yes"); assert.equal(row.cbcfSaleCheck.reusedFrom, DAY1); assert.equal(M.cbcfNeedsQuery(row), false);
    assert.match(Report.cbcfDecisionEvidence(row), /sem nova consulta/);
    [[{ gsm: "61900009999" }], [{ saleDate: "2026-12-02" }], [{ contract: "70999999" }], [{ cpfCnpj: "22222222200" }], [{ eligibleKind: "aparelho" }], [{ packageDate: "2026-11-30" }],
      [{ cbcfSaleCheck: { ...check, evidence: undefined } }],
      [{ cbcfSaleCheck: { ...check, evidence: { ...check.evidence, fidelityStart: "2026-12-16" } } }],
      [{ cbcfSaleCheck: { ...check, evidence: { ...check.evidence, fidelityReason: "Benefício Fibra" } } }],
      [{ cbcfSaleCheck: { ...check, status: "no_fidelity_rows" } }], [{ cbcfSaleCheck: { ...check, status: "fidelity_window_open" } }],
      [{}, { greenConfirmed: false }]
    ].forEach(([before, now]) => assert.equal(run(before, now)[0], 0, JSON.stringify(before)));
  },
  "controle de correção passa para a próxima auditoria e avisa quando o erro continua"() {
    const row = sale(1);
    assert.equal(F.followupState(row, "error", DAY1), "a_corrigir");
    assert.equal(F.followupState(sale(2), "pending", DAY1), "");
    const saved = F.updateFollowup(row, { status: "corrigido", owner: "Responsável A", note: "refeito" }, DAY2);
    assert.equal(F.followupState(row, "error", DAY1), "corrigido");
    assert.ok(!JSON.stringify(saved).includes(row.gsm) && !JSON.stringify(saved).includes(row.customer), "não guarda dados do cliente");
    const next = sale(1);
    F.attachFollowups([next], [saved]);
    assert.equal(next.followup.owner, "Responsável A");
    assert.equal(F.followupState(next, "error", DAY3), "nao_confirmado");
    assert.equal(F.followupState(next, "released", DAY3), "resolvida");
    // Só anotar não muda a data da situação; confirmar de novo muda.
    F.updateFollowup(next, { note: "outra" }, DAY3); assert.equal(next.followup.statusAt, DAY2);
    F.updateFollowup(next, { status: "corrigido", confirm: true }, "2026-12-21T00:00:00.000Z"); assert.equal(F.followupState(next, "error", DAY3), "corrigido");
    // Marcação mais nova da própria auditoria não é trocada por uma antiga.
    F.attachFollowups([next], [saved]); assert.equal(next.followup.note, "outra");
  },
  "agenda separa vencidas, perto do prazo e no prazo, e cada venda aparece uma vez"() {
    const open = { status: "fidelity_window_open", label: "aberta" };
    const wait = (n, saleDate, extra = {}) => sale(n, { category: "pending", saleDate, cbcfSaleCheck: open, ...extra });
    const newer = audit("b", DAY2, [wait(1, "2026-12-01"), wait(2, "2026-12-08"), sale(3, { category: "released" })]);
    const older = audit("a", DAY1, [wait(1, "2026-12-01"), wait(3, "2026-12-01"), wait(4, "2026-12-15", { packageDate: "2026-12-13" })]);
    const items = F.buildAgenda([newer, older], "2026-12-20");
    assert.deepEqual(items.map(item => [item.sale.id, item.deadline, item.daysLeft, item.group, item.auditId]),
      [["d1", "2026-12-15", -5, "vencida", "b"], ["d2", "2026-12-22", 2, "perto", "b"], ["d4", "2026-12-27", 7, "prazo", "a"]]);
  },
  "Excel leva comparação, situação, responsável e observação"() {
    const row = sale(1, { category: undefined, errors: ["Divergência de GSM"], sourceRows: {}, fieldChecks: {} });
    F.updateFollowup(row, { status: "cobrado", owner: "Responsável A", note: "ligar amanhã" }, DAY2);
    const previousById = new Map([["d1", { category: "error" }]]);
    const { headers, rows } = Report.buildFullReport({ results: [row], previousById, auditCreatedAt: DAY1 });
    const value = name => rows[0][headers.indexOf(name)];
    assert.equal(headers.length, rows[0].length);
    assert.equal(value("Situação da correção"), "Cobrado"); assert.equal(value("Responsável pela correção"), "Responsável A");
    assert.equal(value("Observação do usuário"), "ligar amanhã"); assert.equal(value("Ação na planilha"), "Manter");
    assert.equal(value("Situação"), "Erro"); assert.equal(value("Comparação com a auditoria anterior"), "Continua com erro");
  }
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try { run(); console.log("ok - " + name); } catch (error) { failed += 1; console.error("FALHOU - " + name + "\n" + error.stack); }
}
if (failed) process.exit(1);
console.log(Object.keys(tests).length + " testes de acompanhamento aprovados.");
