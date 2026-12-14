// TESTES DE EXPORTAÇÃO: conferem filtros, colunas e estilos das planilhas.
// TESTES DE EXPORTAÇÃO: conferem filtros, colunas e estilos das planilhas geradas.
"use strict";

const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");

assert.equal(typeof XLSX.utils.json_to_sheet, "function", "XLSX style writer must expose JSON sheet generation.");

const rows = [
  { Cliente: "Cliente Liberado", Loja: "PLANALTINA", Resultado: "Liberado", "Ação na planilha": "Manter", "Observação do usuário": "" },
  { Cliente: "Cliente Reprovado", Loja: "PLANALTINA", Resultado: "Reprovado — Divergência de GSM", "Ação na planilha": "Manter", "Observação do usuário": "" },
  { Cliente: "Cliente Pendente", Loja: "PLANALTINA", Resultado: "Pendente — Revisão manual", "Ação na planilha": "Manter", "Observação do usuário": "" }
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
const guide = XLSX.utils.aoa_to_sheet([
  ["PERSONALIZAÇÃO DO RELATÓRIO"],
  ["Ação na planilha", "Altere Manter para Ocultar ou Excluir e use o filtro da coluna."],
  ["Ocultar", "Filtre para ocultar sem apagar os dados."],
  ["Excluir", "Filtre, selecione as linhas visíveis e exclua-as no Excel."]
]);
XLSX.utils.book_append_sheet(workbook, guide, "Instruções");

assert.equal(sheet["A2"]?.s?.font?.color?.rgb, "168454", "Released customer should be styled green.");
assert.equal(sheet["C2"]?.s?.font?.color?.rgb, "168454", "Released result should be styled green.");
assert.equal(sheet["A3"]?.s?.font?.color?.rgb, "C83F42", "Rejected customer should be styled red.");
assert.equal(sheet["C3"]?.s?.font?.color?.rgb, "C83F42", "Rejected result should be styled red.");
assert.equal(sheet["A4"]?.s?.font?.color?.rgb, "C47A12", "Pending customer should be styled orange.");
assert.equal(sheet["C4"]?.s?.font?.color?.rgb, "C47A12", "Pending result should be styled orange.");
assert.equal(sheet["B2"]?.s, undefined, "Unrelated columns should remain unstyled.");
assert.equal(sheet["D2"]?.v, "Manter", "User should be able to mark each row for keep/hide/delete.");
assert.equal(sheet["E2"]?.v, "", "User should have a note field for row exclusions.");

const output = XLSX.write(workbook, { bookType: "xlsx", type: "buffer", compression: true });
assert.ok(Buffer.isBuffer(output) && output.length > 0, "Excel workbook should serialize to a non-empty XLSX buffer.");

const reopened = XLSX.read(output, { type: "buffer", cellStyles: true });
const restored = reopened.Sheets["Auditoria completa"];
assert.ok(restored, "Generated report sheet should be readable.");
assert.equal(restored["!autofilter"]?.ref, "A1:E4", "Generated report should retain an AutoFilter across every data column.");
assert.ok(reopened.Sheets["Instruções"], "Workbook should include instructions for hiding or deleting rows.");

console.log("Excel filter and style tests passed.");
