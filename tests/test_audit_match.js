const assert = require("node:assert/strict");
const { buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, filterEligibleCbcfSales, filterStandaloneChipSwaps, parseDateOnly } = require("../audit-match.js");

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

console.log("Fallback report matching tests passed.");
