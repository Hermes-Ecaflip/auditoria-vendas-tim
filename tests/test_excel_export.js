"use strict";

const assert = require("node:assert/strict");
const XLSX = require("../xlsx-js-style.bundle.js");

assert.equal(typeof XLSX.utils.json_to_sheet, "function", "XLSX style writer must expose JSON sheet generation.");

const rows = [
  { Cliente: "Cliente Liberado", Loja: "PLANALTINA", Resultado: "Liberado" },
  { Cliente: "Cliente Reprovado", Loja: "PLANALTINA", Resultado: "Reprovado — Divergência de GSM" },
  { Cliente: "Cliente Pendente", Loja: "PLANALTINA", Resultado: "Pendente — Revisão manual" }
];
const workbook = XLSX.utils.book_new();
const sheet = XLSX.utils.json_to_sheet(rows);
sheet["!autofilter"] = { ref: sheet["!ref"] };
const colors = ["168454", "C83F42", "C47A12"];
rows.forEach((row, index) => {
  const color = colors[index];
  ["A", "C"].forEach(column => {
    const cell = sheet[column + (index + 2)];
    cell.s = { font: { bold: true, color: { rgb: color } } };
  });
});
XLSX.utils.book_append_sheet(workbook, sheet, "Auditoria completa");

assert.equal(sheet["A2"]?.s?.font?.color?.rgb, "168454", "Released customer should be styled green.");
assert.equal(sheet["C2"]?.s?.font?.color?.rgb, "168454", "Released result should be styled green.");
assert.equal(sheet["A3"]?.s?.font?.color?.rgb, "C83F42", "Rejected customer should be styled red.");
assert.equal(sheet["C3"]?.s?.font?.color?.rgb, "C83F42", "Rejected result should be styled red.");
assert.equal(sheet["A4"]?.s?.font?.color?.rgb, "C47A12", "Pending customer should be styled orange.");
assert.equal(sheet["C4"]?.s?.font?.color?.rgb, "C47A12", "Pending result should be styled orange.");
assert.equal(sheet["B2"]?.s, undefined, "Unrelated columns should remain unstyled.");

const output = XLSX.write(workbook, { bookType: "xlsx", type: "buffer", compression: true });
assert.ok(Buffer.isBuffer(output) && output.length > 0, "Excel workbook should serialize to a non-empty XLSX buffer.");

const reopened = XLSX.read(output, { type: "buffer", cellStyles: true });
const restored = reopened.Sheets["Auditoria completa"];
assert.ok(restored, "Generated report sheet should be readable.");
assert.equal(restored["!autofilter"]?.ref, "A1:C4", "Generated report should retain an AutoFilter across every data column.");

console.log("Excel filter and style tests passed.");
