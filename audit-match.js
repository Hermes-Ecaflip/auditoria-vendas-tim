(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditMatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const semanticHeaderAliases = {
    customer: ["nomecliente", "nomedocliente", "cliente", "assinante", "titular", "nome"],
    plan: ["nomedoplano", "nomeplano", "planohabilitacao", "planohabilita", "planoantigo", "planocontratado", "oferta", "plano", "pacote"],
    seller: ["nomevendedor", "nomedovendedor", "nomeconsultor", "nomedoconsultor", "consultor", "vendedor"]
  };

  // Resolve uma coluna pelo significado do cabeçalho, aceitando variações de escrita.
  function resolveSemanticHeader(headers, kind) {
    const choices = semanticHeaderAliases[kind];
    if (!Array.isArray(choices)) return null;
    const normalized = headers.map(normalizeHeader);
    for (const choice of choices) {
      const index = normalized.findIndex(value => value === choice);
      if (index >= 0) return headers[index];
    }
    return null;
  }

  // Cruza Datasys e Thalles por chaves alternativas quando a chave principal não é suficiente.
  function buildFallbackMatches(datasys, thalles) {
    const matches = new Map();
    const usedThalles = new Set();
    const indexRows = (rows, keyOf) => {
      const index = new Map();
      rows.forEach((row, rowIndex) => {
        const key = keyOf(row);
        if (!key) return;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ row, index: rowIndex });
      });
      return index;
    };
    const rawValue = (row, names) => {
      const raw = row?.raw || {};
      const wanted = new Set(names.map(normalizeHeader));
      const header = Object.keys(raw).find(name => wanted.has(normalizeHeader(name)));
      return header ? String(raw[header] ?? "").trim() : "";
    };
    const gsmOf = row => String(row?.gsmKey || row?.gsm || "").replace(/\\D/g, "");
    const docOf = row => String(row?.cpfCnpjKey || row?.cpfCnpj || rawValue(row, ["CPF", "CNPJ", "CPF Cliente", "CNPJ Cliente"])).replace(/\\D/g, "");
    const planOf = row => normalizeHeader(row?.planKey || row?.plan || rawValue(row, ["Nome do Plano", "Nome Plano", "Plano Habilitação", "Plano Contratado"]));
    const dateOf = row => parseDateOnly(row?.saleDateISO || row?.saleDate || row?.date || rawValue(row, ["Data da Transação", "Data Pedido", "Data Venda"]));
    const transactionOf = row => String(row?.transactionKey || row?.transactionId || rawValue(row, ["Protocolo", "Número Ordem Siebel"])).replace(/\\D/g, "");

    const addTier = (keyOf, method, allowDifferentTransactions, requireMissingGsm = false) => {
      const leftIndex = indexRows(datasys, keyOf);
      const rightIndex = indexRows(thalles, keyOf);
      for (const [key, leftRows] of leftIndex) {
        const rightRows = rightIndex.get(key) || [];
        if (leftRows.length !== 1 || rightRows.length !== 1) continue;
        const left = leftRows[0], right = rightRows[0];
        if (matches.has(left.index) || usedThalles.has(right.index)) continue;
        const leftGsm = gsmOf(left.row), rightGsm = gsmOf(right.row);
        const leftDoc = docOf(left.row), rightDoc = docOf(right.row);
        const leftPlan = planOf(left.row), rightPlan = planOf(right.row);
        const leftDate = dateOf(left.row), rightDate = dateOf(right.row);
        if (leftGsm && rightGsm && leftGsm !== rightGsm) continue;
        if (leftDoc && rightDoc && leftDoc !== rightDoc) continue;
        if (leftPlan && rightPlan && leftPlan !== rightPlan) continue;
        if (leftDate && rightDate && leftDate !== rightDate) continue;
        if (requireMissingGsm && leftGsm && rightGsm) continue;
        const leftTransaction = transactionOf(left.row);
        const rightTransaction = transactionOf(right.row);
        if (leftTransaction && rightTransaction && leftTransaction === rightTransaction) continue;
        const transactionConflict = Boolean(leftTransaction && rightTransaction && leftTransaction !== rightTransaction);
        if (transactionConflict && !allowDifferentTransactions) continue;
        matches.set(left.index, {
          row: right.row, index: right.index, matchMethod: method, transactionConflict
        });
        usedThalles.add(right.index);
      }
    };

    // Prioridade: GSM + CPF/CNPJ + plano de destino + data, todos únicos.
    // Essa combinação pode conciliar IDs transacionais divergentes sem usar GSM isoladamente.
    addTier(row => {
      const gsm = gsmOf(row), doc = docOf(row), plan = planOf(row), date = dateOf(row);
      return gsm && doc && plan && date ? [gsm, doc, plan, date].join("|") : "";
    }, "gsm_cpf_plan_date", true);

    // Se uma fonte não tiver GSM, permite CPF/CNPJ + plano + data únicos,
    // desde que qualquer GSM disponível não entre em conflito.
    addTier(row => {
      const doc = docOf(row), plan = planOf(row), date = dateOf(row);
      return doc && plan && date ? [doc, plan, date].join("|") : "";
    }, "cpf_plan_date", true, true);

    // Último recurso: GSM + CPF/CNPJ únicos, sem conflito conhecido de plano/data/ID.
    addTier(row => {
      const gsm = gsmOf(row), doc = docOf(row);
      return gsm && doc ? [gsm, doc].join("|") : "";
    }, "customer_gsm_unique", false);
    return matches;
  }

  // Infere nomes de lojas do Thalles usando correspondências já confirmadas.
  function inferThallesStoreNames(datasys, thalles, fallbackMatches = new Map()) {
    const byTransaction = new Map();
    const datasysCounts = new Map();
    thalles.forEach(row => {
      const key = String(row?.transactionKey || "").trim();
      if (!key) return;
      if (!byTransaction.has(key)) byTransaction.set(key, []);
      byTransaction.get(key).push(row);
    });
    datasys.forEach(row => {
      const key = String(row?.transactionKey || "").trim();
      if (key) datasysCounts.set(key, (datasysCounts.get(key) || 0) + 1);
    });
    const namesByCode = new Map();
    const addPair = (dsRow, thRow) => {
      const storeName = String(dsRow?.store || "").trim();
      if (!isNamedStore(storeName)) return;
      const raw = thRow?.raw || {};
      const header = Object.keys(raw).find(name =>
        ["codigodaloja", "iddaloja", "codigopdv", "idpdv"].includes(normalizeHeader(name))
      );
      const code = String(thRow?.storeCode || (header ? raw[header] : "") || "").trim();
      if (!code) return;
      if (!namesByCode.has(code)) namesByCode.set(code, new Set());
      namesByCode.get(code).add(storeName);
    };
    datasys.forEach(row => {
      const transaction = String(row?.transactionKey || "").trim();
      if (!transaction || datasysCounts.get(transaction) !== 1) return;
      const candidates = byTransaction.get(transaction) || [];
      if (candidates.length === 1) addPair(row, candidates[0]);
    });
    fallbackMatches.forEach((match, datasysIndex) => {
      const dsRow = datasys[Number(datasysIndex)];
      if (dsRow && match?.row) addPair(dsRow, match.row);
    });
    const resolved = new Map();
    namesByCode.forEach((names, code) => {
      if (names.size === 1) resolved.set(code, [...names][0]);
    });
    return resolved;
  }
  // Normaliza cabeçalhos para comparar textos com acentos, espaços e pontuação diferentes.
  function normalizeHeader(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  // Classifica o identificador como IMEI, ICCID, serial de acessório ou não identificado.
  function classifySerialIdentifier(value, itemType = "") {
    const digits = String(value ?? "").replace(/\D/g, "");
    if (!digits) return "unidentified";
    if (digits.startsWith("8955")) return "iccid";
    if (/acessorio|acessório|acessory/.test(normalizeHeader(itemType))) return "accessory_serial";
    if (normalizeHeader(itemType) === "aparelho" && digits.length >= 14 && digits.length <= 16) return "imei";
    return "unidentified";
  }

  // Localiza as colunas que podem conter CPF ou CNPJ do cliente.
  function customerDocumentColumns(headers) {
    return headers.filter(header => {
      const key = normalizeHeader(header);
      if (/vendedor|consultor|operador|usuario/.test(key)) return false;
      return ["cpf", "cnpj", "cpfcnpj", "cpfcliente", "cnpjcliente", "documento", "documentodocliente", "numerodocumento"].includes(key)
        || key.startsWith("cpfcliente") || key.startsWith("cnpjcliente") || key.startsWith("documentodocliente");
    });
  }

  // Extrai documentos e sinaliza quando há mais de um valor possível.
  function customerDocumentValues(raw, headers) {
    const documents = [...new Set(headers.map(header => String(raw[header] ?? "").replace(/\D/g, ""))
      .filter(value => value.length === 11 || value.length === 14))];
    return { key: documents.length === 1 ? documents[0] : "", ambiguous: documents.length > 1 };
  }

  // Converte datas para um formato único, sem considerar o horário.
  function parseDateOnly(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
    }
    const text = String(value ?? "").trim();
    if (!text) return "";
    if (/^\d{8}$/.test(text)) {
      const firstYear = Number(text.slice(0, 4));
      const day = firstYear >= 1900 && firstYear <= 2100 ? Number(text.slice(6, 8)) : Number(text.slice(0, 2));
      const month = firstYear >= 1900 && firstYear <= 2100 ? Number(text.slice(4, 6)) : Number(text.slice(2, 4));
      const year = firstYear >= 1900 && firstYear <= 2100 ? firstYear : Number(text.slice(4, 8));
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
        ? [String(year), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-") : "";
    }
    let match = text.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})/);
    if (match) {
      const year = match[3].length === 2 ? Number("20" + match[3]) : Number(match[3]);
      const day = Number(match[1]), month = Number(match[2]);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
        ? [String(year), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-") : "";
    }
    match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return match[1] + "-" + match[2] + "-" + match[3];
    return "";
  }

  // Seleciona somente vendas que atendem a todos os requisitos para consulta CBCF.
  function filterEligibleCbcfSales(rows) {
    const candidates = rows.filter(row => {
      const gsm = String(row.gsm ?? "").replace(/\D/g, "");
      return gsm.length >= 10 && gsm.length <= 13
        && !isNonAuditableOperation(row)
        && row.transactionMatched === true
        && row.greenConfirmed === true
        && row.cbcfRequired === true
        && row.contractAmbiguous !== true
        && row.saleDateAmbiguous !== true
        && Boolean(parseDateOnly(row.saleDate));
    });
    const perGsm = new Map();
    candidates.forEach(row => {
      const gsm = String(row.gsm).replace(/\D/g, "");
      perGsm.set(gsm, (perGsm.get(gsm) || 0) + 1);
    });
    return candidates.filter(row => {
      if (String(row.contract ?? "").replace(/\D/g, "")) return true;
      const gsm = String(row.gsm).replace(/\D/g, "");
      return perGsm.get(gsm) === 1;
    });
  }


  // Reconhece operações de troca ou substituição de chip.
  function isChipSwapOperation(row) {
    const operations = [row?.operation, row?.modality, row?.orderType].map(normalizeHeader);
    return operations.some(operation =>
      operation.includes("trocadechip") ||
      operation.includes("trocachip") ||
      operation.includes("trcchip") ||
      operation.includes("substituicaodechip") ||
      operation.includes("reposicaodechip"));
  }

  // Reconhece operações de troca ou transferência de titularidade.
  function isOwnershipTransferOperation(row) {
    const operations = [row?.operation, row?.modality, row?.orderType].map(normalizeHeader);
    return operations.some(operation =>
      operation === "trocatit" ||
      operation.includes("trocatitularidade") ||
      operation.includes("trocadetitularidade") ||
      operation.includes("trctit") ||
      operation.includes("transferenciadetitularidade") ||
      operation.includes("alteracaodetitularidade") ||
      operation.includes("mudancadetitularidade"));
  }

  // Ativações e migrações somente de plano são auditáveis por padrão.
  // São excluídas quando o plano/operação é Dependente, Express ou Fit.
  // Se houver aparelho ou acessório TIM, prevalece a auditoria do produto.
  function isPlanOnlyOperation(row) {
    const operation = operationText(row);
    const plan = targetPlanText(row);
    const hasActivation = /ativacao|ativpos|ativcont|ativpre/.test(operation);
    const hasMigration = /migracao|migr(?:tt)?pre/.test(operation);
    const isPlanChange = /trcplano|trocadeplano|mudancadeplano|upgrade/.test(operation);
    const isDependent = /dependente/.test(operation) || (isPlanChange && /dependente/.test(plan));
    const isExcludedOffer = (hasActivation || hasMigration) && isExpressOrFitPlan(row);
    return (isDependent || isExcludedOffer) && !isDeviceOrAccessorySale(row);
  }

  // Centraliza as operações que não pertencem ao escopo da auditoria.
  function isNonAuditableOperation(row) {
    return isChipSwapOperation(row) || isOwnershipTransferOperation(row) || isPlanOnlyOperation(row);
  }

  // Consulta o catálogo oficial de acessórios TIM.
  function timAccessory(row) {
    let catalog = typeof globalThis !== "undefined" ? globalThis.TelecelAuditProducts : null;
    if (!catalog && typeof require === "function") {
      try { catalog = require("./audit-products.js"); } catch (_) {}
    }
    return catalog && typeof catalog.findAccessory === "function" ? catalog.findAccessory(row) : null;
  }
  // Confirma se a linha representa um acessório do catálogo TIM.
  function isTimAccessorySale(row) {
    return Boolean(timAccessory(row));
  }

  // Identifica acessórios de terceiros, sem classificá-los como acessórios TIM.
  function isThirdPartyAccessorySale(row) {
    const raw = row?.raw || {};
    const stock = normalizeHeader(raw["Grupo Estoque"] || raw["Grupo de Estoque"] || "");
    const productType = normalizeHeader(raw["Tipo Produto"] || raw["Tipo de Produto"] || "");
    const hasAccessoryMarker = stock.includes("acessorio") || productType === "ac" ||
      Boolean(row?.accessorySerialKey || row?.accessorySerial);
    return hasAccessoryMarker && !isTimAccessorySale(row);
  }

  // Define se a linha representa plano, aparelho ou acessório elegível.
  function isQualifyingPlanDeviceOrAccessory(row) {
    const operation = normalizeHeader([row?.operation, row?.modality, row?.orderType].join(" "));
    const raw = row?.raw || {};
    const plan = normalizeHeader(row?.planKey || row?.plan || raw["Nome do Plano"] || raw["Plano Habilitação"] || raw["Plano Habilita"] || raw["Plano Antigo"] || "");
    const hasPlan = Boolean(plan && !["0", "nao", "naoaplicavel", "naoinformado", "naoinformada", "-"].includes(plan));
    const stock = normalizeHeader(raw["Grupo Estoque"] || raw["Grupo de Estoque"] || "");
    const productType = normalizeHeader(raw["Tipo Produto"] || raw["Tipo de Produto"] || "");
    const isDevice = stock.includes("aparelho") || productType === "ap" || row?.serialType === "imei" || Boolean(row?.imeiKey);
    const isAccessory = isTimAccessorySale(row);
    const isPlanMigration = hasPlan && /(migr|trocadeplano|mudancadeplano|trcplano|upgrade)/.test(operation);
    return isPlanMigration || isDevice || isAccessory;
  }

  // Remove chip swaps and ownership transfers before protocol matching.
  // Other eligible operations that share the same protocol remain auditable.
  // Remove operações fora do escopo antes do cruzamento, preservando outras linhas do mesmo protocolo.
  function filterNonAuditableOperations(datasysRows, thallesRows) {
    const datasys = Array.isArray(datasysRows) ? datasysRows : [];
    const thalles = Array.isArray(thallesRows) ? thallesRows : [];
    const transactionOf = row => String(row?.transactionKey || row?.transactionId || row?.protocol || row?.orderId || "").trim();
    const productTransactions = rows => new Set(rows
      .filter(isDeviceOrAccessorySale)
      .map(transactionOf)
      .filter(Boolean));
    const datasysProductTransactions = productTransactions(datasys);
    const thallesProductTransactions = productTransactions(thalles);
    const isPlanSupersededByProduct = (row, productKeys) => {
      const key = transactionOf(row);
      return Boolean(key && productKeys.has(key) && isPlanSaleOperation(row) && !isDeviceOrAccessorySale(row));
    };
    const shouldIgnoreDatasys = row => isNonAuditableOperation(row) || isPlanSupersededByProduct(row, datasysProductTransactions);
    const shouldIgnoreThalles = row => isNonAuditableOperation(row) || isPlanSupersededByProduct(row, thallesProductTransactions);
    const ignoredDatasys = datasys.filter(shouldIgnoreDatasys);
    const ignoredThalles = thalles.filter(shouldIgnoreThalles);
    const ignoredChipSwaps = [...ignoredDatasys, ...ignoredThalles].filter(isChipSwapOperation).length;
    const ignoredOwnershipTransfers = [...ignoredDatasys, ...ignoredThalles].filter(isOwnershipTransferOperation).length;
    const ignoredPlanRows = [...ignoredDatasys, ...ignoredThalles].filter(row =>
      isPlanOnlyOperation(row) || isPlanSupersededByProduct(row, datasysProductTransactions) ||
      isPlanSupersededByProduct(row, thallesProductTransactions));
    return {
      datasys: datasys.filter(row => !shouldIgnoreDatasys(row)),
      thalles: thalles.filter(row => !shouldIgnoreThalles(row)),
      ignoredDatasys,
      ignoredThalles,
      ignoredChipSwaps,
      ignoredOwnershipTransfers,
      ignoredPlanOperations: ignoredPlanRows.length,
      ignoredCount: ignoredDatasys.length + ignoredThalles.length
    };
  }

  // Backward-compatible aliases for integrations using earlier helper names.
  // Nome antigo mantido por compatibilidade; hoje aplica o filtro completo de operações não auditáveis.
  function filterChipSwapRows(datasysRows, thallesRows) {
    return filterNonAuditableOperations(datasysRows, thallesRows);
  }
  // Alias antigo mantido para não quebrar integrações existentes.
  function filterStandaloneChipSwaps(datasysRows, thallesRows) {
    return filterNonAuditableOperations(datasysRows, thallesRows);
  }

  // Impede que operações fora do escopo apareçam nos resultados restaurados.
  function filterNonAuditableAuditResults(rows) {
    return (Array.isArray(rows) ? rows : []).filter(row => !isNonAuditableOperation(row));
  }
  // Alias antigo de compatibilidade para o filtro de resultados não auditáveis.
  function filterChipSwapAuditResults(rows) {
    return filterNonAuditableAuditResults(rows);
  }

  // Obtém o texto normalizado que identifica a operação da venda.
  function operationText(row) {
    return normalizeHeader([row?.operation, row?.modality, row?.orderType].join(" "));
  }

  // Reconhece portabilidade em qualquer campo da operação.
  function isPortabilityOperation(row) {
    return [row?.operation, row?.modality, row?.orderType]
      .some(value => normalizeHeader(value).includes("portabilidade"));
  }

  // Extrai e normaliza o plano de destino da operação.
  function targetPlanText(row) {
    const raw = row?.raw || {};
    return normalizeHeader(row?.planKey || row?.plan || raw["Plano Habilitação"] ||
      raw["Nome do Plano"] || raw["Plano Habilita"] || "");
  }

  // Identifica ativações ou vendas de plano pré-pago.
  function isPrepaidPlanSale(row) {
    const operation = operationText(row);
    const plan = targetPlanText(row);
    const prepaidActivation = /ativacaopre|ativpre|prepaid|prepag/.test(operation);
    const prepaidTargetPlan = plan === "pre" || plan.includes("timpre") ||
      plan.includes("prepag") || plan.includes("prepaid");
    return prepaidActivation || prepaidTargetPlan;
  }

  // Reconhece ofertas Express e Fit, tratadas por regra própria.
  function isExpressOrFitPlan(row) {
    const operation = operationText(row);
    const plan = targetPlanText(row);
    return plan.includes("express") || plan.includes("fit") ||
      /(?:exp|fit)$/.test(operation);
  }

  // Determina se o código da operação corresponde a uma venda ou alteração de plano.
  function isPlanSaleOperation(row) {
    const operation = operationText(row);
    return /(ativposfat|ativcontfat|ativposexp|ativcontexp|migr(?:tt)?pre(?:pos|cont)(?:fat|exp)|migracao|trcplano|trocadeplano|mudancadeplano|upgrade|portabilidade|ativacaocontrole|ativacaopos|ativacaodeplano)/.test(operation);
  }

  // Identifica vendas de aparelhos e acessórios TIM.
  function isDeviceOrAccessorySale(row) {
    const raw = row?.raw || {};
    const stock = normalizeHeader(raw["Grupo Estoque"] || raw["Grupo de Estoque"] || "");
    const productType = normalizeHeader(raw["Tipo Produto"] || raw["Tipo de Produto"] || "");
    return stock.includes("aparelho") || productType === "ap" ||
      row?.serialType === "imei" || Boolean(row?.imeiKey) ||
      isTimAccessorySale(row);
  }

  // Esta consulta automatizada valida fidelidade de plano, não fidelidade de aparelho isolado.
  function requiresCbcfForSale(row) {
    // O produto tem prioridade sobre o código de plano associado à mesma operação.
    // Acessório TIM mantém a validação própria; aparelho não herda fidelidade de plano.
    if (isTimAccessorySale(row)) return true;
    if (isDeviceOrAccessorySale(row)) return false;
    if (isPrepaidPlanSale(row) || isPlanOnlyOperation(row)) return false;
    if (!isPlanSaleOperation(row)) return false;
    return !isExpressOrFitPlan(row);
  }

  // Determina qual comprovante do Thalles é exigido para a venda.
  function requiredThallesDocumentType(row) {
    if (isPlanOnlyOperation(row)) return "";
    const raw = row?.raw || {};
    const stock = normalizeHeader(raw["Grupo Estoque"] || raw["Grupo de Estoque"] || raw["Grupo"] || "");
    const productType = normalizeHeader(raw["Tipo Produto"] || raw["Tipo de Produto"] || "");
    const label = normalizeHeader([row?.operation, row?.modality, row?.orderType, row?.plan,
      raw["Plano"] || raw["Nome do Plano"] || raw["Plano Habilitação"] ||
      raw["Descrição do Produto"] || raw["Descrição Comercial"] || raw["Produto"] || raw["Descrição"] || ""].join(" "));
    if (stock.includes("fibra") || label.includes("fibra") || label.includes("ultrafibra")) return "Fibra";
    if (stock.includes("aparelho") || productType === "ap" || row?.serialType === "imei" || Boolean(row?.imeiKey)) return "Aparelho";
    if (isTimAccessorySale(row)) return "Acessório TIM";
    if (isPlanSaleOperation(row) && !isPrepaidPlanSale(row) && !isExpressOrFitPlan(row)) return "Plano faturado";
    return "";
  }

  // Compara as fontes e verifica a documentação exigida para cada venda.
  function evaluateThallesDocumentation(datasysRows, thallesRows) {
    const dsRows = Array.isArray(datasysRows) ? datasysRows : [];
    const thRows = Array.isArray(thallesRows) ? thallesRows : [];
    const types = [...new Set(dsRows.map(requiredThallesDocumentType).filter(Boolean))];
    const contractNumbers = rows => [...new Set(rows
      .map(row => String(row?.contract || "").replace(/[^0-9]/g, ""))
      .filter(Boolean))];
    const datasysContracts = contractNumbers(dsRows);
    const thallesContracts = new Set(contractNumbers(thRows));
    const contract = types.length > 0 && datasysContracts.length === 1 ? datasysContracts[0] : "";
    const found = Boolean(contract && thallesContracts.has(contract));
    const missing = types.length > 0 && Boolean(contract) && !found;
    return {
      required: types.length > 0,
      types,
      contract,
      found,
      missing,
      ambiguous: types.length > 0 && datasysContracts.length > 1,
      contractMissingInDatasys: types.length > 0 && datasysContracts.length === 0
    };
  }


  // Reconhece o status que indica que a fidelidade não foi criada.
  function isFidelityNotCreatedStatus(status) {
    return ["no_contract_found", "contract_not_matched", "no_fidelity_rows", "no_fidelity_on_sale_date"]
      .includes(String(status || "").toLowerCase());
  }

  // Gera a descrição legível do resultado e do motivo da auditoria.
  function describeAuditResult(row) {
    const item = row || {};
    const errors = Array.isArray(item.errors) ? item.errors.filter(Boolean) : [];
    const lines = item.sourceRows || {};
    const lineInfo = [
      Array.isArray(lines.datasys) && lines.datasys.length ? "Datasys linha(s) " + lines.datasys.join(", ") : "",
      Array.isArray(lines.thalles) && lines.thalles.length ? "Thalles linha(s) " + lines.thalles.join(", ") : ""
    ].filter(Boolean).join("; ");
    const appendLineInfo = reason => lineInfo ? reason + " (" + lineInfo + ")." : reason;
    const gsm = String(item.gsm ?? "").replace(/\D/g, "");
    const check = item.cbcfSaleCheck || {};
    const checkStatus = String(check.status || "").toLowerCase();
    const checkLabel = String(check.label || "").trim();
    const statuses = Object.entries(item.thallesStatuses || {})
      .map(([status, count]) => (normalizeHeader(status) === "green" ? "Liberado" : String(status || "Não informado")) + " (" + count + ")")
      .join("; ");
    const duplicateNote = item.duplicateConflict
      ? " Há também chave/ID repetido com dados divergentes" +
        (Array.isArray(item.duplicateConflictFields) && item.duplicateConflictFields.length
          ? " nos campos: " + item.duplicateConflictFields.join(", ") : "") + "."
      : "";

    if (errors.length) {
      const documentationMissing = errors.some(error => normalizeHeader(error).includes("documentacaonaoenviada"));
      return {
        reason: appendLineInfo(errors.join("; ") + duplicateNote),
        action: documentationMissing
          ? "Solicitar à loja o envio da documentação do contrato no Thalles. Após a inclusão, reprocessar a venda e conferir novamente o número do contrato."
          : "Corrigir a divergência indicada e conferir novamente os campos correspondentes nos relatórios de origem."
      };
    }

    if (isFidelityNotCreatedStatus(checkStatus) || item.cbcf === "no") {
      const detail = checkLabel || "Nenhuma fidelização foi localizada para o contrato da venda.";
      return {
        reason: appendLineInfo("Erro de fidelidade — Fidelidade não criada. " + detail + duplicateNote),
        action: "Solicitar à loja/área responsável a criação ou regularização da fidelização no CBCF. Conferir GSM e número de contrato exato e repetir a consulta após a correção."
      };
    }

    if (item.duplicateConflict) {
      return {
        reason: appendLineInfo("ID de pacote/chave repetido com dados divergentes; a associação automática foi bloqueada." + duplicateNote),
        action: "Comparar as linhas duplicadas nos arquivos originais e confirmar qual registro representa a venda correta, sem excluir evidências."
      };
    }

    const transactionMatched = item.transactionMatched === true;
    if (!transactionMatched) {
      if (gsm.length < 10 || gsm.length > 13) {
        return {
          reason: appendLineInfo("GSM ausente ou inválido; não foi possível cruzar a venda com segurança." + (item.matchType ? " " + item.matchType : "")),
          action: "Localizar e corrigir o GSM na fonte original. Depois, conferir protocolo/Siebel e CPF/CNPJ para realizar o vínculo."
        };
      }
      let reason;
      let action;
      if (item.source === "Thalles") {
        reason = item.protocol
          ? "Registro do Thalles sem par confirmado no Datasys para o protocolo/pacote " + item.protocol + "."
          : "Registro do Thalles sem par confirmado no Datasys; não há protocolo/pacote comum identificado.";
        action = "Verificar se a venda consta no Datasys e comparar protocolo/Siebel, ID do pacote, GSM e CPF/CNPJ. Não associar usando apenas o GSM.";
      } else {
        reason = item.protocol
          ? "Registro do Datasys sem correspondência confirmada no Thalles para o protocolo/Siebel " + item.protocol + "."
          : "Não foi encontrado identificador transacional comum entre Datasys e Thalles.";
        action = "Pesquisar o mesmo pedido/protocolo no Thalles e conferir se o número foi exportado corretamente. Quando não houver protocolo comum, validar CPF/CNPJ + GSM únicos; não forçar vínculo apenas pelo GSM.";
      }
      if (item.matchType && !/sem identificador transacional comum|sem correspondencia|sem par identificado/i.test(item.matchType)) {
        reason += " Detalhe: " + item.matchType;
      }
      return { reason: appendLineInfo(reason + duplicateNote), action };
    }

    if (item.greenConfirmed !== true) {
      return {
        reason: appendLineInfo("Vínculo encontrado, mas a venda ainda não tem status Green/Liberado confirmado no Thalles." +
          (statuses ? " Status registrado: " + statuses + "." : " O status do Thalles está vazio ou não foi informado.") + duplicateNote),
        action: "Conferir a validação da venda no Thalles e identificar o motivo do status atual. Só considerar Liberado após confirmação explícita do status Green."
      };
    }

    if (item.cbcfRequired && !["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"].includes(checkStatus) && item.cbcf !== "yes") {
      const statusActions = {
        sale_contract_missing: "Obter o número do contrato e conferir se ele pertence ao GSM e à venda.",
        contract_not_matched: "Consultar o CBCF com o GSM e o número exato do contrato; confirmar a correspondência.",
        ambiguous_contract_match: "Revisar os contratos encontrados e identificar o contrato exato da venda.",
        sale_document_ambiguous: "Corrigir/confirmar o CPF ou CNPJ do cliente na origem antes da consulta.",
        sale_transaction_unmatched: "Resolver o vínculo Datasys/Thalles antes de avaliar a fidelização.",
        sale_date_missing: "Completar a data da venda no relatório de origem.",
        sale_date_ambiguous: "Confirmar a data correta da venda entre as fontes.",
        no_contract_found: "Consultar novamente o CBCF com GSM e contrato corretos; registrar se não houver contrato.",
        cbcf_lookup_error: "Repetir a consulta CBCF e verificar o erro de acesso/leitura.",
        fidelity_read_incomplete: "Abrir e conferir as abas de fidelizações correntes e terminadas no CBCF.",
        period_indeterminate: "Conferir as datas de início e término da fidelização no CBCF."
      };
      const statusReasons = {
        sale_contract_missing: "Número do contrato ausente nos relatórios.",
        contract_not_matched: "Contrato da venda não localizado no CBCF.",
        ambiguous_contract_match: "Mais de um contrato compatível; associação ambígua.",
        sale_document_ambiguous: "CPF/CNPJ ambíguo nos dados da venda.",
        sale_transaction_unmatched: "Venda sem vínculo confirmado entre as fontes.",
        sale_date_missing: "Data da venda ausente.",
        sale_date_ambiguous: "Mais de uma data possível para a venda.",
        no_contract_found: "Nenhum contrato encontrado no CBCF.",
        cbcf_lookup_error: "Ocorreu erro durante a consulta CBCF.",
        fidelity_read_incomplete: "A leitura das abas de fidelização do CBCF não foi concluída.",
        period_indeterminate: "As datas disponíveis não permitem confirmar a vigência."
      };
      const reason = statusReasons[checkStatus] || checkLabel || "A consulta CBCF ainda não confirmou a fidelização na data da venda.";
      const action = statusActions[checkStatus] || "Consultar o CBCF com operador autorizado e conferir contrato, GSM e vigência na data da venda.";
      return { reason: appendLineInfo("Validação CBCF pendente: " + reason + duplicateNote), action };
    }

    if (item.docCenterStatus && normalizeHeader(item.docCenterStatus) !== "liberado") {
      return {
        reason: appendLineInfo("Vínculo comercial conferido, mas a documentação ainda não está liberada no Doc Center: " + item.docCenterStatus + "." + duplicateNote),
        action: "Revisar a documentação no Doc Center e concluir a validação documental."
      };
    }

    return {
      reason: appendLineInfo("Vínculo e validações concluídos com os dados disponíveis; status Liberado." + duplicateNote),
      action: "Nenhuma ação pendente. Manter os relatórios e as evidências da auditoria arquivados."
    };
  }

  // Verifica se o valor recebido é um nome de loja válido.
  function isNamedStore(value) {
    const store = String(value ?? "").trim();
    const normalized = normalizeHeader(store);
    if (!store || ["naoidentificada", "naoidentificado", "n/a", "semloja", "-"].includes(normalized)) return false;
    // Códigos operacionais como CS60_MGBSBI_RV3063_A007 e RN90_... não são nomes de loja.
    return !/^[A-Z]{2}[0-9]{2}_[A-Z0-9]+(?:_[A-Z0-9]+)+$/i.test(store);
  }

  return { buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, describeAuditResult, evaluateThallesDocumentation, filterEligibleCbcfSales, filterNonAuditableOperations, filterNonAuditableAuditResults, filterChipSwapRows, filterStandaloneChipSwaps, filterChipSwapAuditResults, inferThallesStoreNames, isChipSwapOperation, isOwnershipTransferOperation, isPlanOnlyOperation, isNonAuditableOperation, isPortabilityOperation, isPrepaidPlanSale, isExpressOrFitPlan, isPlanSaleOperation, isFidelityNotCreatedStatus, requiredThallesDocumentType, requiresCbcfForSale, isDeviceOrAccessorySale, isNamedStore, isTimAccessorySale, isThirdPartyAccessorySale, parseDateOnly, resolveSemanticHeader };
});
