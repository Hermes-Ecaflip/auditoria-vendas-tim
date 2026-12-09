const assert = require("node:assert/strict");
const { buildFallbackMatches, customerDocumentColumns, customerDocumentValues, parseDateOnly } = require("../audit-match.js");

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

const documentHeaders = customerDocumentColumns(["CPF Vendedor", "CPF Cliente", "CNPJ", "Nome Cliente"]);
assert.deepEqual(documentHeaders, ["CPF Cliente", "CNPJ"]);
assert.deepEqual(customerDocumentValues({ "CPF Cliente": "12345678901", CNPJ: "" }, documentHeaders), {
  key: "12345678901", ambiguous: false
});

console.log("Fallback report matching tests passed.");
