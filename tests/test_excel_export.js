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

const output = XLSX.write(workbook, { bookType: "xlsx", type: "buffer", compression: true });
assert.ok(Buffer.isBuffer(output) && output.length > 0, "Excel workbook should serialize to a non-empty XLSX buffer.");

const reopened = XLSX.read(output, { type: "buffer", cellStyles: true });
const restored = reopened.Sheets["Auditoria completa"];
assert.ok(restored, "Generated report sheet should be readable.");
assert.equal(restored["!autofilter"]?.ref, "A1:C4", "Generated report should retain an AutoFilter across every data column.");
assert.ok(restored["A2"]?.s?.font?.color, "Customer name cell should retain font color styling.");
assert.ok(restored["C2"]?.s?.font?.color, "Result cell should retain font color styling.");
assert.ok(!restored["B2"]?.s?.font?.color, "Unrelated columns should remain unstyled.");

console.log("Excel filter and style tests passed.");
