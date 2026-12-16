// MOTOR DA AUDITORIA: leitura das abas, normalização, cruzamento Datasys × Thalles,
// classificação dos resultados e contagens. Sem dependência de DOM: roda no navegador
// e no Node (testes de integração). As regras comerciais ficam em audit-match.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Versão das regras: muda sempre que a classificação puder produzir outro resultado.
  // Auditorias salvas com versão diferente são sinalizadas para reprocessamento.
  const RULES_VERSION = "2026.12.16-r11";
  const SCHEMA_VERSION = 3;

  const load = (globalName, path) => {
    if (typeof globalThis !== "undefined" && globalThis[globalName]) return globalThis[globalName];
    if (typeof require === "function") return require(path);
    throw new Error("Módulo " + globalName + " não carregado.");
  };
  const Match = () => load("TelecelAuditMatch", "./audit-match.js");
  const Thales = () => load("TelecelAuditThales", "./audit-thales.js");

  const normalize = value => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const clean = value => value instanceof Date ? value.toISOString() : String(value ?? "").trim();

  // ------------------------------------------------------------
  // 1. Cabeçalhos e leitura de abas
  // ------------------------------------------------------------
  const aliases = {
    gsm: ["gsm", "msisdn", "numerodagms", "numerogsm", "numerodalinha", "linha", "telefone", "numerodetelefone", "numerocelular", "celular", "numero"],
    portedGsm: ["gsmportado", "numerogsmportado", "msisdnportado", "numeroportado"],
    phone: ["telefone", "numerodetelefone", "numerocelular", "celular", "fone"],
    imei: ["imei", "imeiaparelho", "serial", "serialnumber", "numerodeserie", "serialaparelho"],
    plan: ["nomedoplano", "nomeplano", "planohabilitacao", "planohabilita", "planoantigo", "planocontratado", "pacote", "oferta", "plano"],
    seller: ["nomevendedor", "nomedovendedor", "vendedor", "consultor", "nomeconsultor", "nomedoconsultor"],
    store: ["loja", "filial", "unidade", "nomedaloja", "pontodevenda", "pdv"],
    customer: ["nomecliente", "nomedocliente", "cliente", "assinante", "nome", "titular"],
    cpfCnpj: ["cpfcnpj", "cpfcliente", "cnpjcliente", "documentodocliente", "numerodocumento", "documento", "cpf", "cnpj"],
    operation: ["operacao", "tipooperacao", "tipodeoperacao", "tipodevenda"],
    modality: ["modalidadedevenda", "modalidadevenda", "modalidade", "descricaocomercial", "descricao"],
    orderType: ["tipopedido", "tipodepedido"],
    saleId: ["numeropv", "iddopacote", "idpacote", "pedido"],
    date: ["datapedido", "datadatransacao", "datavenda", "datadavenda", "datadecriacao"],
    contract: ["numerodocontrato", "numerocontrato", "contrato"],
    productCode: ["codproduto", "codigoproduto", "codigodoproduto", "codigoitem", "codigomaterial", "sku", "material"],
    productDescription: ["aparelho", "descricaocomercial", "descricaosap", "descricaodoproduto", "descricao", "produto", "nomeproduto"],
    transactionId: ["numeroordemsiebel", "numerodaordemsiebel", "ordemsiebel", "protocolo"],
    accessorySerial: ["serialacessorio", "serialdoacessorio"],
    iccid: ["iccid", "serialchip", "numeroseriedochip"],
    status: ["statusdetalhado", "statustimcapture", "status", "situacao", "resultado", "andamento"]
  };
  // Campos em que uma busca por prefixo é segura (ex.: "Protocolo TIM", "GSM Cliente").
  // Para os demais só vale o cabeçalho exato, evitando "Data Contrato" virar contrato.
  const prefixSafe = {
    gsm: ["gsm", "msisdn", "telefone", "celular"],
    imei: ["imei"],
    iccid: ["iccid"],
    transactionId: ["protocolo", "numeroordemsiebel", "ordemsiebel"],
    saleId: ["iddopacote", "idpacote", "numeropv"],
    date: ["datapedido", "datavenda", "datadatransacao", "datadavenda"],
    accessorySerial: ["serialacessorio", "serialdoacessorio"],
    status: ["statusdetalhado", "statustimcapture"],
    contract: ["numerodocontrato", "numerocontrato"],
    operation: ["operacao", "tipooperacao"]
  };
  const semanticKinds = new Set(["customer", "plan", "seller", "productCode", "productDescription"]);

  function findColumn(headers, kind) {
    const normalized = headers.map(normalize);
    if (semanticKinds.has(kind)) {
      if (["customer", "plan", "seller"].includes(kind)) return Match().resolveSemanticHeader(headers, kind);
      for (const choice of aliases[kind]) {
        const exact = normalized.indexOf(choice);
        if (exact >= 0) return headers[exact];
      }
      return null;
    }
    for (const choice of aliases[kind] || []) {
      const exact = normalized.indexOf(choice);
      if (exact >= 0) return headers[exact];
    }
    for (const choice of prefixSafe[kind] || []) {
      const partial = normalized.findIndex(value => value.startsWith(choice));
      if (partial >= 0) return headers[partial];
    }
    return null;
  }

  const headerKeywords = ["gsm", "msisdn", "telefone", "imei", "plano", "vendedor", "loja", "cliente", "protocolo", "pedido", "operacao", "cpf", "siebel", "iddopacote", "status"];
  function headerScore(row) {
    const cells = (row || []).map(normalize).filter(Boolean);
    return headerKeywords.filter(key => cells.some(cell => cell === key || cell.includes(key))).length;
  }
  // Localiza o cabeçalho entre as 12 primeiras linhas não vazias (relatórios com título/logotipo).
  // Linhas vazias são ignoradas, mas o número original da linha é preservado (linha de origem).
  function findHeaderRow(matrix) {
    const entries = (Array.isArray(matrix) ? matrix : [])
      .map((row, index) => ({ row, index }))
      .filter(entry => Array.isArray(entry.row) && entry.row.some(cell => clean(cell) !== ""));
    const rows = entries.map(entry => entry.row);
    let headerIndex = 0, bestScore = -1;
    rows.slice(0, 12).forEach((row, index) => {
      const score = headerScore(row);
      if (score > bestScore) { bestScore = score; headerIndex = index; }
    });
    return { rows, entries, headerIndex, score: bestScore, headerMatrixIndex: entries[headerIndex] ? entries[headerIndex].index : 0 };
  }
  // Aba Thalles compatível: possui GSM e um identificador (pacote, protocolo ou Siebel).
  function isThallesSheet(matrix) {
    const { rows, headerIndex } = findHeaderRow(matrix);
    const headers = (rows[headerIndex] || []).map(normalize);
    const hasGsm = headers.some(header => ["msisdn", "gsm", "numerodotelefone", "telefone", "linha"].includes(header) || header.startsWith("msisdn") || header.startsWith("gsm"));
    const hasId = headers.some(header => ["iddopacote", "idpacote", "protocolo", "numeroordemsiebel"].includes(header) || header.startsWith("protocolo"));
    return hasGsm && hasId && rows.length >= 2;
  }
  // Cabeçalhos repetidos recebem sufixo para não sobrescrever valores no objeto da linha.
  function uniqueHeaders(row) {
    const seen = new Map();
    return row.map((cell, index) => {
      const base = clean(cell) || "coluna_" + (index + 1);
      const count = (seen.get(base) || 0) + 1;
      seen.set(base, count);
      return count === 1 ? base : base + " (" + count + ")";
    });
  }

  // GSM: somente dígitos; aceita 10 a 13 dígitos e usa o número nacional como chave
  // (remove DDI 55 e zero de discagem) para que "+55 (61) 99999-0000" = "61999990000".
  function canonicalGsm(value) {
    let key = digits(value);
    if (key.length < 10 || key.length > 13) return "";
    if ((key.length === 12 || key.length === 13) && key.startsWith("55")) key = key.slice(2);
    else if ((key.length === 11 || key.length === 12) && key.startsWith("0")) key = key.slice(1);
    return key.length >= 10 && key.length <= 11 ? key : digits(value);
  }

  // Indica se o "contrato" informado é, na verdade, o número da linha ou o protocolo.
  function pseudoContractReason(item) {
    const contract = item.contractKey;
    const lineMatches = gsm => {
      if (!gsm || gsm.length < 10) return false;
      const local = gsm.slice(2);
      return contract === gsm || contract === local || (local.length === 9 && contract === local.slice(1));
    };
    if (lineMatches(item.gsmKey) || lineMatches(item.portedGsmKey)) return "gsm";
    if (item.transactionKey && contract === item.transactionKey) return "protocolo";
    return "";
  }

  // Segunda verificação do campo "Contrato" do Datasys, com as duas fontes já lidas:
  // - igual ao protocolo de um pacote do Thalles (e o protocolo/Siebel da linha não existe no
  //   Thalles): é o protocolo TIM digitado no campo Contrato. Passa a ser a chave de vínculo.
  // - igual a um telefone do mesmo cliente (GSM no Datasys/Thalles ou "Fone Cliente"),
  //   inteiro ou sem DDD: é o telefone, não o contrato (comum na venda de Fibra).
  // Nos dois casos o valor deixa de ser usado como contrato e fica registrado na venda.
  const CUSTOMER_PHONE_HEADERS = ["Fone Cliente", "Telefone Cliente", "Celular Cliente", "Fone", "Telefone Contato"];
  function reconcileDatasysContracts(datasysRows, thallesRows) {
    const M = Match();
    const thallesTransactions = new Set(thallesRows.map(row => row.transactionKey).filter(Boolean));
    const thallesContracts = new Set(thallesRows.map(row => row.contractKey).filter(Boolean));
    const phonesByCustomer = new Map();
    const addPhone = (document, value) => {
      const phone = digits(value);
      if (!document || phone.length < 10 || phone.length > 13) return;
      if (!phonesByCustomer.has(document)) phonesByCustomer.set(document, new Set());
      phonesByCustomer.get(document).add(phone.length > 11 ? phone.slice(-11) : phone);
    };
    datasysRows.concat(thallesRows).forEach(row => {
      addPhone(row.cpfCnpjKey, row.gsmKey);
      addPhone(row.cpfCnpjKey, row.portedGsmKey);
      if (row.source === "Datasys") addPhone(row.cpfCnpjKey, M.rawField(row, CUSTOMER_PHONE_HEADERS));
    });
    const isPhoneOf = (contract, phones) => [...(phones || [])].some(phone => {
      const local = phone.slice(2);
      return contract === phone || contract === local || (local.length === 9 && contract === local.slice(1));
    });
    datasysRows.forEach(row => {
      const contract = row.contractKey;
      // Número que também é contrato no Thalles continua sendo contrato (a Fibra pode usar o telefone como contrato).
      if (!contract || thallesContracts.has(contract)) return;
      if (thallesTransactions.has(contract) && !thallesTransactions.has(row.transactionKey)) {
        row.contractReported = row.contract;
        row.contractNotContract = "protocolo";
        row.datasysTransactionKey = row.transactionKey;
        row.transactionKey = contract;
        row.linkedByContractProtocol = true;
      } else if (isPhoneOf(contract, phonesByCustomer.get(row.cpfCnpjKey))) {
        row.contractReported = row.contract;
        row.contractNotContract = "gsm";
      } else {
        return;
      }
      row.contract = "";
      row.contractKey = "";
    });
  }

  // Converte uma matriz de células em linhas padronizadas.
  // rowOffset: número de linhas acima do início da matriz na planilha (intervalo !ref do Excel).
  function convertSheet(matrix, source, sheetName = "", sourceOffset = 0, rowOffset = 0) {
    const M = Match();
    const { rows, entries, headerIndex, headerMatrixIndex } = findHeaderRow(matrix);
    if (rows.length < 1) throw new Error("A aba " + (sheetName || source) + " está vazia ou sem cabeçalho reconhecível.");
    const headers = uniqueHeaders(rows[headerIndex]);
    const columns = {};
    Object.keys(aliases).forEach(key => { columns[key] = findColumn(headers, key); });
    if (columns.store && /^(codigo|id|cod).*(loja|pdv)/.test(normalize(columns.store))) columns.store = null;
    if (columns.gsm && columns.gsm === columns.transactionId) columns.gsm = null;
    const storeCodeHeader = headers.find(header => ["codigodaloja", "iddaloja", "codigopdv", "idpdv", "codigoloja", "codpdv"].includes(normalize(header))) || null;
    if (!columns.gsm) columns.gsm = columns.phone;
    const documentColumns = M.customerDocumentColumns(headers);
    // Outras colunas de data, na ordem dos sinônimos: usadas quando a principal está vazia
    // (no Thalles, "Data da Transação" vem vazia em parte dos pacotes; "Data de Criação" não).
    const dateColumns = aliases.date.map(alias => headers.find(header => normalize(header) === alias)).filter(Boolean);
    const createdHeader = headers.find(header => normalize(header) === "datadecriacao") || null;
    const parsed = [];
    entries.slice(headerIndex + 1).forEach(({ row: values, index: matrixIndex }) => {
      const raw = {};
      headers.forEach((header, index) => { raw[header] = values[index] ?? ""; });
      if (!Object.values(raw).some(value => clean(value) !== "")) return;
      const item = { raw, source };
      Object.keys(columns).forEach(key => { item[key] = columns[key] ? clean(raw[columns[key]]) : ""; });
      item.productCode = columns.productCode ? digits(raw[columns.productCode]) : "";
      item.productDescription = columns.productDescription ? clean(raw[columns.productDescription]) : "";
      item.storeCode = storeCodeHeader ? clean(raw[storeCodeHeader]) : "";
      item.sheetRow = rowOffset + matrixIndex + 1;
      item.sourceRow = sourceOffset + item.sheetRow;
      item.sourceSheet = sheetName;
      item.saleDateISO = M.parseDateOnly(columns.date ? raw[columns.date] : "");
      for (const header of dateColumns) {
        if (item.saleDateISO) break;
        item.saleDateISO = M.parseDateOnly(raw[header]);
      }
      // Data de criação do pacote: define o período coberto pelo relatório Thalles exportado.
      item.createdDateISO = createdHeader ? M.parseDateOnly(raw[createdHeader]) : "";
      item.gsmKey = canonicalGsm(item.gsm);
      item.gsmInvalid = Boolean(digits(item.gsm)) && !item.gsmKey;
      const document = M.customerDocumentValues(raw, documentColumns);
      item.cpfCnpjKey = document.key;
      item.cpfCnpjAmbiguous = document.ambiguous;
      item.cnpjSale = document.hasCnpj === true;
      item.cpfCnpj = item.cpfCnpjKey;
      item.portedGsmKey = canonicalGsm(item.portedGsm);
      item.transactionKey = digits(item.transactionId);
      item.contractKey = digits(item.contract);
      // No Datasys real, a coluna "Contrato" costuma trazer o número da linha sem DDD
      // (ex.: GSM 11987654321 → 87654321, valores fictícios) ou o protocolo. Isso não é contrato CBCF:
      // é desconsiderado para não gerar "Documentação não enviada" nem bloquear a
      // inferência de contrato único no CBCF. O valor original fica registrado.
      if (source === "Datasys" && item.contractKey) {
        const reason = pseudoContractReason(item);
        if (reason) {
          item.contractReported = item.contract;
          item.contractNotContract = reason;
          item.contract = "";
          item.contractKey = "";
        }
      }
      item.planKey = normalize(item.plan);
      classifyItemSerial(item, source);
      parsed.push(item);
    });
    return { rows: parsed, columns, headers, headerRow: rowOffset + headerMatrixIndex + 1, totalRead: parsed.length };
  }

  // Classifica o item e separa IMEI (aparelho), ICCID (chip) e serial de acessório.
  // ICCID nunca vira IMEI e serial de acessório nunca é convertido em IMEI.
  function classifyItemSerial(item, source) {
    const M = Match();
    const serial = clean(item.imei);
    if (source === "Thalles") {
      // "Sem Venda de Aparelho/Acessório" (pacote de documentação de plano) NÃO é venda de aparelho.
      const opText = normalize([item.operation, item.modality].join(" ")).replace(/sem\s*venda\s*de\s*aparelho(\s*\/?\s*acessorio)?/g, "");
      const deviceContext = /aparelho|smartphone|celular/.test(opText);
      const serialType = M.classifySerialIdentifier(serial, deviceContext ? "aparelho" : "");
      item.serialType = serialType;
      item.itemCategory = deviceContext ? "aparelho" : (M.isTimAccessorySale(item) ? "acessorio_tim" : "");
      if (!item.itemCategory) delete item.itemCategory;
      // O campo IMEI do Thalles é explícito: guarda os dígitos para comparação, exceto ICCID.
      item.imeiKey = serialType === "iccid" ? "" : (digits(serial).length >= 14 && digits(serial).length <= 16 ? digits(serial) : "");
      item.iccidKey = digits(item.iccid) || (serialType === "iccid" ? digits(serial) : "");
      item.accessorySerialKey = normalize(item.accessorySerial);
      return;
    }
    let category = M.itemCategory({ ...item, serialType: undefined });
    // Sem "Grupo Estoque"/"Tipo Produto": operação ou descrição explícita de aparelho
    // com serial de 14 a 16 dígitos identifica a venda do aparelho.
    if (category === "outros" || category === "fibra") {
      const context = normalize([item.operation, item.modality, item.orderType, item.productDescription].join(" "));
      const serialDigits = digits(serial);
      if (/aparelho|smartphone|celular|handset/.test(context) && serialDigits.length >= 14 && serialDigits.length <= 16 && !/^8955/.test(serialDigits)) {
        category = "aparelho";
      }
    }
    item.itemCategory = category;
    if (category === "acessorio_tim" || category === "acessorio_terceiro") {
      item.accessorySerial = item.accessorySerial || serial;
      item.accessorySerialKey = normalize(item.accessorySerial);
      item.serialType = item.accessorySerial ? "accessory_serial" : "unidentified";
      item.imeiKey = "";
      item.iccidKey = digits(item.iccid);
      return;
    }
    const serialType = M.classifySerialIdentifier(serial, category === "aparelho" ? "aparelho" : "");
    item.serialType = serialType;
    item.imeiKey = serialType === "imei" ? digits(serial) : "";
    item.iccidKey = digits(item.iccid) || (serialType === "iccid" ? digits(serial) : "");
    item.accessorySerialKey = normalize(item.accessorySerial);
  }

  // ------------------------------------------------------------
  // 2. Comparação de campos e status Thalles
  // ------------------------------------------------------------
  // Status Thalles que indicam falha comprovada. Status vazio, em análise ou desconhecido
  // não é erro: permanece pendente.
  // Histórico do Thalles registrando documento não enviado (ex.: "documento do … não enviado").
  function historyShowsDocumentNotSent(row) {
    const history = Match().rawField(row, ["Histórico de Alterações", "Historico de Alteracoes", "Histórico"]);
    const text = String(history || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return /document/.test(text) && /nao\s+enviad/.test(text);
  }
  // "Documento liberado" no histórico: a documentação foi aceita depois de um eventual não envio.
  function historyShowsDocumentReleased(row) {
    const history = Match().rawField(row, ["Histórico de Alterações", "Historico de Alteracoes", "Histórico"]);
    return /documento\s+liberad/.test(String(history || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
  }
  function thallesValidationFailures(rows) {
    const failureCodes = ["red", "black", "cpfnotfound", "cpfnotmatch", "notsameperson", "notfacematch", "notcpfface"];
    const failedRows = rows.filter(row => {
      const status = clean(row.status);
      if (!status) return false;
      const code = normalize(status);
      const text = status.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
      if (/\b(sem|nao|nenhum[a]?)\s+(erro|falha|divergencia|reprovac)/.test(text)) return false;
      return /(^|[^a-z])(cancelad[oa]?|reprovad[oa]?|negad[oa]?|recusad[oa]?|invalid[oa]?|divergente|erro|falha)([^a-z]|$)/.test(text)
        || failureCodes.includes(code) || failureCodes.some(item => code.startsWith(item) && item.length > 5);
    });
    const documentStatuses = [...new Set(failedRows.filter(historyShowsDocumentNotSent).map(row => clean(row.status)))];
    const otherStatuses = [...new Set(failedRows.filter(row => !historyShowsDocumentNotSent(row)).map(row => clean(row.status)))];
    return [
      ...documentStatuses.map(status => "Documentação não enviada (registrada no Thalles; pacote " + status + ")"),
      ...otherStatuses.map(status => "Pacote reprovado no Thalles: status " + status)
    ];
  }
  const isGreen = row => normalize(row?.status).includes("green");

  function compareOperationFields(datasysRows, thallesRows) {
    const M = Match();
    const isPortability = item => M.isPortabilityOperation(item);
    const portabilityRows = datasysRows.filter(isPortability);
    const portabilityMissingPortedGsm = portabilityRows.some(item => !item.portedGsmKey);
    const gsmEntries = datasysRows.map(item => ({
      value: isPortability(item) ? item.portedGsmKey : item.gsmKey,
      kind: isPortability(item) ? "GSM Portado" : "GSM"
    })).filter(item => item.value);
    const thallesGsms = [...new Set(thallesRows.map(item => item.gsmKey).filter(Boolean))];
    const dsGsms = [...new Set(gsmEntries.map(item => item.value))];
    // O número provisório da venda e o número portado do contrato não são divergência.
    const gsmStatus = portabilityMissingPortedGsm
      ? "não aplicável"
      : (!thallesRows.length || !dsGsms.length || !thallesGsms.length
        ? "sem dados"
        : (dsGsms.length === thallesGsms.length && dsGsms.every(value => thallesGsms.includes(value)) ? "confere" : "diverge"));

    // Plano só é comparado em linhas de plano elegíveis (nunca no plano associado a produto).
    const planRows = datasysRows.filter(item => !M.isDeviceOrAccessorySale(item) && M.isPlanSaleOperation(item));
    const planThallesRows = thallesRows.filter(item => !item.productEvidenceOnly);
    const dsPlans = [...new Set(planRows.map(item => item.planKey).filter(Boolean))];
    const thPlans = [...new Set(planThallesRows.map(item => item.planKey).filter(Boolean))];
    const planStatus = !planRows.length
      ? "não aplicável"
      : (!planThallesRows.length || !dsPlans.length || !thPlans.length
        ? "sem dados"
        : (dsPlans.length === thPlans.length && dsPlans.every(value => thPlans.includes(value)) ? "confere" : "diverge"));
    // O catálogo do Datasys pode trazer outra versão do mesmo plano ("TIM BLACK A 6.0" × "TIM Black A 9 0").
    // Mesmo plano com versão diferente não é divergência; a diferença fica registrada no cruzamento.
    const dsPlanNames = [...new Set(planRows.map(item => item.plan).filter(Boolean))];
    const thPlanNames = [...new Set(planThallesRows.map(item => item.plan).filter(Boolean))];
    const planVersionDiffers = planStatus === "diverge" &&
      dsPlanNames.every(left => thPlanNames.some(right => M.samePlanIgnoringVersion(left, right))) &&
      thPlanNames.every(right => dsPlanNames.some(left => M.samePlanIgnoringVersion(left, right)));

    // Serial por tipo: aparelho (Serial Datasys ↔ IMEI Thalles) e acessório TIM
    // (Serial Datasys ↔ Serial Acessório Thalles). Nunca cruzar os dois.
    // Cada serial Datasys precisa existir no campo equivalente do Thalles.
    const deviceRows = datasysRows.filter(item => item.itemCategory === "aparelho" || (!item.itemCategory && M.itemCategory(item) === "aparelho"));
    const accessoryRows = datasysRows.filter(item => M.isAccessoryCategory(item.itemCategory || M.itemCategory(item)));
    const dsImeis = [...new Set(deviceRows.map(item => item.imeiKey).filter(Boolean))];
    const thImeis = [...new Set(thallesRows.map(item => item.imeiKey).filter(Boolean))];
    const dsAccessorySerials = [...new Set(accessoryRows.map(item => item.accessorySerialKey).filter(Boolean))];
    const thAccessorySerials = [...new Set(thallesRows.map(item => item.accessorySerialKey).filter(Boolean))];
    const check = (applicable, left, right) => !applicable ? "não aplicável"
      : (!left.length || !right.length ? "sem dados" : (left.every(value => right.includes(value)) ? "confere" : "diverge"));
    const deviceSerialStatus = check(deviceRows.length > 0 && thallesRows.length > 0, dsImeis, thImeis);
    const accessorySerialStatus = check(accessoryRows.length > 0 && thallesRows.length > 0, dsAccessorySerials, thAccessorySerials);
    const statuses = [deviceSerialStatus, accessorySerialStatus];
    const serialStatus = statuses.includes("diverge") ? "diverge"
      : statuses.includes("sem dados") ? "sem dados"
        : statuses.includes("confere") ? "confere" : (deviceRows.length || accessoryRows.length) && !thallesRows.length ? "sem dados" : "não aplicável";

    return {
      gsmStatus,
      gsmKind: portabilityMissingPortedGsm
        ? "GSM provisório (portabilidade)"
        : ([...new Set(gsmEntries.map(item => item.kind))].join(" / ") || "não aplicável"),
      gsmDatasysCount: dsGsms.length,
      gsmThallesCount: thallesGsms.length,
      planStatus: planVersionDiffers ? "confere (versão diferente)" : planStatus,
      planVersionDiffers,
      planDatasysCount: dsPlans.length,
      planThallesCount: thPlans.length,
      serialStatus,
      deviceSerialStatus,
      accessorySerialStatus,
      serialDeviceDatasysCount: dsImeis.length,
      serialDeviceThallesCount: thImeis.length,
      serialAccessoryDatasysCount: dsAccessorySerials.length,
      serialAccessoryThallesCount: thAccessorySerials.length
    };
  }

  function classifyPrimaryOperation(rows) {
    const M = Match();
    const relevant = rows.filter(row => !row.productEvidenceOnly);
    const categories = new Set(relevant.map(row => row.itemCategory || M.itemCategory(row)));
    if (categories.has("aparelho") && categories.has("acessorio_tim")) return "Venda de aparelho e acessório TIM";
    if (categories.has("aparelho")) return "Venda de aparelho";
    if (categories.has("acessorio_tim")) return "Venda de acessório TIM";
    if (relevant.some(M.isFiberSale)) return "Venda de Fibra";
    const kinds = relevant.map(M.operationKinds);
    if (kinds.some(kind => kind.portability)) return "Portabilidade";
    if (kinds.some(kind => kind.planChange)) return "Troca de plano";
    if (relevant.some(M.isPrepaidToPostpaidMigration)) return "Migração pré-pago → pós-pago";
    if (kinds.some(kind => kind.migration)) return "Migração de plano";
    if (kinds.some(kind => kind.activation)) return "Ativação de plano";
    return "Não classificada — análise manual";
  }
  // Tipo de venda auditável do grupo; "nao_classificada" nunca é aprovada automaticamente.
  function eligibleKindOf(rows) {
    const M = Match();
    const relevant = rows.filter(row => !row.productEvidenceOnly);
    if (relevant.some(M.isDeviceSale)) return "aparelho";
    if (relevant.some(M.isTimAccessorySale)) return "acessorio_tim";
    if (relevant.some(M.isFiberSale)) return "fibra";
    if (relevant.some(M.isPlanSaleOperation)) return "plano";
    return "nao_classificada";
  }

  // ------------------------------------------------------------
  // 3. Cruzamento e montagem dos resultados (uma venda por protocolo/grupo)
  // ------------------------------------------------------------
  function uniqueValues(rows, selector, valid = Boolean) {
    return [...new Set(rows.map(selector).filter(valid))];
  }
  const firstNamed = (rows, field, fallback) => {
    const M = Match();
    const values = rows.map(row => clean(row[field])).filter(Boolean);
    if (field === "store") return values.find(M.isNamedStore) || values[0] || fallback;
    return values[0] || fallback;
  };

  function buildResult({ id, datasysRows, thallesRows, mergeMethod, matchType, source, thallesUniverse, thallesContracts, fallback }) {
    const M = Match();
    const dsRows = datasysRows || [];
    const thRows = thallesRows || [];
    const primaryRows = dsRows.length ? dsRows : thRows;
    const linkedRows = dsRows.concat(thRows);
    const transactionMatched = Boolean(dsRows.length && thRows.length && mergeMethod !== "unmatched");
    const fieldChecks = dsRows.length ? compareOperationFields(dsRows, thRows) : null;
    const errors = [];
    let documentation = { required: false, types: [], contract: "", found: false, missing: false, ambiguous: false };
    if (dsRows.length) {
      // Regra 2.4: o número do contrato do Datasys ausente no Thalles não é erro por si só (no relatório
      // exportado o campo vem vazio na maioria dos pacotes green). Fica pendente para conferência;
      // "Documentação não enviada" só com registro explícito no Thalles (thallesValidationFailures).
      documentation = M.evaluateThallesDocumentation(dsRows, thallesContracts || thallesUniverse || thRows);
    }
    // Regra 2.1: dependente vinculado com nome de plano diferente entre as fontes não é reprovado só por isso.
    // Vínculo pelo protocolo/Ordem Siebel com GSM ou CPF/CNPJ iguais nas duas fontes comprova a correspondência:
    // a venda segue o fluxo normal e o detalhe registra a diferença de nomenclatura. Sem essa prova, fica pendente.
    const dependentGroup = dsRows.some(M.isDependentPlan);
    const protocolLinked = ["transaction", "transaction_group"].includes(mergeMethod);
    const sharedDocument = dsRows.some(row => row.cpfCnpjKey && thRows.some(other => other.cpfCnpjKey === row.cpfCnpjKey));
    let planNamingDiffers = false, planNamingNote = false;
    if (fieldChecks && transactionMatched) {
      if (fieldChecks.gsmStatus === "diverge") errors.push("GSM diverge entre Datasys e Thalles");
      if (fieldChecks.planStatus === "diverge" && dependentGroup) {
        if (protocolLinked && fieldChecks.gsmStatus !== "diverge" && (fieldChecks.gsmStatus === "confere" || sharedDocument)) planNamingNote = true;
        else planNamingDiffers = true;
      }
      else if (fieldChecks.planStatus === "diverge") errors.push("Plano diverge entre Datasys e Thalles");
      if (fieldChecks.deviceSerialStatus === "diverge") errors.push("IMEI do aparelho diverge entre Datasys e Thalles");
      if (fieldChecks.accessorySerialStatus === "diverge") errors.push("Serial do acessório TIM diverge entre Datasys e Thalles");
    }
    const datasysDocuments = new Set(dsRows.map(item => item.cpfCnpjKey).filter(Boolean));
    const thallesDocuments = new Set(thRows.map(item => item.cpfCnpjKey).filter(Boolean));
    if (transactionMatched && datasysDocuments.size && thallesDocuments.size && ![...datasysDocuments].some(value => thallesDocuments.has(value))) {
      errors.push("CPF/CNPJ do cliente diverge entre Datasys e Thalles");
    }
    errors.push(...thallesValidationFailures(thRows));

    const contractValues = uniqueValues(linkedRows, item => digits(item.contract));
    const dsDates = uniqueValues(dsRows, item => item.saleDateISO);
    const thDates = uniqueValues(thRows, item => item.saleDateISO);
    // A data da venda vem do Datasys (sistema de vendas); o Thalles só é usado se o Datasys não tiver data.
    const saleDates = dsDates.length ? dsDates : thDates;
    const documentValues = uniqueValues(linkedRows, item => item.cpfCnpjKey, value => value.length === 11 || value.length === 14);
    // Sem GSM no Datasys (ex.: Fibra), usa o GSM do pacote Thalles vinculado.
    let gsmRows = primaryRows.filter(row => row.gsmKey);
    if (!gsmRows.length && transactionMatched) gsmRows = thRows.filter(row => row.gsmKey);
    const displayRow = gsmRows[0] || primaryRows[0] || {};
    const other = thRows[0] || null;
    const products = primaryRows.filter(row => !row.productEvidenceOnly && M.isDeviceOrAccessorySale(row));
    const productCategories = new Set(products.map(row => row.itemCategory || M.itemCategory(row)));
    // Regra 2.12: aparelho + acessório TIM no mesmo pedido conta uma vez, sem interpretação definitiva.
    const productBundle = productCategories.has("aparelho") && productCategories.has("acessorio_tim");
    // Regra 2.13: produto vendido na base = aparelho/acessório TIM sem operação de plano no protocolo.
    const baseProduct = products.length > 0 && products.every(row => !row.productWithPlanOperation && !M.isPlanSaleOperation(row) &&
      !M.isPrepaidDiversosDevice(row));
    // Produtos do pedido: as linhas do Datasys (com descrição); só o Thalles quando a venda não está no Datasys.
    const productList = uniqueValues((dsRows.length ? dsRows : thRows).filter(row => !row.productEvidenceOnly && M.isDeviceOrAccessorySale(row)), row =>
      [row.itemCategory || M.itemCategory(row), clean(row.productDescription) || clean(row.productCode)].filter(Boolean).join(": "));
    const eligibleKind = eligibleKindOf(primaryRows);
    const cbcfRequired = M.groupRequiresCbcf(primaryRows);
    const thallesStatuses = thRows.reduce((acc, row) => {
      const status = clean(row.status) || "Não informado";
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});
    const thallesGreenCount = thRows.filter(isGreen).length;
    const duplicateConflict = thRows.some(row => row.duplicateConflict);
    const primaryOperation = classifyPrimaryOperation(primaryRows);
    let fullMatchType = matchType;
    if (fieldChecks && thRows.length) {
      fullMatchType += " — GSM (" + fieldChecks.gsmKind + "): " + fieldChecks.gsmStatus + "; plano: " + fieldChecks.planStatus +
        "; serial por tipo: " + fieldChecks.serialStatus;
    }
    if (thRows.length > 1 || dsRows.length > 1) fullMatchType += "; " + dsRows.length + " linha(s) Datasys, " + thRows.length + " linha(s) Thalles; Liberado " + thallesGreenCount + "/" + thRows.length;
    const pseudoContracts = dsRows.filter(row => row.contractNotContract);
    if (pseudoContracts.length) fullMatchType += "; campo Contrato do Datasys trazia o " + (pseudoContracts.some(row => row.contractNotContract === "gsm") ? "número da linha (telefone do cliente)" : "protocolo") + " (" + uniqueValues(pseudoContracts, row => digits(row.contractReported)).join(", ") + ") e não foi usado como contrato" +
      (dsRows.some(row => row.linkedByContractProtocol) ? "; vínculo pelo protocolo do Thalles informado no campo Contrato" : "");
    if (duplicateConflict) fullMatchType += "; ID de pacote repetido com dados divergentes — revisão manual necessária";
    if (dsDates.length === 1 && thDates.length && !thDates.includes(dsDates[0])) fullMatchType += "; data no Thalles (" + thDates.join(", ") + ") difere da data da venda no Datasys";

    const result = {
      id,
      rulesVersion: RULES_VERSION,
      protocol: displayRow.transactionId || displayRow.saleId || (other && (other.transactionId || other.saleId)) || "",
      operation: displayRow.operation || displayRow.modality || (other && other.operation) || "",
      primaryOperation,
      eligibleKind,
      productSale: products.length > 0,
      provisional: !transactionMatched,
      transactionMatched,
      portability: dsRows.some(M.isPortabilityOperation),
      portedGsm: dsRows.map(item => item.portedGsmKey).find(Boolean) || "",
      gsm: displayRow.gsmKey || clean(displayRow.gsm) || "Não informado",
      gsmMissing: !gsmRows.length,
      contract: contractValues.length === 1 ? contractValues[0] : "",
      contractAmbiguous: contractValues.length > 1,
      contractReportedAsLine: uniqueValues(dsRows, item => item.contractNotContract ? digits(item.contractReported) : ""),
      cpfCnpj: documentValues.length === 1 ? documentValues[0] : "",
      cpfCnpjAmbiguous: documentValues.length > 1 || linkedRows.some(item => item.cpfCnpjAmbiguous),
      // Regra 2.17: a loja não vende para CNPJ; o registro não é tratado como venda normal de CPF.
      cnpjSale: linkedRows.some(item => item.cnpjSale === true) || documentValues.some(value => value.length === 14),
      saleDate: saleDates.length === 1 ? saleDates[0] : "",
      saleDateAmbiguous: saleDates.length > 1,
      customer: firstNamed(primaryRows, "customer", "") || firstNamed(thRows, "customer", "Cliente não identificado"),
      seller: firstNamed(primaryRows, "seller", "") || firstNamed(thRows, "seller", "Não identificado"),
      store: firstNamed(primaryRows, "store", "") || firstNamed(thRows, "store", "Não identificada"),
      imei: products.map(item => item.imeiKey || item.accessorySerial).find(Boolean) || primaryRows.map(item => clean(item.imei)).find(Boolean) || "",
      iccid: uniqueValues(linkedRows, item => item.iccidKey).join(", "),
      products: productList,
      productBundle,
      baseProduct,
      planNamingDiffers,
      planNamingNote,
      serialType: products.map(item => item.serialType).find(type => type && type !== "unidentified") ||
        primaryRows.map(item => item.serialType).find(type => type && type !== "unidentified") || "unidentified",
      plan: firstNamed(primaryRows, "plan", "") || (other && other.plan) || "",
      mergeMethod,
      fallbackEvidence: fallback ? fallback.evidence : undefined,
      sourceRows: {
        datasys: dsRows.map(item => item.sourceRow).filter(Number.isInteger),
        thalles: thRows.map(item => item.sourceRow).filter(Number.isInteger)
      },
      thallesRowCount: thRows.length,
      thallesOperations: uniqueValues(thRows, row => clean(row.operation)),
      thallesStatuses,
      thallesGreenCount,
      fieldChecks: fieldChecks || undefined,
      duplicateConflict,
      duplicateConflictFields: [...new Set(thRows.flatMap(row => row.duplicateConflictFields || []))],
      documentationRequired: documentation.required,
      documentationTypes: documentation.types,
      documentationMissing: documentation.missing,
      documentationAmbiguous: documentation.ambiguous,
      expectedContractNumber: documentation.contract,
      errors,
      matchType: fullMatchType,
      groupItemCount: dsRows.length || thRows.length,
      groupTransaction: (dsRows[0] || thRows[0] || {}).transactionKey && (dsRows.length + thRows.length) > 1 ? (dsRows[0] || thRows[0]).transactionKey : "",
      cbcfRequired,
      greenConfirmed: thRows.length > 0 && thallesGreenCount === thRows.length,
      // Regra 2.4: pacote green cujo histórico registra documentação não enviada (sem "Documento liberado")
      // não comprova a venda; fica pendente para conferência (não é aprovado nem reprovado).
      documentNotSentGreen: thRows.some(row => normalize(row.status).includes("green") && historyShowsDocumentNotSent(row) && !historyShowsDocumentReleased(row)),
      cbcf: cbcfRequired ? "pending" : "na",
      cbcfSaleCheck: cbcfRequired ? { status: "pending", label: "Aguardando consulta CBCF" } : { status: "not_required", label: "CBCF não exigido para esta venda" },
      source
    };
    // Linhas de origem para a conclusão de registros sem par (não serializadas).
    Object.defineProperty(result, "__dsRows", { value: dsRows, enumerable: false, configurable: true });
    Object.defineProperty(result, "__thRows", { value: thRows, enumerable: false, configurable: true });
    return result;
  }

  // Cruza os registros Datasys e Thalles. Cada protocolo/Siebel vira uma única venda.
  function compareReports(datasysRows, thallesRows) {
    const M = Match();
    const datasys = Array.isArray(datasysRows) ? datasysRows : [];
    const thalles = Array.isArray(thallesRows) ? thallesRows : [];
    const thallesByTransaction = new Map();
    thalles.forEach((row, index) => {
      if (!row.transactionKey) return;
      if (!thallesByTransaction.has(row.transactionKey)) thallesByTransaction.set(row.transactionKey, []);
      thallesByTransaction.get(row.transactionKey).push(index);
    });
    const fallbackMatches = M.buildFallbackMatches(datasys, thalles);
    const thallesContracts = new Set(thalles.map(row => digits(row.contract)).filter(Boolean));
    const inferredStoreNames = M.inferThallesStoreNames(datasys, thalles, fallbackMatches);
    thalles.forEach(row => {
      const inferred = inferredStoreNames.get(String(row.storeCode || "").trim());
      if (inferred && !M.isNamedStore(row.store)) row.store = inferred;
    });

    // Grupos Datasys por protocolo/Siebel (linhas sem protocolo ficam isoladas).
    const groups = [];
    const groupByKey = new Map();
    datasys.forEach((row, index) => {
      if (row.transactionKey) {
        if (!groupByKey.has(row.transactionKey)) {
          const group = { key: row.transactionKey, indexes: [] };
          groupByKey.set(row.transactionKey, group);
          groups.push(group);
        }
        groupByKey.get(row.transactionKey).indexes.push(index);
      } else {
        groups.push({ key: "", indexes: [index] });
      }
    });

    const usedThalles = new Set();
    const results = [];
    groups.forEach(group => {
      const dsRows = group.indexes.map(index => datasys[index]);
      const firstIndex = group.indexes[0];
      const candidates = group.key ? (thallesByTransaction.get(group.key) || []).filter(index => !usedThalles.has(index)) : [];
      let thIndexes = [];
      let mergeMethod = "unmatched";
      let matchType;
      let fallback = null;
      if (candidates.length) {
        thIndexes = candidates;
        mergeMethod = dsRows.length === 1 && candidates.length === 1 ? "transaction" : "transaction_group";
        matchType = mergeMethod === "transaction"
          ? "Protocolo/Siebel único"
          : "Grupo de protocolo — principal: " + classifyPrimaryOperation(dsRows);
      } else if (dsRows.length === 1 && fallbackMatches.has(firstIndex) && !usedThalles.has(fallbackMatches.get(firstIndex).index)) {
        fallback = fallbackMatches.get(firstIndex);
        thIndexes = [fallback.index];
        mergeMethod = fallback.matchMethod || "customer_gsm_unique";
        const labels = {
          gsm_cpf_plan_date: "GSM + CPF/CNPJ + plano de destino + data únicos — vínculo alternativo",
          cpf_plan_date: "CPF/CNPJ + plano de destino + data únicos; GSM ausente em uma fonte — vínculo alternativo",
          customer_gsm_unique: "CPF/CNPJ + GSM únicos — vínculo alternativo de último recurso",
          imei_unique: "Mesmo IMEI do aparelho nas duas fontes — vínculo alternativo",
          contract_unique: "Mesmo número de contrato nas duas fontes — vínculo alternativo",
          gsm_operation_plan_window: "GSM + tipo de operação + plano iguais, datas com até 3 dias de diferença — vínculo alternativo",
          gsm_cpf_family_window: "Mesmo cliente (GSM + CPF/CNPJ) e mesmo tipo de operação, datas com até 3 dias, par único — vínculo alternativo",
          cpf_fiber_window: "Mesmo CPF/CNPJ e venda de Fibra, datas com até 7 dias, par único — vínculo alternativo"
        };
        matchType = labels[mergeMethod] || "Vínculo alternativo";
        if (fallback.transactionConflict) matchType += fallback.matchMethod === "imei_unique"
          ? "; IDs transacionais diferentes, corroborados pelo mesmo IMEI"
          : ["gsm_cpf_family_window", "cpf_fiber_window"].includes(fallback.matchMethod)
            ? "; protocolos diferentes entre Datasys e Thalles, corroborados pelo cliente, tipo de operação e data"
            : "; IDs transacionais diferentes, corroborados por GSM, CPF/CNPJ, plano e data";
      } else {
        matchType = group.key ? "Protocolo/Siebel sem correspondência no Thalles" : "Sem identificador transacional comum — pendente de vínculo";
      }
      thIndexes.forEach(index => usedThalles.add(index));
      results.push(buildResult({
        id: "d" + firstIndex, datasysRows: dsRows, thallesRows: thIndexes.map(index => thalles[index]),
        mergeMethod, matchType, source: "Datasys", thallesContracts, fallback
      }));
    });

    // Thalles sem par: agrupados por protocolo para não contar a mesma venda duas vezes.
    const thallesOnly = new Map();
    thalles.forEach((row, index) => {
      if (usedThalles.has(index)) return;
      const key = row.transactionKey ? "tx:" + row.transactionKey : "row:" + index;
      if (!thallesOnly.has(key)) thallesOnly.set(key, []);
      thallesOnly.get(key).push(index);
    });
    thallesOnly.forEach(indexes => {
      const rows = indexes.map(index => thalles[index]);
      results.push(buildResult({
        id: "t" + indexes[0], datasysRows: [], thallesRows: rows, mergeMethod: "unmatched",
        matchType: rows.length > 1 ? "Protocolo Thalles com " + rows.length + " linhas sem par no Datasys" : "Registro Thalles sem par identificado no Datasys",
        source: "Thalles"
      }));
    });
    return results;
  }

  // ------------------------------------------------------------
  // 4. Classificação final (Liberado / Erro / Pendente) e contagens
  // ------------------------------------------------------------
  const CBCF_PENDING_LABELS = {
    pending: "Aguardando consulta CBCF",
    sale_contract_missing: "Contrato ausente no relatório",
    sale_contract_ambiguous: "Contrato ambíguo",
    contract_not_matched: "Contrato não localizado no CBCF",
    ambiguous_contract_match: "Vínculo de contrato ambíguo",
    contract_type_mismatch: "Contrato de outro tipo (Fibra × móvel)",
    contract_not_found_in_client_pages: "Várias contas no CBCF; nenhuma associada",
    sale_document_ambiguous: "CPF/CNPJ ambíguo",
    sale_transaction_unmatched: "Venda sem vínculo entre relatórios",
    sale_date_missing: "Data da venda ausente",
    sale_date_ambiguous: "Data da venda ambígua",
    cbcf_not_queried: "GSM ainda não consultado no CBCF",
    cbcf_lookup_error: "Erro na consulta CBCF",
    search_result_unrecognized: "Resultado da pesquisa CBCF não reconhecido",
    person_search_incomplete: "Pesquisa por CPF/CNPJ não concluída",
    person_search_missing: "Sem contrato pelo GSM; busca por CPF não feita",
    person_records_unlinked: "CPF com cadastro; contrato da venda não comprovado",
    fidelity_read_incomplete: "Leitura CBCF incompleta",
    period_indeterminate: "Início da fidelização não reconhecido",
    fidelity_reason_unverified: "Fidelização no prazo; motivo não comprovado",
    fidelity_window_open: "Janela de 15 dias da fidelização ainda aberta",
    fidelity_active_on_sale_date: "Resultado CBCF de versão anterior — reconsultar",
    no_fidelity_on_sale_date: "Resultado CBCF de versão anterior — reconsultar"
  };
  const CBCF_ERROR_LABELS = {
    no_contract_found: "Erro de fidelidade — sem contrato no CBCF (GSM e CPF)",
    no_fidelity_rows: "Erro de fidelidade — Fidelidade não criada",
    no_fidelity_in_window: "Erro de fidelidade — não criada em até 15 dias"
  };
  const DATASYS_ONLY_LABELS = {
    plano_express_fit: "Aprovada — Express/Controle Fit (sem Thalles e CBCF)",
    aparelho_pre_diversos: "Aprovada — aparelho pré da aba Diversos (sem Thalles e CBCF)"
  };

  // Resultado visível de uma venda (regras oficiais da gerência, PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md).
  // A ordem das verificações define a precedência. APROVADO só com todos os requisitos comprovados;
  // ERRO só com irregularidade comprovada; o resto é PENDENTE (pendente não é reprovação).
  function resultState(row, cbcfByGsm = {}) {
    const M = Match();
    // Auditoria reaberta com regras anteriores: mostra o resultado gravado na época (histórico preservado).
    if (row.useFrozenState && row.frozenState && row.frozenState.category) {
      return { ...row.frozenState, frozen: true };
    }
    const pending = label => ({ label, className: "pending", released: false, category: "pending" });
    // Regra 2.17: a loja não vende para CNPJ; nunca é tratado como venda normal de CPF.
    if (row.cnpjSale) return pending("Venda para CNPJ — aguardando classificação da gerência");
    // Regras 2.2 e 2.3: Express/Controle Fit e aparelho pré da aba Diversos contam sem Thalles e CBCF.
    if (row.auditPath === "datasys_only") {
      if (row.possibleDuplicate) return pending("Possível venda repetida — conferir");
      if (row.sharedOrderWithProduct) return pending("Pedido com outro produto — contagem aguardando a gerência");
      return { label: DATASYS_ONLY_LABELS[row.datasysOnlyReason] || "Aprovada na auditoria", className: "ok", released: true, category: "released" };
    }
    if ((row.errors || []).length) {
      const errorText = row.errors.map(normalize).join("|");
      const label = row.unmatchedConclusion === "nao_lancada_datasys" ? "Não lançada no Datasys"
        : row.unmatchedConclusion === "sem_pacote_thalles" ? "Sem pacote no Thalles"
        : errorText.includes("documentacaonaoenviada") ? "Documentação não enviada"
        : errorText.includes("pacotereprovadonothalles") ? "Pacote reprovado no Thalles" : "Reprovada na auditoria";
      return { label, className: "error", released: false, category: "error" };
    }
    const saleCheckStatus = row.cbcfSaleCheck?.status;
    // Ausência de fidelização comprovada (consulta completa). Aparelho + acessório no mesmo pedido não
    // recebe erro de fidelidade enquanto a gerência não definir o produto principal (regra 2.12).
    if (row.cbcfRequired && M.isFidelityNotCreatedStatus(saleCheckStatus) && !row.productBundle) {
      return { label: CBCF_ERROR_LABELS[saleCheckStatus] || "Erro de fidelidade — Fidelidade não criada", className: "error", released: false, category: "error" };
    }
    if (row.duplicateConflict) return pending("Revisão manual de duplicidade");
    if (row.possibleDuplicate) return pending("Possível venda repetida — conferir");
    if (row.transactionMatched !== true && row.unmatchedConclusion === "sem_pacote_produto_base") return pending("Produto da base sem pacote no Thalles — regra a confirmar");
    if (row.transactionMatched !== true && row.unmatchedConclusion === "fora_periodo_thalles") return pending("Fora do período do Thalles");
    if (row.transactionMatched !== true && row.unmatchedConclusion === "pacote_vinculado_outra_venda") return pending("Pacote do cliente vinculado a outra venda");
    if (row.transactionMatched !== true && row.unmatchedConclusion === "nao_classificada_sem_pacote") return pending("Operação não classificada — análise manual");
    if (row.transactionMatched !== true) return pending(row.gsmMissing ? "Sem vínculo e sem GSM" : "Pendente de vínculo");
    if (row.gsmMissing || !digits(row.gsm)) return pending("GSM ausente");
    // Regra 2.4: pacote localizado só comprova com status green.
    if (row.greenConfirmed !== true) return pending("Pacote não aprovado no Thalles");
    if (row.documentNotSentGreen) return pending("Pacote green com documentação não enviada no histórico — conferir");
    if (row.eligibleKind === "nao_classificada") return pending("Operação não classificada — análise manual");
    if (row.documentationMissing) return pending("Contrato do Datasys não consta no Thalles");
    if (row.planNamingDiffers) return pending("Plano com nome diferente (dependente) — conferir");
    if (row.documentationAmbiguous) return pending("Contrato ambíguo no Datasys");
    if (row.cpfCnpjAmbiguous) return pending("CPF/CNPJ ambíguo");
    if (row.saleDateAmbiguous) return pending("Data da venda ambígua");
    if (row.contractAmbiguous) return pending("Contrato ambíguo");
    if (row.cbcfRequired && !M.isCbcfApprovalStatus(saleCheckStatus)) {
      return pending(CBCF_PENDING_LABELS[saleCheckStatus] || "Aguardando CBCF");
    }
    const batch = row.cbcfBatch || cbcfByGsm[digits(row.gsm)];
    if (row.cbcfRequired && Array.isArray(batch?.personSearches) && batch.personSearches.some(search => search.status !== "completed")) {
      return pending("Histórico CPF/CNPJ pendente");
    }
    if (row.docCenterStatus && normalize(row.docCenterStatus) !== "liberado") return pending("Documentação pendente de revisão");
    if (row.productBundle) return pending("Aparelho + acessório no mesmo pedido — contagem a definir");
    return { label: "Aprovada na auditoria", className: "ok", released: true, category: "released" };
  }
  function categoryOf(row, cbcfByGsm) {
    return resultState(row, cbcfByGsm).category;
  }
  // Contagem única usada pelo painel, filtros, histórico, API central e Excel.
  function summarizeResults(results, cbcfByGsm = {}) {
    const rows = Array.isArray(results) ? results : [];
    const summary = { total: rows.length, released: 0, error: 0, pending: 0, cbcfRequired: 0, cbcfConfirmed: 0, cbcfPending: 0, cbcfEligible: 0 };
    rows.forEach(row => {
      summary[categoryOf(row, cbcfByGsm)] += 1;
      if (row.cbcfRequired) {
        summary.cbcfRequired += 1;
        if (Match().isCbcfFinalStatus(row.cbcfSaleCheck?.status)) summary.cbcfConfirmed += 1;
        else summary.cbcfPending += 1;
      }
    });
    summary.cbcfEligible = Match().filterEligibleCbcfSales(rows).length;
    return summary;
  }

  // ------------------------------------------------------------
  // 5. Pipeline completo: abas → normalização → filtro → deduplicação → cruzamento → resultados
  // ------------------------------------------------------------
  function sourceEvidence(row, source) {
    return {
      source, sheet: row.sourceSheet || "", row: row.sheetRow || row.sourceRow || "", sourceRow: row.sourceRow || "",
      order: row.saleId || "", protocol: row.transactionId || "",
      packageId: Thales().valueByHeader(row, "ID DO PACOTE"),
      gsm: row.gsm || "", store: row.store || "", seller: row.seller || "",
      operation: row.operation || row.modality || "", plan: row.plan || "",
      imei: row.serialType === "imei" || (source !== "Datasys" && row.imeiKey) ? (row.imeiKey || row.imei) : "",
      iccid: row.iccidKey || "",
      accessorySerial: row.accessorySerial || "", status: row.status || "", contract: row.contract || ""
    };
  }

  // Cópias exatas no Datasys (mesmo pedido, item, serial, GSM e operação). Itens diferentes
  // do mesmo pedido são a mesma venda e não são duplicidade.
  function collectDatasysCopies(rows) {
    const groups = new Map();
    rows.forEach(row => {
      if (!row.saleId && !row.transactionKey) return;
      // Cópia = linha idêntica em todas as colunas (contrato, data e CPF inclusos).
      const key = JSON.stringify(Object.values(row.raw || {}).map(value => clean(value)));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const duplicates = [];
    groups.forEach(entries => {
      if (entries.length < 2) return;
      entries.slice(1).forEach(row => duplicates.push({
        source: "Datasys", sourceSheet: row.sourceSheet || "", sourceRow: row.sheetRow || row.sourceRow || "",
        packageKey: row.saleId || row.transactionKey, conflictFields: [],
        reason: "Linha Datasys idêntica a outra (todas as colunas). Preservada para revisão; não contada duas vezes.",
        original: row
      }));
    });
    return duplicates;
  }

  // Conclusão para registros que ficaram só em uma fonte depois de todos os vínculos.
  // - Thalles abandonado sem venda no Datasys: não é venda (fora do escopo).
  // - Thalles com data fora do período do Datasys e sem venda livre do mesmo GSM/CPF: outro período.
  // - Thalles sem nenhuma venda livre do mesmo GSM/CPF no Datasys: erro "Não lançada no Datasys".
  // - Datasys sem nenhum pacote livre do mesmo GSM/CPF no Thalles: erro "Sem pacote no Thalles".
  // Só continua pendente o que tem candidato do outro lado que não pôde ser vinculado com segurança.
  function concludeUnmatched(results, allDatasysRows, ignoredDatasysRows = [], allThallesRows = []) {
    // Pacote do Thalles cujo lançamento no Datasys está fora do escopo segue a mesma exclusão.
    const ignoredByTransaction = new Map(), ignoredByGsmDate = new Map();
    ignoredDatasysRows.forEach(row => {
      // Venda só Datasys (Express/Fit, pré Diversos): o pacote do Thalles, se houver, não é exigido nem contado.
      const reason = row.scopeExclusion || row.datasysOnlyReason;
      // Devolução não "puxa" pacote do Thalles: o pacote, se houver, é da venda original (regra 2.9).
      if (!reason || reason === "associado_a_produto" || reason === "devolucao") return;
      if (row.transactionKey) ignoredByTransaction.set(row.transactionKey, reason);
      if (row.gsmKey && row.saleDateISO) ignoredByGsmDate.set(row.gsmKey + "|" + row.saleDateISO, reason);
    });
    const dates = allDatasysRows.map(row => row.saleDateISO).filter(Boolean).sort();
    const periodStart = dates[0] || "", periodEnd = dates[dates.length - 1] || "";
    // Cobertura do relatório Thalles (todas as linhas lidas, inclusive fora do escopo).
    const thallesDates = allThallesRows.map(row => row.createdDateISO || row.saleDateISO).filter(Boolean).sort();
    const thallesStart = thallesDates[0] || "", thallesEnd = thallesDates[thallesDates.length - 1] || "";
    const freeKeys = side => {
      const keys = new Set();
      results.filter(row => row.transactionMatched !== true).forEach(row => {
        (side === "Datasys" ? row.__dsRows : row.__thRows).forEach(item => {
          if (item.gsmKey) keys.add("g" + item.gsmKey);
          if (item.cpfCnpjKey) keys.add("c" + item.cpfCnpjKey);
        });
      });
      return keys;
    };
    const freeDatasys = freeKeys("Datasys");
    const freeThalles = freeKeys("Thalles");
    const matchedThallesGsm = new Map();
    results.filter(row => row.transactionMatched === true).forEach(row => row.__thRows.forEach(item => {
      if (item.gsmKey) matchedThallesGsm.set(item.gsmKey, row.id);
    }));
    const hasCandidate = (rows, keys) => rows.some(item => (item.gsmKey && keys.has("g" + item.gsmKey)) || (item.cpfCnpjKey && keys.has("c" + item.cpfCnpjKey)));
    // Pacotes Thalles já vinculados a outra venda, por cliente (GSM/CPF), com a data do pacote.
    const linkedThallesDates = new Map();
    results.filter(row => row.transactionMatched === true).forEach(row => row.__thRows.forEach(item => {
      const date = item.saleDateISO || item.createdDateISO;
      if (!date) return;
      [item.gsmKey && "g" + item.gsmKey, item.cpfCnpjKey && "c" + item.cpfCnpjKey].filter(Boolean).forEach(key => {
        if (!linkedThallesDates.has(key)) linkedThallesDates.set(key, []);
        linkedThallesDates.get(key).push(date);
      });
    }));
    const dayOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ""); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };
    // Mesmo cliente com pacote no Thalles até 3 dias da venda, já usado por outra venda do Datasys.
    const sharesLinkedPackage = (rows, date) => rows.some(item => [item.gsmKey && "g" + item.gsmKey, item.cpfCnpjKey && "c" + item.cpfCnpjKey]
      .filter(Boolean).some(key => (linkedThallesDates.get(key) || []).some(other => Math.abs(dayOf(other) - dayOf(date)) <= 3)));
    const kept = [];
    const excluded = {};
    const excludedRows = [];
    const exclude = (reason, rows) => {
      excluded[reason] = (excluded[reason] || 0) + 1;
      rows.forEach(item => excludedRows.push({ row: item, reason }));
    };
    results.forEach(row => {
      if (row.transactionMatched === true) return kept.push(row);
      const ds = row.__dsRows, th = row.__thRows;
      // Venda sem vínculo em data que o Thalles importado não cobre: a falta do contrato nesse
      // relatório não prova que a documentação não foi enviada.
      const outsideThalles = ds.length && !th.length && row.saleDate && thallesStart &&
        (row.saleDate < thallesStart || row.saleDate > thallesEnd);
      if (outsideThalles && row.documentationMissing) {
        row.errors = row.errors.filter(error => !normalize(error).includes("documentacaonaoenviada"));
        row.documentationMissing = false;
        row.documentationOutsideThallesPeriod = true;
      }
      if (!ds.length && th.length) {
        const followReason = th.map(item => ignoredByTransaction.get(item.transactionKey) ||
          ignoredByGsmDate.get(item.gsmKey + "|" + item.saleDateISO)).find(Boolean);
        if (followReason) return exclude(followReason, th);
        if (th.every(item => /abandon/i.test(String(item.status || "")))) return exclude("pacote_abandonado", th);
        const date = row.saleDate;
        if (date && periodStart && (date < periodStart || date > periodEnd) && !hasCandidate(th, freeDatasys)) {
          return exclude("fora_do_periodo", th);
        }
        if (!hasCandidate(th, freeDatasys)) {
          row.unmatchedConclusion = "nao_lancada_datasys";
          row.errors.push("Venda não lançada no Datasys: pacote do Thalles sem venda correspondente (mesmo GSM ou CPF/CNPJ) no relatório de vendas do período.");
        }
      } else if (outsideThalles && !hasCandidate(ds, freeThalles)) {
        // Venda do Datasys em data que o relatório Thalles importado não cobre: não dá para afirmar
        // que o pacote não foi enviado. Fica pendente até importar o Thalles do mesmo período.
        row.unmatchedConclusion = "fora_periodo_thalles";
        row.thallesPeriod = { start: thallesStart, end: thallesEnd };
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles) && row.eligibleKind === "nao_classificada") {
        // Operação sem regra definida (ex.: garantia/seguro, TIM Play): não há como exigir pacote.
        row.unmatchedConclusion = "nao_classificada_sem_pacote";
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles) && row.saleDate && sharesLinkedPackage(ds, row.saleDate)) {
        // O cliente tem pacote no Thalles na mesma data, mas ele já comprova outra venda do Datasys
        // (ex.: acessório lançado com protocolo próprio junto da ativação, ou lançamento repetido).
        row.unmatchedConclusion = "pacote_vinculado_outra_venda";
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles) && row.baseProduct) {
        // Regra 2.13: a exigência do Thalles para produto vendido na base (aparelho ou acessório TIM sem
        // operação de plano) não está definida. Sem pacote não é erro comprovado: fica pendente.
        row.unmatchedConclusion = "sem_pacote_produto_base";
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles)) {
        const linkedTo = ds.map(item => matchedThallesGsm.get(item.gsmKey)).find(Boolean);
        row.unmatchedConclusion = "sem_pacote_thalles";
        row.errors.push("Sem pacote no Thalles: nenhum pacote do mesmo GSM ou CPF/CNPJ foi enviado" +
          (linkedTo ? " (o único pacote deste GSM já comprova outra venda do Datasys)" : "") + ".");
      }
      kept.push(row);
    });
    results.forEach(row => { delete row.__dsRows; delete row.__thRows; });
    return { kept, excluded, excludedRows, periodStart, periodEnd, thallesStart, thallesEnd };
  }

  // Regras 2.2 e 2.3: vendas que contam só pelo Datasys (Express/Controle Fit, aparelho pré da aba Diversos).
  // Uma venda por protocolo; Thalles e CBCF não são exigidos e a falta deles não gera erro.
  function buildDatasysOnlyResults(rows) {
    const groups = new Map();
    (rows || []).forEach((row, index) => {
      const key = row.transactionKey ? "tx:" + row.transactionKey : "row:" + index;
      if (!groups.has(key)) groups.set(key, { first: index, rows: [] });
      groups.get(key).rows.push(row);
    });
    const labels = { plano_express_fit: "plano Express/Controle Fit (regra 2.2)", aparelho_pre_diversos: "aparelho pré-pago da aba Diversos (regra 2.3)" };
    return [...groups.values()].map(group => {
      const reason = group.rows[0].datasysOnlyReason;
      const result = buildResult({
        id: "s" + group.first, datasysRows: group.rows, thallesRows: [], mergeMethod: "datasys_only",
        matchType: "Venda só Datasys — " + (labels[reason] || reason) + "; Thalles e CBCF não exigidos", source: "Datasys"
      });
      Object.assign(result, {
        auditPath: "datasys_only", datasysOnlyReason: reason, provisional: false,
        sharedOrderWithProduct: group.rows.some(row => row.sharedOrderWithProduct === true),
        cbcfRequired: false, cbcf: "na", cbcfSaleCheck: { status: "not_required", label: "CBCF não exigido para " + (labels[reason] || "esta venda") },
        documentationRequired: false, documentationMissing: false, documentationTypes: []
      });
      delete result.__dsRows; delete result.__thRows;
      return result;
    });
  }

  // Regra 2.16: registros do Datasys com o mesmo GSM, tipo, operação, plano, data e serial em protocolos
  // diferentes são "possível venda repetida". Nada é eliminado sem prova: todos ficam pendentes para
  // conferência. Vendas legítimas do mesmo CPF/GSM (operação, produto ou data diferentes) não são marcadas.
  function markPossibleDuplicates(results) {
    const groups = new Map();
    results.forEach(row => {
      if (row.source !== "Datasys") return;
      const gsm = digits(row.gsm);
      if (gsm.length < 10 || !row.saleDate) return;
      const key = [gsm, row.eligibleKind, normalize(row.operation), normalize(row.plan), row.saleDate, normalize(row.imei)].join("|");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    groups.forEach(rows => {
      const protocols = new Set(rows.map(row => row.groupTransaction || row.protocol || row.id));
      if (rows.length < 2 || protocols.size < 2) return;
      rows.forEach(row => {
        row.possibleDuplicate = true;
        row.possibleDuplicateOf = rows.filter(other => other !== row).map(other => other.id);
      });
    });
  }

  // Linha fora da auditoria, para a lista de ignorados (sem nome, CPF ou telefone do cliente).
  function ignoredRowInfo(row, reason) {
    const M = Match();
    const thalles = row.source !== "Datasys";
    return {
      source: thalles ? "Thalles" : "Datasys", sheet: row.sourceSheet || "", row: row.sheetRow || row.sourceRow || "",
      order: thalles ? "" : (row.saleId || ""), protocol: row.transactionId || "",
      packageId: thalles ? Thales().valueByHeader(row, "ID DO PACOTE") : "",
      date: row.saleDateISO || row.createdDateISO || "",
      operation: row.operation || row.modality || row.orderType || "",
      product: clean(row.productDescription) || clean(row.plan) || "",
      status: thalles ? clean(row.status) : "",
      reason, reasonLabel: M.SCOPE_REASON_LABELS[reason] || reason
    };
  }

  // datasysSheet: { sheetName, matrix }; thallesSheets: [{ sheetName, matrix }]
  function runAudit({ datasysSheet, thallesSheets }) {
    const M = Match();
    if (!datasysSheet || !Array.isArray(thallesSheets) || !thallesSheets.length) throw new Error("Informe as abas Datasys e Thalles.");
    const datasys = convertSheet(datasysSheet.matrix, "Datasys", datasysSheet.sheetName || "", 0, datasysSheet.rowOffset || 0);
    const thallesParsed = thallesSheets.map((sheet, index) => convertSheet(sheet.matrix, "Thalles", sheet.sheetName || "", (index + 1) * 1000000, sheet.rowOffset || 0));
    const thallesAllRows = thallesParsed.flatMap(sheet => sheet.rows);
    const thallesDeduped = Thales().deduplicateThallesRows(thallesAllRows);
    const datasysCopies = collectDatasysCopies(datasys.rows);
    const copyRows = new Set(datasysCopies.map(item => item.original));
    const datasysUnique = datasys.rows.filter(row => !copyRows.has(row));
    const scope = M.filterNonAuditableOperations(datasysUnique, thallesDeduped.rows);
    // Nenhuma linha lida = arquivo/aba errado. Linhas lidas mas todas fora do escopo é um
    // resultado válido (zero vendas auditáveis, com os motivos de exclusão no resumo).
    if (!datasys.totalRead && !thallesAllRows.length) {
      throw new Error("Não encontrei registros nos relatórios Datasys e Thalles. Confira as abas e os cabeçalhos.");
    }
    reconcileDatasysContracts(scope.datasys, thallesDeduped.rows);
    const comparisonAll = compareReports(scope.datasys, scope.thalles);
    const conclusions = concludeUnmatched(comparisonAll, datasys.rows, [...scope.ignoredDatasys, ...scope.datasysOnly], thallesDeduped.rows);
    const comparison = [...conclusions.kept, ...buildDatasysOnlyResults(scope.datasysOnly)];
    // O Thalles não traz nome do cliente: busca no Datasys pelo mesmo CPF/CNPJ ou GSM.
    const nameByDocument = new Map(), nameByGsm = new Map();
    datasys.rows.forEach(row => {
      const name = clean(row.customer);
      if (!name) return;
      if (row.cpfCnpjKey && !nameByDocument.has(row.cpfCnpjKey)) nameByDocument.set(row.cpfCnpjKey, name);
      if (row.gsmKey && !nameByGsm.has(row.gsmKey)) nameByGsm.set(row.gsmKey, name);
    });
    comparison.forEach(row => {
      if (row.customer !== "Cliente não identificado") return;
      row.customer = nameByDocument.get(row.cpfCnpj) || nameByGsm.get(digits(row.gsm)) ||
        (row.cpfCnpj ? "Nome não consta no Thalles (CPF/CNPJ " + row.cpfCnpj + ")" : "Nome não consta no Thalles");
    });
    const unnamed = comparison.filter(row => !M.isNamedStore(row.store));
    const results = comparison.filter(row => M.isNamedStore(row.store));
    const datasysBySource = new Map(datasys.rows.map(row => [Number(row.sourceRow), row]));
    const thallesBySource = new Map(thallesDeduped.rows.map(row => [Number(row.sourceRow), row]));
    results.forEach(row => {
      row.sourceEvidence = {
        datasys: row.sourceRows.datasys.map(id => datasysBySource.get(Number(id))).filter(Boolean).map(item => sourceEvidence(item, "Datasys")),
        thalles: row.sourceRows.thalles.map(id => thallesBySource.get(Number(id))).filter(Boolean).map(item => sourceEvidence(item, "Thales"))
      };
    });
    // Linhas de plano associadas a produto não contam, mas a linha de origem fica registrada na venda.
    const associatedByTransaction = new Map();
    scope.ignoredDatasys.filter(row => row.scopeExclusion === "associado_a_produto" && row.transactionKey).forEach(row => {
      if (!associatedByTransaction.has(row.transactionKey)) associatedByTransaction.set(row.transactionKey, []);
      associatedByTransaction.get(row.transactionKey).push(row.sourceRow);
    });
    results.forEach(row => {
      const key = digits(row.groupTransaction || row.protocol);
      const associated = associatedByTransaction.get(key);
      if (associated && row.sourceRows.datasys.length) row.sourceRows.datasysAssociated = associated;
    });
    markPossibleDuplicates(results);
    const ignoredList = [
      ...scope.ignoredDatasys.map(row => ignoredRowInfo(row, row.scopeExclusion)),
      ...scope.ignoredThalles.map(row => ignoredRowInfo(row, row.scopeExclusion)),
      ...conclusions.excludedRows.map(item => ignoredRowInfo(item.row, item.reason)),
      ...unnamed.map(row => ({ source: row.source || "", sheet: "", row: "", order: "", protocol: row.protocol || "", packageId: "",
        date: row.saleDate || "", operation: row.operation || "", product: (row.products || []).join("; ") || row.plan || "", status: "",
        reason: "loja_nao_identificada", reasonLabel: "Loja não identificada (código operacional, sem nome de loja)" }))
    ];
    const ignoredThallesRows = new Set(scope.ignoredThalles.map(row => Number(row.sourceRow)));
    const duplicateRecords = [...thallesDeduped.duplicates, ...datasysCopies].filter(item => {
      const row = item.original || item;
      return !ignoredThallesRows.has(Number(row.sourceRow)) && !M.scopeExclusionReason(row);
    });
    const ignoredReasons = { ...scope.ignoredReasons };
    Object.entries(conclusions.excluded).forEach(([reason, count]) => { ignoredReasons[reason] = (ignoredReasons[reason] || 0) + count; });
    if (unnamed.length) ignoredReasons.loja_nao_identificada = unnamed.length;
    const sourceSummary = {
      rulesVersion: RULES_VERSION,
      datasysRead: datasys.totalRead,
      datasys: scope.datasys.length,
      datasysHeaderRow: datasys.headerRow,
      thallesRows: thallesAllRows.length,
      thallesUnique: thallesDeduped.rows.length,
      thallesEligible: scope.thalles.length,
      thallesSheets: thallesSheets.map(sheet => sheet.sheetName),
      ignoredChipSwaps: scope.ignoredChipSwaps,
      ignoredOwnershipTransfers: scope.ignoredOwnershipTransfers,
      ignoredOutOfScopeRows: scope.ignoredCount,
      ignoredUnnamedStoreResults: unnamed.length,
      ignoredReasons,
      datasysPeriod: { start: conclusions.periodStart, end: conclusions.periodEnd },
      thallesPeriod: { start: conclusions.thallesStart, end: conclusions.thallesEnd },
      datasysOutsideThallesPeriod: results.filter(row => row.unmatchedConclusion === "fora_periodo_thalles").length,
      datasysCopies: datasysCopies.length,
      thallesDuplicates: thallesDeduped.duplicates.length,
      datasysOnlySales: results.filter(row => row.auditPath === "datasys_only").length,
      possibleDuplicates: results.filter(row => row.possibleDuplicate).length,
      ignoredListed: ignoredList.length
    };
    return {
      results,
      ignoredList,
      datasysRows: scope.datasys,
      thallesRows: scope.thalles,
      duplicateRecords,
      sourceSummary,
      ignored: { datasys: scope.ignoredDatasys, thalles: scope.ignoredThalles, unnamedStoreResults: unnamed }
    };
  }

  // ------------------------------------------------------------
  // 6. Leitura de arquivos (recebe a biblioteca SheetJS por parâmetro)
  // ------------------------------------------------------------
  const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;
  const ACCEPTED_EXTENSIONS = ["xlsx", "xlsm", "xls", "csv", "txt"];
  function validateUploadFile(file) {
    const name = String(file?.name || "");
    const extension = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
    if (!ACCEPTED_EXTENSIONS.includes(extension)) {
      throw new Error("Formato não aceito em " + (name || "arquivo") + ". Use .xlsx, .xls ou .csv.");
    }
    if (!Number(file?.size)) throw new Error("O arquivo " + name + " está vazio.");
    if (Number(file.size) > MAX_UPLOAD_BYTES) throw new Error("O arquivo " + name + " ultrapassa o limite de 60 MB.");
    return extension;
  }
  // Assinatura binária: XLSX (ZIP "PK"), XLS (OLE D0CF11E0). CSV é texto.
  function sniffSpreadsheet(bytes, extension) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const isZip = view[0] === 0x50 && view[1] === 0x4b;
    const isOle = view[0] === 0xd0 && view[1] === 0xcf && view[2] === 0x11 && view[3] === 0xe0;
    if (["xlsx", "xlsm"].includes(extension) && !isZip) throw new Error("O conteúdo do arquivo não corresponde a uma planilha .xlsx válida.");
    if (extension === "xls" && !isOle && !isZip) {
      // Alguns sistemas exportam HTML/texto com extensão .xls: aceito como texto.
      return "text";
    }
    if (["csv", "txt"].includes(extension)) return "text";
    return "binary";
  }
  // Decodifica CSV em UTF-8; se houver bytes inválidos, usa Windows-1252 (Excel brasileiro).
  function decodeText(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(view).replace(/^﻿/, "");
    } catch (_) {
      return new TextDecoder("windows-1252").decode(view);
    }
  }
  // Datas nativas do Excel viram AAAA-MM-DD a partir do número de série (sem fuso horário
  // e sem a interpretação americana m/d/aa do texto formatado).
  function normalizeDateCells(XLSX, sheet) {
    Object.keys(sheet).forEach(address => {
      if (address[0] === "!") return;
      const cell = sheet[address];
      if (!cell || cell.t !== "n" || !cell.z || !XLSX.SSF.is_date(cell.z)) return;
      const parts = XLSX.SSF.parse_date_code(cell.v);
      if (!parts || !parts.y) return;
      const pad = value => String(value).padStart(2, "0");
      cell.w = parts.y + "-" + pad(parts.m) + "-" + pad(parts.d);
    });
  }
  // Para texto (CSV): detecta separador ; , ou tabulação pela linha com mais colunas.
  function splitCsv(text) {
    const sample = text.split(/\r?\n/).slice(0, 15);
    const separators = [";", ",", "\t", "|"];
    const counts = separators.map(sep => Math.max(0, ...sample.map(line => line.split(sep).length - 1)));
    const separator = separators[counts.indexOf(Math.max(...counts))] || ";";
    const rows = [];
    let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"' && field === "") quoted = true;
      else if (char === separator) { row.push(field); field = ""; }
      else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += char;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter(cells => cells.some(cell => String(cell).trim() !== ""));
  }
  const DATASYS_PREFERRED = ["RELTOTALATIVACOESExport", "RELTOTALATIVACOES", "BASEDEVENDAS"];
  // Lê a pasta de trabalho e devolve as abas relevantes como matrizes de texto.
  function readWorkbook(XLSX, bytes, fileName, source) {
    const extension = validateUploadFile({ name: fileName, size: bytes.byteLength ?? bytes.length });
    const kind = sniffSpreadsheet(bytes, extension);
    let sheets;
    if (kind === "text") {
      const text = decodeText(bytes);
      if (/^\s*<(html|table|!doctype)/i.test(text)) {
        const workbook = XLSX.read(text, { type: "string", raw: true });
        sheets = workbook.SheetNames.map(name => ({ sheetName: name, matrix: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: false, blankrows: false }) }));
      } else {
        sheets = [{ sheetName: fileName.replace(/\.[^.]+$/, ""), matrix: splitCsv(text) }];
      }
    } else {
      const workbook = XLSX.read(bytes, { type: "array", cellNF: true, cellDates: false });
      sheets = (workbook.SheetNames || []).map(name => {
        const sheet = workbook.Sheets[name];
        normalizeDateCells(XLSX, sheet);
        const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : { s: { r: 0 } };
        return { sheetName: name, rowOffset: range.s.r,
          matrix: XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false, blankrows: true }) };
      });
    }
    const nonEmpty = sheets.filter(sheet => Array.isArray(sheet.matrix) && sheet.matrix.filter(row => Array.isArray(row) && row.some(cell => clean(cell) !== "")).length >= 2);
    let selected;
    if (source === "Thalles") {
      selected = nonEmpty.filter(sheet => isThallesSheet(sheet.matrix));
    } else {
      const preferred = DATASYS_PREFERRED.map(name => nonEmpty.find(sheet => normalize(sheet.sheetName) === normalize(name))).find(Boolean);
      const scored = nonEmpty.map(sheet => ({ sheet, score: findHeaderRow(sheet.matrix).score }))
        .sort((a, b) => b.score - a.score);
      const best = preferred || (scored[0] && scored[0].score >= 2 ? scored[0].sheet : null);
      selected = best ? [best] : [];
    }
    if (!selected.length) throw new Error("Não encontrei uma aba de dados compatível em " + fileName + ".");
    return { sheets: selected, ignoredSheets: sheets.filter(sheet => !selected.includes(sheet)).map(sheet => sheet.sheetName) };
  }

  // Atualiza auditorias salvas por versões anteriores para o esquema atual.
  function migrateAuditRecord(record) {
    if (!record || typeof record !== "object") return record;
    const audit = { ...record };
    audit.schemaVersion = Number(audit.schemaVersion || 1);
    audit.results = Array.isArray(audit.results) ? audit.results : [];
    if (audit.schemaVersion < 3) {
      audit.results = audit.results.map(row => {
        const item = { ...row, gsmMissing: row.gsmMissing ?? !digits(row.gsm), rulesVersion: row.rulesVersion || "anterior" };
        // Registros antigos sem transactionMatched: só vale o vínculo por protocolo/Siebel.
        if (item.transactionMatched === undefined) {
          const matchType = normalize(item.matchType);
          item.transactionMatched = Number(item.thallesRowCount || 0) > 0 &&
            (["transaction", "transaction_group", "gsm_cpf_plan_date", "cpf_plan_date", "customer_gsm_unique"].includes(item.mergeMethod) ||
              matchType.includes("protocolosiebelunico") || matchType.includes("grupodeprotocolo"));
        }
        // Registros antigos guardavam o resultado CBCF só em "cbcf" (yes/no).
        if (!item.cbcfSaleCheck && item.cbcfRequired && ["yes", "no"].includes(item.cbcf)) {
          item.cbcfSaleCheck = item.cbcf === "yes"
            ? { status: "fidelity_active_on_sale_date", label: "Fidelização vigente na data da venda (registro anterior)" }
            : { status: "no_fidelity_on_sale_date", label: "Sem fidelização vigente na data da venda (registro anterior)" };
        }
        if (!Array.isArray(item.errors)) item.errors = [];
        return item;
      });
      audit.schemaVersion = 3;
    }
    audit.rulesVersion = audit.rulesVersion || (audit.sourceSummary && audit.sourceSummary.rulesVersion) || "anterior";
    audit.rulesOutdated = audit.rulesVersion !== RULES_VERSION;
    // Histórico preservado: auditoria gerada com regras anteriores mostra o resultado gravado na época.
    // Registros antigos sem esse resultado gravado são recalculados (e a tela avisa a versão das regras).
    audit.results = audit.results.map(row => {
      const frozen = row && row.frozenState && row.frozenState.category;
      return audit.rulesOutdated && frozen ? { ...row, useFrozenState: true } : { ...row, useFrozenState: false };
    });
    audit.frozenStatesMissing = audit.rulesOutdated ? audit.results.filter(row => !row.useFrozenState).length : 0;
    return audit;
  }

  // Grava em cada venda o resultado exibido agora (rótulo, categoria e versão das regras). Ao reabrir uma
  // auditoria depois de uma mudança de regras, esse resultado é mostrado em vez de ser recalculado.
  function freezeResultStates(results, cbcfByGsm = {}) {
    (Array.isArray(results) ? results : []).forEach(row => {
      if (!row || row.useFrozenState) return;
      const state = resultState(row, cbcfByGsm);
      row.frozenState = { label: state.label, className: state.className, released: state.released, category: state.category, rulesVersion: RULES_VERSION };
    });
    return results;
  }

  // Evidência CBCF de um GSM, como a interface guarda (sem número de contrato nem dados cadastrais).
  function cbcfEvidenceFromItem(item) {
    const contracts = Array.isArray(item.contracts) ? item.contracts : [];
    const fidelityRows = contracts.reduce((sum, contract) => {
      const fidelities = contract && contract.fidelities && typeof contract.fidelities === "object" ? contract.fidelities : {};
      return sum + ["current", "terminated"].reduce((tabSum, tab) => {
        const tables = Array.isArray(fidelities[tab]) ? fidelities[tab] : [];
        return tabSum + tables.reduce((tableSum, table) => tableSum + (Array.isArray(table.rows) ? table.rows.length : 0), 0);
      }, 0);
    }, 0);
    const readErrors = contracts.reduce((sum, contract) =>
      sum + (Array.isArray(contract.fidelityReadErrors) ? contract.fidelityReadErrors.length : 0) + (contract && contract.status === "error" ? 1 : 0), 0);
    const fidelityActions = contracts.flatMap(contract => Array.isArray(contract.fidelityActions) ? contract.fidelityActions : []);
    return {
      status: String(item.status || "partial"),
      contractsAvailable: Number(item.contractsAvailable || contracts.length || 0),
      contractsRead: contracts.length,
      contractsOmitted: Number(item.contractsOmitted || 0),
      fidelityRows,
      readErrors,
      personSearches: Array.isArray(item.personSearches) ? item.personSearches : [],
      actionRows: fidelityActions.length,
      actionControls: fidelityActions.reduce((sum, action) => sum + (Array.isArray(action.controls) ? action.controls.length : 0), 0),
      actionLabels: [...new Set(fidelityActions.flatMap(action => (Array.isArray(action.controls) ? action.controls : [])
        .map(control => String(control.label || control.title || control.ariaLabel || "").trim()).filter(Boolean)))].slice(0, 8),
      contractTypes: [...new Set(contracts.map(contract => String(contract.contractType || "unknown")))],
      contracts
    };
  }

  // Etapa 5 — proteção contra respostas atrasadas: a resposta de um lote CBCF só altera a auditoria e o
  // lote que a pediram, e só as vendas enviadas nesse lote. Resposta de outra auditoria, de lote antigo
  // (fora de ordem) ou com identificadores diferentes é descartada sem alterar nada.
  // target: { auditId, batchId, results, cbcfByGsm } (estado atual); request: { auditId, batchId, gsms, saleIds }.
  function applyCbcfBatchResponse(target, response, request) {
    if (!target || !response || !request || !request.auditId || !request.batchId) return { applied: false, reason: "invalid" };
    if (target.auditId !== request.auditId || target.batchId !== request.batchId) return { applied: false, reason: "stale_request" };
    if ((response.auditId && response.auditId !== request.auditId) || (response.batchId && response.batchId !== request.batchId)) {
      return { applied: false, reason: "mismatched_response" };
    }
    const gsms = Array.isArray(request.gsms) ? request.gsms : [];
    const saleIds = new Set((request.saleIds || []).map(String));
    const results = Array.isArray(target.results) ? target.results : [];
    let evidenceApplied = 0, checksApplied = 0;
    (Array.isArray(response.results) ? response.results : []).forEach(item => {
      const sourceIndex = Number(Array.isArray(item.sourceIndexes) && item.sourceIndexes.length ? item.sourceIndexes[0] : item.item);
      const gsm = Number.isInteger(sourceIndex) && sourceIndex >= 1 ? gsms[sourceIndex - 1] : "";
      if (!gsm) return;
      const evidence = cbcfEvidenceFromItem(item);
      target.cbcfByGsm[gsm] = evidence;
      results.forEach(row => { if (digits(row.gsm) === gsm && saleIds.has(String(row.id))) row.cbcfBatch = evidence; });
      evidenceApplied += 1;
    });
    (Array.isArray(response.saleChecks) ? response.saleChecks : []).forEach(check => {
      if (!saleIds.has(String(check.saleId))) return;
      const row = results.find(item => String(item.id) === String(check.saleId));
      if (!row) return;
      row.cbcfSaleCheck = { status: String(check.status || "pending"), label: String(check.label || "Vínculo contratual não confirmado") };
      if (check.evidence && typeof check.evidence === "object") row.cbcfSaleCheck.evidence = check.evidence;
      if (response.consultedOn) row.cbcfSaleCheck.consultedOn = String(response.consultedOn);
      const M = Match();
      row.cbcf = M.isCbcfApprovalStatus(check.status) ? "yes" : M.isFidelityNotCreatedStatus(check.status) ? "no" : "pending";
      row.cbcfSnapshot = { ...(row.cbcfSnapshot || {}), status: row.cbcf, label: row.cbcfSaleCheck.label, saleCheckStatus: row.cbcfSaleCheck.status };
      checksApplied += 1;
    });
    return { applied: true, evidenceApplied, checksApplied };
  }

  return {
    RULES_VERSION, SCHEMA_VERSION, aliases, canonicalGsm, findColumn, findHeaderRow, isThallesSheet, convertSheet,
    thallesValidationFailures, compareOperationFields, classifyPrimaryOperation, compareReports, resultState,
    categoryOf, summarizeResults, runAudit, sourceEvidence, collectDatasysCopies, migrateAuditRecord, CBCF_PENDING_LABELS,
    CBCF_ERROR_LABELS, freezeResultStates, applyCbcfBatchResponse, cbcfEvidenceFromItem, markPossibleDuplicates, buildDatasysOnlyResults,
    validateUploadFile, sniffSpreadsheet, decodeText, splitCsv, normalizeDateCells, readWorkbook, MAX_UPLOAD_BYTES
  };
});
