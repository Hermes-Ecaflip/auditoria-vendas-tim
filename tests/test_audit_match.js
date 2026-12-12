const assert = require("node:assert/strict");
const { buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, filterEligibleCbcfSales, filterStandaloneChipSwaps, isPrepaidPlanSale, isExpressOrFitPlan, isPlanSaleOperation, requiresCbcfForSale, isDeviceOrAccessorySale, isNamedStore, parseDateOnly, describeAuditResult } = require("../audit-match.js");

const row = (gsmKey, cpfCnpjKey, transactionKey = "") => ({ gsmKey, cpfCnpjKey, transactionKey });

const safeMatch = buildFallbackMatches(
  [row("5511990000001", "12345678901")],
  [row("5511990000001", "12345678901", "98765")]
);
assert.equal(safeMatch.size, 1);
assert.equal(safeMatch.get(0).index, 0);

const conflictingTransaction = buildFallbackMatches(
  [row("5511990000001", "12345678901", "111")],
  [row("5511990000001", "12345678901", "222")]
);
assert.equal(conflictingTransaction.size, 0);

const duplicateIdentity = buildFallbackMatches(
  [row("5511990000001", "12345678901"), row("5511990000001", "12345678901")],
  [row("5511990000001", "12345678901")]
);
assert.equal(duplicateIdentity.size, 0);

const sameTransactionUsesPrimaryRule = buildFallbackMatches(
  [row("5511990000001", "12345678901", "111")],
  [row("5511990000001", "12345678901", "111")]
);
assert.equal(sameTransactionUsesPrimaryRule.size, 0);

assert.equal(parseDateOnly("08122026"), "2026-12-08");
assert.equal(parseDateOnly("20261208"), "2026-12-08");
assert.equal(parseDateOnly("08/12/2026 00:00:00"), "2026-12-08");
assert.equal(parseDateOnly("08/12/26"), "2026-12-08");
assert.equal(parseDateOnly("31/11/2026"), "");
assert.equal(classifySerialIdentifier("89550320000599702306", "aparelho"), "iccid");
assert.equal(classifySerialIdentifier("490154203237518", "aparelho"), "imei");
assert.equal(classifySerialIdentifier("12345", "aparelho"), "unidentified");
assert.equal(classifySerialIdentifier("CABO-USB-A1", "acessório"), "accessory_serial");
assert.equal(classifySerialIdentifier("89551122334455667788", "acessório"), "iccid");

const documentHeaders = customerDocumentColumns(["CPF Vendedor", "CPF Cliente", "CNPJ", "Nome Cliente"]);
assert.deepEqual(documentHeaders, ["CPF Cliente", "CNPJ"]);
assert.deepEqual(customerDocumentValues({ "CPF Cliente": "12345678901", CNPJ: "" }, documentHeaders), {
  key: "12345678901", ambiguous: false
});

const eligibleSale = { gsm: "61999990000", transactionMatched: true, greenConfirmed: true, cbcfRequired: true, contract: "12345", saleDate: "08122026" };
assert.equal(filterEligibleCbcfSales([eligibleSale]).length, 1);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, transactionMatched: false }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, greenConfirmed: false }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, saleDate: "" }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, contract: "" }, { ...eligibleSale, contract: "", saleDate: "08122026" }]).length, 0);


const standalone = filterStandaloneChipSwaps([{ transactionKey: "9001", operation: "trc_chip" }], []);
assert.equal(standalone.datasys.length, 0);
assert.equal(standalone.ignoredCount, 1);

const migration = { transactionKey: "9002", operation: "migr_pre_pos_fat", plan: "TIM Black", planKey: "timblack" };
const chipWithMigration = filterStandaloneChipSwaps([{ transactionKey: "9002", operation: "trc_chip" }, migration], []);
assert.equal(chipWithMigration.datasys.length, 2);

const handset = { transactionKey: "9003", operation: "venda_aparelho", serialType: "imei", imeiKey: "353510849723706" };
const chipWithHandset = filterStandaloneChipSwaps([{ transactionKey: "9003", operation: "trc_chip" }], [handset]);
assert.equal(chipWithHandset.datasys.length, 1);

const accessory = { transactionKey: "9004", operation: "venda_acessorio", accessorySerialKey: "cabo123" };
const chipWithAccessory = filterStandaloneChipSwaps([], [{ transactionKey: "9004", operation: "trc_chip" }, accessory]);
assert.equal(chipWithAccessory.thalles.length, 2);

const unrelatedMigration = filterStandaloneChipSwaps(
  [{ transactionKey: "9005", operation: "trc_chip" }],
  [{ transactionKey: "9999", operation: "migr_pre_pos_fat", plan: "TIM Black", planKey: "timblack" }]
);
assert.equal(unrelatedMigration.datasys.length, 0);


const rawPlanMigration = { transactionKey: "9006", operation: "migr_pre_pos_fat", raw: { "Plano Habilitação": "TIM Black" } };
const rawChipSwap = { transactionKey: "9006", operation: "TROCA DE CHIP POS" };
const rawPlanCompanion = filterStandaloneChipSwaps([rawChipSwap], [rawPlanMigration]);
assert.equal(rawPlanCompanion.datasys.length, 1, "A coluna real Plano Habilitação deve reconhecer migração vinculada.");

const chipWithOnlyPlanValue = filterStandaloneChipSwaps(
  [{ transactionKey: "9007", operation: "TROCA DE CHIP POS", raw: { "Plano Habilitação": "TIM Black" } }],
  []
);
assert.equal(chipWithOnlyPlanValue.datasys.length, 0, "Plano preenchido sozinho não transforma troca de chip em migração.");


assert.equal(isNamedStore("PLANALTINA"), true);
assert.equal(isNamedStore("LOJA TAGUATINGA NORTE"), true);
assert.equal(isNamedStore("CS60_MGBSBI_RV3063_A007"), false);
assert.equal(isNamedStore("RN90_MGPMPI_PT0001_A006"), false);
assert.equal(isNamedStore(""), false);

assert.equal(isPrepaidPlanSale({ operation: "ativ_pre", plan: "TIM PRÉ TOP" }), true);
assert.equal(isPrepaidPlanSale({ operation: "ativ_pre", plan: "TIM PRÉ TOP" }), true);
assert.equal(isPrepaidPlanSale({ operation: "migr_pre_pos_fat", plan: "TIM Black Família" }), false);
assert.equal(isPlanSaleOperation({ operation: "trc_plano" }), true);
assert.equal(isPlanSaleOperation({ operation: "ativ_pos_fat" }), true);
assert.equal(isPlanSaleOperation({ operation: "ativ_cont_fat" }), true);
assert.equal(isPlanSaleOperation({ operation: "migr_pre_pos_fat" }), true);
assert.equal(isPlanSaleOperation({ operation: "migr_pre_cont_fat" }), true);

assert.equal(requiresCbcfForSale({ operation: "ativ_pos_fat", plan: "TIM Black Família" }), true);
assert.equal(requiresCbcfForSale({ operation: "trc_plano", plan: "TIM Controle Smart" }), true);
assert.equal(requiresCbcfForSale({ operation: "migr_pre_pos_fat", plan: "TIM Black Família" }), true);
assert.equal(requiresCbcfForSale({ operation: "migr_pre_cont_exp", plan: "TIM CONTROLE PRO EXPRESS" }), false);
assert.equal(requiresCbcfForSale({ operation: "migr_pre_pos_exp", plan: "TIM Black A Express 9 1" }), false);
assert.equal(requiresCbcfForSale({ operation: "ativ_pos_fat", plan: "TIM CONTROLE FIT MENSAL 1.0" }), false);
assert.equal(requiresCbcfForSale({ operation: "ativ_pre", plan: "TIM PRÉ TOP" }), false);
assert.equal(isExpressOrFitPlan({ plan: "TIM CONTROLE FIT MENSAL 1.0" }), true);
assert.equal(isExpressOrFitPlan({ plan: "TIM Black A Express 9 1" }), true);
assert.equal(isDeviceOrAccessorySale({ raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" } }), true);


const unmatchedDatasys = describeAuditResult({
  source: "Datasys", transactionMatched: false, protocol: "PV-123", gsm: "61999990000",
  matchType: "Protocolo/Siebel sem correspondência no Thalles",
  sourceRows: { datasys: [18], thalles: [] }
});
assert.match(unmatchedDatasys.reason, /Datasys sem correspondência.*PV-123/);
assert.match(unmatchedDatasys.action, /protocolo/i);
assert.ok(unmatchedDatasys.reason.length && unmatchedDatasys.action.length);

const missingGsm = describeAuditResult({ source: "Thalles", transactionMatched: false, gsm: "Não informado" });
assert.match(missingGsm.reason, /GSM ausente ou inválido/);
assert.match(missingGsm.action, /corrigir o GSM/i);

const formattedGsm = describeAuditResult({ source: "Thalles", transactionMatched: false, gsm: "(61) 99999-0000" });
assert.match(formattedGsm.reason, /Registro do Thalles sem par confirmado/);
assert.doesNotMatch(formattedGsm.reason, /GSM ausente ou inválido/);

const awaitingThalles = describeAuditResult({
  transactionMatched: true, greenConfirmed: false, thallesStatuses: { "Em análise": 1 }
});
assert.match(awaitingThalles.reason, /Em análise/);
assert.match(awaitingThalles.action, /Thalles/);

const awaitingCbcf = describeAuditResult({
  transactionMatched: true, greenConfirmed: true, cbcfRequired: true, cbcf: "pending",
  cbcfSaleCheck: { status: "sale_date_missing", label: "Data da venda ausente" }
});
assert.match(awaitingCbcf.reason, /Data da venda ausente/);
assert.match(awaitingCbcf.action, /data da venda/i);

const divergent = describeAuditResult({ errors: ["GSM diverge entre Datasys e Thalles"] });
assert.match(divergent.reason, /GSM diverge/);
assert.match(divergent.action, /Corrigir/);

const released = describeAuditResult({
  transactionMatched: true, greenConfirmed: true, cbcfRequired: false
});
assert.match(released.reason, /Liberado/);
assert.match(released.action, /Nenhuma ação pendente/);

console.log("Audit matching and diagnostic tests passed.");
