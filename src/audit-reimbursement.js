// REEMBOLSO DA TIM (Price Back e ADM/Price) por IMEI. Informativo: não muda o resultado de nenhuma venda.
// Duas fontes, ambas opcionais:
//   1. Tabela de preços semanal da TIM: o app calcula com os dados da venda no Datasys, pela tabela que valia no dia.
//   2. Planilha de reembolsos da loja, já calculada: os valores dela valem no lugar do cálculo.
// Da planilha de reembolsos só são lidas as colunas de COLUMNS: nome, CPF, endereço e contato do cliente nunca são guardados.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditReimbursement = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const clean = value => String(value ?? "").trim();
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const round = value => Math.sign(value) * Math.round((Math.abs(value) + 1e-9) * 100) / 100 || 0; // meio centavo afasta do zero, como no Excel
  // IMEI (número) ou serial do acessório (letras e números).
  const serialKey = value => { const key = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return key.length >= 8 && !/^0+$/.test(key) ? key : ""; };
  // "TM14018066" na loja e "4018066" na tabela: valem os 7 últimos números.
  const codeKey = value => { const code = digits(value); return code.length >= 7 ? code.slice(-7) : ""; };

  // Aceita 1.234,56 (Brasil), 1,234.56 e o ponto decimal do Datasys (1657.349).
  function numberOf(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    let text = String(value ?? "").replace(/[^\d.,-]/g, "");
    if (!/\d/.test(text)) return null;
    const comma = text.lastIndexOf(","), dot = text.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
    else if (comma >= 0) text = text.replace(",", ".");
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
  }
  // Data do Excel (número de série) ou texto, sempre em AAAA-MM-DD.
  function dateOf(value) {
    if (typeof value === "number" && value > 20000 && value < 80000) return new Date(Math.round((Math.floor(value) - 25569) * 86400000)).toISOString().slice(0, 10);
    const text = clean(value), iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/), br = text.match(/^(\d{2})[./](\d{2})[./](\d{4})/);
    return iso ? iso.slice(1).join("-") : br ? br[3] + "-" + br[2] + "-" + br[1] : "";
  }
  const brDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : "";
  // Linha do cabeçalho e posição de cada coluna. Nome exato antes de "começa com".
  function headerOf(matrix, columns, required) {
    for (let index = 0; index < Math.min(20, (matrix || []).length); index += 1) {
      const names = Array.from(matrix[index] || [], normalize), at = {};
      Object.entries(columns).forEach(([field, options]) => {
        const exact = options.map(name => names.indexOf(name)).find(position => position >= 0);
        at[field] = exact ?? options.map(name => names.findIndex(text => name.length >= 12 && text.startsWith(name))).find(position => position >= 0) ?? -1;
      });
      if (required.every(field => at[field] >= 0)) return { index, at };
    }
    return null;
  }

  // ------------------------------------------------------------ 1. Tabela de preços da TIM
  const TABLE_COLUMNS = { code: ["codigo"], product: ["descricaosap"], base: ["precobasefaturamentoretail"], rule: ["regrareembolsoposfidelizado"],
    control: ["controlenaofidelizado"], postpaid: ["pospagonaofidelizado"] };
  const tableHeader = matrix => headerOf(matrix, TABLE_COLUMNS, ["code", "base", "postpaid"]);
  function startDateOf(matrix, limit) {
    for (const cells of matrix.slice(0, limit)) {
      const at = Array.from(cells || [], normalize).indexOf("datainicio");
      const date = at >= 0 ? (cells || []).slice(at + 1).map(dateOf).find(Boolean) : "";
      if (date) return date;
    }
    return "";
  }
  // sheets: [{ name, matrix }]. A aba de troca de aparelho usado (Trade In) tem outros preços e não entra.
  function parsePriceTable(sheets) {
    const prices = {};
    let start = "";
    (sheets || []).forEach(({ name, matrix }) => {
      if (normalize(name).includes("tradein")) return;
      const header = tableHeader(matrix);
      if (!header) return;
      start = start || startDateOf(matrix, header.index);
      matrix.slice(header.index + 1).forEach(cells => {
        const cell = field => header.at[field] >= 0 ? (cells || [])[header.at[field]] : "";
        const code = codeKey(cell("code")), base = numberOf(cell("base"));
        if (!code || base === null || prices[code]) return;
        prices[code] = { product: clean(cell("product")), adm: normalize(cell("rule")) === "adm", base, control: numberOf(cell("control")), postpaid: numberOf(cell("postpaid")) };
      });
    });
    return Object.keys(prices).length ? { start, prices } : null;
  }
  // Tabela que valia no dia da venda: a última que começou até a data. Sem nenhuma, a mais antiga guardada, com aviso.
  function tableFor(tables, date) {
    const ordered = (tables || []).filter(table => table?.start).sort((a, b) => a.start.localeCompare(b.start));
    if (!ordered.length) return null;
    const valid = date ? ordered.filter(table => table.start <= date) : [];
    return valid.length ? { table: valid[valid.length - 1], otherWeek: false } : { table: ordered[0], otherWeek: true };
  }

  // ------------------------------------------------------------ 2. Planilha de reembolsos já calculada
  const COLUMNS = {
    serial: ["serial", "imei"], type: ["tipoderemuneracao", "tiporemuneracao"], price: ["vlrprice", "valorprice"],
    priceBack: ["valorpriceback", "vlrpriceback"], order: ["numeropv", "pedido"], store: ["filial", "loja"],
    date: ["datapedido", "datavenda"], orderType: ["tipopedido"], product: ["descricaocomercial", "descricao"]
  };
  const sheetHeader = matrix => headerOf(matrix, COLUMNS, ["serial", "priceBack", "type"]);
  function parseReimbursementSheet(matrix) {
    const header = sheetHeader(matrix);
    if (!header) return [];
    const money = value => { const number = numberOf(value); return number === null ? null : round(number); };
    return matrix.slice(header.index + 1).map(cells => {
      const cell = field => header.at[field] >= 0 ? (cells || [])[header.at[field]] : "";
      return { serial: serialKey(cell("serial")), type: clean(cell("type")), price: money(cell("price")), priceBack: money(cell("priceBack")),
        order: clean(cell("order")), store: clean(cell("store")), date: dateOf(cell("date")), product: clean(cell("product")), returned: normalize(cell("orderType")).includes("devolu") };
    }).filter(item => item.serial);
  }

  // Reconhece o arquivo: "tabela" (TIM), "planilha" (reembolsos) ou "".
  function kindOf(sheets) {
    if ((sheets || []).some(sheet => sheetHeader(sheet.matrix))) return "planilha";
    return (sheets || []).some(sheet => tableHeader(sheet.matrix)) ? "tabela" : "";
  }
  function sheetsOf(XLSX, bytes, options) {
    const workbook = XLSX.read(bytes, { type: "array", cellFormula: false, cellHTML: false, ...options });
    return (workbook.SheetNames || []).map(name => ({ name, matrix: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: true, blankrows: true }) }));
  }
  const detect = (XLSX, bytes) => kindOf(sheetsOf(XLSX, bytes, { sheetRows: 20 }));
  function readFile(XLSX, bytes, fileName) {
    const sheets = sheetsOf(XLSX, bytes), kind = kindOf(sheets);
    if (kind === "planilha") return { kind, items: parseReimbursementSheet(sheets.find(sheet => sheetHeader(sheet.matrix)).matrix) };
    const table = kind === "tabela" ? parsePriceTable(sheets) : null;
    if (!table) throw new Error("Não reconheci " + (fileName || "o arquivo") + ". Use a tabela de preços semanal da TIM ou a planilha de reembolsos.");
    if (!table.start) throw new Error("A tabela de preços " + (fileName || "") + " está sem a data de início.");
    return { kind, table };
  }

  // ------------------------------------------------------------ 3. Dados da venda no Datasys
  const SALE_COLUMNS = { cost: ["Valor Compra", "Custo Inicial"], sold: ["Valor Unitario", "Valor Unitário", "Valor Plano"], buyBase: ["Base Faturamento Compra"],
    saleBase: ["Base Faturamento Venda"], product: ["Aparelho", "Descrição"], code: ["Cod Produto"] };
  function rawValue(row, names) {
    const raw = row?.raw || {}, keys = Object.keys(raw);
    for (const name of names) {
      const key = keys.find(item => normalize(item) === normalize(name));
      if (key !== undefined && clean(raw[key]) !== "") return raw[key];
    }
    return "";
  }
  // Aparelhos e acessórios TIM vendidos: só números, produto e valores (guardados com a auditoria).
  function saleItems(results, datasysRows) {
    const byRow = new Map((datasysRows || []).map(row => [Number(row.sourceRow), row]));
    return (results || []).flatMap(result => (result.sourceRows?.datasys || []).map(id => byRow.get(Number(id))).filter(Boolean).map(row => {
      // Plano vendido com aparelho ("... + AP"): o IMEI fica só na coluna original da linha.
      const original = digits(rawValue(row, ["IMEI", "Serial"]));
      const serial = serialKey(row.imeiKey) || serialKey(row.accessorySerialKey) || (/^\d{15}$/.test(original) ? original : "");
      const item = { saleId: String(result.id), serial, order: clean(row.saleId), store: result.store || "", date: row.saleDateISO || "", control: /controle/i.test(row.plan || "") };
      ["cost", "sold", "buyBase", "saleBase"].forEach(field => { item[field] = numberOf(rawValue(row, SALE_COLUMNS[field])); });
      item.product = clean(rawValue(row, SALE_COLUMNS.product)) || clean(row.productDescription);
      item.code = codeKey(rawValue(row, SALE_COLUMNS.code)) || codeKey(row.productCode);
      return item;
    }).filter(item => item.serial && item.product && item.buyBase));
  }

  // Mesma conta da planilha de reembolsos. 9,25% = PIS/COFINS. Margem = 1 - valor de compra / base de faturamento da compra.
  //   Price Oferta: (preço base da TIM - valor vendido) sem margem e sem imposto. ADM não tem esse valor (fica zero).
  //   Price Back:   (base de faturamento da venda - preço sem fidelidade) sem margem e sem imposto.
  // A regra ADM da tabela vale para o pós-pago; no Controle é sempre Price Oferta.
  const TAX = 0.0925;
  function calculate(item, tables, codeByProduct) {
    const found = tableFor(tables, item.date);
    if (!found) return null;
    const prices = found.table.prices, price = prices[item.code] || prices[codeByProduct(found.table).get(normalize(item.product))];
    if (!price) return { type: "", price: null, priceBack: null, origin: "Produto fora da tabela TIM de " + brDate(found.table.start) };
    const type = price.adm && !item.control ? "ADM" : "Price Oferta";
    const unlocked = item.control ? price.control ?? price.postpaid : price.postpaid ?? price.control;
    const net = item.cost > 0 && item.buyBase > 0 ? item.cost / item.buyBase * (1 - TAX) : null;
    const value = (a, b) => net === null || a === null || b === null || a === undefined || b === undefined ? null : round((a - b) * net);
    return { type, price: type === "ADM" ? 0 : value(price.base, item.sold), priceBack: value(item.saleBase, unlocked),
      origin: "Calculado com a tabela TIM de " + brDate(found.table.start) + (found.otherWeek ? " (não há tabela da semana da venda)" : ""), otherWeek: found.otherWeek };
  }

  // ------------------------------------------------------------ 4. Valores por venda e por IMEI
  const serialsOf = row => new Set([row.imei, ...["datasys", "thalles"].flatMap(source => ((row.sourceEvidence || {})[source] || []).flatMap(item => [item.imei, item.accessorySerial]))]
    .flatMap(value => String(value ?? "").split(/[|,;]/)).map(serialKey).filter(Boolean));
  const ordersOf = row => new Set(((row.sourceEvidence || {}).datasys || []).map(item => digits(item.order)).filter(Boolean));

  // Cada item vai para UMA venda. O mesmo aparelho em duas vendas fica na do mesmo pedido e, depois, na do produto, para
  // o valor não contar duas vezes. Devolução não é venda e fica só na lista.
  function build({ results = [], items = [], sheet = [], tables = [] }) {
    const sales = new Map(), entries = [], covered = new Set(), names = new Map();
    results.forEach(row => serialsOf(row).forEach(key => { if (!sales.has(key)) sales.set(key, []); sales.get(key).push(row); }));
    sheet.forEach(item => {
      const order = digits(item.order);
      const rank = row => (order && ordersOf(row).has(order) ? 0 : 4) + (["aparelho", "acessorio_tim"].includes(row.eligibleKind) ? 0 : 2) + ((row.sourceEvidence?.datasys || []).length ? 0 : 1);
      const sale = item.returned ? null : [...(sales.get(item.serial) || [])].sort((a, b) => rank(a) - rank(b))[0];
      const key = sale ? sale.id + "|" + item.serial : "";
      const { returned, ...entry } = item;
      entries.push({ ...entry, saleId: sale && !covered.has(key) ? String(sale.id) : "", origin: returned ? "Planilha de reembolsos (devolução)" : "Planilha de reembolsos" });
      if (sale) covered.add(key);
    });
    const codeByProduct = table => {
      if (!names.has(table)) names.set(table, new Map(Object.entries(table.prices).map(([code, price]) => [normalize(price.product), code])));
      return names.get(table);
    };
    const inSheet = new Set(sheet.filter(item => !item.returned).map(item => item.serial));
    const known = new Set(results.map(row => String(row.id)));
    items.filter(item => known.has(item.saleId) && !inSheet.has(item.serial)).forEach(item => {
      const values = calculate(item, tables, codeByProduct);
      if (values) entries.push({ serial: item.serial, product: item.product, order: item.order, store: item.store, date: item.date, saleId: item.saleId, ...values });
    });
    const bySale = new Map();
    entries.filter(entry => entry.saleId).forEach(entry => { if (!bySale.has(entry.saleId)) bySale.set(entry.saleId, []); bySale.get(entry.saleId).push(entry); });
    return { entries, bySale, linked: entries.filter(entry => entry.saleId).length, otherWeek: entries.filter(entry => entry.otherWeek).length,
      withoutPrice: entries.filter(entry => !entry.type).length };
  }

  // Valores da venda (soma dos itens). null = sem valor.
  function valuesOf(entries) {
    const list = entries || [], join = field => [...new Set(list.map(item => item[field]).filter(Boolean))].join(" | ");
    const sum = field => { const values = list.map(item => item[field]).filter(value => value !== null && value !== undefined); return values.length ? round(values.reduce((a, b) => a + b, 0)) : null; };
    return { type: join("type"), price: sum("price"), priceBack: sum("priceBack"), origin: join("origin") };
  }
  const formatMoney = value => value === null || value === undefined ? "Sem valor"
    : (value < 0 ? "-" : "") + "R$ " + Math.abs(value).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");

  const VALUE_HEADERS = ["Reembolso (ADM/Price)", "Valor Price", "Valor Price Back"];
  const ENTRY_HEADERS = ["IMEI / serial", "Produto", "Pedido", "Data", "Fidelização do aparelho/acessório (CBCF)", "Loja", ...VALUE_HEADERS, "Origem do valor", "Situação na auditoria", "Resultado detalhado"];

  return { detect, readFile, parsePriceTable, parseReimbursementSheet, kindOf, tableFor, saleItems, build, valuesOf, formatMoney, brDate, numberOf, VALUE_HEADERS, ENTRY_HEADERS };
});
