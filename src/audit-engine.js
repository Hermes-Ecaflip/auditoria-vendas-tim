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
  const RULES_VERSION = "2026.12.24-r29";
  // Janela para ocorrências repetidas e pares sem vínculo (15 dias corridos, contando o primeiro). Provisória (D6).
  const REPEAT_WINDOW_DAYS = 15;
  // Pacote do Thalles feito até 3 dias antes do lançamento no Datasys: a janela da fidelização conta da data do
  // pacote (decisão do responsável, 22/12/2026). O mesmo limite está em both-local/audit_helpers.py.
  const PACKAGE_LEAD_DAYS = 3;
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
    portedGsm: ["portado", "gsmportado", "numerogsmportado", "msisdnportado", "numeroportado"],
    phone: ["telefone", "numerodetelefone", "numerocelular", "celular", "fone"],
    imei: ["imei", "imeiaparelho", "serial", "serialnumber", "numerodeserie", "serialaparelho"],
    // "Plano Operadora" (RelTotalAtivacoes) é o plano vendido; "Plano Antigo" é o plano anterior da linha e nunca o substitui.
    plan: ["nomedoplano", "nomeplano", "planohabilitacao", "planohabilita", "planooperadora", "planocontratado", "pacote", "oferta", "plano"],
    oldPlan: ["planoantigo", "planoanterior"],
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
      // Data e hora do lançamento (quando a coluna traz a hora): ordena ocorrências repetidas (regra 16).
      item.saleStamp = columns.date ? Thales().timestampOf({ raw: { "Data da Transação": raw[columns.date] } }) : "";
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
      // (ex.: GSM 11900004321 → 00004321, valores fictícios) ou o protocolo. Isso não é contrato CBCF:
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
      // Linha cortada pelo Excel: a operação com ";" ("migr_pre_cont_fat;trc_chip") quebra a linha em colunas e tudo
      // depois dela se perde (plano, datas, status e protocolo). O pacote existe, mas não dá para saber se foi aprovado.
      if (source === "Thalles" && values.length < headers.length && item.operation && !item.status && !item.saleDateISO && !item.createdDateISO) item.truncated = true;
      parsed.push(item);
    });
    return { rows: parsed, columns, headers, headerRow: rowOffset + headerMatrixIndex + 1, totalRead: parsed.length };
  }

  // Data do pacote cortado: o ID do pacote é sequencial, então vale a data do pacote anterior quando o seguinte confirma
  // a ordem. Serve só para achar a venda; o status continua desconhecido.
  function inferTruncatedDates(rows) {
    if (!rows.some(row => row.truncated)) return;
    const ordered = rows.map(row => ({ row, id: Number(digits(Thales().valueByHeader(row, "ID DO PACOTE"))) }))
      .filter(entry => entry.id > 0).sort((a, b) => a.id - b.id);
    const dateOf = entry => entry && !entry.row.truncated ? entry.row.createdDateISO || "" : "";
    ordered.forEach((entry, index) => {
      if (!entry.row.truncated) return;
      let before = index - 1, after = index + 1;
      while (before >= 0 && !dateOf(ordered[before])) before -= 1;
      while (after < ordered.length && !dateOf(ordered[after])) after += 1;
      const start = dateOf(ordered[before]), end = dateOf(ordered[after]);
      if (!start || !end || start > end) return;
      entry.row.createdDateISO = entry.row.saleDateISO = start;
      entry.row.dateInferred = true;
    });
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
  const plainText = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const historyOf = row => Match().rawField(row, ["Histórico de Alterações", "Historico de Alteracoes", "Histórico"]);

  // Regra 4 (gerência, 16/12/2026): pacote aprovado (green) sozinho NÃO prova o envio da documentação.
  // No relatório exportado do Thalles, a única evidência explícita é o "Histórico de Alterações":
  // "Documento liberado" (documentação aceita) ou "documento … não enviado". Cada alteração começa em
  // "alterado por … em DD/MM/AAAA HH:MM"; vale o registro de documentação mais recente.
  // Resultado: "enviada" | "nao_enviada" | "ambigua" (registros contraditórios sem ordem segura) | "sem_registro".
  // Número do contrato vazio ou preenchido NÃO é evidência de envio (não é usado aqui).
  function eventStamp(text) {
    const match = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\D{1,3}(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
    if (!match) return "";
    const year = match[3].length === 2 ? "20" + match[3] : match[3];
    return year + match[2].padStart(2, "0") + match[1].padStart(2, "0") + (match[4] || "0").padStart(2, "0") + (match[5] || "00") + (match[6] || "00");
  }
  function thallesDocumentationEvidence(row) {
    const text = plainText(historyOf(row)).replace(/\s+/g, " ").trim();
    if (!text) return "sem_registro";
    const events = text.split(/(?=alterad[oa] por\b)/).map((event, index) => {
      const released = /documentos? liberad/.test(event);
      const notSent = /document/.test(event) && /nao (?:foi |foram )?enviad/.test(event);
      return { index, stamp: eventStamp(event), kind: released && notSent ? "ambigua" : released ? "enviada" : notSent ? "nao_enviada" : "" };
    }).filter(event => event.kind);
    if (!events.length) return "sem_registro";
    if (events.some(event => event.kind === "ambigua")) return "ambigua";
    const kinds = new Set(events.map(event => event.kind));
    if (kinds.size === 1) return events[0].kind;
    // Registros nos dois sentidos: só decide com data/hora em todos e sem empate entre sentidos opostos.
    if (events.some(event => !event.stamp)) return "ambigua";
    const latestStamp = events.map(event => event.stamp).sort().pop();
    const latest = new Set(events.filter(event => event.stamp === latestStamp).map(event => event.kind));
    return latest.size === 1 ? [...latest][0] : "ambigua";
  }
  function documentationEvidenceOf(rows) {
    const values = rows.map(thallesDocumentationEvidence);
    if (!values.length) return "sem_registro";
    if (values.includes("nao_enviada")) return "nao_enviada";
    if (values.includes("ambigua")) return "ambigua";
    return values.every(value => value === "enviada") ? "enviada" : "sem_registro";
  }
  // Compatibilidade: usado pelos testes e pela descrição do resultado.
  const historyShowsDocumentNotSent = row => thallesDocumentationEvidence(row) === "nao_enviada";

  // Classe do status detalhado do Thalles. Só reprovação explícita (validação negada) é erro;
  // cancelamento ainda não tem regra da gerência (regra 18) e falha técnica não é decisão comercial:
  // os dois ficam pendentes. Status desconhecido, em análise ou vazio também ficam pendentes.
  const THALLES_REJECTION_CODES = ["red", "black", "cpfnotfound", "cpfnotmatch", "notsameperson", "notfacematch", "notcpfface"];
  function thallesStatusClass(row) {
    const status = clean(row?.status);
    if (!status) return "vazio";
    const code = normalize(status);
    const text = plainText(status);
    if (code.includes("green")) return "aprovado";
    if (/\b(sem|nao|nenhum[a]?)\s+(erro|falha|divergencia|reprovac)/.test(text)) return "desconhecido";
    if (/cancelad|cancelamento|canceled|cancelled/.test(text)) return "cancelado";
    if (/abandon/.test(text)) return "abandonado";
    if (THALLES_REJECTION_CODES.includes(code) || THALLES_REJECTION_CODES.some(item => item.length > 5 && code.startsWith(item)) ||
      /(^|[^a-z])(reprovad[oa]?|negad[oa]?|recusad[oa]?|invalid[oa]?|divergente)([^a-z]|$)/.test(text)) return "reprovado";
    if (/(^|[^a-z])(erro|falha|timeout|indisponivel)([^a-z]|$)/.test(text)) return "falha_tecnica";
    return "nao_aprovado";
  }
  function thallesValidationFailures(rows) {
    const failedRows = rows.filter(row => thallesStatusClass(row) === "reprovado");
    const documentStatuses = [...new Set(failedRows.filter(historyShowsDocumentNotSent).map(row => clean(row.status)))];
    const otherStatuses = [...new Set(failedRows.filter(row => !historyShowsDocumentNotSent(row)).map(row => clean(row.status)))];
    return [
      ...documentStatuses.map(status => "Documentação não enviada (registrada no Thalles; pacote " + status + ")"),
      ...otherStatuses.map(status => "Pacote reprovado no Thalles: status " + status)
    ];
  }
  const isGreen = row => normalize(row?.status).includes("green");

  // Regra 16 (ocorrência mais atual): pacotes do MESMO protocolo/Ordem Siebel com o mesmo item
  // (operação, plano, IMEI, serial do acessório, GSM e CPF) são reenvios da mesma venda: vale o pacote
  // mais recente (Data de Criação/Data da Transação com hora); os anteriores ficam como evidência.
  // Decisão do responsável (22/12/2026): pacote liberado (green) vale mesmo com outro reprovado depois dele, porque o
  // liberado é o que a TIM paga. Só o cancelamento posterior continua decidindo (regra 18, aguardando a gerência).
  // Sem data/hora que permita ordenar pacotes não liberados, nenhum é descartado e a venda fica para conferência.
  function packageRecency(row) {
    for (const header of ["Data de Criação", "Data da Última Modificação do Status", "Data da Transação"]) {
      const value = Thales().valueByHeader(row, header);
      if (value === undefined || value === null || value === "") continue;
      const stamp = Thales().timestampOf({ raw: { "Data da Transação": value } });
      if (stamp) return stamp;
    }
    return "";
  }
  function selectEffectivePackages(rows, dsRows = []) {
    const groups = new Map();
    rows.forEach(row => {
      const key = [normalize(row.operation), normalize(row.plan), row.imeiKey || "", row.accessorySerialKey || "", row.gsmKey || "", row.cpfCnpjKey || ""].join("|");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const effective = [], superseded = [];
    let undetermined = false;
    groups.forEach(entries => {
      if (entries.length < 2) return effective.push(...entries);
      const stamps = entries.map(packageRecency);
      const latest = [...stamps].sort().pop();
      const greens = entries.filter(isGreen);
      const cancelledLast = entries.some((row, index) => thallesStatusClass(row) === "cancelado" && (!stamps[index] || stamps[index] === latest));
      if (greens.length && !cancelledLast) {
        // Entre os liberados, o mais recente; no empate, o da última linha do relatório.
        const best = greens.reduce((a, b) => packageRecency(b) >= packageRecency(a) ? b : a);
        return entries.forEach(row => (row === best ? effective : superseded).push(row));
      }
      if (stamps.some(stamp => !stamp) || stamps.filter(stamp => stamp === latest).length > 1) {
        undetermined = true;
        return effective.push(...entries);
      }
      entries.forEach((row, index) => (stamps[index] === latest ? effective : superseded).push(row));
    });
    // Pacote com plano errado no mesmo protocolo: com um liberado da mesma linha e tipo que bate com o plano do Datasys,
    // o que não bate foi corrigido e não decide a venda. Só para plano e Fibra (produto tem IMEI/serial próprio).
    const dsPlans = dsRows.map(row => clean(row.plan)).filter(Boolean);
    const matchesPlan = row => Boolean(clean(row.plan)) && dsPlans.some(plan => Match().plansCompatible(plan, row.plan));
    const kindOf = row => row.productEvidenceOnly || row.imeiKey || row.accessorySerialKey ? "" : eligibleKindOf([row]);
    const right = dsPlans.length ? effective.filter(row => isGreen(row) && ["plano", "fibra"].includes(kindOf(row)) && matchesPlan(row)) : [];
    const wrong = effective.filter(row => clean(row.plan) && !matchesPlan(row) && thallesStatusClass(row) !== "cancelado" && right.some(good =>
      kindOf(good) === kindOf(row) && good.gsmKey === row.gsmKey && good.cpfCnpjKey === row.cpfCnpjKey));
    return { effective: effective.filter(row => !wrong.includes(row)), superseded: superseded.concat(wrong), undetermined };
  }

  function compareOperationFields(datasysRows, thallesRows) {
    const M = Match();
    const isPortability = item => M.isPortabilityOperation(item);
    const portabilityRows = datasysRows.filter(isPortability);
    const portabilityMissingPortedGsm = portabilityRows.some(item => !item.portedGsmKey);
    const gsmEntries = datasysRows.map(item => ({
      value: isPortability(item) ? item.portedGsmKey : item.gsmKey,
      kind: isPortability(item) ? "GSM Portado" : "GSM"
    })).filter(item => item.value);
    // Na portabilidade o pacote pode trazer o número portado ou o provisório da venda: os dois são a mesma linha.
    const provisionalToPorted = new Map(portabilityRows.filter(item => item.gsmKey && item.portedGsmKey).map(item => [item.gsmKey, item.portedGsmKey]));
    const lineOf = value => provisionalToPorted.get(value) || value;
    const dsGsms = [...new Set(gsmEntries.map(item => lineOf(item.value)))];
    const thallesGsms = [...new Set(thallesRows.map(item => item.gsmKey).filter(Boolean).map(lineOf))];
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
    // Também não diverge: nome genérico no Datasys contido no nome do Thalles ("TIM CONTROLE" × "TIM Controle Smart"),
    // Fibra com a mesma velocidade ("600M M 24" × "600M 24-2") e grupo com pacotes do titular e dos dependentes em
    // que o plano do Datasys aparece em algum pacote.
    const planVersionDiffers = planStatus === "diverge" &&
      dsPlanNames.length > 0 && dsPlanNames.every(left => thPlanNames.some(right => M.plansCompatible(left, right)));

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
    // Migração é só do pré-pago para um plano; de um plano para outro é troca de plano/upgrade (Plano Antigo decide).
    const byPrevious = relevant.map(M.operationByPreviousPlan);
    if (byPrevious.includes("troca")) return "Troca de plano";
    if (byPrevious.includes("migracao")) return "Migração pré-pago → pós-pago";
    if (kinds.some(kind => kind.planChange)) return "Troca de plano";
    if (relevant.some(M.isPrepaidToPostpaidMigration)) return "Migração pré-pago → pós-pago";
    if (kinds.some(kind => kind.migration)) return "Migração de plano";
    if (kinds.some(kind => kind.activation)) return "Ativação de plano";
    return "Não classificada — análise manual";
  }
  // Tipo da operação de plano para comparar pacote e venda: linha nova (ativação/portabilidade) ou linha que muda de
  // plano (migração e troca se confundem entre os dois sistemas). Vazio = não identificado.
  function planOperationType(rows) {
    const label = classifyPrimaryOperation(rows);
    if (/^(Ativação|Portabilidade)/.test(label)) return "nova";
    return /^(Migração|Troca de plano)/.test(label) ? "troca" : "";
  }
  const samePlanOperation = (left, right) => {
    const a = planOperationType(left), b = planOperationType(right);
    return !a || !b || a === b;
  };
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
    const allThRows = thallesRows || [];
    // Reenvio do mesmo pacote no mesmo protocolo: só o mais recente decide (os anteriores ficam como evidência).
    const packageSelection = allThRows.length > 1 ? selectEffectivePackages(allThRows, dsRows) : { effective: allThRows, superseded: [], undetermined: false };
    // Dependentes no mesmo protocolo da venda, sem lançamento próprio no Datasys: contam junto com ela (decisão do
    // responsável, 24/12/2026). O pacote da linha lançada decide; os outros ficam registrados na venda.
    const saleLines = new Set(dsRows.flatMap(row => [row.gsmKey, row.portedGsmKey]).filter(Boolean));
    const ownLine = packageSelection.effective.filter(row => !row.gsmKey || saleLines.has(row.gsmKey));
    const companions = saleLines.size && ownLine.some(row => row.gsmKey)
      ? packageSelection.effective.filter(row => !ownLine.includes(row) && M.isDependentPlan(row) &&
        dsRows.some(sale => sale.cpfCnpjKey && sale.cpfCnpjKey === row.cpfCnpjKey)) : [];
    const thRows = packageSelection.effective.filter(row => !companions.includes(row));
    const primaryRows = dsRows.length ? dsRows : thRows;
    const linkedRows = dsRows.concat(thRows);
    const transactionMatched = Boolean(dsRows.length && thRows.length && mergeMethod !== "unmatched");
    // Troca de chip feita junto com a venda (attachChipSwapEvidence): o registro da troca de chip só comprova a
    // venda; a operação, o produto e o CBCF vêm do outro sistema, e os campos não são comparados com ele.
    const chipOnly = rows => rows.length > 0 && rows.every(row => row.chipSwapEvidence === true);
    const chipSwapSide = chipOnly(dsRows) ? "datasys" : chipOnly(thRows) ? "thalles" : "";
    const classRows = chipSwapSide === "datasys" ? thRows : primaryRows;
    const fieldChecks = dsRows.length && !chipSwapSide ? compareOperationFields(dsRows, thRows) : null;
    const errors = [];
    let documentation = { required: false, types: [], contract: "", found: false, missing: false, ambiguous: false };
    if (dsRows.length) {
      // Regra 2.4: o número do contrato do Datasys ausente no Thalles é conferido em todo o relatório. Desde a decisão
      // de 17/12/2026, pacote green sem contrato e contrato ausente em todo o Thalles é erro "Contrato não gerado no
      // Thalles" (markMissingRecordErrors); pacote com outro número de contrato fica pendente para conferência.
      // "Documentação não enviada" só com registro explícito no Thalles (thallesValidationFailures).
      documentation = M.evaluateThallesDocumentation(dsRows, thallesContracts || thallesUniverse || thRows);
      // Fibra (ATIVAÇÃO LIVE TIM): o pacote de Fibra do Thalles (ativ_fibra_pf) não traz o número do contrato
      // da Fibra. Decisão do responsável (17/12/2026): venda de Fibra vinculada ao pacote de Fibra estava correta
      // e não fica pendente só por isso; o pacote green e o CBCF (consulta pelo CPF) decidem.
      if (documentation.missing && transactionMatched && documentation.types.every(type => type === "Fibra") &&
        thRows.some(M.isFiberSale)) {
        documentation = { ...documentation, missing: false, fiberPackageEvidence: true };
      }
    }
    // Regra 2.1: dependente vinculado com nome de plano diferente entre as fontes não é reprovado só por isso.
    // Vínculo pelo protocolo/Ordem Siebel com GSM ou CPF/CNPJ iguais nas duas fontes comprova a correspondência:
    // a venda segue o fluxo normal e o detalhe registra a diferença de nomenclatura. Sem essa prova, fica pendente.
    const dependentGroup = dsRows.some(M.isDependentPlan);
    const protocolLinked = ["transaction", "transaction_group"].includes(mergeMethod);
    const sharedDocument = dsRows.some(row => row.cpfCnpjKey && thRows.some(other => other.cpfCnpjKey === row.cpfCnpjKey));
    let planNamingDiffers = false, planNamingNote = false, planDiffersAccepted = false;
    if (fieldChecks && transactionMatched) {
      if (fieldChecks.gsmStatus === "diverge") errors.push("GSM diverge entre Datasys e Thalles");
      if (fieldChecks.planStatus === "diverge" && dependentGroup) {
        if (protocolLinked && fieldChecks.gsmStatus !== "diverge" && (fieldChecks.gsmStatus === "confere" || sharedDocument)) planNamingNote = true;
        else planNamingDiffers = true;
      }
      // Decisão do responsável (20/12/2026): plano diferente entre Datasys e Thalles na venda vinculada não reprova,
      // nem com nome diferente (ex.: Controle Plus × Controle Premium) nem com número diferente (ex.: Fibra 1GB × 600M).
      // A diferença fica registrada no motivo; o vínculo, o pacote e o CBCF decidem.
      else if (fieldChecks.planStatus === "diverge") planDiffersAccepted = true;
      if (fieldChecks.deviceSerialStatus === "diverge") errors.push("IMEI do aparelho diverge entre Datasys e Thalles");
      if (fieldChecks.accessorySerialStatus === "diverge") errors.push("Serial do acessório TIM diverge entre Datasys e Thalles");
    }
    const datasysDocuments = new Set(dsRows.map(item => item.cpfCnpjKey).filter(Boolean));
    const thallesDocuments = new Set(thRows.map(item => item.cpfCnpjKey).filter(Boolean));
    if (transactionMatched && datasysDocuments.size && thallesDocuments.size && ![...datasysDocuments].some(value => thallesDocuments.has(value))) {
      errors.push("CPF/CNPJ do cliente diverge entre Datasys e Thalles");
    }
    // Pacotes repetidos sem data/hora para definir o mais recente: a reprovação pode ser do pacote antigo; fica pendente.
    if (!packageSelection.undetermined) errors.push(...thallesValidationFailures(thRows));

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
    const products = classRows.filter(row => !row.productEvidenceOnly && M.isDeviceOrAccessorySale(row));
    const productCategories = new Set(products.map(row => row.itemCategory || M.itemCategory(row)));
    // Regra 2.12: aparelho + acessório TIM no mesmo pedido conta uma vez, sem interpretação definitiva.
    const productBundle = productCategories.has("aparelho") && productCategories.has("acessorio_tim");
    // Regra 2.13: produto vendido na base = aparelho/acessório TIM sem operação de plano no protocolo.
    const baseProduct = products.length > 0 && products.every(row => !row.productWithPlanOperation && !M.isPlanSaleOperation(row) &&
      !M.isPrepaidDiversosDevice(row));
    // Produtos do pedido: as linhas do Datasys (com descrição); só o Thalles quando a venda não está no Datasys.
    const productList = uniqueValues((dsRows.length ? dsRows : thRows).filter(row => !row.productEvidenceOnly && M.isDeviceOrAccessorySale(row)), row =>
      [row.itemCategory || M.itemCategory(row), clean(row.productDescription) || clean(row.productCode)].filter(Boolean).join(": "));
    const eligibleKind = eligibleKindOf(classRows);
    const cbcfRequired = M.groupRequiresCbcf(classRows);
    const confirmPlan = M.groupPlanToConfirm(classRows);
    // Produto vendido pela Fibra: a fidelização fica no contrato da Fibra, que só é achado pelo CPF/CNPJ.
    const fiberLine = products.some(M.isFiberLineProduct);
    const thallesStatuses = thRows.reduce((acc, row) => {
      const status = clean(row.status) || "Não informado";
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});
    const thallesGreenCount = thRows.filter(isGreen).length;
    const duplicateConflict = thRows.some(row => row.duplicateConflict);
    const primaryOperation = classifyPrimaryOperation(classRows);
    // Troca de plano/upgrade no Datasys com pacote de migração no Thalles: mesma operação (o contrato registra migração).
    const contractShowsMigration = primaryOperation === "Troca de plano" && dsRows.length > 0 &&
      thRows.some(row => M.operationKinds(row).migration);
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
    if (chipSwapSide) fullMatchType += chipSwapSide === "thalles"
      ? "; venda feita com troca de chip: o pacote de troca de chip do Thalles (mesma linha) comprova a venda"
      : "; venda feita com troca de chip: o lançamento de troca de chip no Datasys (mesma linha) é o lançamento da venda";
    const packageIdOf = row => clean(Thales().valueByHeader(row, "ID DO PACOTE")) || ("linha " + (row.sheetRow || row.sourceRow || "?"));
    if (packageSelection.superseded.length) {
      fullMatchType += "; pacote reenviado no mesmo protocolo: vale o liberado que bate com a venda ou, sem liberado, o mais recente (" + thRows.map(packageIdOf).join(", ") +
        "); outro(s) preservado(s) como evidência: " + packageSelection.superseded.map(row => packageIdOf(row) + " (" + (clean(row.status) || "sem status") + ")").join(", ");
    }
    if (companions.length) fullMatchType += "; vendido junto com " + companions.length + " dependente(s), no mesmo protocolo e sem lançamento próprio no Datasys: " +
      companions.map(row => packageIdOf(row) + " (" + (clean(row.status) || "sem status") + ")").join(", ");
    if (packageSelection.undetermined) fullMatchType += "; vários pacotes do mesmo item no protocolo sem data/hora para definir o mais recente — conferir";
    // Regra 4: evidência de documentação nos pacotes que decidem a venda.
    const documentationRows = thRows.filter(row => !row.productEvidenceOnly);
    const documentationEvidence = thRows.length ? documentationEvidenceOf(documentationRows.length ? documentationRows : thRows) : "";
    const statusClasses = thRows.map(thallesStatusClass);
    // Regra 3 / item F: só o aparelho PRÉ-PAGO da aba Diversos dispensa Thalles e CBCF; aparelho da aba Diversos
    // sem indicação de pré-pago segue a regra de aparelho (nunca aprovado sem pacote, nunca erro só por isso).
    const diversosWithoutPrepaid = products.some(row => M.isDiversosDeviceRow(row) && !M.isPrepaidDiversosDevice(row));
    if (diversosWithoutPrepaid) fullMatchType += "; aparelho da aba Diversos sem indicação de pré-pago: segue a regra de aparelho (a exceção da regra 2.3 vale só para pré-pago)";
    const saleStamp = (dsRows.length ? dsRows.map(row => row.saleStamp) : thRows.map(packageRecency)).filter(Boolean).sort().pop() || "";
    // Regra 18: cancelamento e reativação ainda não têm regra comercial; ficam pendentes, sem reprovação.
    const primaryText = classRows.map(row => plainText([row.operation, row.modality, row.orderType].join(" "))).join(" ");
    const pendingCommercialRule = /cancelament|cancelad/.test(primaryText) ? "cancelamento" : /reativ/.test(primaryText) ? "reativacao" : "";
    if (dsDates.length === 1 && thDates.length && !thDates.includes(dsDates[0])) fullMatchType += "; data no Thalles (" + thDates.join(", ") + ") difere da data da venda no Datasys";

    const result = {
      id,
      rulesVersion: RULES_VERSION,
      protocol: displayRow.transactionId || displayRow.saleId || (other && (other.transactionId || other.saleId)) || "",
      // Venda lançada no Datasys só como troca de chip: a operação da venda é a do pacote do Thalles.
      operation: (chipSwapSide === "datasys" && clean(thRows[0].operation)) || displayRow.operation || displayRow.modality || (other && other.operation) || "",
      datasysChipOperation: chipSwapSide === "datasys" ? clean(dsRows[0].operation || dsRows[0].modality) || undefined : undefined,
      primaryOperation,
      contractShowsMigration: contractShowsMigration || undefined,
      chipSwapEvidence: chipSwapSide || undefined,
      eligibleKind,
      fiberLine: fiberLine || undefined,
      productSale: products.length > 0,
      provisional: !transactionMatched,
      transactionMatched,
      portability: dsRows.some(M.isPortabilityOperation),
      portedGsm: dsRows.map(item => item.portedGsmKey).find(Boolean) || "",
      gsm: displayRow.gsmKey || clean(displayRow.gsm) || "Não informado",
      gsmMissing: !gsmRows.length,
      contract: contractValues.length === 1 ? contractValues[0] : "",
      // Fibra é consultada no CBCF pelo CPF: número de contrato diferente entre as fontes não impede a consulta.
      contractAmbiguous: contractValues.length > 1 && eligibleKind !== "fibra" && !fiberLine,
      contractReportedAsLine: uniqueValues(dsRows, item => item.contractNotContract ? digits(item.contractReported) : ""),
      cpfCnpj: documentValues.length === 1 ? documentValues[0] : "",
      cpfCnpjAmbiguous: documentValues.length > 1 || linkedRows.some(item => item.cpfCnpjAmbiguous),
      // Regra 2.17: a loja não vende para CNPJ; o registro não é tratado como venda normal de CPF.
      cnpjSale: linkedRows.some(item => item.cnpjSale === true) || documentValues.some(value => value.length === 14),
      saleDate: saleDates.length === 1 ? saleDates[0] : "",
      saleDateAmbiguous: saleDates.length > 1,
      saleStamp,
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
      planDiffersAccepted: planDiffersAccepted || undefined,
      planDiffersDetail: planDiffersAccepted ? [uniqueValues(dsRows, item => clean(item.plan)).join(", "), uniqueValues(thRows, item => clean(item.plan)).join(", ")] : undefined,
      serialType: products.map(item => item.serialType).find(type => type && type !== "unidentified") ||
        primaryRows.map(item => item.serialType).find(type => type && type !== "unidentified") || "unidentified",
      plan: firstNamed(classRows, "plan", "") || firstNamed(primaryRows, "plan", "") || (other && other.plan) || "",
      mergeMethod,
      fallbackEvidence: fallback ? fallback.evidence : undefined,
      sourceRows: {
        datasys: dsRows.map(item => item.sourceRow).filter(Number.isInteger),
        thalles: allThRows.map(item => item.sourceRow).filter(Number.isInteger)
      },
      supersededPackages: packageSelection.superseded.map(row => ({ packageId: packageIdOf(row), status: clean(row.status), sourceRow: row.sourceRow })),
      packageOrderUndetermined: packageSelection.undetermined || undefined,
      documentationEvidence,
      // Regra 4: o que comprova o envio da documentação nesta auditoria (definido em runAudit).
      documentationPolicy: DEFAULT_DOCUMENTATION_POLICY,
      thallesCancelled: statusClasses.includes("cancelado") || undefined,
      thallesTechnicalFailure: statusClasses.includes("falha_tecnica") || undefined,
      companionPackages: companions.length ? companions.map(row => ({ packageId: packageIdOf(row), status: clean(row.status), sourceRow: row.sourceRow })) : undefined,
      thallesTruncated: thRows.some(row => row.truncated) || undefined,
      diversosWithoutPrepaid: diversosWithoutPrepaid || undefined,
      pendingCommercialRule: pendingCommercialRule || undefined,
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
      groupTransaction: (dsRows[0] || thRows[0] || {}).transactionKey && (dsRows.length + thRows.length) > 1 ? (dsRows[0] || thRows[0]).transactionKey.replace(/^linha:(\d+):.*$/, "$1") : "",
      cbcfRequired,
      ...(confirmPlan && !fiberLine ? { confirmPlan: true } : {}),
      greenConfirmed: thRows.length > 0 && thallesGreenCount === thRows.length,
      // Regra 4: pacote green cujo registro de documentação mais recente é "não enviado" contradiz a aprovação;
      // fica pendente para conferência (não é aprovado nem reprovado). Pacote reprovado com o mesmo registro é erro.
      documentNotSentGreen: thRows.some(row => isGreen(row) && thallesDocumentationEvidence(row) === "nao_enviada"),
      cbcf: cbcfRequired ? "pending" : "na",
      cbcfSaleCheck: cbcfRequired ? { status: "pending", label: "Aguardando consulta CBCF" } : { status: "not_required", label: "CBCF não exigido para esta venda" },
      source
    };
    // Linhas de origem para a conclusão de registros sem par (não serializadas).
    Object.defineProperty(result, "__dsRows", { value: dsRows, enumerable: false, configurable: true });
    Object.defineProperty(result, "__thRows", { value: thRows, enumerable: false, configurable: true });
    return result;
  }

  // Titular e dependentes vendidos juntos: no Thalles as linhas vão no mesmo protocolo; no Datasys cada linha tem o próprio
  // pedido (e só uma fica com o protocolo). Cada venda do Datasys recebe o pacote da sua linha (GSM ou número portado).
  // Pacote de linha sem venda própria continua no protocolo (ver companions em buildResult).
  function splitProtocolByLine(datasys, thalles) {
    const M = Match();
    const linesOf = row => [row.gsmKey, row.portedGsmKey].filter(Boolean);
    // O pacote do titular pode trazer aparelho ou acessório; só muda de grupo o pacote de plano puro ou de dependente.
    const canMove = row => M.isDependentPlan(row) || (!row.imeiKey && !row.accessorySerialKey && eligibleKindOf([row]) === "plano");
    const byProtocol = new Map();
    thalles.filter(row => row.transactionKey && row.gsmKey && row.cpfCnpjKey && clean(row.plan) && !row.productEvidenceOnly && !M.isFiberSale(row)).forEach(row => {
      if (!byProtocol.has(row.transactionKey)) byProtocol.set(row.transactionKey, []);
      byProtocol.get(row.transactionKey).push(row);
    });
    const shared = [...byProtocol].filter(([, rows]) => new Set(rows.map(row => row.gsmKey)).size > 1);
    if (!shared.length) return;
    const salesByLine = new Map();
    datasys.filter(row => !row.chipSwapEvidence && M.isPlanSaleOperation(row)).forEach(row => new Set(linesOf(row)).forEach(line => {
      if (!salesByLine.has(line)) salesByLine.set(line, []);
      salesByLine.get(line).push(row);
    }));
    const protocols = new Set(thalles.map(row => row.transactionKey).filter(Boolean));
    shared.forEach(([protocol, rows]) => {
      new Set(rows.map(row => row.gsmKey)).forEach(line => {
        const packages = rows.filter(row => row.gsmKey === line);
        if (!packages.every(canMove)) return;
        const days = row => (Date.parse(row.saleDateISO) - Date.parse(packages[0].saleDateISO || packages[0].createdDateISO)) / 86400000;
        const sales = (salesByLine.get(line) || []).filter(row => row.cpfCnpjKey === packages[0].cpfCnpjKey && Math.abs(days(row)) <= PACKAGE_LEAD_DAYS);
        if (sales.length !== 1 || sales[0].transactionKey === protocol || protocols.has(sales[0].transactionKey)) return;
        const key = "linha:" + protocol + ":" + line;
        [sales[0], ...packages].forEach(row => { row.transactionKey = key; });
      });
    });
  }

  // Cruza os registros Datasys e Thalles. Cada protocolo/Siebel vira uma única venda.
  function compareReports(datasysRows, thallesRows) {
    const M = Match();
    const datasys = Array.isArray(datasysRows) ? datasysRows : [];
    const thalles = Array.isArray(thallesRows) ? thallesRows : [];
    splitProtocolByLine(datasys, thalles);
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

    // Grupos Datasys por protocolo/Siebel. Sem protocolo, aparelho e acessório TIM do mesmo pedido (mesmo
    // número de pedido, cliente e data) formam uma única operação (regra 12: não contar cada item);
    // as demais linhas sem protocolo ficam isoladas.
    const groups = [];
    const groupByKey = new Map();
    const orderKeyOf = row => {
      const order = digits(row.saleId);
      if (!order || !M.isDeviceOrAccessorySale(row) || !(row.cpfCnpjKey || row.gsmKey) || !row.saleDateISO) return "";
      return "pv:" + order + "|" + (row.cpfCnpjKey || row.gsmKey) + "|" + row.saleDateISO;
    };
    datasys.forEach((row, index) => {
      const key = row.transactionKey || orderKeyOf(row);
      if (key) {
        if (!groupByKey.has(key)) {
          const group = { key: row.transactionKey ? key : "", orderKey: row.transactionKey ? "" : key, indexes: [] };
          groupByKey.set(key, group);
          groups.push(group);
        }
        groupByKey.get(key).indexes.push(index);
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
      } else if (group.orderKey && dsRows.length > 1 && group.indexes.every(index => fallbackMatches.has(index) && !usedThalles.has(fallbackMatches.get(index).index))) {
        // Pedido sem protocolo (aparelho + acessório): cada item precisa do próprio vínculo alternativo único.
        const itemMatches = group.indexes.map(index => fallbackMatches.get(index));
        thIndexes = [...new Set(itemMatches.map(item => item.index))];
        fallback = itemMatches[0];
        mergeMethod = fallback.matchMethod || "customer_gsm_unique";
        matchType = "Pedido sem protocolo com " + dsRows.length + " itens; cada item vinculado por vínculo alternativo único (" +
          [...new Set(itemMatches.map(item => item.matchMethod))].join(", ") + ")";
      } else {
        matchType = group.key ? "Protocolo/Siebel sem correspondência no Thalles"
          : group.orderKey && dsRows.length > 1 ? "Pedido sem protocolo com " + dsRows.length + " itens (aparelho + acessório) — pendente de vínculo"
          : "Sem identificador transacional comum — pendente de vínculo";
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
    no_fidelity_on_sale_date: "Resultado CBCF de versão anterior — reconsultar",
    fidelity_cancelled: "Fidelização criada no prazo e depois cancelada — regra aguardando a gerência",
    contract_cancelled: "PROBLEMA: linha desativada no CBCF",
    fiber_document_not_found: "Fibra: nenhum contrato pelo CPF — consultar de novo"
  };
  // Venda exigida no CBCF que ainda não pode ser enviada (motivo explícito em vez de "aguardando" sem fim).
  const CBCF_BLOCKED_LABELS = {
    sem_identificador: "Sem GSM/CPF válido para a consulta CBCF",
    data_invalida: "Data da venda inválida — não é possível consultar o CBCF"
  };
  const CBCF_ERROR_LABELS = {
    no_contract_found: "Erro de fidelidade — sem contrato no CBCF (GSM e CPF)",
    no_fidelity_rows: "Erro de fidelidade — Fidelidade não criada",
    no_fidelity_in_window: "Erro de fidelidade — não criada em até 15 dias",
    fidelity_reason_incompatible: "Erro de fidelidade — só benefício/motivo incompatível em até 15 dias",
    line_not_found: "Linha não localizada no CBCF"
  };
  const DATASYS_ONLY_LABELS = {
    plano_express_fit: "Aprovada — Express/Controle Fit (sem Thalles e CBCF)",
    aparelho_pre_diversos: "Aprovada — aparelho pré da aba Diversos (sem Thalles e CBCF)"
  };

  // Regra 4: o que comprova o envio da documentação do pacote do Thalles.
  // "estrita" (padrão): só o registro explícito no histórico do Thalles ("Documento liberado"); pacote green
  //   sozinho NÃO prova o envio e a venda fica pendente.
  // "green_comprova": decisão registrada da gerência de aceitar o pacote green como prova do envio.
  // Não é escolha do sistema: muda só por ação do usuário, fica gravada na auditoria e aparece no relatório.
  const DOCUMENTATION_POLICIES = ["estrita", "green_comprova"];
  const DEFAULT_DOCUMENTATION_POLICY = "green_comprova";
  const TRUNCATED_LABEL = "Pacote cortado no arquivo do Thalles — importar o arquivo original";
  const UNMATCHED_PENDING_LABELS = {
    fora_periodo_thalles: "Fora do período do Thalles",
    pacote_vinculado_outra_venda: "Pacote do cliente vinculado a outra venda",
    pacote_cortado_arquivo: TRUNCATED_LABEL,
    nao_classificada_sem_pacote: "Operação não classificada — análise manual",
    possivel_pacote_repetido: "Possível pacote repetido de venda já vinculada — conferir",
    pacote_candidato: "Pendente de vínculo — pacote candidato no Thalles (conferir)",
    pacote_nao_aprovado_sem_venda: "Pacote não aprovado no Thalles e sem venda no Datasys — conferir",
    pacote_falha_tecnica_sem_venda: "Falha técnica no Thalles e sem venda no Datasys — conferir"
  };
  // Regra 16: ocorrências repetidas sem prova de que são a mesma venda ficam pendentes; a mais recente é indicada.
  function duplicateLabel(row) {
    if (row.possibleDuplicateLatest === true) return "Possível venda repetida — ocorrência mais recente (conferir)";
    if (row.possibleDuplicateLatest === false) return "Possível venda repetida — ocorrência anterior (conferir)";
    return "Possível venda repetida — conferir";
  }

  // Resultado visível de uma venda (regras oficiais da gerência, PRINCIPIOS/REGRAS_AUDITORIA_GERENCIA.md, e
  // regras confirmadas na missão de 16/12/2026). A ordem das verificações define a precedência. APROVADO só com
  // todos os requisitos comprovados; ERRO só com irregularidade comprovada; o resto é PENDENTE (não é reprovação).
  function resultState(row, cbcfByGsm = {}) {
    const M = Match();
    // Auditoria reaberta com regras anteriores: mostra o resultado gravado na época (histórico preservado).
    if (row.useFrozenState && row.frozenState && row.frozenState.category) {
      return { ...row.frozenState, frozen: true };
    }
    const pending = label => ({ label, className: "pending", released: false, category: "pending" });
    // Regra 2.17: a loja não vende para CNPJ; nunca é tratado como venda normal de CPF.
    if (row.cnpjSale) return pending("Venda para CNPJ — aguardando classificação da gerência");
    // Regra 18: cancelamento e reativação ainda sem regra comercial: pendentes, nunca erro nem aprovação.
    if (row.pendingCommercialRule === "cancelamento") return pending("Cancelamento — regra comercial aguardando a gerência");
    if (row.pendingCommercialRule === "reativacao") return pending("Reativação — regra comercial aguardando a gerência");
    // Venda duplicada (mesmo cliente, operação, plano e aparelho em até 15 dias, protocolo diferente): só uma
    // ocorrência é auditada; as outras ficam marcadas e não contam como venda válida.
    if (row.duplicateOccurrence === true) return { label: "Venda duplicada", className: "error", released: false, category: "error" };
    // Regras 2.2 e 2.3: Express/Controle Fit e aparelho pré da aba Diversos contam sem Thalles e CBCF.
    if (row.auditPath === "datasys_only") {
      if (row.sharedOrderWithProduct) return pending("Pedido com outro produto — contagem aguardando a gerência");
      return { label: DATASYS_ONLY_LABELS[row.datasysOnlyReason] || "Aprovada na auditoria", className: "ok", released: true, category: "released" };
    }
    // Item C: pacote cancelado no Thalles não é erro; a regra de cancelamento aguarda a gerência.
    if (row.thallesCancelled) return pending("Pacote cancelado no Thalles — regra de cancelamento aguardando a gerência");
    if ((row.errors || []).length) {
      const errorText = row.errors.map(normalize).join("|");
      const label = row.unmatchedConclusion === "nao_lancada_datasys" ? "Não lançada no Datasys"
        // Venda sem pacote no Thalles é documentação não enviada (decisão do responsável, 26/12/2026).
        : row.unmatchedConclusion === "sem_pacote_thalles" ? "Documentação não enviada"
        : errorText.includes("contratonaogeradonothalles") ? "Contrato não gerado no Thalles"
        // Pacote red no Thalles é anomalia definitiva, com ou sem registro de documentação (decisão do responsável, 24/12/2026).
        // Pacote black é fraude (responsável, 24/12/2026).
        : /(status|pacote)black(\||$)/.test(errorText) ? "Fraude no Thalles"
        : /(status|pacote)red(\||$)/.test(errorText) ? "Anomalia definitiva no Thalles"
        : errorText.includes("documentacaonaoenviada") ? "Documentação não enviada"
        : errorText.includes("pacotereprovadonothalles") ? "Pacote reprovado no Thalles" : "Reprovada na auditoria";
      return { label, className: "error", released: false, category: "error" };
    }
    const saleCheckStatus = row.cbcfSaleCheck?.status;
    // Ausência de fidelização comprovada (consulta completa). Aparelho + acessório no mesmo pedido não
    // recebe erro de fidelidade enquanto a gerência não definir o produto principal (regra 2.12).
    // Produto lançado num plano e a linha era de outro no dia da venda: erro, mesmo com o produto
    // fidelizado (decisão do responsável, 24/12/2026). Linha desativada continua pendente, com o problema escrito.
    const linePlan = M.linePlanCheck(row);
    if (linePlan?.status === "different" && (row.cbcfRequired || linePlan.exempt) && saleCheckStatus !== "contract_cancelled") {
      return { label: !linePlan.exempt && M.isFidelityNotCreatedStatus(saleCheckStatus) ? "Plano lançado errado e produto sem fidelidade" : "Plano lançado errado", className: "error", released: false, category: "error" };
    }
    if (row.cbcfRequired && M.isFidelityNotCreatedStatus(saleCheckStatus) && !row.productBundle) {
      const missing = ["no_contract_found", "line_not_found"].includes(saleCheckStatus);
      const missingFiber = missing && (row.eligibleKind === "fibra" || row.fiberLine === true);
      const productOnly = !missing && ["aparelho", "acessorio_tim"].includes(row.eligibleKind);
      return { label: (missingFiber && "Fibra não localizada no CBCF") || (productOnly && "Produto sem fidelidade") || CBCF_ERROR_LABELS[saleCheckStatus] || "Erro de fidelidade — Fidelidade não criada", className: "error", released: false, category: "error" };
    }
    if (row.duplicateConflict) return pending("Revisão manual de duplicidade");
    // Possível venda repetida (mesmo cliente, operação e plano em até 15 dias, protocolos diferentes): cada
    // lançamento com a própria evidência é avaliado normalmente; a repetição fica só como aviso no motivo
    // (decisão do responsável, 17/12/2026: as duplicidades conferidas eram vendas legítimas).
    if (row.packageOrderUndetermined) return pending("Pacotes repetidos no Thalles sem data/hora para definir o mais recente — conferir");
    const thallesWaived = row.thallesWaived === "fibra_sem_pacote";
    if (row.transactionMatched !== true && row.unmatchedConclusion === "dependente_no_titular") {
      return { label: "Aprovada — dependente no pacote do titular", className: "ok", released: true, category: "released" };
    }
    if (row.transactionMatched !== true && !thallesWaived) {
      if (row.unmatchedConclusion === "sem_pacote_produto_base") {
        return pending(row.diversosWithoutPrepaid
          ? "Aparelho da aba Diversos sem indicação de pré-pago e sem pacote no Thalles — conferir"
          : "Produto da base sem pacote no Thalles — regra a confirmar");
      }
      if (UNMATCHED_PENDING_LABELS[row.unmatchedConclusion]) return pending(UNMATCHED_PENDING_LABELS[row.unmatchedConclusion]);
      return pending(row.gsmMissing ? "Sem vínculo e sem GSM" : "Pendente de vínculo");
    }
    // Identificador da consulta CBCF: o GSM para linha móvel; o CPF para Fibra (regra 15). Venda que não vai
    // ao CBCF (dependente) não precisa de GSM depois do vínculo.
    if (row.cbcfRequired && (row.eligibleKind === "fibra" || row.fiberLine === true)) {
      if (![11, 14].includes(digits(row.cpfCnpj).length) || row.cpfCnpjAmbiguous) return pending("CPF ausente — Fibra é consultada no CBCF pelo CPF");
    } else if (row.cbcfRequired && (row.gsmMissing || !digits(row.gsm))) {
      return pending("GSM ausente — a consulta CBCF da linha exige o GSM");
    }
    if (thallesWaived) {
      if (row.cpfCnpjAmbiguous) return pending("CPF/CNPJ ambíguo");
      if (row.saleDateAmbiguous) return pending("Data da venda ambígua");
      if (row.cbcfRequired && !M.isCbcfApprovalStatus(saleCheckStatus)) {
        if ((!saleCheckStatus || saleCheckStatus === "pending") && CBCF_BLOCKED_LABELS[row.cbcfBlockedReason]) return pending(CBCF_BLOCKED_LABELS[row.cbcfBlockedReason]);
        return pending(CBCF_PENDING_LABELS[saleCheckStatus] || "Aguardando CBCF");
      }
      return { label: "Aprovada — Fibra sem pacote no Thalles (CBCF confirmado)", className: "ok", released: true, category: "released" };
    }
    // Regra 2.4 / regra 4: o pacote localizado só comprova a venda com status green.
    if (row.greenConfirmed !== true) {
      if (row.thallesTruncated) return pending(TRUNCATED_LABEL);
      return pending(row.thallesTechnicalFailure ? "Falha técnica no Thalles — reprocessar e conferir" : "Pacote não aprovado no Thalles");
    }
    if (row.documentNotSentGreen || row.documentationEvidence === "nao_enviada") {
      return pending("Pacote aprovado, mas o histórico do Thalles registra documentação não enviada — conferir");
    }
    if (row.documentationEvidence === "ambigua") return pending("Histórico do Thalles com registros de documentação contraditórios — conferir");
    if (row.eligibleKind === "nao_classificada") return pending("Operação não classificada — análise manual");
    if (row.documentationMissing) {
      return pending(row.thallesContractDiffers ? "Contrato do pacote no Thalles diferente do Datasys — conferir" : "Contrato do Datasys não consta no Thalles");
    }
    if (row.planNamingDiffers) return pending("Plano com nome diferente (dependente) — conferir");
    if (row.documentationAmbiguous) return pending("Contrato ambíguo no Datasys");
    if (row.cpfCnpjAmbiguous) return pending("CPF/CNPJ ambíguo");
    if (row.saleDateAmbiguous) return pending("Data da venda ambígua");
    if (row.contractAmbiguous) return pending("Contrato ambíguo");
    if (row.cbcfRequired && !M.isCbcfApprovalStatus(saleCheckStatus)) {
      if ((!saleCheckStatus || saleCheckStatus === "pending") && CBCF_BLOCKED_LABELS[row.cbcfBlockedReason]) return pending(CBCF_BLOCKED_LABELS[row.cbcfBlockedReason]);
      return pending(CBCF_PENDING_LABELS[saleCheckStatus] || "Aguardando CBCF");
    }
    if (linePlan?.status === "recent") return pending("Plano ainda diferente no CBCF — consultar de novo depois dos 15 dias");
    // Produto lançado em linha Dependente/Express/Fit: só aprova depois que o CBCF confirma esse plano.
    if (linePlan && row.confirmPlan && linePlan.status !== "confirmed") {
      if (!M.cbcfLookupIdentifier(row)) return pending("GSM ausente — sem ele o plano não é conferido no CBCF");
      return pending(linePlan.status === "changed" ? "Cliente mudou de plano depois da venda — conferir em Terminadas"
        : linePlan.status === "unknown" ? "Plano da linha não conferido no CBCF — conferir" : "Aguardando o CBCF confirmar o plano da linha");
    }
    const batch = row.cbcfBatch || cbcfByGsm[digits(row.gsm)];
    if (row.cbcfRequired && Array.isArray(batch?.personSearches) && batch.personSearches.some(search => search.status !== "completed")) {
      return pending("Histórico CPF/CNPJ pendente");
    }
    if (row.docCenterStatus && normalize(row.docCenterStatus) !== "liberado") return pending("Documentação pendente de revisão");
    if (row.productBundle) return pending("Aparelho + acessório no mesmo pedido — contagem a definir");
    // Regra 4: pacote aprovado e documentação enviada são requisitos; o green sozinho não prova o envio.
    if (row.documentationEvidence !== "enviada" && row.documentationPolicy !== "green_comprova") {
      return pending("Pacote aprovado sem registro de envio da documentação");
    }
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
      accessorySerial: row.accessorySerial || "", status: row.status || "", contract: row.contract || "",
      // Data da última mudança do pacote (só o Thalles tem).
      ...(source === "Datasys" ? {} : { movedAt: Thales().valueByHeader(row, "Data da Última Modificação do Status") })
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

  // Pacote reenviado (decisões do responsável, 17 e 22/12/2026): a venda está vinculada só a pacote não liberado
  // (black, red, CPF não encontrado, cancelado, desativado, abandonado, sem status ou qualquer outro) e existe um
  // pacote green que bate com a venda do Datasys. Vale o green; o anterior fica como evidência substituída.
  // "Bater" é a identidade da venda, não a data: mesmo cliente, mesma linha, mesmo tipo, mesmo nome de plano e, quando
  // informados, mesmo IMEI e mesmo serial (IMEI ou serial igual dispensa comparar o plano). A liberação pode acontecer dias depois, sem limite. Green de outra linha, de
  // outro plano ou de outro tipo é outro pacote: não aprova a venda.
  function resolveResubmittedPackages(results, thallesContracts, allThallesRows) {
    const days = new Map();
    const dayOf = iso => {
      if (!days.has(iso)) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
        days.set(iso, m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN);
      }
      return days.get(iso);
    };
    const packageIdOf = item => clean(Thales().valueByHeader(item, "ID DO PACOTE")) || ("linha " + (item.sheetRow || item.sourceRow || "?"));
    const describe = item => packageIdOf(item) + " (" + (clean(item.status) || "sem status") + ")";
    const valuesOf = (rows, key) => new Set(rows.map(item => item[key]).filter(Boolean));
    // Compara um campo identificador: true = igual, false = diferente, null = falta em uma das fontes.
    const compare = (rows, item, key) => { const values = valuesOf(rows, key); return !values.size || !item[key] ? null : values.has(item[key]); };
    // Cada pacote é comparado com muitas vendas: a data/hora é lida uma vez só.
    const stamps = new Map();
    const stampOf = item => {
      if (!stamps.has(item)) stamps.set(item, String(packageRecency(item) || item.createdDateISO || item.saleDateISO || "").replace(/\D/g, "").padEnd(14, "0"));
      return stamps.get(item);
    };
    const saleDistance = (row, item) => {
      const distance = Math.abs(dayOf(item.saleDateISO || item.createdDateISO) - dayOf(row.saleDate));
      return Number.isNaN(distance) ? Infinity : distance;
    };
    const matchesSale = (row, item, kind) => {
      const ds = row.__dsRows, fiber = row.eligibleKind === "fibra";
      if (row.eligibleKind !== kind && kind !== "nao_classificada") return false;
      const document = compare(ds, item, "cpfCnpjKey"), line = compare(ds, item, "gsmKey");
      // Na Fibra o "GSM" do relatório pode ser o número da conta: quem identifica é o CPF/CNPJ.
      if (document === false || (!fiber && line === false) || (document !== true && line !== true)) return false;
      if (compare(ds, item, "imeiKey") === false || compare(ds, item, "accessorySerialKey") === false) return false;
      // Aparelho/acessório comprovado no pacote anterior precisa constar também no pacote novo.
      if (["imeiKey", "accessorySerialKey"].some(key => valuesOf(row.__thRows, key).size && !item[key])) return false;
      // IMEI ou serial igual já identifica o produto vendido: o plano só é comparado sem essa prova.
      const sameProduct = compare(ds, item, "imeiKey") === true || compare(ds, item, "accessorySerialKey") === true;
      if (!sameProduct && (clean(row.plan) && clean(item.plan) ? !Match().plansCompatible(row.plan, item.plan) : line !== true)) return false;
      // Pacote criado mais de 15 dias antes da venda é de outra venda; depois da venda não há limite.
      const created = dayOf(item.createdDateISO || item.saleDateISO);
      return !(created < dayOf(row.saleDate) - (REPEAT_WINDOW_DAYS - 1));
    };
    const rebuild = (row, thallesRows, mergeMethod, matchType) => buildResult({
      id: row.id, datasysRows: row.__dsRows, thallesRows, mergeMethod, matchType, source: "Datasys",
      thallesContracts: thallesContracts || undefined, thallesUniverse: thallesContracts ? undefined : allThallesRows
    });
    const removed = new Set(), replacement = new Map();
    const current = row => replacement.get(row) || row;
    results.filter(row => row.transactionMatched === true && row.__dsRows.length && row.__thRows.length && row.saleDate &&
      !row.__thRows.some(isGreen)).forEach(row => {
      const options = [];
      results.forEach(owner => {
        if (owner === row || removed.has(owner) || replacement.has(owner) || owner.__thRows.length !== 1) return;
        const item = owner.__thRows[0];
        if (!isGreen(item) || !matchesSale(row, item, owner.eligibleKind)) return;
        const free = owner.transactionMatched !== true && !owner.__dsRows.length;
        if (!free) {
          // Green usado por outro lançamento da mesma linha e plano: só muda de venda quando o vínculo atual não é por
          // protocolo e a data da transação do pacote é a desta venda, não a do outro lançamento.
          if (owner.transactionMatched !== true || !owner.__dsRows.length || owner.eligibleKind === "fibra" ||
            ["transaction", "transaction_group"].includes(owner.mergeMethod) || compare(row.__dsRows, owner.__dsRows[0], "gsmKey") !== true ||
            !Match().plansCompatible(row.plan, owner.plan) || saleDistance(row, item) !== 0 || saleDistance(owner, item) === 0) return;
        }
        options.push({ owner, item, free });
      });
      if (!options.length) return;
      const { owner, item, free } = options.sort((a, b) => (b.free - a.free) || (saleDistance(row, a.item) - saleDistance(row, b.item)) ||
        stampOf(b.item).localeCompare(stampOf(a.item)) || (Number(b.item.sourceRow) - Number(a.item.sourceRow)))[0];
      const oldRows = row.__thRows;
      const linked = rebuild(row, [item], "package_resubmitted", "Pacote reenviado: " + oldRows.map(describe).join(", ") +
        " não liberado, substituído pelo pacote liberado " + packageIdOf(item) +
        ", que bate com a venda do Datasys (mesmo cliente, linha, tipo e plano)");
      linked.packageReplaced = true;
      linked.supersededPackages = (row.supersededPackages || []).concat(oldRows.map(old => ({ packageId: packageIdOf(old), status: clean(old.status), sourceRow: old.sourceRow })));
      linked.sourceRows.thallesSuperseded = linked.supersededPackages.map(old => old.sourceRow).filter(Number.isInteger);
      replacement.set(row, linked);
      if (free) return removed.add(owner);
      // O outro lançamento da mesma linha e do mesmo plano fica sem pacote: é a mesma venda lançada duas vezes.
      const repeated = rebuild(owner, [], "unmatched", "Lançamento repetido da mesma linha e plano; o pacote liberado " +
        packageIdOf(item) + " é da outra venda (data da transação)");
      repeated.possibleDuplicate = true;
      repeated.duplicateOccurrence = true;
      repeated.duplicateKeeperId = row.id;
      repeated.possibleDuplicateOf = [row.id];
      linked.possibleDuplicate = true;
      linked.duplicateOccurrence = false;
      linked.duplicateKeeperId = row.id;
      linked.possibleDuplicateOf = [owner.id];
      replacement.set(owner, repeated);
    });
    // Pacote liberado com plano errado (decisão do responsável, 22/12/2026): existe outro liberado, livre, da mesma linha
    // que bate com o plano do Datasys. Vale o que bate com a venda; o errado fica como evidência.
    results.filter(row => !replacement.has(row) && !removed.has(row) && row.transactionMatched === true && row.__dsRows.length && row.saleDate &&
      ["plano", "fibra"].includes(row.eligibleKind) && row.fieldChecks?.planStatus === "diverge" && row.__thRows.length && row.__thRows.every(isGreen) &&
      !row.__thRows.some(item => Match().plansCompatible(row.plan, item.plan))).forEach(row => {
      const contracts = new Set(row.__dsRows.map(item => digits(item.contract)).filter(Boolean));
      const options = results.filter(owner => owner !== row && !removed.has(owner) && owner.transactionMatched !== true && !owner.__dsRows.length &&
        owner.__thRows.length === 1).map(owner => ({ owner, item: owner.__thRows[0] })).filter(({ owner, item }) => isGreen(item) && clean(item.plan) &&
        matchesSale(row, item, owner.eligibleKind) && Match().plansCompatible(row.plan, item.plan) && saleDistance(row, item) <= REPEAT_WINDOW_DAYS - 1 &&
        (!contracts.size || !digits(item.contract) || contracts.has(digits(item.contract))));
      if (!options.length) return;
      const { owner, item } = options.sort((a, b) => (saleDistance(row, a.item) - saleDistance(row, b.item)) || stampOf(b.item).localeCompare(stampOf(a.item)))[0];
      const oldRows = row.__thRows;
      const linked = rebuild(row, [item], "package_resubmitted", "Pacote com plano errado: " + oldRows.map(old => describe(old) + ", plano " + clean(old.plan)).join("; ") +
        ". Vale o pacote liberado " + packageIdOf(item) + ", que bate com o plano da venda no Datasys");
      linked.packageReplaced = true;
      linked.supersededPackages = (row.supersededPackages || []).concat(oldRows.map(old => ({ packageId: packageIdOf(old), status: clean(old.status), sourceRow: old.sourceRow })));
      linked.sourceRows.thallesSuperseded = linked.supersededPackages.map(old => old.sourceRow).filter(Number.isInteger);
      replacement.set(row, linked);
      removed.add(owner);
    });
    const resolved = replacement.size ? results.filter(row => !removed.has(row)).map(current) : results;
    // Pacote a mais da mesma linha, sem venda própria no Datasys, com a venda já aprovada por outro pacote liberado
    // (decisão do responsável, 22/12/2026: conta o que está no Datasys). É tentativa reprovada, antes ou depois da
    // liberada, pacote com plano errado ou venda refeita porque o plano não subiu na TIM: não é outra venda.
    // Plano e Fibra: mesma linha e tipo; pacote liberado precisa ser também da mesma operação (linha nova × troca).
    // Produto: só com o mesmo IMEI/serial (ou reprovado que bate com a venda), porque outro aparelho é outra venda.
    const approved = resolved.filter(row => row.transactionMatched === true && row.greenConfirmed === true && row.__dsRows.length && row.saleDate);
    const sameLine = (rows, item, fiber) => {
      const document = compare(rows, item, "cpfCnpjKey"), line = compare(rows, item, "gsmKey");
      return document !== false && (line === true || (fiber && line === null && document === true));
    };
    const coveredBy = (sale, item, row) => {
      const rows = sale.__dsRows.concat(sale.__thRows), kind = row.eligibleKind;
      if (saleDistance(sale, item) > REPEAT_WINDOW_DAYS - 1) return false;
      const earlier = Boolean(stampOf(item)) && sale.__thRows.some(green => isGreen(green) && stampOf(green) >= stampOf(item));
      // Cancelamento posterior à liberação aguarda regra da gerência.
      if (thallesStatusClass(item) === "cancelado" && !earlier) return false;
      if (!isGreen(item) && earlier && matchesSale(sale, item, kind)) return true;
      if (sale.eligibleKind !== kind || !sameLine(rows, item, kind === "fibra")) return false;
      if (compare(rows, item, "imeiKey") === false || compare(rows, item, "accessorySerialKey") === false) return false;
      if (!["plano", "fibra"].includes(kind)) return compare(rows, item, "imeiKey") === true || compare(rows, item, "accessorySerialKey") === true;
      return !isGreen(item) || kind === "fibra" || samePlanOperation(sale.__dsRows, [item]) || samePlanOperation(sale.__thRows, [item]);
    };
    // Só vendas com a mesma linha ou o mesmo CPF/CNPJ podem cobrir o pacote: índice em vez de comparar todas com todas.
    const indexSales = sales => {
      const byKey = new Map();
      sales.forEach((sale, order) => new Set(sale.__dsRows.concat(sale.__thRows).flatMap(item => [item.gsmKey && "g" + item.gsmKey, item.cpfCnpjKey && "c" + item.cpfCnpjKey]))
        .forEach(key => { if (key) byKey.set(key, (byKey.get(key) || []).concat({ sale, order })); }));
      return row => {
        const found = new Map();
        row.__thRows.forEach(item => ["g" + item.gsmKey, "c" + item.cpfCnpjKey].forEach(key => (byKey.get(key) || []).forEach(entry => found.set(entry.order, entry.sale))));
        return [...found].sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
      };
    };
    const approvedNear = indexSales(approved);
    const freeNear = indexSales(resolved.filter(sale => sale.transactionMatched !== true && sale.__dsRows.length));
    resolved.forEach(row => {
      if (row.transactionMatched === true || row.__dsRows.length || !row.__thRows.length) return;
      // Venda livre da mesma linha e tipo no Datasys: o pacote pode ser dela.
      const free = freeNear(row).some(sale => sale.eligibleKind === row.eligibleKind &&
        row.__thRows.some(item => sameLine(sale.__dsRows, item, row.eligibleKind === "fibra") && saleDistance(sale, item) <= REPEAT_WINDOW_DAYS - 1));
      if (free) return;
      const sale = approvedNear(row).find(item => row.__thRows.every(entry => coveredBy(item, entry, row)));
      if (!sale) return;
      row.supersededByApproved = row.__thRows.some(isGreen) ? "pacote_refeito" : "pacote_substituido";
      sale.matchType += "; outro pacote da mesma linha, não contado: " + row.__thRows.map(item => describe(item) + (clean(item.plan) ? ", plano " + clean(item.plan) : "")).join("; ");
    });
    return resolved;
  }

  // Data do pacote green da venda, quando ele é de 1 a 3 dias antes do lançamento no Datasys (senão, vazio). É o dia 1
  // da janela de 15 dias da fidelização: o contrato nasce com o pacote, mesmo que o Datasys seja lançado depois.
  function packageLeadDate(row, thRows) {
    const day = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };
    if (row.transactionMatched !== true || !(row.sourceRows?.datasys || []).length || !row.saleDate) return "";
    return thRows.filter(isGreen).map(item => String(item.saleDateISO || item.createdDateISO || "").slice(0, 10)).filter(date => {
      const lead = day(row.saleDate) - day(date);
      // Fibra: a fidelização nasce na instalação, que pode vir antes da baixa no Datasys (até 15 dias).
      return lead >= 1 && lead <= (row.eligibleKind === "fibra" ? 15 : PACKAGE_LEAD_DAYS);
    }).sort()[0] || "";
  }

  // Conclusão para registros que ficaram só em uma fonte depois de todos os vínculos.
  // - Thalles abandonado sem venda no Datasys: não é venda (fora do escopo).
  // - Thalles com data fora do período do Datasys e sem venda livre do mesmo GSM/CPF: outro período.
  // - Thalles sem nenhuma venda livre do mesmo GSM/CPF no Datasys: erro "Não lançada no Datasys".
  // - Datasys sem nenhum pacote livre do mesmo GSM/CPF no Thalles: erro "Documentação não enviada".
  // O que tem candidato do outro lado que não pôde ser vinculado com segurança também vira erro, em
  // markMissingRecordErrors (decisão de 17/12/2026); as exceções estão descritas lá.
  function concludeUnmatched(results, allDatasysRows, ignoredDatasysRows = [], allThallesRows = [], thallesContracts = null) {
    results = resolveResubmittedPackages(results, thallesContracts, allThallesRows);
    // Pacote do Thalles cujo lançamento no Datasys está fora do escopo segue a mesma exclusão.
    const ignoredByTransaction = new Map(), ignoredByGsmDate = new Map();
    ignoredDatasysRows.forEach(row => {
      // Venda só Datasys (Express/Fit, pré Diversos): o pacote do Thalles, se houver, não é exigido nem contado.
      // Troca de chip usada como evidência de uma venda (attachChipSwapEvidence) continua valendo, pela linha e
      // data, para outros pacotes sem venda da mesma linha (como antes); pelo protocolo, ela já está vinculada.
      const reason = row.scopeExclusion || row.datasysOnlyReason || (row.chipSwapEvidence ? "troca_chip" : "");
      // Devolução não "puxa" pacote do Thalles: o pacote, se houver, é da venda original (regra 2.9).
      if (!reason || reason === "associado_a_produto" || reason === "devolucao") return;
      if (row.transactionKey && !row.chipSwapEvidence) ignoredByTransaction.set(row.transactionKey, reason);
      if (row.gsmKey && row.saleDateISO) ignoredByGsmDate.set(row.gsmKey + "|" + row.saleDateISO, reason);
    });
    const dates = allDatasysRows.map(row => row.saleDateISO).filter(Boolean).sort();
    const periodStart = dates[0] || "", periodEnd = dates[dates.length - 1] || "";
    // Cobertura do relatório Thalles (todas as linhas lidas, inclusive fora do escopo).
    const thallesDates = allThallesRows.map(row => row.createdDateISO || row.saleDateISO).filter(Boolean).sort();
    const thallesStart = thallesDates[0] || "", thallesEnd = thallesDates[thallesDates.length - 1] || "";
    // Candidato do outro lado só conta se for do mesmo grupo de produto: Fibra ("f") × linha móvel ("m").
    // Pacote de Fibra livre não impede concluir a venda móvel do mesmo CPF, e vice-versa.
    const groupOf = row => row.eligibleKind === "fibra" ? "f" : "m";
    const freeKeys = side => {
      const keys = new Set();
      results.filter(row => row.transactionMatched !== true).forEach(row => {
        const group = groupOf(row);
        (side === "Datasys" ? row.__dsRows : row.__thRows).forEach(item => {
          if (item.gsmKey) keys.add(group + "g" + item.gsmKey);
          if (item.cpfCnpjKey) keys.add(group + "c" + item.cpfCnpjKey);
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
    let currentGroup = "m";
    const hasCandidate = (rows, keys) => rows.some(item => (item.gsmKey && keys.has(currentGroup + "g" + item.gsmKey)) ||
      (item.cpfCnpjKey && keys.has(currentGroup + "c" + item.cpfCnpjKey)));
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
    // Regra 16 / item D: vendas já vinculadas, por cliente (GSM/CPF) e tipo, com a data. Um pacote do Thalles sem
    // venda, do mesmo cliente e tipo, até 15 dias de uma venda vinculada, pode ser reenvio do pacote dessa venda.
    const customerKeys = item => [item.gsmKey && "g" + item.gsmKey, item.cpfCnpjKey && "c" + item.cpfCnpjKey].filter(Boolean);
    const linkedKindDates = new Map();
    results.filter(row => row.transactionMatched === true && row.saleDate).forEach(row => {
      [...row.__dsRows, ...row.__thRows].forEach(item => customerKeys(item).forEach(key => {
        const mapKey = key + "|" + row.eligibleKind;
        if (!linkedKindDates.has(mapKey)) linkedKindDates.set(mapKey, []);
        linkedKindDates.get(mapKey).push(row.saleDate);
      }));
    });
    const withinWindow = (left, right) => Math.abs(dayOf(left) - dayOf(right)) <= REPEAT_WINDOW_DAYS - 1;
    const repeatsLinkedSale = (rows, kind, date) => Boolean(date) && rows.some(item => customerKeys(item)
      .some(key => (linkedKindDates.get(key + "|" + kind) || []).some(other => withinWindow(other, date))));
    const linkedAnyDates = new Map();
    linkedKindDates.forEach((list, mapKey) => {
      const key = mapKey.split("|")[0];
      linkedAnyDates.set(key, (linkedAnyDates.get(key) || []).concat(list));
    });
    // Vendas de troca de plano/upgrade do Datasys por GSM (todas as linhas lidas), para o pacote de plano Família.
    const upgradeDatesByGsm = new Map();
    allDatasysRows.forEach(item => {
      if (!item.gsmKey || !item.saleDateISO) return;
      if (!/upgrade|trocadeplano|trcplano/.test(normalize([item.operation, item.modality, item.orderType].join(" "))) &&
        Match().operationByPreviousPlan(item) !== "troca") return;
      if (!upgradeDatesByGsm.has(item.gsmKey)) upgradeDatesByGsm.set(item.gsmKey, []);
      upgradeDatesByGsm.get(item.gsmKey).push(item.saleDateISO);
    });
    // Pacote de migração (qualquer plano) ou, no plano Família, de ativação/troca: a linha tem troca de plano/upgrade
    // no Datasys (de um plano para outro), que no contrato/Thalles aparece como migração.
    const familyUpgradeOfSale = (rows, date) => Boolean(date) && rows.every(item => /migr/.test(normalize(item.operation)) ||
      (normalize(item.plan).includes("familia") && /ativpos|ativacao|trcplano|trocadeplano/.test(normalize(item.operation)))) &&
      rows.some(item => (upgradeDatesByGsm.get(item.gsmKey) || []).some(other => withinWindow(other, date)));
    // Pacote aprovado (green) do mesmo cliente até 15 dias, em qualquer linha lida do Thalles (inclusive fora do escopo).
    const greenByCustomer = new Map();
    allThallesRows.filter(isGreen).forEach(item => customerKeys(item).forEach(key => {
      const date = item.saleDateISO || item.createdDateISO;
      if (!date) return;
      if (!greenByCustomer.has(key)) greenByCustomer.set(key, []);
      greenByCustomer.get(key).push({ item, date });
    }));
    const greenPackageNear = (rows, date) => Boolean(date) && rows.some(row => customerKeys(row)
      .some(key => (greenByCustomer.get(key) || []).some(entry => !rows.includes(entry.item) && withinWindow(entry.date, date))));
    const customerLinkedNear = (rows, date) => Boolean(date) && rows.some(item => customerKeys(item)
      .some(key => (linkedAnyDates.get(key) || []).some(other => withinWindow(other, date))));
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
      currentGroup = groupOf(row);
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
        // Troca de chip da mesma linha no mesmo dia não descarta o pacote de plano aprovado se há venda da mesma linha sem
        // pacote: tenta o vínculo primeiro e só segue a exclusão se ele não for o pacote da venda.
        if (followReason === "troca_chip" && row.eligibleKind === "plano" && th.every(isGreen) &&
          th.some(item => item.gsmKey && freeDatasys.has(currentGroup + "g" + item.gsmKey))) {
          row.excludeIfUnlinked = followReason;
          return kept.push(row);
        }
        if (followReason) return exclude(followReason, th);
        if (th.every(item => /abandon/i.test(String(item.status || "")))) return exclude("pacote_abandonado", th);
        if (row.supersededByApproved) return exclude(row.supersededByApproved === "pacote_refeito" && familyUpgradeOfSale(th, row.saleDate)
          ? "upgrade_familia_migracao" : row.supersededByApproved, th);
        const date = row.saleDate;
        if (date && periodStart && (date < periodStart || date > periodEnd) && !hasCandidate(th, freeDatasys)) {
          return exclude("fora_do_periodo", th);
        }
        if (!hasCandidate(th, freeDatasys) && familyUpgradeOfSale(th, date)) {
          // Upgrade para plano Família: o contrato (Thalles) registra migração/ativação e o Datasys registra troca de
          // plano/upgrade da mesma linha. O pacote é do plano dessa venda, não uma venda não lançada.
          return exclude("upgrade_familia_migracao", th);
        }
        if (!hasCandidate(th, freeDatasys)) {
          const classes = th.map(thallesStatusClass);
          if (classes.every(value => value === "cancelado")) {
            // Item C: pacote cancelado sem venda não é "não lançada"; a regra de cancelamento aguarda a gerência.
            row.unmatchedConclusion = "pacote_cancelado_sem_venda";
          } else if (classes.every(value => value === "falha_tecnica")) {
            row.unmatchedConclusion = "pacote_falha_tecnica_sem_venda";
          } else if (th.every(item => item.truncated)) {
            row.unmatchedConclusion = "pacote_cortado_arquivo";
          } else if (classes.every(value => ["nao_aprovado", "vazio", "desconhecido", "falha_tecnica", "cancelado"].includes(value))) {
            // Pacote não aprovado (Pending, Disabled, vazio) de cliente que tem outra venda já vinculada até 15 dias:
            // é tentativa substituída pelo pacote que comprova a venda; não é venda nem erro (sai da auditoria).
            if (customerLinkedNear(th, row.saleDate) || greenPackageNear(th, row.saleDate)) return exclude("pacote_substituido", th);
            // Sem outra venda do cliente: a venda pode não ter sido concluída. Sem prova de erro.
            row.unmatchedConclusion = "pacote_nao_aprovado_sem_venda";
          } else if (repeatsLinkedSale(th, row.eligibleKind, row.saleDate)) {
            // Decisão do responsável (17/12/2026): pacote a mais do mesmo cliente e tipo, sem venda no Datasys, é
            // venda não lançada (a venda vinculada já usa o outro pacote).
            row.unmatchedConclusion = "nao_lancada_datasys";
            row.repeatedPackageOfLinkedSale = true;
            row.errors.push("Venda não lançada no Datasys: pacote do Thalles sem venda correspondente; o mesmo cliente tem outra venda do mesmo tipo, até " +
              REPEAT_WINDOW_DAYS + " dias, já vinculada a outro pacote.");
          } else {
            row.unmatchedConclusion = "nao_lancada_datasys";
            row.errors.push("Venda não lançada no Datasys: pacote do Thalles sem venda correspondente (mesmo GSM ou CPF/CNPJ) no relatório de vendas do período.");
          }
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
        // O cliente tem pacote no Thalles na mesma data, mas ele já comprova outra venda do Datasys.
        // Dependente (pode estar no pacote da linha titular) e Fibra (conferir CPF e plano dentro do pacote) ficam
        // pendentes; nas demais operações de plano a venda não tem pacote próprio: erro "Documentação não enviada"
        // (decisão do responsável, 17/12/2026: relatório conferido marcou como documentação não enviada).
        const dependent = ds.some(item => Match().isDependentPlan(item));
        if (!dependent && row.eligibleKind === "plano") {
          row.unmatchedConclusion = "sem_pacote_thalles";
          row.sharedPackageOfOtherSale = true;
          row.errors.push("Documentação não enviada: o único pacote do cliente nessa data já comprova outra venda do Datasys; esta venda não tem pacote próprio.");
        } else {
          row.unmatchedConclusion = "pacote_vinculado_outra_venda";
        }
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles) && row.baseProduct) {
        // Regra 2.13: a exigência do Thalles para produto vendido na base (aparelho ou acessório TIM sem
        // operação de plano) não está definida. Sem pacote não é erro comprovado: fica pendente.
        row.unmatchedConclusion = "sem_pacote_produto_base";
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles) && row.eligibleKind === "fibra") {
        // Fibra (ATIVAÇÃO LIVE TIM) sem nenhum pacote no Thalles: decisão do responsável (17/12/2026), a venda de
        // Fibra conferida estava correta sem pacote. Thalles dispensado; o CBCF (consulta pelo CPF) decide.
        row.thallesWaived = "fibra_sem_pacote";
      } else if (ds.length && !th.length && !hasCandidate(ds, freeThalles)) {
        const linkedTo = ds.map(item => matchedThallesGsm.get(item.gsmKey)).find(Boolean);
        row.unmatchedConclusion = "sem_pacote_thalles";
        row.errors.push("Documentação não enviada: nenhum pacote do mesmo GSM ou CPF/CNPJ foi enviado" +
          (linkedTo ? " (o único pacote deste GSM já comprova outra venda do Datasys)" : "") + ".");
      }
      kept.push(row);
    });
    // Item G: venda do Datasys sem pacote e pacote do Thalles sem venda, do mesmo cliente (GSM/CPF), do mesmo tipo
    // e até 15 dias, eram contados como duas vendas. Sem vínculo seguro, o pacote vira evidência candidata da venda
    // do Datasys (que continua pendente de vínculo). Só quando o pacote tem uma única venda candidata.
    const openDatasys = kept.filter(row => row.transactionMatched !== true && row.__dsRows.length && !row.__thRows.length &&
      !row.unmatchedConclusion && !(row.errors || []).length && row.saleDate);
    const compatibleKinds = (left, right) => left === right || left === "nao_classificada" || right === "nao_classificada";
    // Plano diferente (ignorando a versão) indica outra operação: não é o mesmo par, os dois seguem separados.
    const compatiblePlans = (left, right) => !clean(left) || !clean(right) || normalize(left) === normalize(right) ||
      Match().samePlanIgnoringVersion(left, right);
    // Mesmo cliente: CPF/CNPJ igual quando as duas fontes têm o documento (GSM igual com CPF diferente nunca é o
    // mesmo cliente); sem documento em uma das fontes, o mesmo GSM.
    const sameCustomer = (dsRows, thRows) => {
      const dsDocs = new Set(dsRows.map(item => item.cpfCnpjKey).filter(Boolean));
      const thDocs = new Set(thRows.map(item => item.cpfCnpjKey).filter(Boolean));
      if (dsDocs.size && thDocs.size) return [...dsDocs].some(value => thDocs.has(value));
      const dsGsms = new Set(dsRows.map(item => item.gsmKey).filter(Boolean));
      return thRows.some(item => item.gsmKey && dsGsms.has(item.gsmKey));
    };
    const folded = new Set();
    const candidateRowsOf = new Map();
    let pairsFolded = 0, linkedByPlanName = 0;
    kept.forEach(row => {
      if (row.transactionMatched === true || row.__dsRows.length || !row.__thRows.length || row.unmatchedConclusion || !row.saleDate) return;
      const candidates = openDatasys.filter(sale => compatibleKinds(sale.eligibleKind, row.eligibleKind) && withinWindow(sale.saleDate, row.saleDate) &&
        compatiblePlans(sale.plan, row.plan) && sameCustomer(sale.__dsRows, row.__thRows));
      if (candidates.length !== 1) return;
      const sale = candidates[0];
      const packageInfo = row.__thRows.map(item => ({
        packageId: clean(Thales().valueByHeader(item, "ID DO PACOTE")) || "", status: clean(item.status) || "sem status",
        date: item.saleDateISO || item.createdDateISO || "", operation: clean(item.operation), plan: clean(item.plan), sourceRow: item.sourceRow
      }));
      sale.pairCandidates = (sale.pairCandidates || []).concat(packageInfo);
      sale.sourceRows.thallesCandidates = (sale.sourceRows.thallesCandidates || []).concat(row.sourceRows.thalles);
      sale.unmatchedConclusionCandidate = true;
      if (!candidateRowsOf.has(sale)) candidateRowsOf.set(sale, []);
      candidateRowsOf.get(sale).push(...row.__thRows);
      sale.matchType += "; pacote candidato do Thalles sem vínculo seguro (mesmo cliente e tipo, até " + REPEAT_WINDOW_DAYS + " dias): " +
        packageInfo.map(info => (info.packageId || "linha " + info.sourceRow) + " (" + info.status + ")").join(", ") + " — não contado separadamente";
      folded.add(row);
      pairsFolded += 1;
    });
    // Decisão do responsável (18/12/2026): só o nome do plano conta, a numeração não ("TIM BLACK A 6.0" no Datasys e
    // "TIM Black A 9 0" no Thalles é o mesmo plano). Pacote do mesmo cliente, do mesmo tipo e com o mesmo nome de plano,
    // até 15 dias da venda e sem outra venda candidata, É o pacote da venda: a venda é vinculada a ele e auditada
    // normalmente (antes ficava "pacote candidato" e virava "Documentação não enviada"). Com vários pacotes desse cliente
    // e plano, vale o aprovado (green), o de data mais próxima e, no empate, o mais recente; os outros ficam como
    // pacotes substituídos (evidência, não contados).
    const samePlanName = (left, right) => Boolean(clean(left) && clean(right)) && Match().samePlanIgnoringVersion(left, right);
    const stampOf = item => String(packageRecency(item) || item.createdDateISO || item.saleDateISO || "");
    const packageIdOf = item => clean(Thales().valueByHeader(item, "ID DO PACOTE")) || ("linha " + (item.sheetRow || item.sourceRow || "?"));
    openDatasys.filter(row => row.unmatchedConclusionCandidate).forEach(row => {
      delete row.unmatchedConclusionCandidate;
      // Mesma linha: com GSM nas duas fontes, o GSM precisa ser o mesmo (o mesmo CPF pode ter outras linhas, ex.: dependentes).
      // Na portabilidade o pacote pode trazer o número portado: é a mesma linha.
      const saleGsms = new Set(row.__dsRows.flatMap(item => [item.gsmKey, item.portedGsmKey]).filter(Boolean));
      const sameLine = item => !item.gsmKey || !saleGsms.size || saleGsms.has(item.gsmKey);
      const distance = item => Math.abs(dayOf(item.saleDateISO || item.createdDateISO) - dayOf(row.saleDate));
      const samePlan = (candidateRowsOf.get(row) || []).filter(item => samePlanName(row.plan, item.plan));
      let candidates = samePlan.filter(sameLine);
      // Número da linha diferente entre os sistemas (24/12/2026): o único pacote aprovado e livre do mesmo cliente (CPF),
      // com o mesmo plano e até 3 dias, é o da venda. Conta a linha do pacote liberado e o motivo pede para conferir a baixa.
      const otherLine = samePlan.filter(item => isGreen(item) && item.cpfCnpjKey && distance(item) <= PACKAGE_LEAD_DAYS);
      // Não vale quando a linha do Datasys tem outro pacote aprovado de plano ou a linha do pacote já está em outra venda.
      const lineDiffers = !candidates.length && row.eligibleKind === "plano" && otherLine.length === 1 &&
        !allThallesRows.some(item => isGreen(item) && clean(item.plan) && saleGsms.has(item.gsmKey)) &&
        !allDatasysRows.some(item => !row.__dsRows.includes(item) && [item.gsmKey, item.portedGsmKey].includes(otherLine[0].gsmKey));
      if (lineDiffers) candidates = otherLine;
      if (!candidates.length) { row.unmatchedConclusion = "pacote_candidato"; return; }
      const best = [...candidates].sort((a, b) => (isGreen(b) - isGreen(a)) || (distance(a) - distance(b)) ||
        stampOf(b).localeCompare(stampOf(a)) || (Number(b.sourceRow) - Number(a.sourceRow)))[0];
      const extras = (candidateRowsOf.get(row) || []).filter(item => item !== best);
      const linked = buildResult({
        id: row.id, datasysRows: row.__dsRows, thallesRows: [best], mergeMethod: "customer_plan_window", source: "Datasys",
        thallesContracts: thallesContracts || undefined, thallesUniverse: thallesContracts ? undefined : allThallesRows,
        matchType: "Mesmo cliente, mesmo tipo de operação e mesmo nome de plano (a numeração do plano não conta), até " +
          REPEAT_WINDOW_DAYS + " dias — vínculo alternativo; protocolos diferentes entre Datasys e Thalles" +
          (extras.length ? "; outros pacotes do cliente no período, não contados separadamente: " +
            extras.map(item => packageIdOf(item) + " (" + (clean(item.status) || "sem status") + ")").join(", ") : "")
      });
      if (extras.length) {
        linked.supersededPackages = extras.map(item => ({ packageId: packageIdOf(item), status: clean(item.status), sourceRow: item.sourceRow }));
        linked.sourceRows.thallesSuperseded = extras.map(item => item.sourceRow).filter(Number.isInteger);
      }
      if (lineDiffers) {
        linked.errors = linked.errors.filter(error => !normalize(error).startsWith("gsmdiverge"));
        linked.lineDiffersDetail = [linked.gsm, best.gsmKey];
        linked.gsm = best.gsmKey;
        linked.mergeMethod = "customer_plan_other_line";
        linked.matchType = linked.matchType.replace("Mesmo cliente, mesmo tipo", "Mesmo cliente (CPF) com número de linha diferente, mesmo tipo");
      }
      const position = kept.indexOf(row);
      if (position >= 0) kept[position] = linked;
      const resultPosition = results.indexOf(row);
      if (resultPosition >= 0) results[resultPosition] = linked;
      linkedByPlanName += 1;
    });
    // Baixa com plano diferente (decisão do responsável, 22/12/2026): a venda do Datasys e o único pacote liberado da
    // mesma linha, cliente e operação, até 3 dias, só diferem no plano. É uma venda só, com o plano errado em um dos
    // sistemas: conta o pacote liberado, o CBCF decide e o motivo pede para conferir a baixa.
    const planOpen = kept.filter(row => row.transactionMatched !== true && row.__dsRows.length && !row.__thRows.length && row.eligibleKind === "plano" &&
      !row.unmatchedConclusion && !row.unmatchedConclusionCandidate && !(row.errors || []).length && row.saleDate && clean(row.plan) &&
      !row.__dsRows.some(item => Match().isDependentPlan(item)));
    const planPackages = kept.filter(row => !folded.has(row) && row.transactionMatched !== true && !row.__dsRows.length && row.__thRows.length === 1 &&
      row.eligibleKind === "plano" && !row.unmatchedConclusion && row.saleDate && clean(row.plan) && isGreen(row.__thRows[0]) && !Match().isDependentPlan(row.__thRows[0]));
    const planPair = (sale, pack) => Math.abs(dayOf(sale.saleDate) - dayOf(pack.saleDate)) <= PACKAGE_LEAD_DAYS && sameCustomer(sale.__dsRows, pack.__thRows) &&
      sale.__dsRows.some(item => item.gsmKey && item.gsmKey === pack.__thRows[0].gsmKey) && samePlanOperation(sale.__dsRows, pack.__thRows);
    planOpen.forEach(sale => {
      const packs = planPackages.filter(pack => planPair(sale, pack));
      if (packs.length !== 1 || planOpen.filter(other => planPair(other, packs[0])).length !== 1) return;
      const pack = packs[0], item = pack.__thRows[0];
      const linked = buildResult({
        id: sale.id, datasysRows: sale.__dsRows, thallesRows: [item], mergeMethod: "customer_line_plan_differs", source: "Datasys",
        thallesContracts: thallesContracts || undefined, thallesUniverse: thallesContracts ? undefined : allThallesRows,
        matchType: "Mesmo cliente, linha e tipo de operação, até " + PACKAGE_LEAD_DAYS + " dias, com plano diferente: conta o pacote liberado; conferir o plano da baixa no Datasys"
      });
      kept[kept.indexOf(sale)] = linked;
      if (results.includes(sale)) results[results.indexOf(sale)] = linked;
      folded.add(pack);
      pairsFolded += 1;
    });
    // Fibra / TIM Live (decisão do responsável, 17/12/2026: as vendas de Fibra conferidas estavam corretas e
    // contavam como pendentes). O Thalles não é exigido para Fibra: a venda sem pacote próprio vinculado — com
    // pacote candidato do mesmo CPF, pacote do CPF já usado por outra venda ou mais de um candidato — é decidida
    // pelo CBCF (consulta pelo CPF), como a Fibra sem nenhum pacote. Pacotes de Fibra sem venda do mesmo CPF,
    // até 15 dias, viram evidência dessa venda (não são contados separadamente).
    const fiberOpen = kept.filter(row => !folded.has(row) && row.transactionMatched !== true && row.eligibleKind === "fibra" &&
      row.__dsRows.length && !row.__thRows.length && !(row.errors || []).length && row.saleDate && !row.thallesWaived &&
      (!row.unmatchedConclusion || ["pacote_candidato", "pacote_vinculado_outra_venda"].includes(row.unmatchedConclusion)));
    kept.forEach(row => {
      if (folded.has(row) || row.transactionMatched === true || row.__dsRows.length || !row.__thRows.length ||
        row.eligibleKind !== "fibra" || row.unmatchedConclusion || (row.errors || []).length || !row.saleDate) return;
      const sale = fiberOpen.filter(item => withinWindow(item.saleDate, row.saleDate) && sameCustomer(item.__dsRows, row.__thRows))
        .sort((a, b) => Math.abs(dayOf(a.saleDate) - dayOf(row.saleDate)) - Math.abs(dayOf(b.saleDate) - dayOf(row.saleDate)))[0];
      if (!sale) return;
      const packageInfo = row.__thRows.map(item => ({
        packageId: clean(Thales().valueByHeader(item, "ID DO PACOTE")) || "", status: clean(item.status) || "sem status",
        date: item.saleDateISO || item.createdDateISO || "", operation: clean(item.operation), plan: clean(item.plan), sourceRow: item.sourceRow
      }));
      sale.pairCandidates = (sale.pairCandidates || []).concat(packageInfo);
      sale.sourceRows.thallesCandidates = (sale.sourceRows.thallesCandidates || []).concat(row.sourceRows.thalles);
      sale.matchType += "; pacote de Fibra do mesmo CPF sem vínculo seguro: " +
        packageInfo.map(info => (info.packageId || "linha " + info.sourceRow) + " (" + info.status + ")").join(", ") + " — não contado separadamente";
      folded.add(row);
      pairsFolded += 1;
    });
    fiberOpen.forEach(row => {
      row.fiberWaivedFrom = row.unmatchedConclusion || (row.gsmMissing ? "sem_vinculo_sem_gsm" : "sem_vinculo");
      delete row.unmatchedConclusion;
      row.thallesWaived = "fibra_sem_pacote";
    });
    const keptFinal = kept.filter(row => {
      if (folded.has(row)) return false;
      if (!row.excludeIfUnlinked || row.transactionMatched === true) return true;
      exclude(row.excludeIfUnlinked, row.__thRows);
      return false;
    });
    markMissingRecordErrors(keptFinal);
    // Venda feita direto com os dependentes (decisão do responsável, 24/12/2026): a linha do dependente fica junto com a do
    // titular. Dependente lançado no Datasys sem pacote próprio, com pacote de plano Família aprovado do mesmo CPF, até 3
    // dias e já ligado à venda do titular, está no pacote do titular: não é pendência nem erro.
    const familyPackages = new Map();
    keptFinal.filter(row => row.transactionMatched === true && row.eligibleKind === "plano" && row.__dsRows.length).forEach(row => row.__thRows.forEach(item => {
      if (!isGreen(item) || !item.cpfCnpjKey || !normalize(item.plan).includes("familia") || Match().isDependentPlan(item)) return;
      if (!familyPackages.has(item.cpfCnpjKey)) familyPackages.set(item.cpfCnpjKey, []);
      familyPackages.get(item.cpfCnpjKey).push(item);
    }));
    keptFinal.forEach(row => {
      if (row.transactionMatched === true || row.eligibleKind !== "plano" || row.__thRows.length || !row.saleDate || row.duplicateConflict || row.cnpjSale ||
        !["sem_pacote_thalles", "pacote_vinculado_outra_venda"].includes(row.unmatchedConclusion) || !row.__dsRows.length || !row.__dsRows.every(item => Match().isDependentPlan(item))) return;
      const holder = (familyPackages.get(row.cpfCnpj) || []).find(item => Math.abs(dayOf(item.saleDateISO || item.createdDateISO) - dayOf(row.saleDate)) <= PACKAGE_LEAD_DAYS);
      if (!holder) return;
      row.errors = [];
      delete row.sharedPackageOfOtherSale;
      row.unmatchedConclusion = "dependente_no_titular";
      row.holderPackageId = packageIdOf(holder);
    });
    // Venda "sem pacote" cujo pacote (mesmo CPF e linha, até 15 dias) está no arquivo, mas com a linha cortada: não é erro.
    const truncatedByCustomer = new Map();
    allThallesRows.filter(item => item.truncated && item.gsmKey && item.cpfCnpjKey).forEach(item => {
      const key = item.gsmKey + "|" + item.cpfCnpjKey;
      if (!truncatedByCustomer.has(key)) truncatedByCustomer.set(key, []);
      truncatedByCustomer.get(key).push(item);
    });
    if (truncatedByCustomer.size) keptFinal.forEach(row => {
      if (row.transactionMatched === true || row.unmatchedConclusion !== "sem_pacote_thalles" || row.errors.length !== 1) return;
      const cut = row.__dsRows.flatMap(item => truncatedByCustomer.get(item.gsmKey + "|" + item.cpfCnpjKey) || [])
        .find(item => !item.saleDateISO || !row.saleDate || withinWindow(item.saleDateISO, row.saleDate));
      if (!cut) return;
      row.errors = [];
      row.unmatchedConclusion = "pacote_cortado_arquivo";
      row.truncatedPackageId = clean(Thales().valueByHeader(cut, "ID DO PACOTE"));
    });
    results.forEach(row => {
      const packageDate = packageLeadDate(row, row.__thRows || []);
      if (packageDate) row.packageDate = packageDate;
      delete row.__dsRows; delete row.__thRows;
    });
    return { kept: keptFinal, excluded, excludedRows, periodStart, periodEnd, thallesStart, thallesEnd, pairsFolded, linkedByPlanName };
  }

  // Decisão do responsável (17/12/2026): "quando a venda não gera contrato no Thalles ou não tem a venda no Datasys,
  // é erro". Depois de todos os vínculos:
  // - venda do Datasys sem pacote próprio no Thalles (com pacote candidato do cliente que não confere, sem vínculo
  //   seguro, produto da base ou item cujo único pacote do cliente já comprova outra venda): erro "Documentação não enviada";
  // - pacote do Thalles (não cancelado nem só não aprovado) sem venda no Datasys: erro "Não lançada no Datasys";
  // - venda vinculada a pacote aprovado (green) que não traz número de contrato, com o contrato do Datasys ausente em
  //   todo o relatório Thalles: erro "Contrato não gerado no Thalles".
  // Continuam pendentes: Fibra (Thalles dispensado; o CBCF decide), dependente cujo pacote do cliente é o da linha
  // titular, venda fora do período do Thalles importado, operação não classificada, aparelho da aba Diversos sem
  // indicação de pré-pago, troca de chip usada como evidência e pacote com contrato diferente do Datasys.
  const MISSING_RECORD_CONCLUSIONS = ["", "pacote_candidato", "pacote_vinculado_outra_venda", "sem_pacote_produto_base"];
  function markMissingRecordErrors(rows) {
    const M = Match();
    const packageLabel = info => (info.packageId || "linha " + info.sourceRow) + ", " + info.status;
    rows.forEach(row => {
      if ((row.errors || []).length || row.thallesWaived || row.cnpjSale || row.pendingCommercialRule || row.duplicateOccurrence ||
        row.duplicateConflict || row.packageOrderUndetermined || row.thallesCancelled) return;
      const ds = row.__dsRows || [], th = row.__thRows || [];
      if (row.transactionMatched === true) {
        // Pacote green sem número de contrato e contrato do Datasys em nenhum pacote do relatório: não gerou contrato.
        if (row.documentationMissing && row.greenConfirmed === true && !row.chipSwapEvidence && th.length &&
          !th.some(item => digits(item.contract))) {
          row.contractNotGenerated = true;
          row.errors.push("Contrato não gerado no Thalles: o pacote aprovado (green) não traz número de contrato e o contrato do Datasys (" +
            (row.expectedContractNumber || "não informado") + ") não consta em nenhum pacote do relatório Thalles.");
        } else if (row.documentationMissing && th.some(item => digits(item.contract))) {
          row.thallesContractDiffers = true;
        }
        return;
      }
      if (row.eligibleKind === "nao_classificada") return;
      const conclusion = row.unmatchedConclusion || "";
      if (ds.length && !th.length) {
        if (!MISSING_RECORD_CONCLUSIONS.includes(conclusion)) return;
        if (conclusion === "sem_pacote_produto_base" && row.diversosWithoutPrepaid) return;
        if (conclusion === "pacote_vinculado_outra_venda" && ds.some(item => M.isDependentPlan(item))) return;
        const detail = {
          pacote_candidato: "o pacote do mesmo cliente encontrado no Thalles (" + (row.pairCandidates || []).map(packageLabel).join("; ") +
            ") não confere com esta venda (protocolo, plano ou data) e não foi vinculado a ela",
          pacote_vinculado_outra_venda: "o único pacote do cliente nessa data já comprova outra venda do Datasys; esta venda não tem pacote próprio",
          sem_pacote_produto_base: "produto vendido na base (aparelho ou acessório) sem pacote do mesmo GSM ou CPF/CNPJ"
        }[conclusion] || "nenhum pacote do Thalles confere com esta venda (mesmo cliente, protocolo, tipo e data)";
        row.missingRecordFrom = conclusion || (row.gsmMissing ? "sem_vinculo_sem_gsm" : "sem_vinculo");
        row.unmatchedConclusion = "sem_pacote_thalles";
        if (conclusion === "pacote_vinculado_outra_venda") row.sharedPackageOfOtherSale = true;
        row.errors.push("Documentação não enviada: " + detail + ".");
      } else if (!ds.length && th.length && !conclusion) {
        row.missingRecordFrom = row.gsmMissing ? "sem_vinculo_sem_gsm" : "sem_vinculo";
        row.unmatchedConclusion = "nao_lancada_datasys";
        row.errors.push("Venda não lançada no Datasys: o pacote do Thalles não confere com nenhuma venda do Datasys (mesmo cliente, protocolo, tipo e data).");
      }
    });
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

  // Regra 16 / item D: registros do Datasys do mesmo cliente (GSM; CPF na Fibra), tipo, operação, plano e serial,
  // em protocolos diferentes e com datas até 15 dias (janela provisória, decisão D6), são "possível venda repetida".
  // Sem prova de que são a mesma venda nada é eliminado: todas as ocorrências ficam pendentes e a mais recente é
  // indicada (data e hora do lançamento). Vendas do mesmo cliente com operação, produto ou plano diferentes não entram.
  function markPossibleDuplicates(results) {
    const groups = new Map();
    results.forEach(row => {
      if (row.source !== "Datasys" || !row.saleDate) return;
      const gsm = digits(row.gsm);
      const customer = row.eligibleKind === "fibra" && row.cpfCnpj ? "c" + row.cpfCnpj : gsm.length >= 10 ? "g" + gsm : "";
      if (!customer) return;
      const key = [customer, row.eligibleKind, normalize(row.operation), normalize(row.plan), normalize(row.imei)].join("|");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    const dayOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ""); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };
    const stampOf = row => row.saleStamp || String(row.saleDate || "").replace(/-/g, "") + "000000";
    groups.forEach(rows => {
      if (rows.length < 2) return;
      const ordered = [...rows].sort((left, right) => stampOf(left).localeCompare(stampOf(right)));
      const clusters = [];
      ordered.forEach(row => {
        const last = clusters[clusters.length - 1];
        if (last && dayOf(row.saleDate) - dayOf(last[last.length - 1].saleDate) <= REPEAT_WINDOW_DAYS - 1) last.push(row);
        else clusters.push([row]);
      });
      clusters.forEach(cluster => {
        const protocols = new Set(cluster.map(row => row.groupTransaction || row.protocol || row.id));
        if (cluster.length < 2 || protocols.size < 2) return;
        const latestStamp = stampOf(cluster[cluster.length - 1]);
        const latestDetermined = cluster.filter(row => stampOf(row) === latestStamp).length === 1;
        // Decisão do responsável (17/12/2026): numa venda duplicada, uma ocorrência segue a auditoria normal e as
        // outras são marcadas "Venda duplicada". Fica a de melhor evidência (pacote aprovado vinculado; depois com
        // pacote; depois sem erro); no empate, o primeiro lançamento.
        const rank = row => row.auditPath === "datasys_only" || (row.transactionMatched === true && row.greenConfirmed === true) ? 0
          : row.transactionMatched === true ? 1 : !(row.errors || []).length ? 2 : 3;
        const keeper = [...cluster].sort((left, right) => rank(left) - rank(right) || stampOf(left).localeCompare(stampOf(right)))[0];
        cluster.forEach(row => {
          row.possibleDuplicate = true;
          row.possibleDuplicateOf = cluster.filter(other => other !== row).map(other => other.id);
          row.possibleDuplicateLatest = latestDetermined ? stampOf(row) === latestStamp : undefined;
          row.duplicateKeeperId = keeper.id;
          row.duplicateOccurrence = row !== keeper;
        });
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
  // policy (opcional): { documentation: "estrita" | "green_comprova" } — regra 4, ver DOCUMENTATION_POLICIES.
  // Troca de chip junto com a venda (decisão do responsável, 17/12/2026): ativação, migração, troca de plano,
  // aparelho ou acessório feitos com troca de chip estavam corretos. Quando a venda de um sistema não tem
  // correspondente no outro e o outro sistema registrou só a troca de chip da mesma linha (mesmo protocolo, ou
  // mesmo GSM até 3 dias), o registro da troca de chip vale como evidência da venda: o pacote "trc_chip" do
  // Thalles comprova a venda do Datasys, e o lançamento "TROCA DE CHIP" do Datasys comprova o pacote do Thalles.
  // A troca de chip sozinha continua fora da auditoria.
  const CHIP_PAIR_DAYS = 3;
  function attachChipSwapEvidence(scope) {
    const M = Match();
    const dayOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) / 86400000 : NaN; };
    const dateOf = row => row.saleDateISO || row.createdDateISO || "";
    const near = (a, b) => Math.abs(dayOf(dateOf(a)) - dayOf(dateOf(b))) <= CHIP_PAIR_DAYS;
    const isSale = row => !M.isFiberSale(row) && (M.isPlanSaleOperation(row) || M.isDeviceOrAccessorySale(row) ||
      /fidbase/.test(normalize(row.operation)));
    // Venda que já tem (ou pode ter) correspondente no outro sistema — mesmo protocolo, ou mesmo GSM/CPF até 15 dias —
    // segue o vínculo normal; a troca de chip só supre a falta de qualquer correspondente.
    const within = (a, b) => Math.abs(dayOf(dateOf(a)) - dayOf(dateOf(b))) <= REPEAT_WINDOW_DAYS - 1;
    const counterpart = (row, others) => others.some(other => (row.transactionKey && other.transactionKey === row.transactionKey) ||
      (((row.gsmKey && other.gsmKey === row.gsmKey) || (row.cpfCnpjKey && other.cpfCnpjKey === row.cpfCnpjKey)) && within(row, other)));
    const rescued = { Datasys: 0, Thalles: 0 };
    const attach = (ignoredList, keptChipSide, partners, side) => {
      const chips = ignoredList.filter(row => row.scopeExclusion === "troca_chip");
      const used = new Set();
      // O vínculo usa o protocolo da venda: sem protocolo no registro da venda não há vínculo seguro.
      partners.filter(isSale).forEach(partner => {
        if (!partner.transactionKey || counterpart(partner, keptChipSide)) return;
        const options = chips.filter(chip => !used.has(chip) && ((partner.transactionKey && chip.transactionKey === partner.transactionKey) ||
          (partner.gsmKey && chip.gsmKey === partner.gsmKey && near(partner, chip))));
        if (!options.length) return;
        const rank = chip => (chip.transactionKey && chip.transactionKey === partner.transactionKey ? 0 : 10) +
          (side === "Thalles" && !isGreen(chip) ? 5 : 0) + Math.abs(dayOf(dateOf(chip)) - dayOf(dateOf(partner)));
        const chip = options.sort((a, b) => rank(a) - rank(b))[0];
        used.add(chip);
        chip.chipSwapEvidence = true;
        chip.chipOriginalTransactionKey = chip.transactionKey;
        chip.transactionKey = partner.transactionKey;
        delete chip.scopeExclusion;
        keptChipSide.push(chip);
        rescued[side] += 1;
      });
      return ignoredList.filter(row => !used.has(row));
    };
    scope.ignoredThalles = attach(scope.ignoredThalles, scope.thalles, scope.datasys, "Thalles");
    scope.ignoredDatasys = attach(scope.ignoredDatasys, scope.datasys, scope.thalles, "Datasys");
    const total = rescued.Datasys + rescued.Thalles;
    if (total) {
      scope.ignoredReasons.troca_chip = Math.max(0, (scope.ignoredReasons.troca_chip || 0) - total);
      if (!scope.ignoredReasons.troca_chip) delete scope.ignoredReasons.troca_chip;
      scope.ignoredChipSwaps = Math.max(0, (scope.ignoredChipSwaps || 0) - total);
      scope.ignoredCount = Math.max(0, (scope.ignoredCount || 0) - total);
    }
    scope.chipSwapEvidence = rescued;
    return scope;
  }

  // Vendedor provável das vendas sem vendedor (ex.: "Não lançada no Datasys"): o Thalles informa a matrícula de quem
  // criou o pacote. A matrícula só vira nome quando pelo menos 3 vendas identificadas da mesma auditoria a ligam a um
  // vendedor em 90% dos casos. É uma sugestão para a cobrança: não muda o vendedor da venda nem o resultado.
  const SELLER_MIN_SALES = 3, SELLER_MIN_SHARE = 0.9, UNKNOWN_SELLER = "Não identificado";
  const hasSeller = row => Boolean(clean(row.seller)) && row.seller !== UNKNOWN_SELLER;
  function packageCreatorOf(row, thallesBySource) {
    const rows = [...(row.sourceRows?.thalles || []), ...(row.sourceRows?.thallesSuperseded || [])];
    const creators = uniqueValues(rows.map(id => thallesBySource.get(Number(id))).filter(Boolean),
      item => clean(Thales().valueByHeader(item, "Usuário criador do pacote")).toLowerCase());
    return creators.length === 1 ? creators[0] : "";
  }
  // Loja pelo vendedor (pedido do responsável, 24/12/2026): o Thalles só traz o código da loja. Quando nenhuma venda liga o
  // código a uma loja, vale a loja em que quem criou o pacote faz 90% ou mais das vendas do Datasys nesta auditoria.
  function nameStoresBySeller(results, thallesBySource) {
    const M = Match();
    const unnamed = results.filter(row => !M.isNamedStore(row.store));
    if (!unnamed.length) return;
    const storesByCreator = new Map();
    results.filter(row => row.sourceRows.datasys.length && row.sourceRows.thalles.length && M.isNamedStore(row.store)).forEach(row => {
      const creator = packageCreatorOf(row, thallesBySource);
      if (!creator) return;
      if (!storesByCreator.has(creator)) storesByCreator.set(creator, new Map());
      const stores = storesByCreator.get(creator);
      stores.set(row.store, (stores.get(row.store) || 0) + 1);
    });
    unnamed.forEach(row => {
      const stores = [...(storesByCreator.get(packageCreatorOf(row, thallesBySource)) || new Map()).entries()].sort((a, b) => b[1] - a[1]);
      const total = stores.reduce((sum, entry) => sum + entry[1], 0);
      if (!total || stores[0][1] / total < SELLER_MIN_SHARE) return;
      row.store = stores[0][0];
      row.storeFromSeller = true;
    });
  }
  function suggestSellers(results, thallesBySource) {
    const creatorOf = row => packageCreatorOf(row, thallesBySource);
    const salesByCreator = new Map();
    const unknown = [];
    results.forEach(row => {
      const creator = creatorOf(row);
      if (!creator) return;
      if (!hasSeller(row)) { unknown.push([row, creator]); return; }
      if (!salesByCreator.has(creator)) salesByCreator.set(creator, new Map());
      const sellers = salesByCreator.get(creator);
      sellers.set(row.seller, (sellers.get(row.seller) || 0) + 1);
    });
    unknown.forEach(([row, creator]) => {
      row.packageCreator = creator;
      const sellers = [...(salesByCreator.get(creator) || new Map()).entries()].sort((a, b) => b[1] - a[1]);
      const total = sellers.reduce((sum, entry) => sum + entry[1], 0);
      if (total >= SELLER_MIN_SALES && sellers[0][1] / total >= SELLER_MIN_SHARE) row.sellerSuggestion = sellers[0][0];
      else if (total) row.sellerCandidates = sellers.slice(0, 2).map(entry => entry[0]);
    });
  }
  // Texto do vendedor na tela: o nome dos relatórios, o provável ou os possíveis (sempre identificados como tal). A
  // matrícula do Thalles não aparece como vendedor (pedido do responsável, 24/12/2026); fica na coluna própria do Excel.
  // "LIVE TIM"/"TIM Live" é o nome antigo da TIM Fibra no Datasys: a tela e o Excel mostram "TIM FIBRA".
  function operationLabel(value) {
    return clean(value).replace(/\b(live\s+tim|tim\s+live)\b/gi, "TIM FIBRA");
  }
  function sellerLabel(row) {
    if (hasSeller(row)) return row.seller;
    if (row.sellerSuggestion) return row.sellerSuggestion + " (provável)";
    if ((row.sellerCandidates || []).length) return row.sellerCandidates.join(" ou ") + " (conferir)";
    return row.seller || UNKNOWN_SELLER;
  }

  function runAudit({ datasysSheet, thallesSheets, policy }) {
    const documentationPolicy = DOCUMENTATION_POLICIES.includes(policy?.documentation) ? policy.documentation : DEFAULT_DOCUMENTATION_POLICY;
    const M = Match();
    if (!datasysSheet || !Array.isArray(thallesSheets) || !thallesSheets.length) throw new Error("Informe as abas Datasys e Thalles.");
    const datasys = convertSheet(datasysSheet.matrix, "Datasys", datasysSheet.sheetName || "", 0, datasysSheet.rowOffset || 0);
    const thallesParsed = thallesSheets.map((sheet, index) => convertSheet(sheet.matrix, "Thalles", sheet.sheetName || "", (index + 1) * 1000000, sheet.rowOffset || 0));
    const thallesAllRows = thallesParsed.flatMap(sheet => sheet.rows);
    inferTruncatedDates(thallesAllRows);
    const thallesDeduped = Thales().deduplicateThallesRows(thallesAllRows);
    const datasysCopies = collectDatasysCopies(datasys.rows);
    const copyRows = new Set(datasysCopies.map(item => item.original));
    const datasysUnique = datasys.rows.filter(row => !copyRows.has(row));
    const scope = attachChipSwapEvidence(M.filterNonAuditableOperations(datasysUnique, thallesDeduped.rows));
    // Nenhuma linha lida = arquivo/aba errado. Linhas lidas mas todas fora do escopo é um
    // resultado válido (zero vendas auditáveis, com os motivos de exclusão no resumo).
    if (!datasys.totalRead && !thallesAllRows.length) {
      throw new Error("Não encontrei registros nos relatórios Datasys e Thalles. Confira as abas e os cabeçalhos.");
    }
    reconcileDatasysContracts(scope.datasys, thallesDeduped.rows);
    const comparisonAll = compareReports(scope.datasys, scope.thalles);
    const conclusions = concludeUnmatched(comparisonAll, datasys.rows,
      [...scope.ignoredDatasys, ...scope.datasysOnly, ...scope.datasys.filter(row => row.chipSwapEvidence)], thallesDeduped.rows,
      new Set(scope.thalles.map(row => digits(row.contract)).filter(Boolean)));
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
    nameStoresBySeller(comparison, new Map(thallesDeduped.rows.map(row => [Number(row.sourceRow), row])));
    const unnamed = comparison.filter(row => !M.isNamedStore(row.store));
    const results = comparison.filter(row => M.isNamedStore(row.store));
    const datasysBySource = new Map(datasys.rows.map(row => [Number(row.sourceRow), row]));
    const thallesBySource = new Map(thallesDeduped.rows.map(row => [Number(row.sourceRow), row]));
    results.forEach(row => {
      row.sourceEvidence = {
        datasys: row.sourceRows.datasys.map(id => datasysBySource.get(Number(id))).filter(Boolean).map(item => sourceEvidence(item, "Datasys")),
        // Pacotes substituídos (reenvio no mesmo protocolo ou pacote não aprovado trocado pelo aprovado) ficam como
        // evidência marcada; o ID do pacote da venda mostra só o pacote que decide.
        thalles: [...new Set([...row.sourceRows.thalles, ...(row.sourceRows.thallesSuperseded || [])].map(Number))]
          .map(id => thallesBySource.get(id)).filter(Boolean).map(item => ({
            ...sourceEvidence(item, "Thales"),
            superseded: (row.supersededPackages || []).some(info => Number(info.sourceRow) === Number(item.sourceRow)) || undefined
          }))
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
    suggestSellers(results, thallesBySource);
    results.forEach(row => { row.documentationPolicy = documentationPolicy; });
    annotateCbcfEligibility(results);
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
      possibleRepeatedPackages: results.filter(row => row.repeatedPackageOfLinkedSale === true).length,
      pairsFolded: conclusions.pairsFolded || 0,
      supersededPackages: results.reduce((sum, row) => sum + (row.supersededPackages || []).length, 0),
      documentationPolicy,
      documentationWithoutEvidence: results.filter(row => row.greenConfirmed === true && row.documentationEvidence && row.documentationEvidence !== "enviada").length,
      ignoredListed: ignoredList.length,
      thallesTruncated: thallesDeduped.rows.filter(row => row.truncated).length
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
    // CSV do Thalles (separado por "|") aberto e salvo no Excel: toda linha ganha ";;" no fim.
    if (separator === "|") rows.forEach(cells => { cells[cells.length - 1] = cells[cells.length - 1].replace(/;+\s*$/, ""); });
    return rows.filter(cells => cells.some(cell => String(cell).trim() !== ""));
  }
  // CSV aberto no Excel e salvo como .xlsx: o relatório inteiro fica dentro da coluna A ("MSISDN|CPF|CNPJ|...").
  // O Excel ainda quebra em B, C... as linhas que têm o separador dele (";", ou "," quando o do arquivo é ";").
  function unpackSingleColumn(matrix) {
    const filled = row => (row || []).filter(cell => clean(cell) !== "").length;
    const header = (matrix || []).slice(0, 15).find(row => filled(row) === 1 && ["|", ";", "\t"].some(sep => clean(row[0]).split(sep).length >= 6));
    if (!header) return matrix;
    const separator = ["|", ";", "\t"].map(sep => [sep, clean(header[0]).split(sep).length]).sort((a, b) => b[1] - a[1])[0][0];
    const broken = separator === ";" ? "," : ";";
    return matrix.map(row => {
      if (!filled(row)) return row;
      const text = row.map(cell => String(cell ?? "")).join(broken);
      return text.replace(broken === ";" ? /;+\s*$/ : /,+\s*$/, "").split(separator);
    });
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
          matrix: unpackSingleColumn(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false, blankrows: true })) };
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
    if (!selected.length) throw new Error("Não reconheci " + fileName + " como relatório do " + source + ": não achei as colunas esperadas. Baixe o relatório de novo e importe sem abrir no Excel.");
    return { sheets: selected, ignoredSheets: sheets.filter(sheet => !selected.includes(sheet)).map(sheet => sheet.sheetName) };
  }

  // Reconhece de qual sistema é um relatório pelo cabeçalho (arquivos arrastados para a janela). Lê só o começo do
  // arquivo. Devolve "Datasys", "Thalles" ou "" (não reconhecido, ex.: o próprio Excel exportado pela auditoria).
  const SOURCE_MARKERS = {
    Thalles: ["iddopacote", "idpacote", "msisdn", "statusdetalhado", "statustimcapture", "historicodealteracoes", "usuariocriadordopacote"],
    Datasys: ["pedido", "numeropv", "datapedido", "filial", "fonecliente", "grupoestoque", "modalidadevenda", "modalidadedevenda", "planohabilitacao", "planooperadora"]
  };
  function detectReportSource(XLSX, bytes, fileName) {
    const extension = validateUploadFile({ name: fileName, size: bytes.byteLength ?? bytes.length });
    let matrices;
    const fromWorkbook = workbook => (workbook.SheetNames || []).map(name =>
      unpackSingleColumn(XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: false, blankrows: false })));
    if (sniffSpreadsheet(bytes, extension) === "text") {
      const text = decodeText(bytes);
      matrices = /^\s*<(html|table|!doctype)/i.test(text) ? fromWorkbook(XLSX.read(text, { type: "string", raw: true, sheetRows: 15 }))
        : [splitCsv(text.split(/\r?\n/, 15).join("\n"))];
    } else matrices = fromWorkbook(XLSX.read(bytes, { type: "array", sheetRows: 15 }));
    const scores = { Datasys: 0, Thalles: 0 };
    for (const matrix of matrices) {
      const { rows, headerIndex } = findHeaderRow(matrix);
      const headers = (rows[headerIndex] || []).map(normalize);
      if (headers.includes("idauditoria")) return "";
      Object.entries(SOURCE_MARKERS).forEach(([source, markers]) => {
        scores[source] = Math.max(scores[source], markers.filter(marker => headers.includes(marker)).length);
      });
    }
    if (scores.Datasys === scores.Thalles) return "";
    return scores.Datasys > scores.Thalles ? "Datasys" : "Thalles";
  }

  // Situação da auditoria para o histórico, pelo que falta fazer. Venda já consultada que só espera o prazo de 15 dias
  // acabar não deixa a auditoria incompleta: ela está na Agenda.
  function auditSituation(results, cbcfByGsm) {
    const M = Match(), rows = Array.isArray(results) ? results : [];
    const consultable = M.filterEligibleCbcfSales(rows).concat(rows.filter(M.isPlanLookup));
    const missing = consultable.filter(row => (M.isPlanLookup(row) ? M.deviceLookupMissing(row) : M.cbcfNeedsQuery(row) && M.linePlanCheck(row)?.status !== "recent") && !["fidelity_window_open", "fidelity_reason_incompatible"].includes(String(row.cbcfSaleCheck?.status || "").toLowerCase()));
    return { consultable: consultable.length, missing: missing.length, pending: rows.filter(row => categoryOf(row, cbcfByGsm || {}) === "pending").length };
  }
  function situationLabel(situation) {
    if (!situation) return "";
    if (situation.missing) return situation.missing === situation.consultable ? "CBCF não consultado"
      : situation.missing === 1 ? "falta 1 consulta no CBCF" : "faltam " + situation.missing + " consultas no CBCF";
    return "concluída" + (situation.pending ? " · " + situation.pending + (situation.pending === 1 ? " pendente" : " pendentes") : "");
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

  // Vendas que exigem CBCF mas não podem ser enviadas: motivo explícito (em vez de "Aguardando consulta" sem fim).
  // Só identificador e data; as demais condições (vínculo, green, ambiguidades) já têm rótulo próprio antes do CBCF.
  function annotateCbcfEligibility(results) {
    const M = Match();
    const eligible = new Set(M.filterEligibleCbcfSales(results));
    (Array.isArray(results) ? results : []).forEach(row => {
      delete row.cbcfBlockedReason;
      if (!row.cbcfRequired || eligible.has(row) || !M.cbcfNeedsQuery(row)) return;
      if (row.transactionMatched !== true || row.greenConfirmed !== true) return;
      if (!M.parseDateOnly(row.saleDate)) row.cbcfBlockedReason = "data_invalida";
      else if (!M.cbcfLookupIdentifier(row)) row.cbcfBlockedReason = "sem_identificador";
    });
    return results;
  }

  // Regra 4: aplica à auditoria a política de comprovação da documentação escolhida pelo usuário (decisão da
  // gerência). Registra a mudança na própria auditoria; não altera o resultado gravado de auditorias antigas.
  function setDocumentationPolicy(audit, value, when = new Date().toISOString()) {
    if (!audit || !DOCUMENTATION_POLICIES.includes(value)) return { applied: false };
    const previous = audit.documentationPolicy || DEFAULT_DOCUMENTATION_POLICY;
    if (previous === value) return { applied: false, unchanged: true };
    audit.documentationPolicy = value;
    (audit.results || []).forEach(row => { if (row && !row.useFrozenState) row.documentationPolicy = value; });
    audit.policyLog = (Array.isArray(audit.policyLog) ? audit.policyLog : []).concat([{ at: when, field: "documentation", from: previous, to: value }]);
    if (audit.sourceSummary) audit.sourceSummary.documentationPolicy = value;
    return { applied: true, previous };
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
      const evidence = { ...cbcfEvidenceFromItem(item), consultedOn: String(response.consultedOn || "") };
      target.cbcfByGsm[gsm] = evidence;
      results.forEach(row => { if (digits(row.gsm) === gsm && saleIds.has(String(row.id))) row.cbcfBatch = evidence; });
      evidenceApplied += 1;
    });
    // Fibra consultada só pelo CPF/CNPJ: a evidência fica na própria venda, não em cbcfByGsm.
    (Array.isArray(response.documentResults) ? response.documentResults : []).forEach(item => {
      const ids = (Array.isArray(item.saleIds) ? item.saleIds : []).map(String).filter(id => saleIds.has(id));
      if (!ids.length) return;
      const evidence = cbcfEvidenceFromItem(item);
      results.forEach(row => { if (ids.includes(String(row.id))) row.cbcfBatch = { ...evidence, lookup: "document" }; });
      evidenceApplied += 1;
    });
    (Array.isArray(response.saleChecks) ? response.saleChecks : []).forEach(check => {
      if (!saleIds.has(String(check.saleId))) return;
      const row = results.find(item => String(item.id) === String(check.saleId));
      // Lançada como Dependente/Express/Fit: se no CBCF a linha é de outro plano, a venda passa a exigir a fidelização do produto.
      if (row?.confirmPlan) {
        const linePlan = Match().linePlanCheck(row), different = linePlan.status === "different" && !linePlan.exempt;
        if (row.cbcfRequired && !different) { row.cbcf = "na"; row.cbcfSaleCheck = { status: "not_required", label: "CBCF não exigido para esta venda" }; }
        row.cbcfRequired = different;
      }
      // Produto consultado só pelo plano da linha ou pela data da fidelização: a fidelização não decide a venda.
      if (!row || Match().isDeviceLookup(row)) return;
      row.cbcfSaleCheck = { status: String(check.status || "pending"), label: String(check.label || "Vínculo contratual não confirmado") };
      if (check.evidence && typeof check.evidence === "object") row.cbcfSaleCheck.evidence = check.evidence;
      if (response.consultedOn) row.cbcfSaleCheck.consultedOn = String(response.consultedOn);
      const M = Match();
      // Agente de versão anterior: "motivo não comprovado" só com benefício/motivo incompatível vira erro (regra atual).
      row.cbcfSaleCheck = M.reinterpretCbcfCheck(row.cbcfSaleCheck, row.eligibleKind, row.fiberLine);
      check = row.cbcfSaleCheck;
      row.cbcf = M.isCbcfApprovalStatus(check.status) ? "yes" : M.isFidelityNotCreatedStatus(check.status) ? "no" : "pending";
      row.cbcfSnapshot = { ...(row.cbcfSnapshot || {}), status: row.cbcf, label: row.cbcfSaleCheck.label, saleCheckStatus: row.cbcfSaleCheck.status };
      checksApplied += 1;
    });
    return { applied: true, evidenceApplied, checksApplied };
  }

  // Percentual exibido no painel: nunca arredonda para 100% antes da hora (199 de 200 = 99%) nem esconde
  // um valor pequeno como 0% (1 de 500 = "<1%"). 100% só quando value >= total.
  function safePercent(value, total) {
    const part = Number(value) || 0, whole = Number(total) || 0;
    if (whole <= 0 || part <= 0) return "0%";
    if (part >= whole) return "100%";
    const pct = Math.floor(part * 100 / whole); // multiplica antes: 29 de 100 dá 29%, não 28,99%
    return pct < 1 ? "<1%" : pct + "%";
  }

  return {
    RULES_VERSION, SCHEMA_VERSION, safePercent, aliases, canonicalGsm, findColumn, findHeaderRow, isThallesSheet, convertSheet,
    thallesValidationFailures, compareOperationFields, classifyPrimaryOperation, compareReports, resultState,
    categoryOf, summarizeResults, runAudit, sourceEvidence, collectDatasysCopies, migrateAuditRecord, CBCF_PENDING_LABELS,
    CBCF_ERROR_LABELS, CBCF_BLOCKED_LABELS, freezeResultStates, applyCbcfBatchResponse, cbcfEvidenceFromItem, markPossibleDuplicates, buildDatasysOnlyResults,
    DOCUMENTATION_POLICIES, DEFAULT_DOCUMENTATION_POLICY, setDocumentationPolicy, annotateCbcfEligibility, REPEAT_WINDOW_DAYS,
    thallesDocumentationEvidence, documentationEvidenceOf, thallesStatusClass, selectEffectivePackages, concludeUnmatched,
    validateUploadFile, sniffSpreadsheet, decodeText, splitCsv, normalizeDateCells, readWorkbook, detectReportSource, sellerLabel, operationLabel, auditSituation, situationLabel, MAX_UPLOAD_BYTES
  };
});
