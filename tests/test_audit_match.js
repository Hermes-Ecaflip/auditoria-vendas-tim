// TESTES DAS REGRAS DE CRUZAMENTO: correspondência, elegibilidade, exclusões e CBCF.
const assert = require("node:assert/strict");
const products = require("../src/audit-products.js");
const { buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, filterEligibleCbcfSales, filterNonAuditableOperations, filterNonAuditableAuditResults, filterChipSwapRows, filterChipSwapAuditResults, inferThallesStoreNames, isPrepaidPlanSale, isExpressOrFitPlan, isPlanSaleOperation, requiredThallesDocumentType, evaluateThallesDocumentation, requiresCbcfForSale, isChipSwapOperation, isOwnershipTransferOperation, isPlanOnlyOperation, isNonAuditableOperation, isDeviceOrAccessorySale, isNamedStore, isTimAccessorySale, isThirdPartyAccessorySale, isFidelityNotCreatedStatus, isPortabilityOperation, parseDateOnly, describeAuditResult, resolveSemanticHeader, scopeExclusionReason } = require("../src/audit-match.js");
const Match = require("../src/audit-match.js");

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
assert.equal(classifySerialIdentifier("89550000007581209594", "aparelho"), "iccid");
assert.equal(classifySerialIdentifier("490000003237515", "aparelho"), "imei");
assert.equal(classifySerialIdentifier("12345", "aparelho"), "unidentified");
assert.equal(classifySerialIdentifier("CABO-USB-A1", "acessório"), "accessory_serial");
assert.equal(classifySerialIdentifier("89550000004455667788", "acessório"), "iccid");

const documentHeaders = customerDocumentColumns(["CPF Vendedor", "CPF Cliente", "CNPJ", "Nome Cliente"]);
assert.deepEqual(documentHeaders, ["CPF Cliente", "CNPJ"]);
assert.deepEqual(customerDocumentValues({ "CPF Cliente": "12345678901", CNPJ: "" }, documentHeaders), {
  key: "12345678901", ambiguous: false, hasCnpj: false
});
// Regra 2.17: documento de 14 dígitos marca venda para CNPJ (valor fictício).
assert.deepEqual(customerDocumentValues({ "CPF Cliente": "", CNPJ: "12.345.678/0001-90" }, documentHeaders), {
  key: "12345678000190", ambiguous: false, hasCnpj: true
});

const eligibleSale = { gsm: "61999990000", transactionMatched: true, greenConfirmed: true, cbcfRequired: true, contract: "12345", saleDate: "08122026" };
assert.equal(filterEligibleCbcfSales([eligibleSale]).length, 1);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, transactionMatched: false }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, greenConfirmed: false }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, saleDate: "" }]).length, 0);
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, contract: "" }, { ...eligibleSale, contract: "", saleDate: "08122026" }]).length, 0);
// Mesmo GSM com aparelho e troca de plano, sem contrato: vão ao CBCF (o agente confirma o contrato único da linha).
assert.equal(filterEligibleCbcfSales([
  { ...eligibleSale, id: "a", contract: "", eligibleKind: "aparelho" },
  { ...eligibleSale, id: "b", contract: "", eligibleKind: "plano" }
]).length, 2);
// Item A da missão: Fibra e plano no mesmo GSM sem contrato não ficam mais presos. O agente separa as famílias:
// o plano vai pelo contrato da linha (GSM) e a Fibra pelo CPF. Fibra sem CPF não pode ser consultada.
assert.deepEqual(filterEligibleCbcfSales([
  { ...eligibleSale, id: "a", contract: "", eligibleKind: "fibra" },
  { ...eligibleSale, id: "b", contract: "", eligibleKind: "plano" }
]).map(row => row.id), ["b"], "Fibra sem CPF fica fora; o plano do mesmo GSM vai ao CBCF");
assert.deepEqual(filterEligibleCbcfSales([
  { ...eligibleSale, id: "a", contract: "", eligibleKind: "fibra", cpfCnpj: "90000000100" },
  { ...eligibleSale, id: "b", contract: "", eligibleKind: "plano" }
]).map(row => row.id), ["a", "b"], "Fibra com CPF e plano do mesmo GSM vão ao CBCF");
assert.deepEqual(filterEligibleCbcfSales([{ ...eligibleSale, id: "f", gsm: "", contract: "", eligibleKind: "fibra", cpfCnpj: "90000000100" }]).map(row => row.id), ["f"],
  "Fibra sem GSM é consultada pelo CPF (não depende do telefone)");
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, gsm: "", contract: "", eligibleKind: "plano", cpfCnpj: "90000000100" }]).length, 0,
  "Linha móvel sem GSM não é consultada só pelo CPF");
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, gsm: "", eligibleKind: "fibra", cpfCnpj: "90000000100", cpfCnpjAmbiguous: true }]).length, 0,
  "CPF ambíguo não serve de identificador");
assert.equal(filterEligibleCbcfSales([
  { ...eligibleSale, id: "a", contract: "777001", eligibleKind: "fibra" },
  { ...eligibleSale, id: "b", contract: "", eligibleKind: "plano" }
]).length, 2, "Fibra com contrato não impede a consulta do plano do mesmo GSM");
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, operation: "troca_tit" }]).length, 0,
  "An ownership transfer must never be submitted to CBCF.");
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, operation: "troca titularidade" }]).length, 0,
  "A labelled ownership transfer must never be submitted to CBCF.");
assert.equal(filterEligibleCbcfSales([{ ...eligibleSale, operation: "trc_chip" }]).length, 0,
  "A chip swap must never be submitted to CBCF.");


const standalone = filterChipSwapRows([{ transactionKey: "9001", operation: "trc_chip" }], []);
assert.equal(standalone.datasys.length, 0);
assert.equal(standalone.ignoredCount, 1);
assert.equal(isChipSwapOperation({ operation: "troca_tit" }), false,
  "Ownership transfers must not be classified as chip swaps.");
assert.equal(isOwnershipTransferOperation({ operation: "troca_tit" }), true);
assert.equal(isOwnershipTransferOperation({ operation: "troca titularidade" }), true);
assert.equal(isOwnershipTransferOperation({ operation: "troca de titularidade" }), true);
assert.equal(isOwnershipTransferOperation({ operation: "transferencia de titularidade" }), true);
assert.equal(isOwnershipTransferOperation({ operation: "trc_plano" }), false);
assert.equal(isChipSwapOperation({ operation: "TROCA CHIP POS" }), true);
assert.equal(isNonAuditableOperation({ operation: "troca de titularidade" }), true);

const trocaTitWithMigration = { transactionKey: "9011", operation: "troca_tit" };
const migrationWithTrocaTit = { transactionKey: "9011", operation: "migr_pre_pos_fat", plan: "TIM Black" };
const excludedTrocaTit = filterNonAuditableOperations([trocaTitWithMigration, migrationWithTrocaTit], []);
assert.deepEqual(excludedTrocaTit.datasys, [migrationWithTrocaTit],
  "The ownership transfer must be excluded, but the normal plan-only migration remains auditable.");
assert.equal(excludedTrocaTit.ignoredCount, 1);
assert.equal(excludedTrocaTit.ignoredOwnershipTransfers, 1);
assert.equal(excludedTrocaTit.ignoredPlanOperations, 0);
assert.equal(excludedTrocaTit.ignoredChipSwaps, 0);

const excludedThallesTrocaTit = filterNonAuditableOperations([], [
  { transactionKey: "9012", operation: "troca_tit" }
]);
assert.equal(excludedThallesTrocaTit.thalles.length, 0,
  "An unmatched Thales ownership transfer must not become an audit result.");
assert.equal(excludedThallesTrocaTit.ignoredCount, 1);
assert.equal(excludedThallesTrocaTit.ignoredOwnershipTransfers, 1);
assert.deepEqual(filterNonAuditableAuditResults([
  { operation: "troca_tit", sourceRows: { datasys: [1], thalles: [2] } },
  { operation: "troca titularidade", sourceRows: { datasys: [7], thalles: [] } },
  { operation: "trc_chip", sourceRows: { datasys: [], thalles: [3] } },
  { operation: "trc_chip", sourceRows: { datasys: [4], thalles: [5] } },
  { operation: "ativ_cont_fat", sourceRows: { datasys: [6], thalles: [7] } }
]).map(result => result.operation), ["ativ_cont_fat"],
  "Restored audits must keep normal plan-only activations while discarding chip swaps and ownership transfers.");

const migration = { transactionKey: "9002", operation: "migr_pre_pos_fat", plan: "TIM Black", planKey: "timblack" };
const chipWithMigration = filterChipSwapRows([{ transactionKey: "9002", operation: "trc_chip" }, migration], []);
assert.deepEqual(chipWithMigration.datasys, [migration],
  "A normal plan-only migration remains auditable even when it shares a transaction with an excluded chip swap.");
assert.equal(chipWithMigration.ignoredCount, 1);
assert.equal(chipWithMigration.ignoredPlanOperations, 0);

const handset = { transactionKey: "9003", operation: "venda_aparelho", serialType: "imei", imeiKey: "350000079124612" };
const chipWithHandset = filterChipSwapRows([{ transactionKey: "9003", operation: "trc_chip" }], [handset]);
assert.equal(chipWithHandset.datasys.length, 0,
  "A chip swap is not restored by a same-transaction device row.");
assert.deepEqual(chipWithHandset.thalles, [handset]);

const accessory = { transactionKey: "9004", operation: "venda_acessorio", raw: { "Cod Produto": "4017240", "Tipo Produto": "AC" } };
const chipWithAccessory = filterChipSwapRows([], [{ transactionKey: "9004", operation: "trc_chip" }, accessory]);
assert.deepEqual(chipWithAccessory.thalles, [accessory],
  "An accessory remains eligible, but its accompanying chip-swap row is removed.");

const thirdPartyAccessory = { transactionKey: "9010", operation: "venda_acessorio", raw: { "Cod Produto": "9999999", "Tipo Produto": "AC", "Grupo Estoque": "Acessório" } };
const chipWithThirdPartyAccessory = filterChipSwapRows(
  [{ transactionKey: "9010", operation: "trc_chip" }],
  [thirdPartyAccessory]
);
assert.equal(chipWithThirdPartyAccessory.datasys.length, 0,
  "A third-party accessory must not qualify a standalone chip swap as an eligible sale.");
assert.equal(chipWithThirdPartyAccessory.thalles.length, 0,
  "Third-party accessories are out of scope in both sources (central scope filter).");
assert.equal(chipWithThirdPartyAccessory.ignoredCount, 2);
assert.equal(chipWithThirdPartyAccessory.ignoredReasons.acessorio_terceiro, 1);

const unrelatedMigration = filterChipSwapRows(
  [{ transactionKey: "9005", operation: "trc_chip" }],
  [{ transactionKey: "9999", operation: "migr_pre_pos_fat", plan: "TIM Black", planKey: "timblack" }]
);
assert.equal(unrelatedMigration.datasys.length, 0);
assert.equal(unrelatedMigration.thalles.length, 1, "A normal plan-only migration remains eligible even when unmatched.");


const rawPlanMigration = { transactionKey: "9006", operation: "migr_pre_pos_fat", raw: { "Plano Habilitação": "TIM Black" } };
const rawChipSwap = { transactionKey: "9006", operation: "TROCA DE CHIP POS" };
const rawPlanCompanion = filterChipSwapRows([rawChipSwap], [rawPlanMigration]);
assert.equal(rawPlanCompanion.datasys.length, 0,
  "The actual Plano Habilitação field must not make the chip-swap row auditable.");
assert.deepEqual(rawPlanCompanion.thalles, [rawPlanMigration],
  "A normal plan-only migration remains eligible even when it shares a protocol with a chip swap.");

const titularityWithMigration = filterNonAuditableOperations([
  { transactionKey: "9014", operation: "troca titularidade" },
  { transactionKey: "9014", operation: "trc_plano", plan: "TIM Controle" }
], []);
assert.deepEqual(titularityWithMigration.datasys, [
  { transactionKey: "9014", operation: "trc_plano", plan: "TIM Controle" }
], "A valid plan change remains in the audit while the same-protocol ownership transfer is removed.");
assert.equal(titularityWithMigration.ignoredOwnershipTransfers, 1);
assert.equal(titularityWithMigration.ignoredChipSwaps, 0);

const chipWithOnlyPlanValue = filterChipSwapRows(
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
assert.equal(filterChipSwapRows([], [{ transactionKey: "9013", operation: "trc_plano", plan: "TIM Controle" }]).thalles.length, 1,
  "Plan changes must remain in the audit.");

assert.equal(isPlanOnlyOperation({ operation: "ativ_pos_fat", plan: "TIM Black" }), false);
assert.equal(isPlanOnlyOperation({ operation: "migr_pre_pos_fat", plan: "TIM Black" }), false);
assert.equal(requiresCbcfForSale({ operation: "ativ_pos_fat", plan: "TIM Black" }), true,
  "A normal plan-only activation is auditable and requires CBCF.");
assert.equal(requiredThallesDocumentType({ operation: "ativ_pos_fat", plan: "TIM Black" }), "Plano faturado",
  "A normal plan-only activation requires plan documentation.");
// Dependente deve constar no Datasys e no Thalles (auditado); só não vai ao CBCF, pois não gera fidelidade.
assert.equal(isPlanOnlyOperation({ operation: "trc_plano", plan: "TIM Black Dependente Família" }), false);
assert.equal(isPlanOnlyOperation({ operation: "ativ_pos_fat", plan: "TIM Black Dependente" }), false);
assert.equal(requiresCbcfForSale({ operation: "ativ_pos_fat", plan: "TIM Black Dependente" }), false);
assert.equal(requiresCbcfForSale({ operation: "trc_plano", plan: "TIM Black Dependente Família" }), false);
assert.equal(requiresCbcfForSale({ operation: "port_pos", modality: "Portabilidade Dependente Família" }), false);
assert.equal(isPlanOnlyOperation({ operation: "trc_plano", plan: "TIM Controle" }), false,
  "A normal plan change is not treated as a dependent-plan operation.");
assert.equal(isPlanOnlyOperation({
  operation: "ativ_pos_fat",
  raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" },
  imeiKey: "350000048334508"
}), false, "A product row is retained even when its operation field contains a plan activation.");

const planOnlyFilter = filterNonAuditableOperations([
  { transactionKey: "9020", operation: "ativ_pos_fat", plan: "TIM Black" },
  { transactionKey: "9020", operation: "venda_aparelho", raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" }, imeiKey: "350000048334508" },
  { transactionKey: "9021", operation: "migr_pre_pos_fat", plan: "TIM Black" },
  { transactionKey: "9022", operation: "trc_plano", plan: "TIM Black Dependente Família" },
  { transactionKey: "9023", operation: "ativ_pos_exp", plan: "TIM Black Express" },
  { transactionKey: "9024", operation: "migr_pre_pos_fit", plan: "TIM Controle Fit" }
], [
  { transactionKey: "9020", operation: "ativ_pos_fat", plan: "TIM Black" },
  { transactionKey: "9020", operation: "venda_aparelho", raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" }, imeiKey: "350000048334508" }
]);
assert.deepEqual(planOnlyFilter.datasys.map(item => item.operation), ["venda_aparelho", "migr_pre_pos_fat", "trc_plano"]);
assert.deepEqual(planOnlyFilter.thalles.map(item => item.operation), ["ativ_pos_fat", "venda_aparelho"],
  "Thalles plan rows in a product protocol stay only as evidence of the product sale.");
assert.equal(planOnlyFilter.thalles[0].productEvidenceOnly, true);
assert.equal(planOnlyFilter.thalles[1].productEvidenceOnly, undefined);
assert.equal(planOnlyFilter.ignoredReasons.associado_a_produto, 1, "The Datasys plan row is superseded by the device.");
assert.equal(planOnlyFilter.ignoredPlanOperations, 1,
  "Normal and dependent plan operations remain auditable; only the plan row superseded by a device is not counted.");
// Regra oficial 2.2: Express/Controle Fit contam como venda, sem Thalles e sem CBCF (caminho só Datasys).
assert.deepEqual(planOnlyFilter.datasysOnly.map(item => item.operation), ["ativ_pos_exp", "migr_pre_pos_fit"]);
assert.deepEqual(planOnlyFilter.datasysOnly.map(item => item.datasysOnlyReason), ["plano_express_fit", "plano_express_fit"]);
assert.equal(planOnlyFilter.ignoredReasons.plano_express_fit, undefined, "Express/Fit no longer appear among ignored rows.");
assert.deepEqual(filterNonAuditableAuditResults([
  { operation: "ativ_pos_fat" },
  { operation: "ativ_pos_exp", plan: "TIM Black Express" },
  { operation: "ativ_pos_exp", plan: "TIM Black Express", auditPath: "datasys_only" },
  { operation: "venda_aparelho", raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" }, imeiKey: "350000048334508" }
]).map(item => item.operation + (item.auditPath ? ":" + item.auditPath : "")), ["ativ_pos_fat", "ativ_pos_exp:datasys_only", "venda_aparelho"],
  "Express/Fit results only stay through the Datasys-only path.");

const productInThallesSuppressesPlanInDatasys = filterNonAuditableOperations(
  [{ transactionKey: "9030", operation: "ativ_pos_fat", plan: "TIM Black" }],
  [{ transactionKey: "9030", operation: "venda_aparelho", raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" }, imeiKey: "350000048334508" }]
);
assert.deepEqual(productInThallesSuppressesPlanInDatasys.datasys, [],
  "A product on either source suppresses the associated plan row across the same transaction.");
assert.equal(productInThallesSuppressesPlanInDatasys.thalles.length, 1);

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
const activatedTimAccessory = {
  operation: "ativ_pos_fat",
  raw: { "Grupo Estoque": "Acessório", "Tipo Produto": "AC", "Cod Produto": "4017240" }
};
assert.equal(isPlanOnlyOperation(activatedTimAccessory), false,
  "A TIM accessory row remains in scope even when its operation contains a plan activation.");
assert.equal(requiresCbcfForSale(activatedTimAccessory), true,
  "A TIM accessory keeps its own CBCF validation, not the associated plan validation.");
assert.equal(requiredThallesDocumentType(activatedTimAccessory), "Acessório TIM");

assert.equal(requiresCbcfForSale({
  operation: "fid_base",
  raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" },
  imeiKey: "350000048334508"
}), true, "A device sold in the base (fid_base) needs its own CBCF fidelity (decision of 24/12/2026).");
assert.equal(requiresCbcfForSale({
  operation: "PF N/A Ativação Sem Venda de Aparelho/Acessório Fidelidade de Plano",
  raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" },
  imeiKey: "350000048334508"
}), true, "A device row whose operation is a plan activation requires the activation's CBCF fidelity.");
assert.equal(requiresCbcfForSale({
  operation: "ativ_pos_fat",
  raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" },
  imeiKey: "350000048334508"
}), true, "A device sold with a plan activation requires CBCF fidelity (manager rule of 15/12/2026).");
// Regras da gerência (15/12/2026).
const baseDevice = { operation: "TROCA DE APARELHO", plan: "TIM CONTROLE 2.0", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "350000048334508" };
assert.equal(requiresCbcfForSale(baseDevice), true, "Aparelho vendido na base: contrato Thalles e fidelização do aparelho (24/12/2026).");
assert.equal(requiresCbcfForSale({ ...baseDevice, associatedPlanRequiresCbcf: true }), true,
  "Aparelho no protocolo de uma troca de plano: contrato Thalles e fidelização CBCF.");
for (const op of ["UPGRADE PÓS-PÓS", "MIGRAÇÃO PRÉ-PÓS", "ATIVAÇÃO CONTROLE"]) {
  assert.equal(requiresCbcfForSale({ ...baseDevice, operation: op }), true, op + " com aparelho exige CBCF");
}
assert.equal(requiresCbcfForSale({ ...baseDevice, operation: "UPGRADE DEPENDENTE FAMILIA", plan: "TIM BLACK DEPENDENTE" }), false,
  "Aparelho com operação de Dependente: só contrato Thalles.");
const deviceProtocol = filterNonAuditableOperations([
  { transactionKey: "9040", operation: "TROCA DE APARELHO", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "350000048334508" },
  { transactionKey: "9040", operation: "UPGRADE PÓS-PÓS", plan: "TIM BLACK A 6.0" },
  { transactionKey: "9041", operation: "TROCA DE APARELHO", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "357066766589338" },
  { transactionKey: "9042", operation: "TROCA DE APARELHO", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "357066766589339" },
  { transactionKey: "9042", operation: "UPGRADE PÓS-PÓS", plan: "TIM CONTROLE FIT MENSAL 1.0" }
], []);
assert.deepEqual(deviceProtocol.datasys.map(row => [row.transactionKey, requiresCbcfForSale(row)]), [["9040", true], ["9041", true], ["9042", false]],
  "Troca de plano com aparelho exige CBCF; e o aparelho na base também (24/12/2026); com plano Controle Fit, não.");
const prepaidDevice = { operation: "ATIVAÇÃO PRÉ-PAGO", plan: "TIM PRÉ TOP", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "350000048334508" };
const diversosDevice = { modality: "APARELHO | ACESSÓRIOS  | GARANTIA/SEGURO", raw: { "Grupo Estoque": "APARELHO", "Tipo Produto": "AP" }, imeiKey: "350000048334508" };
// Regra 2.3 / item F: só o aparelho com evidência de pré-pago (plano, operação ou grade de preços) é exceção.
const diversosPrepaidGrid = { ...diversosDevice, raw: { ...diversosDevice.raw, "Grade Preços": "0100 - PRÉ-PAGO" } };
for (const row of [prepaidDevice, { ...diversosDevice, plan: "TIM PRÉ TOP" }, diversosPrepaidGrid]) {
  assert.equal(scopeExclusionReason(row), "aparelho_pre_diversos", JSON.stringify(row.operation || row.modality));
  assert.equal(requiresCbcfForSale(row), false);
}
// Aparelho da aba Diversos sem evidência de pré-pago (sem plano/grade) ou com plano pós-pago segue a regra de aparelho.
for (const row of [diversosDevice, { ...baseDevice, operation: "Venda Diversos" },
  { ...diversosDevice, raw: { ...diversosDevice.raw, "Grade Preços": "0200 - COM FIDELIZAÇÃO - GROSS/MIGRAÇÃO/UPG" } }]) {
  assert.equal(scopeExclusionReason(row), "", "aparelho da aba Diversos sem prova de pré-pago não é exceção: " + JSON.stringify(row.operation || row.modality));
  assert.equal(Match.isDiversosDeviceRow(row), true);
  assert.equal(Match.isPrepaidDiversosDevice(row), false);
  assert.equal(requiresCbcfForSale(row), true, "aparelho sem operação de plano é produto da base: exige a fidelização do aparelho (24/12/2026)");
}
assert.equal(Match.hasPrepaidEvidence({ raw: { "Grade Preços": "TIM BLACK PREMIUM" } }), false, "PREMIUM não é pré-pago");
assert.equal(scopeExclusionReason(baseDevice), "", "aparelho da base continua na auditoria");
for (const row of [
  { operation: "trc_plano", plan: "TIM Controle Express" },
  { operation: "port_pos", plan: "TIM Pós Fit" },
  { operation: "UPGRADE PÓS-PÓS", plan: "TIM CONTROLE FIT MENSAL 1.0" },
  { operation: "ativ_pos_fat", plan: "TIM MAIS CONTROLE A EXPRESS" }
]) {
  assert.equal(scopeExclusionReason(row), "plano_express_fit", row.operation + " " + row.plan);
}
assert.equal(requiredThallesDocumentType({ operation: "ativ_pos_fat", plan: "TIM Black Dependente" }), "Plano faturado",
  "Dependente exige o contrato no Thalles (regra da gerência).");
assert.equal(requiresCbcfForSale({ operation: "VENDA_FIBRA", modality: "Venda Fibra", plan: "TIM Ultrafibra 500MB" }), true,
  "Fibra requires its own CBCF fidelity (decision of 14/12/2026).");
assert.equal(requiresCbcfForSale({ operation: "ATIV_PRE", raw: { "Grupo Estoque": "Fibra" }, plan: "TIM Pré Top" }), false,
  "Prepaid stays out of CBCF even when the text mentions Fibra.");
assert.equal(isPortabilityOperation({ modality: "Portabilidade Controle" }), true);
assert.equal(isPortabilityOperation({ orderType: "Portabilidade Pós" }), true);
assert.equal(isPortabilityOperation({ operation: "ativ_cont_fat" }), false);

assert.equal(requiredThallesDocumentType({ operation: "ativ_pos_fat", plan: "TIM Black" }), "Plano faturado");
assert.equal(requiredThallesDocumentType({ operation: "migr_pre_pos_fat", plan: "TIM Black Família" }), "Plano faturado");
assert.equal(requiredThallesDocumentType({ operation: "migr_pre_pos_exp", plan: "TIM Black Express" }), "");
assert.equal(requiredThallesDocumentType({ operation: "ativ_pos_fat", plan: "TIM Controle FIT" }), "");
assert.equal(requiredThallesDocumentType({ operation: "trc_plano", plan: "TIM Controle Smart" }), "Plano faturado");
assert.equal(requiredThallesDocumentType({ operation: "trc_plano", plan: "TIM Black Dependente Família" }), "Plano faturado",
  "Dependente exige o contrato no Thalles (regra da gerência de 15/12/2026; decisão D11).");
assert.equal(requiredThallesDocumentType({ raw: { "Grupo Estoque": "Fibra" }, operation: "Venda Fibra" }), "Fibra");
assert.equal(requiredThallesDocumentType({ operation: "venda_servico", plan: "TIM Fibra 600M" }), "Fibra");
assert.equal(requiredThallesDocumentType({ raw: { "Grupo Estoque": "Aparelho", "Tipo Produto": "AP" } }), "Aparelho");
assert.equal(requiredThallesDocumentType({ raw: { "Grupo Estoque": "Acessório", "Tipo Produto": "AC", "Cod Produto": "4017240" } }), "Acessório TIM");
assert.equal(requiredThallesDocumentType({ raw: { "Grupo Estoque": "Acessório", "Tipo Produto": "AC", "Cod Produto": "9999999" } }), "");

const missingPlanDoc = evaluateThallesDocumentation(
  [{ operation: "ativ_pos_fat", plan: "TIM Black", contract: "123456" }],
  [{ contract: "998877" }]
);
assert.equal(missingPlanDoc.missing, true,
  "An eligible plan-only activation must require its Thalles contract document.");
assert.equal(missingPlanDoc.required, true);
assert.equal(missingPlanDoc.contract, "123456");
assert.deepEqual(missingPlanDoc.types, ["Plano faturado"]);

const sentFiberDoc = evaluateThallesDocumentation(
  [{ raw: { "Grupo Estoque": "Fibra" }, contract: "222333" }],
  [{ contract: "222333" }]
);
assert.equal(sentFiberDoc.missing, false);
assert.equal(sentFiberDoc.found, true);

const noContractEvidence = evaluateThallesDocumentation(
  [{ raw: { "Grupo Estoque": "Aparelho" }, contract: "" }],
  []
);
assert.equal(noContractEvidence.missing, false);
assert.equal(noContractEvidence.contractMissingInDatasys, true);

const formattedContract = evaluateThallesDocumentation(
  [{ raw: { "Tipo Produto": "AP" }, contract: "123.456/789-00" }],
  [{ contract: "12345678900" }]
);
assert.equal(formattedContract.missing, false);
assert.equal(formattedContract.found, true);

const missingDocumentationDiagnostic = describeAuditResult({
  errors: ["Documentação não enviada — Plano faturado: contrato 123456 não localizado no relatório Thalles."]
});
assert.match(missingDocumentationDiagnostic.reason, /Documentação não enviada/);
assert.match(missingDocumentationDiagnostic.action, /Solicitar.*Thalles/);

const expressIsExcluded = evaluateThallesDocumentation(
  [{ operation: "migr_pre_pos_exp", plan: "TIM Express", contract: "777" }],
  []
);
assert.equal(expressIsExcluded.required, false);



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
  transactionMatched: true, greenConfirmed: true, cbcfRequired: true, cbcf: "pending", gsm: "61999990000",
  cbcfSaleCheck: { status: "sale_date_missing", label: "Data da venda ausente" }
});
assert.match(awaitingCbcf.reason, /Data da venda ausente/);
assert.match(awaitingCbcf.action, /data da venda/i);

const divergent = describeAuditResult({ errors: ["GSM diverge entre Datasys e Thalles"] });
assert.match(divergent.reason, /GSM diverge/);
assert.match(divergent.action, /Corrigir/);

const released = describeAuditResult({
  transactionMatched: true, greenConfirmed: true, cbcfRequired: false, documentationEvidence: "enviada"
});
assert.match(released.reason, /Liberado/);
assert.match(released.reason, /Documentação liberada registrada/);
assert.match(released.action, /Nenhuma ação pendente/);
// Regra 4: green sem registro de envio da documentação não é liberado (a não ser por decisão da gerência).
const greenWithoutEvidence = describeAuditResult({ transactionMatched: true, greenConfirmed: true, cbcfRequired: false, documentationEvidence: "sem_registro" });
assert.match(greenWithoutEvidence.reason, /não registra o envio da documentação/);
assert.doesNotMatch(greenWithoutEvidence.reason, /Liberado/);
const greenByPolicy = describeAuditResult({ transactionMatched: true, greenConfirmed: true, cbcfRequired: false,
  documentationEvidence: "sem_registro", documentationPolicy: "green_comprova" });
assert.match(greenByPolicy.reason, /decisão da gerência/);
const fiberWithoutCpf = describeAuditResult({ transactionMatched: true, greenConfirmed: true, cbcfRequired: true, eligibleKind: "fibra", gsm: "" });
assert.match(fiberWithoutCpf.reason, /Fibra sem CPF/);
const cancelledPackage = describeAuditResult({ transactionMatched: true, thallesCancelled: true, thallesStatuses: { Cancelado: 1 }, errors: ["Pacote reprovado no Thalles: status red"] });
assert.match(cancelledPackage.reason, /Cancelamento não é erro/);


assert.equal(isNamedStore("Não identificada"), false);
assert.equal(isNamedStore("Não identificado"), false);

const thallesHeaders = [
  "MSISDN", "CPF", "ID do pacote", "Operação", "Tipo de cliente",
  "Nome do Plano", "Código da Loja", "Usuário criador do pacote"
];
assert.equal(resolveSemanticHeader(thallesHeaders, "customer"), null,
  "Tipo de cliente must not be mistaken for the customer's name.");
assert.equal(resolveSemanticHeader(thallesHeaders, "plan"), "Nome do Plano",
  "Nome do Plano must be preferred over ID do pacote.");
assert.equal(resolveSemanticHeader(thallesHeaders, "seller"), null,
  "Usuário criador do pacote must not be mistaken for the seller.");
assert.equal(resolveSemanticHeader(["Nome Cliente", "Nome Vendedor", "Plano Habilitação"], "customer"), "Nome Cliente");
assert.equal(resolveSemanticHeader(["Nome Cliente", "Nome Vendedor", "Plano Habilitação"], "seller"), "Nome Vendedor");
assert.equal(resolveSemanticHeader(["Nome Cliente", "Nome Vendedor", "Plano Habilitação"], "plan"), "Plano Habilitação");

const datasysSameDay = [
  { gsmKey: "61900002132", cpfCnpjKey: "90000010100", transactionKey: "", planKey: "timblackdependente", saleDateISO: "2026-12-08", store: "PLANALTINA" },
  { gsmKey: "61900002132", cpfCnpjKey: "90000010100", transactionKey: "", planKey: "timblackdependente", saleDateISO: "2026-12-10", store: "PLANALTINA" }
];
const thallesSameDay = [{
  gsmKey: "61900002132", cpfCnpjKey: "90000010100", transactionKey: "2091491029347",
  planKey: "timblackdependente", saleDateISO: "2026-12-08", storeCode: "CS60_MGBSBI_RV3063_A007",
  raw: { "Código da Loja": "CS60_MGBSBI_RV3063_A007" }
}];
const compositeMatches = buildFallbackMatches(datasysSameDay, thallesSameDay);
assert.equal(compositeMatches.size, 1, "Unique GSM + CPF + target plan + date should consolidate.");
assert.equal(compositeMatches.get(0).index, 0, "The matching Datasys sale should be selected by date.");
assert.equal(compositeMatches.get(0).matchMethod, "gsm_cpf_plan_date");
const inferredStores = inferThallesStoreNames(datasysSameDay, thallesSameDay, compositeMatches);
assert.equal(inferredStores.get("CS60_MGBSBI_RV3063_A007"), "PLANALTINA");

const safeNoPlanDate = buildFallbackMatches(
  [{ gsmKey: "61900006176", cpfCnpjKey: "90000010200", transactionKey: "111" }],
  [{ gsmKey: "61900006176", cpfCnpjKey: "90000010200", transactionKey: "222" }]
);
assert.equal(safeNoPlanDate.size, 0, "Conflicting transactions without corroborating plan/date must not merge.");

const cpfDateMatch = buildFallbackMatches(
  [{ gsmKey: "61999990000", cpfCnpjKey: "12345678901", planKey: "timblack", saleDateISO: "2026-12-10" }],
  [{ gsmKey: "", cpfCnpjKey: "12345678901", planKey: "timblack", saleDateISO: "2026-12-10", transactionKey: "999" }]
);
assert.equal(cpfDateMatch.size, 1, "CPF/CNPJ + target plan + date may match when one side lacks GSM.");
assert.equal(cpfDateMatch.get(0).matchMethod, "cpf_plan_date");

const ambiguousComposite = buildFallbackMatches(
  [
    { gsmKey: "61999990000", cpfCnpjKey: "12345678901", planKey: "timblack", saleDateISO: "2026-12-10" },
    { gsmKey: "61999990000", cpfCnpjKey: "12345678901", planKey: "timblack", saleDateISO: "2026-12-10" }
  ],
  [{ gsmKey: "61999990000", cpfCnpjKey: "12345678901", planKey: "timblack", saleDateISO: "2026-12-10" }]
);
assert.equal(ambiguousComposite.size, 0, "Ambiguous source rows must remain unmerged.");

// Only the 119 official codes from the TIM accessory price list qualify.
assert.equal(products.productCount, 119);
assert.equal(products.isTimAccessory({ raw: { "Cod Produto": "4017240", "Tipo Produto": "AC" } }), true);
assert.equal(products.isTimAccessory({ raw: { "Cod Produto": "9999999", "Tipo Produto": "AC", "Grupo Estoque": "Acessório" } }), false);
assert.equal(products.isTimAccessory({ raw: { "Aparelho": "TV SAMSUNG VISION AI 50 QLED 2025-PRETO" } }), true);
assert.equal(products.isTimAccessory({ raw: { "Aparelho": "CAPA DE CELULAR GENÉRICA" } }), false);
assert.equal(isTimAccessorySale({ raw: { "Tipo Produto": "AC", "Grupo Estoque": "Acessório", "Cod Produto": "9999999" } }), false);
assert.equal(isTimAccessorySale({ raw: { "Tipo Produto": "AC", "Cod Produto": "4017240" } }), true);
assert.equal(isThirdPartyAccessorySale({ source: "Datasys", raw: { "Tipo Produto": "AC", "Grupo Estoque": "Acessório", "Cod Produto": "9999999" } }), true);
assert.equal(isThirdPartyAccessorySale({ source: "Thalles", raw: { "Tipo Produto": "AC", "Grupo Estoque": "Acessório", "Cod Produto": "9999999" } }), true);
assert.equal(isThirdPartyAccessorySale({ source: "Thalles", raw: { "Tipo Produto": "AC", "Cod Produto": "4017240" } }), false);

assert.equal(isTimAccessorySale({ raw: { "Tipo Produto": "AC", "Cod Produto": "9999999" } }), false);
assert.equal(requiresCbcfForSale({ raw: { "Tipo Produto": "AC", "Cod Produto": "9999999" } }), false);
assert.equal(requiredThallesDocumentType({ raw: { "Tipo Produto": "AC", "Cod Produto": "9999999" } }), "");
for (const status of ["no_fidelity_rows", "no_fidelity_in_window"]) {
  const diagnostic = describeAuditResult({ cbcfRequired: true, cbcfSaleCheck: { status, label: "CBCF sem fidelização" } });
  assert.match(diagnostic.reason, /Erro de fidelidade — Fidelidade não criada/);
  assert.match(diagnostic.action, /criação ou regularização da fidelização/);
}

assert.equal(requiresCbcfForSale({ raw: { "Tipo Produto": "AC", "Grupo Estoque": "Acessório", "Cod Produto": "9999999" } }), false);
assert.equal(requiresCbcfForSale({ raw: { "Tipo Produto": "AC", "Cod Produto": "4017240" } }), true);
assert.equal(requiredThallesDocumentType({ raw: { "Tipo Produto": "AC", "Cod Produto": "9999999" } }), "");
assert.equal(requiredThallesDocumentType({ raw: { "Tipo Produto": "AC", "Cod Produto": "4017240" } }), "Acessório TIM");

// Missing CBCF contract/fidelity proven by a complete query is a business failure, not an inconclusive audit.
for (const status of ["no_contract_found", "no_fidelity_rows", "no_fidelity_in_window"]) {
  const diagnostic = describeAuditResult({ cbcfRequired: true, cbcfSaleCheck: { status, label: "CBCF sem fidelização" } });
  assert.match(diagnostic.reason, /Erro de fidelidade/);
  assert.match(diagnostic.reason, /Consulta CBCF completa/);
  assert.match(diagnostic.action, /criação ou regularização da fidelização/);
}
assert.match(describeAuditResult({ cbcfRequired: true, cbcfSaleCheck: { status: "no_contract_found", label: "x" } }).reason, /busca completa por GSM e CPF/);
assert.match(describeAuditResult({ cbcfRequired: true, cbcfSaleCheck: { status: "no_fidelity_in_window", label: "x" } }).reason, /15 dias/);

for (const status of ["no_contract_found", "no_fidelity_rows", "no_fidelity_in_window"]) {
  assert.equal(isFidelityNotCreatedStatus(status), true);
}
// Resultado da regra antiga (vigência na data da venda) não aprova nem reprova: precisa de nova consulta.
for (const status of ["contract_not_matched", "contract_not_found_in_client_pages", "fidelity_read_incomplete", "period_indeterminate", "sale_date_missing", "ambiguous_contract_match",
  "fidelity_active_on_sale_date", "no_fidelity_on_sale_date", "person_search_missing", "person_search_incomplete", "person_records_unlinked",
  "search_result_unrecognized", "fidelity_reason_unverified", "fidelity_window_open", "cbcf_lookup_error"]) {
  assert.equal(isFidelityNotCreatedStatus(status), false, status + " must not be an error");
}

// eSIM só por token: "Controle Simples" não é eSIM; "Troca de SIM" é troca de chip.
const matchApi = require("../src/audit-match.js");
assert.equal(matchApi.isEsimOperation({ operation: "Ativação eSIM", modality: "Ativação" }), true);
assert.equal(matchApi.isEsimOperation({ operation: "Troca de tecnologia e-SIM" }), true);
assert.equal(matchApi.isEsimOperation({ operation: "ATIV_POS_FAT", modality: "Ativação TIM Controle Simples" }), false);
assert.equal(matchApi.scopeExclusionReason({ operation: "ATIV_POS_FAT", modality: "Ativação TIM Controle Simples", plan: "TIM Controle Simples" }), "");
assert.equal(matchApi.isChipSwapOperation({ operation: "Troca de SIM" }), true);
assert.equal(matchApi.isChipSwapOperation({ operation: "Ativação", modality: "TIM Controle Simples" }), false);

// Fallback remove pontuação de CPF/GSM antes de comparar.
const punctuated = buildFallbackMatches(
  [{ gsmKey: "(55) 11 99000-0001", cpfCnpjKey: "123.456.789-01", transactionKey: "" }],
  [{ gsmKey: "5511990000001", cpfCnpjKey: "12345678901", transactionKey: "98765" }]
);
assert.equal(punctuated.size, 1, "pontuação não pode impedir o fallback");

console.log("Audit matching and diagnostic tests passed.");
