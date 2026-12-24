// Vendedor provável (matrícula de quem criou o pacote no Thalles) e reconhecimento dos relatórios arrastados.
// Só dados fictícios: CPFs com dígito inválido de propósito, linhas 6190000xxxx.
const assert = require("node:assert/strict");
const XLSX = require("../vendor/xlsx-js-style.bundle.js");
const Engine = require("../src/audit-engine.js");
const Report = require("../src/audit-report.js");

const DS = ["Pedido", "Número da Ordem Siebel", "Data Pedido", "GSM", "Nome Cliente", "CPF Cliente", "Filial", "Nome Vendedor", "Operação", "Modalidade de Venda", "Plano Habilitação"];
const TH = ["ID DO PACOTE", "Protocolo", "MSISDN", "CPF", "Operação", "Plano", "Status detalhado", "Loja", "Data da transação", "Usuário criador do pacote"];
let n = 0;
const launched = (seller, creator) => { n += 1; const id = String(n).padStart(3, "0"); return {
  ds: ["PV" + id, "1-" + (5000 + n), "10/11/2026", "6190000" + (1000 + n), "Cliente " + id, "900000" + id + "00", "LOJA TESTE", seller, "ATIV_POS_FAT", "Ativação Pós-pago", "TIM Black"],
  th: ["PKG" + id, "1-" + (5000 + n), "6190000" + (1000 + n), "900000" + id + "00", "Ativação", "TIM Black", "Green", "LOJA TESTE", "2026-11-10", creator] }; };
const missing = creator => ({ th: launched("", creator).th });
function audit(sales) {
  return Engine.runAudit({ datasysSheet: { sheetName: "RELTOTALATIVACOES", matrix: [DS, ...sales.map(s => s.ds).filter(Boolean)] },
    thallesSheets: [{ sheetName: "pacotes", matrix: [TH, ...sales.map(s => s.th)] }] });
}
const notLaunched = result => result.results.filter(row => row.seller === "Não identificado");

// 3 vendas do mesmo vendedor com a mesma matrícula: a venda não lançada ganha o vendedor provável, sem mudar o resultado.
let result = audit([launched("Vendedor A", "t9000001"), launched("Vendedor A", "T9000001"), launched("Vendedor A", "t9000001"), missing("T9000001")]);
let [row] = notLaunched(result);
assert.equal(notLaunched(result).length, 1);
assert.equal(row.sellerSuggestion, "Vendedor A");
assert.equal(row.seller, "Não identificado", "a sugestão não pode virar o vendedor da venda");
assert.equal(Engine.categoryOf(row), "error");
assert.equal(Engine.sellerLabel(row), "Vendedor A (provável)");
assert.ok(result.results.filter(item => item !== row).every(item => !item.sellerSuggestion && !item.packageCreator));
const report = Report.buildFullReport({ results: result.results, mode: "errors", cbcfByGsm: {} });
const column = report.headers.indexOf("Vendedor provável (matrícula no Thalles)");
assert.equal(column, report.headers.indexOf("Vendedor") + 1);
assert.equal(report.rows[report.source.indexOf(row)][column], "Vendedor A · matrícula t9000001");

// Poucas vendas ou matrícula usada por vendedores diferentes: mostra os nomes possíveis para conferir, nunca a matrícula, e não sugere ninguém.
for (const [names, sales] of [
  ["Vendedor A", [launched("Vendedor A", "t9000002"), launched("Vendedor A", "t9000002"), missing("t9000002")]],
  ["Vendedor A ou Vendedor B", [launched("Vendedor A", "t9000002"), launched("Vendedor A", "t9000002"), launched("Vendedor A", "t9000002"), launched("Vendedor B", "t9000002"), missing("t9000002")]]
]) {
  [row] = notLaunched(audit(sales));
  assert.equal(row.sellerSuggestion, undefined);
  assert.equal(Engine.sellerLabel(row), names + " (conferir)");
}
// Relatório sem a coluna: tudo como antes.
[row] = notLaunched(audit([launched("Vendedor A", ""), missing("")]));
assert.equal(Engine.sellerLabel(row), "Não identificado");
assert.equal(row.packageCreator, undefined);

// Arquivos arrastados: reconhece cada relatório pelo cabeçalho, seja qual for o nome ou o formato.
const book = matrix => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(matrix), "Plan1"); return wb; };
const bytes = (matrix, bookType) => new Uint8Array(XLSX.write(book(matrix), { type: "array", bookType }));
const csv = matrix => new TextEncoder().encode(matrix.map(line => line.map(cell => '"' + cell + '"').join(";")).join("\r\n"));
const one = launched("Vendedor A", "t9000003");
const table = matrix => new TextEncoder().encode("<table>" + matrix.map(line => "<tr>" + line.map(cell => "<td>" + cell + "</td>").join("") + "</tr>").join("") + "</table>");
for (const [matrix, expected] of [[[DS, one.ds], "Datasys"], [[TH, one.th], "Thalles"], [[["Relatório"], [""], TH, one.th], "Thalles"]]) {
  assert.equal(Engine.detectReportSource(XLSX, bytes(matrix, "xlsx"), "a.xlsx"), expected);
  assert.equal(Engine.detectReportSource(XLSX, bytes(matrix, "biff8"), "a.xls"), expected);
  assert.equal(Engine.detectReportSource(XLSX, table(matrix), "a.xls"), expected);
  assert.equal(Engine.detectReportSource(XLSX, csv(matrix), "a.csv"), expected);
}
assert.equal(Engine.detectReportSource(XLSX, bytes([report.headers, ...report.rows], "xlsx"), "a.xlsx"), "", "o Excel da própria auditoria não é um relatório de origem");
assert.equal(Engine.detectReportSource(XLSX, csv([["Coluna A", "Coluna B"], ["1", "2"]]), "a.csv"), "");
assert.throws(() => Engine.detectReportSource(XLSX, new Uint8Array([1, 2]), "foto.png"), /Formato não aceito/);
console.log("Vendedor provável e reconhecimento de relatórios: testes passaram.");
