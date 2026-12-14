// TESTES DO THALLES: garantem deduplicação e preservação de linhas distintas.
// TESTES DO THALLES: garantem a deduplicação e a preservação de linhas distintas.
const assert = require("node:assert/strict");
const { deduplicateThallesRows, valueByHeader } = require("../src/audit-thales.js");

const thallesRows = [
  { saleId: "PKG-1", sourceSheet: "Ativ_Migr", sourceRow: 1000002, sheetRow: 2 },
  { saleId: "PKG-1", sourceSheet: "Original", sourceRow: 3, sheetRow: 3 },
  { saleId: "", sourceSheet: "Original", sourceRow: 4, sheetRow: 4 },
  { saleId: "", sourceSheet: "Original", sourceRow: 5, sheetRow: 5 }
];
const deduped = deduplicateThallesRows(thallesRows);
assert.equal(deduped.rows.length, 3);
assert.equal(deduped.rows[0].sourceSheet, "Original");
assert.equal(deduped.duplicates.length, 1);
assert.equal(deduped.duplicates[0].original.sourceSheet, "Ativ_Migr");

const conflicting = deduplicateThallesRows([
  { saleId: "PKG-2", sourceSheet: "Original", sourceRow: 10, gsmKey: "55111111111", planKey: "planoA" },
  { saleId: "PKG-2", sourceSheet: "Com aparelho", sourceRow: 20, gsmKey: "55112222222", planKey: "planoB" }
]);
assert.equal(conflicting.rows[0].duplicateConflict, true);
assert.deepEqual(conflicting.rows[0].duplicateConflictFields, ["gsmKey", "planKey"]);
assert.equal(conflicting.duplicates.length, 1);

assert.equal(valueByHeader({ raw: { "ID DO PACOTE": "PKG-3" } }, "ID do pacote"), "PKG-3");

console.log("Thales duplicate-preservation tests passed.");
