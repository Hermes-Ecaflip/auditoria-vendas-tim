// REGRAS DE NEGÓCIO: escopo (entra/ignorado), classificação de produto, vínculo alternativo,
// documentação exigida e exigência de CBCF. Sem DOM; usado pelo navegador e pelos testes.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditMatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const semanticHeaderAliases = {
    customer: ["nomecliente", "nomedocliente", "cliente", "assinante", "titular", "nome"],
    plan: ["nomedoplano", "nomeplano", "planohabilitacao", "planohabilita", "planooperadora", "planocontratado", "oferta", "plano", "pacote"],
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
  // Linhas cujo protocolo/Siebel existe nas duas fontes ficam reservadas para o vínculo
  // principal e nunca são consumidas por um fallback (evita uso duplo da mesma linha Thalles).
  function buildFallbackMatches(datasys, thalles) {
    const matches = new Map();
    const usedThalles = new Set();
    const indexRows = (rows, keyOf, skip) => {
      const index = new Map();
      rows.forEach((row, rowIndex) => {
        const key = keyOf(row);
        if (!key) return;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ row, index: rowIndex, skipped: skip(row) });
      });
      return index;
    };
    const rawValue = (row, names) => {
      const raw = row?.raw || {};
      const wanted = new Set(names.map(normalizeHeader));
      const header = Object.keys(raw).find(name => wanted.has(normalizeHeader(name)));
      return header ? String(raw[header] ?? "").trim() : "";
    };
    const onlyDigits = value => String(value ?? "").replace(/\D/g, "");
    const gsmOf = row => {
      const value = onlyDigits(row?.gsmKey || row?.gsm);
      return value.length >= 10 && value.length <= 13 ? value : "";
    };
    const docOf = row => {
      if (row?.cpfCnpjAmbiguous === true) return "";
      const value = onlyDigits(row?.cpfCnpjKey || row?.cpfCnpj || rawValue(row, ["CPF", "CNPJ", "CPF Cliente", "CNPJ Cliente"]));
      return value.length === 11 || value.length === 14 ? value : "";
    };
    // Plano sem a versão do catálogo ("TIM BLACK A 6.0" no Datasys e "TIM Black A 9 0" no Thalles são o mesmo plano).
    const planOf = row => planBaseKey(row?.plan || rawValue(row, ["Nome do Plano", "Nome Plano", "Plano Habilitação", "Plano Contratado"]) || row?.planKey);
    const dateOf = row => parseDateOnly(row?.saleDateISO || row?.saleDate || row?.date || rawValue(row, ["Data da Transação", "Data Pedido", "Data Venda"]));
    const transactionOf = row => onlyDigits(row?.transactionKey || row?.transactionId || rawValue(row, ["Protocolo", "Número Ordem Siebel"]));
    const datasysTransactions = new Set(datasys.map(transactionOf).filter(Boolean));
    const thallesTransactions = new Set(thalles.map(transactionOf).filter(Boolean));
    // Uma linha com protocolo presente na outra fonte será tratada pelo vínculo principal.
    const reservedDatasys = row => { const key = transactionOf(row); return Boolean(key && thallesTransactions.has(key)); };
    const reservedThalles = row => { const key = transactionOf(row); return Boolean(key && datasysTransactions.has(key)); };

    // Família da operação: impede vincular venda de aparelho a pacote de plano do mesmo cliente.
    const familyOf = row => {
      if (isFiberSale(row)) return "fibra";
      if (isTimAccessorySale(row)) return "acessorio";
      if (isDeviceSale(row) || onlyDigits(row?.imeiKey || row?.imei).length >= 14 ||
        /trocadeaparelho|fidbase|vendadeaparelho/.test(normalizeHeader(row?.operation || row?.modality || ""))) return "aparelho";
      return "plano";
    };
    const dayNumber = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN; };
    const datesCompatible = (a, b, window) => {
      if (!a || !b) return true;
      if (window === Infinity) return true;
      if (!window) return a === b;
      const diff = Math.abs(dayNumber(a) - dayNumber(b));
      return Number.isFinite(diff) && diff <= window;
    };
    // Mesmo cliente com várias vendas no mesmo dia (ex.: plano + aparelho): cada venda só pode receber pacote do
    // mesmo grupo — produto (aparelho/acessório), plano ou Fibra. Sem isso a venda do aparelho podia "pegar" o
    // pacote da migração (mesmo GSM, CPF, plano e data) e a venda do plano ficava sem pacote.
    const productGroupOf = row => { const family = familyOf(row); return family === "aparelho" || family === "acessorio" ? "produto" : family; };
    const addTier = (baseKeyOf, method, allowDifferentTransactions, requireMissingGsm = false, dateWindow = 0) => {
      const keyOf = method === "imei_unique" ? baseKeyOf : row => { const key = baseKeyOf(row); return key ? key + "|" + productGroupOf(row) : ""; };
      const leftIndex = indexRows(datasys, keyOf, reservedDatasys);
      const rightIndex = indexRows(thalles, keyOf, reservedThalles);
      for (const [key, leftRows] of leftIndex) {
        const rightRows = rightIndex.get(key) || [];
        // A combinação precisa ser única nas duas fontes, inclusive contando linhas reservadas.
        if (leftRows.length !== 1 || rightRows.length !== 1) continue;
        const left = leftRows[0], right = rightRows[0];
        if (left.skipped || right.skipped) continue;
        if (matches.has(left.index) || usedThalles.has(right.index)) continue;
        const leftGsm = gsmOf(left.row), rightGsm = gsmOf(right.row);
        const leftDoc = docOf(left.row), rightDoc = docOf(right.row);
        const leftPlan = planOf(left.row), rightPlan = planOf(right.row);
        const leftDate = dateOf(left.row), rightDate = dateOf(right.row);
        if (leftGsm && rightGsm && leftGsm !== rightGsm) continue;
        if (leftDoc && rightDoc && leftDoc !== rightDoc) continue;
        if (leftPlan && rightPlan && leftPlan !== rightPlan) continue;
        if (!datesCompatible(leftDate, rightDate, dateWindow)) continue;
        if (requireMissingGsm && leftGsm && rightGsm) continue;
        const leftTransaction = transactionOf(left.row);
        const rightTransaction = transactionOf(right.row);
        if (leftTransaction && rightTransaction && leftTransaction === rightTransaction) continue;
        const transactionConflict = Boolean(leftTransaction && rightTransaction && leftTransaction !== rightTransaction);
        if (transactionConflict && !allowDifferentTransactions) continue;
        matches.set(left.index, {
          row: right.row, index: right.index, matchMethod: method, transactionConflict,
          evidence: { gsm: Boolean(leftGsm && rightGsm), document: Boolean(leftDoc && rightDoc), plan: Boolean(leftPlan && rightPlan), date: Boolean(leftDate && rightDate) }
        });
        usedThalles.add(right.index);
      }
    };

    // Prioridade 0: mesmo IMEI (aparelho) e mesmo GSM/CPF quando informados, único nas duas fontes.
    // O IMEI identifica o aparelho vendido; protocolos diferentes ficam registrados no cruzamento.
    addTier(row => {
      const imei = onlyDigits(row?.imeiKey || row?.imei);
      return imei.length >= 14 && imei.length <= 16 ? imei : "";
    }, "imei_unique", true, false, 3);

    // Prioridade 1: GSM + CPF/CNPJ + plano de destino + data, todos únicos.
    // Essa combinação pode conciliar IDs transacionais divergentes sem usar GSM isoladamente.
    addTier(row => {
      const gsm = gsmOf(row), doc = docOf(row), plan = planOf(row), date = dateOf(row);
      return gsm && doc && plan && date ? [gsm, doc, plan, date].join("|") : "";
    }, "gsm_cpf_plan_date", true);

    // Prioridade 2: quando uma fonte não tiver GSM, CPF/CNPJ + plano + data únicos,
    // desde que qualquer GSM disponível não entre em conflito.
    addTier(row => {
      const doc = docOf(row), plan = planOf(row), date = dateOf(row);
      return doc && plan && date ? [doc, plan, date].join("|") : "";
    }, "cpf_plan_date", true, true);

    // Prioridade 3 (último recurso): GSM + CPF/CNPJ únicos, sem conflito de plano/data
    // e sem IDs transacionais diferentes.
    addTier(row => {
      const gsm = gsmOf(row), doc = docOf(row);
      return gsm && doc ? [gsm, doc].join("|") : "";
    }, "customer_gsm_unique", false);

    // Prioridade 4: mesmo número de contrato (≥ 6 dígitos), único nas duas fontes.
    // O pacote de documentação do Thalles (ex.: Contrato de Permanência da Fibra) pode
    // ter data diferente da venda; plano, GSM e CPF/CNPJ não podem divergir.
    addTier(row => {
      const contract = onlyDigits(row?.contractKey || row?.contract);
      return contract.length >= 6 ? contract : "";
    }, "contract_unique", true, false, Infinity);

    // Prioridade 5: GSM + família da operação + plano, com até 3 dias de diferença.
    // Cobre upgrade lançado no Datasys dias depois do pacote no Thalles, sem protocolo comum.
    addTier(row => {
      const gsm = gsmOf(row), plan = planOf(row);
      return gsm && plan ? [gsm, familyOf(row), plan].join("|") : "";
    }, "gsm_operation_plan_window", false, false, 3);

    // Prioridade 6: mesmo cliente e mesmo tipo de operação (linkFamily), datas com até 3 dias.
    // Cobre protocolo diferente entre os sistemas, plano ausente em uma fonte e plano com outra
    // versão no Datasys (ex.: troca de acessório no Datasys × fid_base no Thalles). O par precisa ser único nas
    // duas direções entre as linhas ainda livres; GSM e CPF/CNPJ não podem divergir.
    // Móvel: GSM + CPF/CNPJ obrigatórios, até 3 dias. Fibra (sem GSM no Datasys): CPF/CNPJ, até 7 dias.
    const familyKey = row => {
      const family = linkFamily(row), doc = docOf(row);
      if (!family || !doc) return "";
      if (family === "fibra") return [doc, family].join("|");
      const gsm = gsmOf(row);
      return gsm ? [gsm, doc, family].join("|") : "";
    };
    const freeDatasys = new Map(), freeThalles = new Map();
    const collect = (rows, target, isFree) => rows.forEach((row, index) => {
      if (!isFree(row, index)) return;
      const key = familyKey(row);
      if (!key) return;
      if (!target.has(key)) target.set(key, []);
      target.get(key).push({ row, index });
    });
    collect(datasys, freeDatasys, (row, index) => !matches.has(index) && !reservedDatasys(row));
    collect(thalles, freeThalles, (row, index) => !usedThalles.has(index) && !reservedThalles(row));
    // Fibra: o lançamento no Datasys pode sair na instalação, alguns dias depois do pacote (até 7 dias).
    const near = (a, b) => Boolean(dateOf(a.row) && dateOf(b.row)) &&
      datesCompatible(dateOf(a.row), dateOf(b.row), linkFamily(a.row) === "fibra" ? 7 : 3);
    for (const [key, leftRows] of freeDatasys) {
      const rightRows = freeThalles.get(key) || [];
      for (const left of leftRows) {
        if (matches.has(left.index)) continue;
        const options = rightRows.filter(right => !usedThalles.has(right.index) && near(left, right));
        if (options.length !== 1) continue;
        const right = options[0];
        const competitors = leftRows.filter(other => !matches.has(other.index) && near(other, right));
        if (competitors.length !== 1) {
          // Lançamento repetido no Datasys (mesma operação, plano e aparelho): o pacote fica com o primeiro
          // lançamento e os outros seguem como possível venda duplicada.
          const sameSale = competitors.every(other => planOf(other.row) === planOf(left.row) &&
            operationText(other.row) === operationText(left.row) && onlyDigits(other.row?.imeiKey || other.row?.imei) === onlyDigits(left.row?.imeiKey || left.row?.imei));
          const first = [...competitors].sort((a, b) => String(dateOf(a.row)).localeCompare(String(dateOf(b.row))) || a.index - b.index)[0];
          if (!sameSale || first !== left) continue;
        }
        const leftGsm = gsmOf(left.row), rightGsm = gsmOf(right.row);
        if (leftGsm && rightGsm && leftGsm !== rightGsm) continue;
        // Plano: pode faltar em uma fonte, mudar só a versão do catálogo ou vir com nome genérico no Datasys
        // ("TIM CONTROLE" × "TIM Controle Smart", plansCompatible). Plano realmente diferente não vincula.
        // Aparelho/acessório vendido na base: o plano é só o da linha do cliente e não identifica o pacote do produto.
        const leftPlan = planOf(left.row), rightPlan = planOf(right.row);
        if (leftPlan && rightPlan && leftPlan !== rightPlan && !plansCompatible(left.row?.plan, right.row?.plan) &&
          linkFamily(left.row) !== "produto_base") continue;
        const leftTransaction = transactionOf(left.row), rightTransaction = transactionOf(right.row);
        matches.set(left.index, {
          row: right.row, index: right.index,
          matchMethod: key.endsWith("|fibra") ? "cpf_fiber_window" : "gsm_cpf_family_window",
          transactionConflict: Boolean(leftTransaction && rightTransaction && leftTransaction !== rightTransaction),
          evidence: { gsm: Boolean(leftGsm && rightGsm), document: true, plan: false, date: true }
        });
        usedThalles.add(right.index);
      }
    }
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
  // Memoizado: cabeçalhos e códigos de operação se repetem em milhares de linhas.
  const normalizedCache = new Map();
  function normalizeHeader(value) {
    const key = String(value ?? "");
    let result = normalizedCache.get(key);
    if (result === undefined) {
      result = key.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (normalizedCache.size > 20000) normalizedCache.clear();
      normalizedCache.set(key, result);
    }
    return result;
  }

  // ------------------------------------------------------------
  // Texto e campos: utilitários usados por todas as regras abaixo.
  // ------------------------------------------------------------
  // Texto sem acentos, minúsculo, com separadores preservados como espaço (para tokens).
  function plainText(value) {
    return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function tokensOf(value) {
    const text = plainText(value);
    return text ? text.split(" ") : [];
  }
  const aliasSets = new WeakMap();
  // Lê um campo da linha original pelo nome normalizado do cabeçalho.
  function rawField(row, aliases) {
    const raw = row?.raw;
    if (!raw || typeof raw !== "object") return "";
    let wanted = aliasSets.get(aliases);
    if (!wanted) { wanted = new Set(aliases.map(normalizeHeader)); aliasSets.set(aliases, wanted); }
    for (const key of Object.keys(raw)) {
      if (!wanted.has(normalizeHeader(key))) continue;
      const value = String(raw[key] ?? "").trim();
      if (value) return value;
    }
    return "";
  }
  const STOCK_HEADERS = ["Grupo Estoque", "Grupo de Estoque"];
  const PRICE_GRID_HEADERS = ["Grade Preços", "Grade de Preços", "Tabela de Preços"];
  const PRODUCT_TYPE_HEADERS = ["Tipo Produto", "Tipo de Produto"];
  const PLAN_HEADERS = ["Plano Habilitação", "Nome do Plano", "Nome Plano", "Plano Habilita", "Plano Operadora", "Plano Contratado", "Plano"];
  const stockOf = row => normalizeHeader(rawField(row, STOCK_HEADERS));
  const productTypeOf = row => normalizeHeader(rawField(row, PRODUCT_TYPE_HEADERS));

  // Texto de operação: código, descrição/modalidade e tipo de pedido.
  function operationFields(row) {
    return [row?.operation, row?.modality, row?.orderType].filter(value => String(value ?? "").trim()).join(" ");
  }
  function operationText(row) {
    return normalizeHeader(operationFields(row));
  }
  // Plano de destino em texto original (para tokens) e normalizado.
  function targetPlanRaw(row) {
    return String(row?.plan || rawField(row, PLAN_HEADERS) || row?.planKey || "").trim();
  }
  function targetPlanText(row) {
    return normalizeHeader(row?.planKey || targetPlanRaw(row));
  }

  // Nome do plano sem a numeração (decisão do responsável, 18/12/2026: "só o nome do plano conta; a numeração não
  // tem ligação com o plano"). Vale para todos os planos: "TIM BLACK A 6.0", "TIM Black A 9 0" e "TIM BLACK A" →
  // "timblacka"; "TIM CONTROLE REDES SOCIAIS 8.0" e "TIM Controle Redes Sociais 9 0" → "timcontroleredessociais";
  // "TIM Black Família Premium 2" → "timblackfamiliapremium". Números ligados a uma unidade fazem parte da oferta e
  // ficam (600M, 1GB, 30GB): "TIM Fibra 600M 24-2" → "timfibra600m".
  function planBaseKey(value) {
    const text = plainText(String(value ?? "").trim().replace(/-\d+\s*$/, ""));
    const tokens = text.split(" ").filter(token => token && !/^\d+$/.test(token));
    return tokens.length ? tokens.join("") : text.replace(/\s+/g, "");
  }
  // Dois nomes de plano que diferem só na versão do catálogo.
  function samePlanIgnoringVersion(left, right) {
    const a = planBaseKey(left), b = planBaseKey(right);
    return Boolean(a && b && a === b);
  }

  // Planos compatíveis para a conferência de campos: mesma base sem versão, nome genérico contido no outro
  // ("TIM CONTROLE" ⊂ "TIM Controle Smart") ou Fibra com a mesma velocidade.
  function plansCompatible(left, right) {
    if (samePlanIgnoringVersion(left, right)) return true;
    const a = planBaseKey(left), b = planBaseKey(right);
    if (!a || !b) return false;
    if (a.length >= 10 && b.startsWith(a)) return true;
    if (b.length >= 10 && a.startsWith(b)) return true;
    const speed = value => (/fibra.*?(\d+\s*(?:m|mb|g|gb))\b/.exec(plainText(value)) || [])[1];
    const speedOf = value => { const found = speed(value); return found ? found.replace(/\s+/g, "").replace(/mb$/, "m").replace(/gb$/, "g") : ""; };
    return Boolean(speedOf(left) && speedOf(left) === speedOf(right));
  }

  // Família da operação para o vínculo alternativo por cliente (Datasys × Thalles):
  // "fibra" (ativação/troca/fidelização de Fibra), "plano" (ativação, portabilidade, dependente,
  // migração, troca de plano/upgrade) e "produto_base" (aparelho ou acessório TIM vendido na base,
  // fid_base e "PF N/A Troca de Aparelho" no Thalles). Garantia/seguro e outros: sem família.
  function linkFamily(row) {
    const op = operationText(row);
    if (/fibra/.test(op) || /fibra/.test(targetPlanText(row))) return "fibra";
    if (/seguro|garantia/.test(op)) return "";
    if (operationKinds(row).any) return "plano";
    if (/fidbase|trocadeaparelho|vendadeaparelho|trocadeacessorio|vendadeacessorio|acessoriostim/.test(op) ||
      isDeviceSale(row) || isTimAccessorySale(row)) return "produto_base";
    return "";
  }

  // ------------------------------------------------------------
  // Tipos de operação (detecção por código e por descrição).
  // ------------------------------------------------------------
  function operationKinds(row) {
    const op = operationText(row);
    const tokens = new Set(tokensOf(operationFields(row)));
    // "desativação" e "reativação" não são ativações de venda.
    // "DEPENDENTE FAMILIA + CHIP" é a ativação de uma linha dependente (sem troca/substituição de chip).
    const dependentWithChip = /dependente/.test(op) && /chip/.test(op) && !/troca|trc|substitu|reposi/.test(op);
    const activation = /(?<!des|re)ativacao|(?<!des|re)ativ(?:pos|cont|pre|plano|fat|ctrl)|habilitacaodelinha/.test(op) || tokens.has("ativ") || dependentWithChip;
    const migration = /migr/.test(op);
    const planChange = /trcplano|trocadeplano|trocaplano|mudancadeplano|mudancaplano|alteracaodeplano|alteracaoplano|upgrade|downgrade/.test(op);
    const portability = /portabilidade|portab/.test(op) || tokens.has("port") || /^port(?:pos|cont|pre|in|fat)/.test(op);
    return { activation, migration, planChange, portability, any: activation || migration || planChange || portability };
  }

  // Reconhece portabilidade em qualquer campo da operação.
  function isPortabilityOperation(row) {
    return operationKinds(row).portability;
  }

  // Dependente: código/descrição da operação, modalidade ou nome do plano.
  function isDependentText(value) {
    const compact = normalizeHeader(value);
    if (/dependente/.test(compact)) return true;
    const tokens = tokensOf(value);
    return tokens.includes("dep") || tokens.includes("depend") || tokens.includes("dependentes");
  }
  function isDependentPlan(row) {
    return isDependentText(operationFields(row)) || isDependentText(targetPlanRaw(row));
  }

  // Express e Fit: plano de destino, modalidade ou sufixo do código (ativ_pos_exp, migr_pre_pos_fit).
  function isExpressText(value, isOperation) {
    const compact = normalizeHeader(value);
    if (compact.includes("express")) return true;
    if (!isOperation) return false;
    return tokensOf(value).includes("exp") || /(?:ativ|migr|port)[a-z]*exp$/.test(compact);
  }
  function isFitText(value, isOperation) {
    const tokens = tokensOf(value);
    if (tokens.includes("fit")) return true;
    const compact = normalizeHeader(value);
    if (isOperation) return /(?:ativ|migr|port)[a-z]*fit$/.test(compact);
    // Plano sem separadores (ex.: "TIMCONTROLEFIT", "timfit10gb").
    return /(?:tim|controle|pos|black|plano)fit(?:$|mensal|anual|\d)/.test(compact) || /^fit\d*$/.test(compact);
  }
  function isExpressOrFitPlan(row) {
    const op = operationFields(row);
    const plan = targetPlanRaw(row);
    return isExpressText(op, true) || isExpressText(plan, false) || isFitText(op, true) || isFitText(plan, false);
  }

  // Pré-pago: plano de destino pré-pago, ou ativação/portabilidade identificada como pré.
  function isPrepaidPlanName(row) {
    const plan = targetPlanRaw(row);
    if (!plan) return false;
    const compact = normalizeHeader(plan);
    return tokensOf(plan).includes("pre") || /prepag|prepaid/.test(compact) || /^(?:tim)?pre(?:top|\d|$)/.test(compact);
  }
  // Plano anterior da linha ("Plano Antigo" do Datasys): "pre" (pré-pago), "plano" (pós, controle, Família...)
  // ou "" quando a planilha não informa.
  function previousPlanKind(row) {
    const previous = String(row?.oldPlan || rawField(row, ["Plano Antigo", "Plano Anterior"]) || "").trim();
    if (!previous) return "";
    return isPrepaidPlanName({ plan: previous }) ? "pre" : "plano";
  }
  // Regra do responsável (17/12/2026): migração é só do pré-pago para um plano; de um plano para outro é troca
  // de plano/upgrade, mesmo que o contrato ou o Thalles registre migração. Com o plano anterior informado,
  // ele decide: "troca", "migracao" ou "" (sem plano anterior ou operação que não é de plano).
  function operationByPreviousPlan(row) {
    const kinds = operationKinds(row);
    if (!kinds.migration && !kinds.planChange) return "";
    const previous = previousPlanKind(row);
    if (previous === "plano") return "troca";
    if (previous === "pre" && targetPlanRaw(row) && !isPrepaidPlanName(row)) return "migracao";
    return "";
  }
  // Migração de pré-pago para pós-pago/controle faturado (entra na auditoria).
  function isPrepaidToPostpaidMigration(row) {
    const byPrevious = operationByPreviousPlan(row);
    if (byPrevious) return byPrevious === "migracao";
    const kinds = operationKinds(row);
    if (!kinds.migration) return false;
    if (targetPlanRaw(row)) return !isPrepaidPlanName(row);
    return /pre(?:pago)?(?:para)?(?:pos|cont|ctrl|controle|fat)/.test(operationText(row));
  }
  function isPrepaidPlanSale(row) {
    const kinds = operationKinds(row);
    const op = operationText(row);
    const opTokens = tokensOf(operationFields(row));
    if (kinds.migration) {
      // O plano de destino define a migração; sem plano, só a direção pós→pré é pré-pago.
      if (targetPlanRaw(row)) return isPrepaidPlanName(row);
      return /pos(?:pago)?(?:para)?pre/.test(op);
    }
    if (isPrepaidPlanName(row)) return true;
    return /prepag|prepaid|ativacaopre(?!s)|ativpre/.test(op) || opTokens.includes("pre");
  }

  // Determina se a linha é uma operação de plano (ativação, migração, troca/upgrade ou portabilidade).
  function isPlanSaleOperation(row) {
    return operationKinds(row).any;
  }

  // ------------------------------------------------------------
  // Produtos: aparelho, acessório TIM e acessório de terceiro.
  // ------------------------------------------------------------
  // Consulta o catálogo oficial de acessórios TIM.
  function timAccessory(row) {
    let catalog = typeof globalThis !== "undefined" ? globalThis.TelecelAuditProducts : null;
    if (!catalog && typeof require === "function") {
      try { catalog = require("./audit-products.js"); } catch (_) {}
    }
    return catalog && typeof catalog.findAccessory === "function" ? catalog.findAccessory(row) : null;
  }
  function isTimAccessorySale(row) {
    if (row?.itemCategory === "acessorio_tim") return true;
    if (timAccessory(row)) return true;
    // "TROCA DE ACESSORIO" no Datasys (RelTotalAtivacoes, sem grupo de estoque): acessório vendido na base,
    // com a mesma regra do aparelho (pacote fid_base no Thalles e fidelização de acessório no CBCF).
    // Acessório marcado como de terceiro (grupo de estoque/tipo) não entra aqui.
    if (row?.source === "Datasys" && /trocadeacessorio|vendadeacessorio/.test(operationText(row))) {
      const stock = stockOf(row);
      return !(stock.includes("acessorio") && !stock.includes("tim")) && productTypeOf(row) !== "ac";
    }
    return false;
  }
  function isDeviceSale(row) {
    if (row?.itemCategory === "aparelho") return true;
    const stock = stockOf(row);
    return stock.includes("aparelho") || productTypeOf(row) === "ap" || row?.serialType === "imei";
  }
  // Identifica vendas de aparelhos e acessórios TIM (o produto prevalece sobre o plano).
  function isDeviceOrAccessorySale(row) {
    if (row?.productSale === true) return true;
    return isDeviceSale(row) || isTimAccessorySale(row);
  }
  // Há identificação do produto (código ou descrição) para consultar o catálogo?
  function hasProductIdentification(row) {
    const productCode = String(row?.productCode || rawField(row, ["Cod Produto", "Código Produto", "Codigo Produto", "Código Item", "Código Material", "SKU"]) || "").replace(/\D/g, "");
    const description = String(row?.productDescription || rawField(row, ["Descrição Comercial", "Descrição SAP", "Descrição do Produto", "Produto", "Nome Produto", "Aparelho"]) || "").trim();
    return Boolean(productCode || description);
  }
  // Acessório de terceiro: marcado como acessório, identificado, mas fora do catálogo TIM.
  // Um serial de acessório sozinho (sem código/descrição) não prova que é de terceiro.
  function isThirdPartyAccessorySale(row) {
    if (row?.itemCategory === "acessorio_terceiro") return true;
    if (isTimAccessorySale(row)) return false;
    const stock = stockOf(row);
    const marked = stock.includes("acessorio") || productTypeOf(row) === "ac";
    if (marked) return true;
    return Boolean(row?.accessorySerialKey || row?.accessorySerial) && hasProductIdentification(row) && !isDeviceSale(row);
  }
  // Fibra/Ultrafibra em grupo de estoque, plano, modalidade ou descrição.
  function isFiberSale(row) {
    const label = normalizeHeader([operationFields(row), targetPlanRaw(row), rawField(row, STOCK_HEADERS),
      rawField(row, ["Descrição do Produto", "Descrição Comercial", "Produto", "Descrição"])].join(" "));
    return label.includes("fibra") || label.includes("ultrafibra");
  }
  // Categoria do item (Datasys ou Thalles), usada na comparação de serial/IMEI.
  function itemCategory(row) {
    if (row?.itemCategory) return row.itemCategory;
    const stock = stockOf(row);
    const type = productTypeOf(row);
    if (stock.includes("aparelho") || type === "ap" || row?.serialType === "imei") return "aparelho";
    if (isTimAccessorySale(row)) return "acessorio_tim";
    if (stock.includes("acessorio") || type === "ac") return "acessorio_terceiro";
    if (stock.includes("chip") || type === "ch") return "chip";
    if (stock.includes("servico") || type === "sv") return "servico";
    if (stock.includes("seguro") || stock.includes("garantia") || type === "se") return "seguro/garantia";
    if (isFiberSale(row)) return "fibra";
    return "outros";
  }
  const isAccessoryCategory = category => category === "acessorio_tim";

  // Classifica o identificador como IMEI, ICCID, serial de acessório ou não identificado.
  function classifySerialIdentifier(value, itemType = "") {
    const text = String(value ?? "").trim();
    const digits = text.replace(/\D/g, "");
    if (!text) return "unidentified";
    // ICCID: somente dígitos iniciados por 8955 (separadores visuais são ignorados).
    if (/^8955\d+$/.test(text.replace(/[\s.\-]/g, ""))) return "iccid";
    const type = normalizeHeader(itemType);
    if (/acessorio|accessory|acessory/.test(type)) return "accessory_serial";
    if (!digits) return "unidentified";
    if (type === "aparelho" && digits.length >= 14 && digits.length <= 16) return "imei";
    return "unidentified";
  }

  // ------------------------------------------------------------
  // Exclusões de escopo.
  // ------------------------------------------------------------
  // Reconhece operações de troca ou substituição de chip/SIM.
  function isChipSwapOperation(row) {
    // Operação combinada (ex.: "migr_pre_cont_fat;trc_chip", "MIGRAÇÃO CONTROLE + TC") é a venda
    // principal com troca de chip: continua no escopo pela ativação/migração/troca de plano.
    if (operationKinds(row).any) return false;
    const operations = [row?.operation, row?.modality, row?.orderType].map(normalizeHeader);
    return operations.some(operation =>
      operation.includes("trocadechip") ||
      operation.includes("trocachip") ||
      operation.includes("trcchip") ||
      /troca(?:de)?sim(?!ples)/.test(operation) ||
      operation.includes("substituicaodechip") ||
      operation.includes("reposicaodechip"));
  }

  // Reconhece operações de troca ou transferência de titularidade (distintas da troca de chip).
  function isOwnershipTransferOperation(row) {
    const operations = [row?.operation, row?.modality, row?.orderType].map(normalizeHeader);
    return operations.some(operation =>
      operation === "trocatit" ||
      operation.includes("trocatitularidade") ||
      operation.includes("trocadetitularidade") ||
      operation.includes("trctit") ||
      operation.includes("transferenciadetitularidade") ||
      operation.includes("transferenciatitularidade") ||
      operation.includes("alteracaodetitularidade") ||
      operation.includes("mudancadetitularidade"));
  }

  // eSIM e troca de tecnologia eSIM (detecção por token para evitar "controle simples").
  function isEsimOperation(row) {
    const text = String(operationFields(row)).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    return /(^|[^a-z0-9])e-?sim([^a-z0-9]|$)/.test(text) || normalizeHeader(text).includes("tecnologiaesim");
  }

  // Operação de plano Express ou Fit, fora do escopo quando não há produto:
  // ativação ou migração somente de plano.
  // Dependente NÃO é excluído: deve constar no Datasys e no Thalles (cruzamento, documentação
  // e totais); só não é consultado no CBCF, porque não gera fidelidade (ver requiresCbcfForSale).
  // Regra da gerência (15/12/2026): planos Express e Controle Fit ficam fora do Thalles e do CBCF
  // em qualquer operação (ativação, migração, troca de plano, portabilidade). Produto não entra aqui.
  function isPlanOnlyOperation(row) {
    if (isDeviceOrAccessorySale(row)) return false;
    // Pacote de aparelho/acessório em linha Express ou Fit é venda do produto: exige a baixa no Datasys (24/12/2026).
    if (/fidbase|(?:trocade|vendade)(?:aparelho|acessorio)/.test(operationText(row))) return false;
    return isExpressOrFitPlan(row);
  }

  // Aparelho lançado na aba Diversos do Datasys (modalidade "Diversos" / "Aparelho | Acessórios | Garantia/Seguro").
  function isDiversosDeviceRow(row) {
    if (!isDeviceSale(row)) return false;
    const op = operationText(row);
    return /diversos/.test(op) || /aparelhoacessorios?garantia|garantiaseguro/.test(op);
  }
  // Evidência explícita de pré-pago: plano/operação pré-pago ou grade de preços pré-paga.
  function hasPrepaidEvidence(row) {
    if (isPrepaidPlanSale(row)) return true;
    const grid = rawField(row, PRICE_GRID_HEADERS);
    return /prepag|prepaid/.test(normalizeHeader(grid)) || tokensOf(grid).includes("pre");
  }
  // Regra oficial 2.3 (regra 3 da missão): o aparelho PRÉ-PAGO conta como venda sem Thalles e CBCF.
  // Item F: a exceção vale só com evidência de pré-pago. Aparelho da aba Diversos com plano pós-pago ou sem
  // nenhuma indicação de pré/pós segue a regra de aparelho (pacote no Thalles; sem pacote fica pendente, nunca
  // aprovado sem evidência). Aparelho com plano/operação pré-pago fora da aba Diversos mantém o tratamento
  // documentado desde 1.1.4 (a confirmar com a gerência).
  function isPrepaidDiversosDevice(row) {
    return isDeviceSale(row) && hasPrepaidEvidence(row);
  }

  // Motivo de exclusão de escopo de uma linha isolada ("" quando a linha está no escopo).
  // Thalles: tentativa de validação (biometria/documento) que não virou pacote de venda.
  // Não tem operação, plano, GSM, protocolo nem serial — não existe venda a auditar.
  function isThallesAttemptWithoutPackage(row) {
    if (!row || row.source !== "Thalles") return false;
    const filled = value => String(value ?? "").trim() !== "";
    return !filled(row.operation) && !filled(row.modality) && !filled(row.plan) &&
      !String(row.gsm ?? "").replace(/\D/g, "") && !filled(row.transactionId) &&
      !filled(row.imei) && !filled(row.accessorySerial);
  }

  // Status do Thalles que indicam validação de identidade reprovada.
  function isIdentityFailureStatus(status) {
    return /not_|liveness|notfound|facematch/i.test(String(status ?? ""));
  }

  // Alteração cadastral, de endereço ou de perfil de fatura (alt_cadastro, alt_endereco, alt_pfl_fatura): não é venda.
  function isRegistrationChangeOperation(row) {
    const op = normalizeHeader(rawField(row, ["operation"]) || row?.operation || "");
    return /^alt(cadastro|endereco|pfl)/.test(op) || /alteracaocadastral|alteracaodeendereco|alteracaodeperfil/.test(op);
  }

  // Garantia/seguro: produto de empresa parceira, separada da TIM. Consta no Datasys, mas não vai
  // ao Thalles nem gera fidelidade na TIM (decisão do responsável, 16/12/2026).
  function isWarrantyInsuranceSale(row) {
    if (isDeviceSale(row) || isTimAccessorySale(row)) return false;
    if (itemCategory(row) === "seguro/garantia") return true;
    const op = operationText(row);
    if (/trocadechip|trcchip|trocachip/.test(op)) return false;
    return /garantiaseseguros?|garantiaeseguros?|garantiaestendida|segurodeaparelho|seguroaparelho|seguromovel/.test(op);
  }

  // Devolução (Tipo Pedido = "Devolução"): fora da auditoria (regra oficial 2.9). Não procura pacote no
  // Thalles, não gera erro de documentação e nunca conta como venda aprovada; aparece só nos ignorados.
  function isReturnOrder(row) {
    return [row?.orderType, rawField(row, ["Tipo Pedido", "Tipo de Pedido"]), row?.operation, row?.modality]
      .some(value => normalizeHeader(value).includes("devolucao"));
  }

  // TIM Play (serviço digital) e "Criação de Protocolo" não são venda auditável (decisão do responsável, 17/12/2026).
  function isNonSaleService(row) {
    const op = operationText(row);
    return /^timplay|criacaodeprotocolo/.test(op) || /^timplay/.test(normalizeHeader(targetPlanRaw(row)));
  }

  function scopeExclusionReason(row) {
    if (isReturnOrder(row)) return "devolucao";
    if (isNonSaleService(row)) return "servico_sem_venda";
    if (isThallesAttemptWithoutPackage(row)) {
      return isIdentityFailureStatus(row.status) ? "tentativa_identidade_reprovada" : "tentativa_sem_pacote";
    }
    if (isChipSwapOperation(row)) return "troca_chip";
    if (isRegistrationChangeOperation(row)) return "alteracao_cadastral";
    if (isOwnershipTransferOperation(row)) return "troca_titularidade";
    if (isWarrantyInsuranceSale(row)) return "garantia_seguro";
    if (isThirdPartyAccessorySale(row)) return "acessorio_terceiro";
    if (isPrepaidDiversosDevice(row)) return "aparelho_pre_diversos";
    if (isDeviceOrAccessorySale(row)) return "";
    if (isEsimOperation(row)) return "esim";
    if (isPlanOnlyOperation(row)) return "plano_express_fit";
    if (isPrepaidPlanSale(row)) return "pre_pago";
    return "";
  }

  // Regras oficiais 2.2 e 2.3: plano Express/Controle Fit e aparelho pré-pago da aba Diversos contam como
  // venda, sem Thalles e sem CBCF. A linha do Datasys vira venda "só Datasys"; o pacote do Thalles, se houver,
  // não é exigido nem contado de novo.
  const DATASYS_ONLY_SALE_REASONS = ["plano_express_fit", "aparelho_pre_diversos"];

  // Centraliza as operações que não pertencem ao escopo da auditoria (troca de chip,
  // titularidade e ativação/migração Express/Fit sem produto).
  function isNonAuditableOperation(row) {
    return isChipSwapOperation(row) || isOwnershipTransferOperation(row) || isPlanOnlyOperation(row);
  }

  const SCOPE_REASON_LABELS = {
    devolucao: "Devolução (fora da auditoria; não conta como venda)",
    servico_sem_venda: "TIM Play / criação de protocolo (serviço sem venda a auditar)",
    troca_chip: "Troca de chip",
    troca_titularidade: "Troca/transferência de titularidade",
    tentativa_sem_pacote: "Tentativa no Thalles sem pacote de venda (sem operação, GSM e plano)",
    tentativa_identidade_reprovada: "Tentativa no Thalles com identidade reprovada, sem pacote (NOT_SAMEPERSON, LIVENESS_ERROR…)",
    alteracao_cadastral: "Alteração cadastral, de endereço ou de perfil de fatura (não é venda)",
    pacote_abandonado: "Pacote abandonado no Thalles sem venda no Datasys",
    upgrade_familia_migracao: "Pacote da troca de plano/upgrade da mesma linha no Datasys (no contrato/Thalles consta migração; de um plano para outro é troca de plano)",
    pacote_substituido: "Pacote não aprovado no Thalles substituído por outro pacote do cliente (até 15 dias)",
    pacote_refeito: "Outro pacote liberado da mesma linha (plano errado ou venda refeita); conta só o que bate com a venda do Datasys",
    fora_do_periodo: "Pacote do Thalles com data fora do período do Datasys",
    esim: "eSIM / troca de tecnologia eSIM",
    plano_dependente: "Plano dependente",
    plano_express_fit: "Pacote Thalles de plano Express/Controle Fit (a venda conta pelo Datasys; Thalles e CBCF não exigidos)",
    aparelho_pre_diversos: "Pacote Thalles de aparelho pré-pago da aba Diversos (a venda conta pelo Datasys; Thalles e CBCF não exigidos)",
    pre_pago: "Pré-pago puro",
    acessorio_terceiro: "Acessório de terceiro",
    garantia_seguro: "Garantia/seguro (empresa parceira: não vai ao Thalles nem gera fidelidade na TIM)",
    associado_a_produto: "Plano associado a aparelho/acessório TIM (somente o produto é contado)"
  };

  // Remove operações fora do escopo antes do cruzamento, preservando outras linhas do mesmo protocolo.
  // Datasys: cada linha fora do escopo é removida; linhas não-produto de um protocolo com produto
  //          também saem (prioridade do produto), exceto Fibra.
  // Thalles: troca de chip, titularidade, eSIM e terceiros saem sempre. Linhas de plano no
  //          protocolo de um produto permanecem apenas como evidência do produto (status/documentos).
  function filterNonAuditableOperations(datasysRows, thallesRows) {
    const datasys = Array.isArray(datasysRows) ? datasysRows : [];
    const thalles = Array.isArray(thallesRows) ? thallesRows : [];
    const transactionOf = row => String(row?.transactionKey || row?.transactionId || row?.protocol || "").replace(/\D/g, "") ||
      String(row?.transactionKey || row?.transactionId || row?.protocol || "").trim();
    const reasons = new Map();
    const reasonOf = row => {
      if (!reasons.has(row)) reasons.set(row, scopeExclusionReason(row));
      return reasons.get(row);
    };
    const productTransactions = new Set();
    [...datasys, ...thalles].forEach(row => {
      const key = transactionOf(row);
      if (key && !reasonOf(row) && isDeviceOrAccessorySale(row)) productTransactions.add(key);
    });
    // Aparelho vendido com ativação, migração ou troca de plano exige o CBCF da operação de plano do
    // mesmo protocolo; aparelho vendido na base (sem essa operação) exige só o contrato no Thalles.
    const planCbcfTransactions = new Set();
    [...datasys, ...thalles].forEach(row => {
      const key = transactionOf(row);
      if (key && productTransactions.has(key) && !reasonOf(row) && !isDeviceOrAccessorySale(row) && planOperationRequiresCbcf(row)) {
        planCbcfTransactions.add(key);
      }
    });
    // Produto vendido junto com plano que não gera fidelização (Dependente, Express/Controle Fit, pré-pago).
    const exemptPlanTransactions = new Set(), confirmPlanTransactions = new Set();
    [...datasys, ...thalles].forEach(row => {
      const key = transactionOf(row);
      if (key && productTransactions.has(key) && !planCbcfTransactions.has(key) && !isDeviceOrAccessorySale(row) && planWithoutFidelity(row)) {
        exemptPlanTransactions.add(key);
        if (isDependentPlan(row) || isExpressOrFitPlan(row)) confirmPlanTransactions.add(key);
      }
    });
    // Protocolos de produto com qualquer operação de plano (ativação, migração, troca, portabilidade).
    // Produto sem essa operação é "vendido na base" (regra 2.13).
    const planOperationTransactions = new Set();
    [...datasys, ...thalles].forEach(row => {
      const key = transactionOf(row);
      if (key && productTransactions.has(key) && !reasonOf(row) && !isDeviceOrAccessorySale(row) && isPlanSaleOperation(row)) {
        planOperationTransactions.add(key);
      }
    });
    [...datasys, ...thalles].forEach(row => {
      const key = transactionOf(row);
      if (key && planCbcfTransactions.has(key) && isDeviceOrAccessorySale(row)) {
        try { row.associatedPlanRequiresCbcf = true; } catch (_) {}
      }
      if (key && exemptPlanTransactions.has(key) && isDeviceOrAccessorySale(row)) {
        try { row.associatedPlanWithoutFidelity = true; row.associatedPlanToConfirm = confirmPlanTransactions.has(key); } catch (_) {}
      }
      if (key && planOperationTransactions.has(key) && isDeviceOrAccessorySale(row)) {
        try { row.productWithPlanOperation = true; } catch (_) {}
      }
    });
    const alwaysExcluded = new Set(["devolucao", "servico_sem_venda", "troca_chip", "troca_titularidade", "esim", "acessorio_terceiro", "garantia_seguro", "aparelho_pre_diversos",
      "tentativa_sem_pacote", "tentativa_identidade_reprovada", "alteracao_cadastral"]);
    const ignoredDatasys = [];
    const datasysOnly = [];
    const ignoredThalles = [];
    const keptDatasys = [];
    const keptThalles = [];
    const ignoredReasons = {};
    const ignore = (list, row, reason) => {
      list.push(row);
      ignoredReasons[reason] = (ignoredReasons[reason] || 0) + 1;
      try { row.scopeExclusion = reason; } catch (_) {}
    };
    datasys.forEach(row => {
      const reason = reasonOf(row);
      if (reason && DATASYS_ONLY_SALE_REASONS.includes(reason)) {
        const key = transactionOf(row);
        // Plano Express/Fit no protocolo de um aparelho/acessório TIM: a venda é o produto (não conta duas vezes).
        if (reason === "plano_express_fit" && key && productTransactions.has(key)) return ignore(ignoredDatasys, row, "associado_a_produto");
        try {
          row.datasysOnlyReason = reason;
          row.sharedOrderWithProduct = Boolean(key && productTransactions.has(key));
        } catch (_) {}
        return datasysOnly.push(row);
      }
      if (reason) return ignore(ignoredDatasys, row, reason);
      const key = transactionOf(row);
      if (key && productTransactions.has(key) && !isDeviceOrAccessorySale(row) && !isFiberSale(row)) {
        return ignore(ignoredDatasys, row, "associado_a_produto");
      }
      keptDatasys.push(row);
    });
    thalles.forEach(row => {
      const reason = reasonOf(row);
      const key = transactionOf(row);
      if (reason && (alwaysExcluded.has(reason) || !(key && productTransactions.has(key)))) {
        return ignore(ignoredThalles, row, reason);
      }
      if (key && productTransactions.has(key) && !isDeviceOrAccessorySale(row)) {
        try { row.productEvidenceOnly = true; } catch (_) {}
      }
      keptThalles.push(row);
    });
    const allIgnored = [...ignoredDatasys, ...ignoredThalles];
    return {
      datasys: keptDatasys,
      thalles: keptThalles,
      datasysOnly,
      ignoredDatasys,
      ignoredThalles,
      ignoredReasons,
      ignoredChipSwaps: allIgnored.filter(row => reasons.get(row) === "troca_chip").length,
      ignoredOwnershipTransfers: allIgnored.filter(row => reasons.get(row) === "troca_titularidade").length,
      ignoredPlanOperations: allIgnored.filter(row => ["plano_dependente", "plano_express_fit"].includes(reasons.get(row)) ||
        row.scopeExclusion === "associado_a_produto").length,
      ignoredCount: allIgnored.length
    };
  }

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
    return (Array.isArray(rows) ? rows : []).filter(row => row?.auditPath === "datasys_only" || row?.productSale === true
      ? !(isChipSwapOperation(row) || isOwnershipTransferOperation(row))
      : !isNonAuditableOperation(row));
  }
  // Alias antigo de compatibilidade para o filtro de resultados não auditáveis.
  function filterChipSwapAuditResults(rows) {
    return filterNonAuditableAuditResults(rows);
  }

  // ------------------------------------------------------------
  // CBCF e documentação.
  // ------------------------------------------------------------
  // Operação de plano que gera fidelização: ativação, migração, troca/upgrade ou portabilidade de plano
  // comum. Pré-pago, eSIM, Dependente (não gera fidelidade) e Express/Controle Fit não geram.
  function planOperationRequiresCbcf(row) {
    if (isEsimOperation(row) || isPrepaidPlanSale(row) || isDependentPlan(row) || isExpressOrFitPlan(row)) return false;
    return isPlanSaleOperation(row);
  }

  // Regra de exigência de fidelização CBCF (regras da gerência de 15/12/2026):
  // - ativação, migração e troca de plano (com ou sem aparelho): contrato no Thalles e fidelização CBCF;
  // - aparelho vendido na base: contrato no Thalles e fidelização do aparelho (decisão do responsável, 24/12/2026:
  //   "produto sem fidelidade" é erro). Em linha Dependente, Express/Controle Fit ou pré-pago, continua só o Thalles;
  // - Dependente: só contrato Thalles; Express/Controle Fit e aparelho pré da aba Diversos: fora;
  // - acessório TIM: igual ao aparelho, com a fidelização do acessório; Fibra: fidelização no CBCF (decisão de 14/12/2026).
  function planWithoutFidelity(row) {
    return isDependentPlan(row) || isExpressOrFitPlan(row) || isPrepaidPlanSale(row);
  }
  function requiresCbcfForSale(row) {
    if (isChipSwapOperation(row) || isOwnershipTransferOperation(row) || isThirdPartyAccessorySale(row)) return false;
    if (isPrepaidDiversosDevice(row)) return false;
    if (isDeviceOrAccessorySale(row)) return row?.associatedPlanRequiresCbcf === true || !(row?.associatedPlanWithoutFidelity === true || planWithoutFidelity(row));
    if (isEsimOperation(row) || isPlanOnlyOperation(row) || isPrepaidPlanSale(row)) return false;
    if (isDependentPlan(row)) return false; // Dependente não gera fidelidade: audita, mas não vai ao CBCF.
    if (isFiberSale(row)) return true;
    if (!isPlanSaleOperation(row)) return false;
    return !isExpressOrFitPlan(row);
  }

  // Exigência CBCF de um grupo (protocolo): havendo produto, só os produtos decidem.
  function groupRequiresCbcf(rows) {
    const list = (Array.isArray(rows) ? rows : []).filter(row => !row?.productEvidenceOnly);
    const products = list.filter(isDeviceOrAccessorySale);
    return (products.length ? products : list).some(requiresCbcfForSale);
  }

  // Produto em linha Dependente, Express ou Fit: o vendedor pode ter lançado o plano errado, e só o CBCF mostra o plano
  // verdadeiro da linha (decisão do responsável, 24/12/2026). O plano é conferido lá antes de aprovar.
  function groupPlanToConfirm(rows) {
    const products = (Array.isArray(rows) ? rows : []).filter(row => !row?.productEvidenceOnly && isDeviceOrAccessorySale(row));
    return products.length > 0 && !groupRequiresCbcf(rows) && !products.some(isPrepaidDiversosDevice) &&
      products.some(row => row.associatedPlanToConfirm === true || isDependentPlan(row) || isExpressOrFitPlan(row));
  }

  // Aparelho ou acessório vendido pela Fibra (ex.: "Troca de aparelho Ultra Fibra"). Só a operação e o plano contam: a
  // descrição do produto pode ter "fibra" (ex.: capa de fibra).
  function isFiberLineProduct(row) {
    return isDeviceOrAccessorySale(row) && normalizeHeader([operationFields(row), targetPlanRaw(row)].join(" ")).includes("fibra");
  }

  // Determina qual comprovante do Thalles é exigido para a venda.
  function requiredThallesDocumentType(row) {
    if (scopeExclusionReason(row)) return "";
    const stock = normalizeHeader(rawField(row, [...STOCK_HEADERS, "Grupo"]));
    if (stock.includes("fibra") || isFiberSale(row)) return "Fibra";
    if (isDeviceSale(row)) return "Aparelho";
    if (isTimAccessorySale(row)) return "Acessório TIM";
    // Dependente também exige o contrato no Thalles (regra da gerência); só não vai ao CBCF.
    if (isPlanSaleOperation(row) && !isPrepaidPlanSale(row) && !isExpressOrFitPlan(row)) return "Plano faturado";
    return "";
  }

  // Compara as fontes e verifica a documentação exigida para cada venda.
  // O contrato é comparado pelo número completo (somente dígitos, zeros preservados).
  function evaluateThallesDocumentation(datasysRows, thallesRows) {
    const dsRows = Array.isArray(datasysRows) ? datasysRows : [];
    // Aceita as linhas Thalles ou um Set de contratos já calculado (evita custo quadrático).
    const thRows = Array.isArray(thallesRows) ? thallesRows : [];
    const types = [...new Set(dsRows.map(requiredThallesDocumentType).filter(Boolean))];
    const contractNumbers = rows => [...new Set(rows
      .map(row => String(row?.contract || "").replace(/[^0-9]/g, ""))
      .filter(Boolean))];
    const datasysContracts = contractNumbers(dsRows);
    const thallesContracts = thallesRows instanceof Set ? thallesRows : new Set(contractNumbers(thRows));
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
      datasysContracts: types.length > 0 ? datasysContracts : [],
      contractMissingInDatasys: types.length > 0 && datasysContracts.length === 0
    };
  }

  // Localiza as colunas que podem conter CPF ou CNPJ do cliente.
  function customerDocumentColumns(headers) {
    return headers.filter(header => {
      const key = normalizeHeader(header);
      if (/vendedor|consultor|operador|usuario|atendente|promotor|gerente|responsavel|funcionario|colaborador/.test(key)) return false;
      return ["cpf", "cnpj", "cpfcnpj", "cpfcliente", "cnpjcliente", "documento", "documentodocliente", "numerodocumento"].includes(key)
        || key.startsWith("cpfcliente") || key.startsWith("cnpjcliente") || key.startsWith("documentodocliente");
    });
  }

  // Extrai documentos e sinaliza quando há mais de um valor possível.
  function customerDocumentValues(raw, headers) {
    const documents = [...new Set(headers.map(header => String(raw[header] ?? "").replace(/\D/g, ""))
      .filter(value => value.length === 11 || value.length === 14))];
    // hasCnpj: algum documento do cliente tem 14 dígitos (regra 2.17: venda para CNPJ não é venda normal de CPF).
    return { key: documents.length === 1 ? documents[0] : "", ambiguous: documents.length > 1, hasCnpj: documents.some(value => value.length === 14) };
  }

  // Converte datas para AAAA-MM-DD, sem horário. Aceita data nativa (Date ou número serial do
  // Excel), DD/MM/AAAA, DD-MM-AAAA, DD.MM.AAAA, DD/MM/AA, AAAA-MM-DD, DDMMAAAA e AAAAMMDD.
  // Datas impossíveis ou não reconhecidas retornam "" (nunca se inventa uma data).
  function parseDateOnly(value) {
    const build = (year, month, day) => {
      if (!(year >= 1900 && year <= 2100)) return "";
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
        ? [String(year), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-") : "";
    };
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? "" : build(value.getFullYear(), value.getMonth() + 1, value.getDate());
    }
    const excelSerial = number => {
      if (!(number > 20000 && number < 80000)) return "";
      const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(number) * 86400000);
      return build(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    };
    if (typeof value === "number") return excelSerial(value);
    const text = String(value ?? "").trim();
    if (!text) return "";
    if (/^\d{5}(?:\.\d+)?$/.test(text)) return excelSerial(Number(text));
    if (/^\d{8}$/.test(text)) {
      const firstYear = Number(text.slice(0, 4));
      return firstYear >= 1900 && firstYear <= 2100
        ? build(firstYear, Number(text.slice(4, 6)), Number(text.slice(6, 8)))
        : build(Number(text.slice(4, 8)), Number(text.slice(2, 4)), Number(text.slice(0, 2)));
    }
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/);
    if (match) return build(Number(match[1]), Number(match[2]), Number(match[3]));
    match = text.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/);
    if (match) {
      const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
      return build(year, Number(match[2]), Number(match[1]));
    }
    return "";
  }

  // Identificador da consulta CBCF (regra 15 e item A da missão): Fibra é localizada pelo CPF/CNPJ (o telefone,
  // quando existe, é só apoio); linha móvel (plano, aparelho, acessório TIM) pelo GSM. "" sem o identificador exigido.
  function cbcfLookupIdentifier(row) {
    const gsm = String(row?.gsm ?? "").replace(/\D/g, "");
    const validGsm = gsm.length >= 10 && gsm.length <= 13;
    if (row?.eligibleKind === "fibra" || row?.fiberLine === true) {
      const document = String(row?.cpfCnpj ?? "").replace(/\D/g, "");
      if ([11, 14].includes(document.length) && row?.cpfCnpjAmbiguous !== true) return "cpf";
      // Sem CPF, só o número exato do contrato na lista do GSM comprova a Fibra.
      return validGsm && String(row?.contract ?? "").replace(/\D/g, "") ? "gsm_contrato" : "";
    }
    return validGsm ? "gsm" : "";
  }

  // Seleciona somente vendas que atendem a todos os requisitos para consulta CBCF.
  // Vendas fora do escopo nunca são enviadas ao CBCF.
  // Com contrato: correspondência exata. Sem contrato: linha móvel → contrato único da linha, confirmado pelo
  // agente no CBCF; Fibra → única conta de Fibra do CPF/CNPJ. O agente separa as duas famílias do mesmo GSM, por
  // isso um GSM com venda de Fibra e venda móvel sem contrato não bloqueia mais as consultas (21 vendas presas).
  const CBCF_KNOWN_KINDS = ["plano", "aparelho", "acessorio_tim", "fibra"];
  function filterEligibleCbcfSales(rows) {
    const hasContract = row => Boolean(String(row.contract ?? "").replace(/\D/g, ""));
    const candidates = (Array.isArray(rows) ? rows : []).filter(row => Boolean(cbcfLookupIdentifier(row))
      && !isNonAuditableOperation(row)
      && row.scopeExclusion === undefined
      // Fibra sem pacote no Thalles (thallesWaived) vai ao CBCF pelo CPF mesmo sem vínculo com o Thalles.
      && ((row.transactionMatched === true && row.greenConfirmed === true) || row.thallesWaived === "fibra_sem_pacote")
      && row.cbcfRequired === true
      && row.duplicateConflict !== true
      && row.contractAmbiguous !== true
      && row.saleDateAmbiguous !== true
      && Boolean(parseDateOnly(row.saleDate)));
    // Venda sem contrato e sem tipo reconhecido: o agente não sabe qual contrato procurar; só vai quando é a única
    // venda sem contrato do GSM (regra anterior, mantida para esse caso).
    const contractlessPerGsm = new Map();
    candidates.filter(row => !hasContract(row)).forEach(row => {
      const gsm = String(row.gsm ?? "").replace(/\D/g, "");
      contractlessPerGsm.set(gsm, (contractlessPerGsm.get(gsm) || 0) + 1);
    });
    return candidates.filter(row => hasContract(row) || CBCF_KNOWN_KINDS.includes(row.eligibleKind) ||
      contractlessPerGsm.get(String(row.gsm ?? "").replace(/\D/g, "")) === 1);
  }

  // Status da avaliação CBCF por venda (both-local/audit_helpers.py), regras oficiais 2.6–2.8:
  // aprova só fidelização com motivo compatível iniciada em até 15 dias (dia da venda = dia 1);
  // erro só com ausência comprovada depois de consulta completa (GSM e CPF).
  const CBCF_APPROVAL_STATUSES = ["fidelity_in_window"];
  const CBCF_ERROR_STATUSES = ["no_contract_found", "no_fidelity_rows", "no_fidelity_in_window", "fidelity_reason_incompatible", "line_not_found"];
  const CBCF_FINAL_STATUSES = [...CBCF_APPROVAL_STATUSES, ...CBCF_ERROR_STATUSES];
  // Status de versões anteriores (regra antiga: vigência na data da venda): não aprovam nem reprovam.
  const CBCF_LEGACY_STATUSES = ["fidelity_active_on_sale_date", "no_fidelity_on_sale_date"];
  // Pendências que uma nova consulta pode resolver (falha técnica, leitura incompleta, janela aberta, versão antiga).
  // Fibra sem GSM e sem contrato pelo CPF também é consultada de novo: a instalação pode demorar a aparecer no CBCF.
  const CBCF_RETRY_STATUSES = ["pending", "cbcf_not_queried", "cbcf_lookup_error", "person_search_incomplete",
    "search_result_unrecognized", "fidelity_read_incomplete", "fidelity_window_open", "fiber_document_not_found", ...CBCF_LEGACY_STATUSES];
  const cbcfStatusOf = status => String(status || "").toLowerCase();
  // Motivos de fidelização (mesma tabela de both-local/audit_helpers.py), para reinterpretar resultados gravados
  // por versões anteriores do agente: benefício sem família reconhecida nunca comprova a venda.
  const REASON_FAMILY_PATTERNS = [
    ["fibra", /fibra|fiber|ultrafibra|banda\s*larga|tim\s*live|\blive\b/], ["acessorio", /acessori/], ["aparelho", /aparelho|smartphone|celular|subsidi/],
    ["plano", /plano|controle|\bpos\b|pos[\s-]*pago|black|familia|express|\bfit\b/],
    // "Super Desc Fidel" é a fidelização do plano (qualquer plano móvel); não comprova aparelho, acessório nem Fibra.
    ["desconto_plano", /super\s*desc/]
  ];
  const COMPATIBLE_REASON_FAMILIES = { plano: ["plano", "desconto_plano"], aparelho: ["aparelho"], acessorio_tim: ["acessorio"], fibra: ["fibra"] };
  const PRODUCT_KINDS = ["aparelho", "acessorio_tim"];
  const reasonFamilies = text => REASON_FAMILY_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([family]) => family);
  function fidelityReasonCompatible(saleKind, reason, fiberLine) {
    const text = plainText(reason);
    const families = reasonFamilies(text);
    if (!families.length) return /beneficio|super\s*desc|desconto/.test(text) ? false : null;
    const allowed = COMPATIBLE_REASON_FAMILIES[saleKind];
    if (!allowed) return null;
    if (saleKind !== "fibra" && families.includes("fibra") && !(fiberLine && PRODUCT_KINDS.includes(saleKind))) return false;
    return families.some(family => allowed.includes(family));
  }
  // Resultado "motivo não comprovado" de versão anterior: se todos os motivos do prazo são incompatíveis e a janela
  // já tinha terminado na consulta, é erro de fidelidade (mesma regra do agente atual). Devolve o check ajustado.
  function reinterpretCbcfCheck(check, saleKind, fiberLine) {
    const status = cbcfStatusOf(check?.status);
    if (!check || !["fidelity_reason_unverified", "fidelity_reason_incompatible"].includes(status)) return check;
    const evidence = check.evidence || {};
    // Fibra lida em contrato de linha móvel (versões anteriores do agente): a fidelização do celular do cliente não
    // comprova nem reprova a Fibra. Fica pendente e é consultada de novo.
    if (saleKind === "fibra" && evidence.contractType === "mobile") {
      return { ...check, status: "contract_type_mismatch", reinterpreted: true,
        label: "A consulta leu o contrato da linha móvel do cliente, não o da Fibra; será consultada de novo" };
    }
    const reasons = String(evidence.fidelityReason || "").split(";").map(value => value.trim()).filter(Boolean);
    // Motivo que a tabela atual reconhece como compatível (ex.: "Benefício Taxa Habilitação TIM Live" na Fibra), com
    // início dentro da janela de 15 dias: é a fidelização do produto vendido (correção de 18/12/2026).
    const start = String(evidence.fidelityStart || ""), windowStart = String(evidence.windowStart || ""), windowEnd = String(evidence.windowEnd || "");
    const compatibleReason = reasons.find(reason => fidelityReasonCompatible(saleKind, reason, fiberLine) === true);
    if (compatibleReason && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(windowStart) && /^\d{4}-\d{2}-\d{2}$/.test(windowEnd) &&
      start >= windowStart && start <= windowEnd) {
      const day = Math.round((Date.parse(start + "T00:00:00Z") - Date.parse(windowStart + "T00:00:00Z")) / 86400000) + 1;
      const br = iso => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
      return { ...check, status: "fidelity_in_window", reinterpreted: true, evidence: { ...evidence, fidelityReason: compatibleReason, fidelityDay: day },
        label: "Fidelização compatível iniciada em " + br(start) + " (dia " + day + " de 15; motivo: " + compatibleReason + ")" };
    }
    if (status !== "fidelity_reason_unverified") return check;
    const consultedOn = String(evidence.consultedOn || check.consultedOn || "");
    if (!reasons.length || !/^\d{4}-\d{2}-\d{2}$/.test(windowEnd) || !/^\d{4}-\d{2}-\d{2}/.test(consultedOn)) return check;
    const otherSale = reason => /beneficio|super\s*desc|desconto/.test(plainText(reason)) ||
      (PRODUCT_KINDS.includes(saleKind) && !reasonFamilies(plainText(reason)).some(family => ["aparelho", "acessorio"].includes(family)));
    if (!reasons.every(reason => fidelityReasonCompatible(saleKind, reason, fiberLine) === false && otherSale(reason))) return check;
    const open = consultedOn.slice(0, 10) <= windowEnd;
    return { ...check, status: "fidelity_reason_incompatible", reinterpreted: true,
      label: "Fidelização do produto vendido não criada: no prazo só há motivo incompatível (motivo: " + reasons.join("; ") + ")" +
        (open ? "; janela ainda aberta na consulta: será consultada de novo" : "") };
  }
  function isCbcfApprovalStatus(status) { return CBCF_APPROVAL_STATUSES.includes(cbcfStatusOf(status)); }
  function isCbcfFinalStatus(status) { return CBCF_FINAL_STATUSES.includes(cbcfStatusOf(status)); }
  // A venda precisa (de nova) consulta CBCF: nunca consultada ou pendência que a consulta pode resolver.
  function cbcfNeedsQuery(row) {
    const status = cbcfStatusOf(row?.cbcfSaleCheck?.status);
    // Motivo incompatível consultado com a janela de 15 dias ainda aberta: consulta de novo (a fidelização certa
    // pode ser criada dentro do prazo e aprovar a venda).
    if (status === "fidelity_reason_incompatible") {
      const evidence = row.cbcfSaleCheck.evidence || {};
      const consultedOn = String(evidence.consultedOn || row.cbcfSaleCheck.consultedOn || "").slice(0, 10);
      return Boolean(evidence.windowEnd && consultedOn && consultedOn <= String(evidence.windowEnd));
    }
    if (status === "contract_type_mismatch" && row.cbcfSaleCheck.reinterpreted === true) return true;
    if (linePlanCheck(row)?.status === "recent") return true;
    return !status || CBCF_RETRY_STATUSES.includes(status);
  }

  // DATA DA FIDELIZAÇÃO DO APARELHO -------------------------------------------------------------------------------
  // Informação para conferência e reembolso: nunca aprova, reprova nem deixa a venda pendente.
  const isoDay = value => {
    const text = String(value || ""), br = /(\d{2})\/(\d{2})\/(\d{4})/.exec(text), iso = /^\d{4}-\d{2}-\d{2}/.exec(text);
    return br ? br[3] + "-" + br[2] + "-" + br[1] : iso ? iso[0] : "";
  };
  // Mesma janela da venda: 15 dias, contados da data do pacote (até 3 dias antes) ou da venda.
  function deviceWindow(row) {
    const start = isoDay(row?.packageDate) || isoDay(row?.saleDate);
    if (!start) return null;
    return { start, end: new Date(Date.parse(start + "T00:00:00Z") + 14 * 86400000).toISOString().slice(0, 10) };
  }
  // Aparelho ou acessório em linha Dependente, Express ou pré-pago: a regra não exige CBCF. É consultado só para trazer a data.
  function isDeviceLookup(row) {
    return Boolean(row) && PRODUCT_KINDS.includes(row.eligibleKind) && row.cbcfRequired !== true && row.transactionMatched === true && row.greenConfirmed === true &&
      !(row.errors || []).length && row.scopeExclusion === undefined && !isNonAuditableOperation(row) && Boolean(cbcfLookupIdentifier(row)) &&
      row.duplicateConflict !== true && row.contractAmbiguous !== true && row.saleDateAmbiguous !== true && Boolean(deviceWindow(row));
  }
  // Fidelizações lidas no contrato desta venda, das abas Correntes e Terminadas.
  function saleFidelities(row, batch) {
    return (Array.isArray(batch?.contracts) ? batch.contracts : [])
      .filter(contract => (contract?.matchedSaleIds || []).map(String).includes(String(row.id)))
      .flatMap(contract => ["current", "terminated"].flatMap(tab => (Array.isArray(contract.fidelities?.[tab]) ? contract.fidelities[tab] : []).map(table => [tab, table])))
      .flatMap(([tab, table]) => (Array.isArray(table?.rows) ? table.rows : []).map(record => {
        const values = Object.entries({ ...(record["Detalhes da fidelização"] || {}), ...record }).map(([key, value]) => [plainText(key).replace(/[^a-z]/g, ""), value]);
        const read = names => String((values.find(([key, value]) => names.includes(key) && value) || [])[1] || "").trim();
        const reason = read(["motivo"]), category = read(["categoria"]);
        return { tab, reason: reason || category, families: reasonFamilies(plainText([reason, category, read(["tipodebeneficio", "tipobeneficio"])].join(" "))),
          start: isoDay(read(["criacao", "datacriacao", "datadecriacao", "inicio", "datainicio", "iniciovigencia"])),
          finished: isoDay(read(["finalizacao", "datafinalizacao", "datadefinalizacao"])),
          cancelled: /cancelad/.test(plainText(read(["status", "statusdafidelizacao", "situacao"]))) };
      }));
  }
  // Família do plano pelo nome, sem versão nem letra do catálogo (decisão de 22/12/2026: número diferente não é erro).
  // No CBCF o titular aparece como "TIM Black Família Vip" e o dependente como "TIM Black Dependente" (telas de 24/12/2026).
  // [] quando o nome não diz a família (ex.: "Super Desc Fidel").
  function planKinds(value) {
    const text = plainText(value);
    if (exemptPlanText(value)) return ["sem_fidelidade"];
    if (/\bpre\b|prepag/.test(text)) return ["pre"];
    if (/controle/.test(text)) return ["controle"];
    if (/\bmulti\b/.test(text)) return ["black", "familia"];
    if (/familia/.test(text)) return ["familia"];
    if (/black/.test(text)) return ["black"];
    // TIM Mais A, B, C e D também têm linhas dependentes: contam como plano família.
    return /\bmais\b/.test(text) ? ["mais", "familia"] : [];
  }
  // A fidelização "Multa TIM Black" pode ser de qualquer plano Black, inclusive o Família.
  const reasonPlanKinds = reason => { const kinds = planKinds(reason); return kinds.includes("black") ? ["black", "familia", "mais"] : kinds; };
  // Planos lançados: os do Datasys, onde o vendedor registra a venda; sem nome de plano lá, os do Thalles.
  function soldPlans(row) {
    const evidence = row.sourceEvidence || {}, named = list => [...new Set(list.map(item => String(item || "").trim()).filter(name => planKinds(name).length))];
    const wanted = names => row.confirmPlan === true ? names.filter(exemptPlanText) : names;
    const datasys = wanted(named((evidence.datasys || []).map(item => item?.plan)));
    if (datasys.length) return datasys;
    const thalles = wanted(named((evidence.thalles || []).map(item => item?.plan)));
    return thalles.length ? thalles : wanted(named([row.plan]));
  }
  // "TIM", o número da versão e observações como "(Port In)" não fazem parte do nome; a ordem das palavras não importa.
  const planWords = name => plainText(String(name || "").replace(/\([^)]*\)?/g, " ")).split(/[^a-z0-9]+/).filter(word => word && word !== "tim" && !/^\d+$/.test(word));
  // O nome lançado é o plano da linha ("Família Premium" x "Família Vip" é erro, decisão do responsável de 24/12/2026).
  // Aceita o nome genérico sem versão ("TIM CONTROLE") e o cortado pelo relatório em 20 letras ("TIM CONTROLE LIGAÇÕE").
  function sameNamedPlan(sold, current) {
    const a = planWords(sold), b = planWords(current);
    if ([...a].sort().join(" ") === [...b].sort().join(" ")) return true;
    if (!planKinds(sold).some(kind => planKinds(current).includes(kind))) return false;
    if (String(sold).trim().length === 20 && b.join(" ").startsWith(a.join(" "))) return true;
    return !/\d/.test(sold) && a.every(word => ["black", "familia", "controle", "mais", "multi", "express", "fit", "dependente"].includes(word) && b.includes(word));
  }
  const exemptPlanText = text => isDependentText(text) || isExpressText(text, true) || isFitText(text, false);
  // Plano da linha no CBCF ("Plano Tarifário" do contrato da venda) comparado com o plano lançado, para aparelho
  // e acessório de qualquer plano móvel ("o produto precisa bater com o plano que o cliente possui", 24/12/2026).
  // O Plano Tarifário é o de hoje: se o cliente mudou de plano depois da compra, o plano da venda fica em Terminadas.
  // waiting (sem consulta), confirmed, different (outro plano no dia da venda), changed (mudou depois da venda e o plano
  // da venda não aparece), recent (a venda mexeu no plano e o prazo de 15 dias está aberto: o CBCF pode não ter
  // atualizado) ou unknown (consultou e não deu para ler tudo).
  function linePlanCheck(row, batch = row?.cbcfBatch) {
    if (!row || !PRODUCT_KINDS.includes(row.eligibleKind) || row.fiberLine === true || row.cbcfRequired !== true && row.confirmPlan !== true) return null;
    if (!batch || batch.status === "error") return { status: "waiting", plan: "" };
    const names = soldPlans(row), sold = [...new Set(row.confirmPlan === true ? ["sem_fidelidade"] : names.flatMap(planKinds))];
    if (!sold.length || sold.includes("pre")) return null;
    const contracts = (batch.contracts || []).filter(contract => (contract?.matchedSaleIds || []).map(String).includes(String(row.id)));
    const plans = [...new Set(contracts.map(contract => String(contract.tariffPlan || "").trim()).filter(Boolean))];
    if (plans.length !== 1) return { status: "unknown", plan: "" };
    const plan = plans[0], day = isoDay(row.saleDate);
    const current = planKinds(plan), matches = kinds => kinds.some(kind => sold.includes(kind));
    if (names.length ? names.some(name => sameNamedPlan(name, plan)) : matches(current)) return { status: "confirmed", plan };
    if (!current.length) return { status: "unknown", plan };
    // Sem as duas abas lidas não dá para saber se o cliente mudou de plano depois.
    if (!day || contracts.some(contract => contract.status !== "completed")) return { status: "unknown", plan };
    const planRows = saleFidelities(row, batch).filter(item => item.start && item.families.some(family => ["plano", "desconto_plano"].includes(family)) &&
      !item.families.some(family => ["fibra", "aparelho", "acessorio"].includes(family)));
    const changedLater = planRows.some(item => item.start > day);
    // Fidelização de plano que valia no dia da venda: a mais nova criada até esse dia e não finalizada antes dele.
    const atSale = planRows.filter(item => item.start <= day && !(item.finished && item.finished <= day)).sort((a, b) => b.start.localeCompare(a.start))[0];
    // O motivo só diz a família. Vale como prova do plano antigo quando a linha mudou de plano depois da venda.
    if (atSale && (changedLater || atSale.tab === "terminated") && matches(reasonPlanKinds(atSale.reason))) return { status: "confirmed", plan: atSale.reason + (atSale.tab === "terminated" ? " (Terminadas)" : "") };
    // Venda com ativação, migração ou troca de plano: até o fim do prazo o CBCF ainda pode mostrar o plano antigo.
    const window = deviceWindow(row);
    if (row.baseProduct !== true && window && String(batch.consultedOn || "") <= window.end) return { status: "recent", plan };
    // Plano comum com fidelização que não diz a família ("Super Desc Fidel") não prova qual era o plano.
    const proves = atSale && (atSale.tab === "current" || atSale.finished) && (row.confirmPlan === true || reasonPlanKinds(atSale.reason).length > 0);
    if (changedLater && !proves) return { status: "changed", plan };
    // exempt: a linha é de outro Dependente/Express/Fit; o plano está errado, mas o produto não precisa de fidelização.
    return { status: "different", plan, exempt: exemptPlanText(plan), proof: atSale ? atSale.reason + " de " + atSale.start.split("-").reverse().join("/") : "" };
  }
  function linePlanText(row) {
    const check = linePlanCheck(row);
    if (!check || row.confirmPlan !== true && ["waiting", "unknown"].includes(check.status)) return "";
    return { recent: "Plano ainda diferente no CBCF: " + check.plan, waiting: "Aguardando o CBCF confirmar o plano da linha", confirmed: "Plano confirmado no CBCF: " + check.plan,
      different: "Plano diferente no CBCF: " + check.plan, changed: "Mudou de plano depois da venda; hoje: " + check.plan, unknown: "Plano da linha não conferido no CBCF" }[check.status];
  }
  // Vai ao CBCF para conferir o plano da linha.
  function isPlanLookup(row) {
    return row?.confirmPlan === true && isDeviceLookup(row);
  }
  // Fidelização de aparelho ou acessório lida no contrato desta venda: a do prazo; sem ela, a mais recente.
  function deviceFidelity(row, batch) {
    const window = deviceWindow(row);
    if (!window || row.eligibleKind === "fibra") return null;
    const found = saleFidelities(row, batch).filter(item => item.start && item.families.some(family => ["aparelho", "acessorio"].includes(family)))
      .map(item => ({ ...item, inWindow: item.start >= window.start && item.start <= window.end }));
    const inWindow = found.filter(item => item.inWindow).sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || a.start.localeCompare(b.start));
    if (inWindow.length) return inWindow[0];
    // Fidelização antiga só interessa quando a venda é de aparelho ou acessório.
    return ["aparelho", "acessorio_tim"].includes(row.eligibleKind) ? found.sort((a, b) => b.start.localeCompare(a.start))[0] || null : null;
  }
  // Data (AAAA-MM-DD) da fidelização do plano ou da Fibra lida no contrato da venda: a do prazo; sem ela, a mais recente.
  function planFidelityDate(row, batch) {
    const evidence = row?.cbcfSaleCheck?.evidence || {}, window = deviceWindow(row);
    if (!["aparelho", "acessorio_tim"].includes(row?.eligibleKind) && evidence.fidelityStart) return evidence.fidelityStart;
    const starts = saleFidelities(row, batch).filter(item => item.start && !item.families.some(family => ["aparelho", "acessorio"].includes(family))).map(item => item.start).sort();
    return (window && starts.find(start => start >= window.start && start <= window.end)) || starts[starts.length - 1] || "";
  }
  // Texto para a tela e o Excel. "" quando a venda não tem aparelho nem acessório.
  function deviceFidelityText(row, batch) {
    const found = deviceFidelity(row, batch);
    if (found) return found.start.slice(8, 10) + "/" + found.start.slice(5, 7) + "/" + found.start.slice(0, 4) +
      (found.cancelled ? " (cancelada)" : "") + (found.inWindow ? "" : " (fora do prazo desta venda)");
    if (!["aparelho", "acessorio_tim"].includes(row?.eligibleKind)) return "";
    if (!batch) return row.cbcfRequired === true || isDeviceLookup(row) ? "Aguardando consulta do CBCF" : "Não consultada";
    if (batch.status === "no_contract_found") return "Linha não localizada no CBCF";
    if (batch.status !== "completed") return "Consulta não concluída";
    return (batch.contracts || []).some(contract => (contract.matchedSaleIds || []).map(String).includes(String(row.id))) ? "Não encontrada no contrato" : "Contrato não identificado no CBCF";
  }
  // Nunca consultada ou com falha. Só estas aparecem no botão de retomar.
  function deviceLookupMissing(row) {
    return isDeviceLookup(row) && (!row.cbcfBatch || row.cbcfBatch.status === "error");
  }
  // Também volta a consultar enquanto o prazo de 15 dias não terminou e a data ainda não apareceu.
  function deviceLookupNeeded(row) {
    if (deviceLookupMissing(row) || isPlanLookup(row) && linePlanCheck(row).status !== "confirmed") return true;
    return isDeviceLookup(row) && !deviceFidelity(row, row.cbcfBatch)?.inWindow &&
      (row.cbcfBatch.status !== "completed" && row.cbcfBatch.status !== "no_contract_found" || String(row.cbcfBatch.consultedOn || "") <= deviceWindow(row).end);
  }

  // Reconhece o status que indica que a fidelidade não foi criada (ausência comprovada).
  function isFidelityNotCreatedStatus(status) {
    // "Contrato não localizado" (contract_not_matched) não prova falta de fidelização: o número do relatório
    // pode não ser o contrato CBCF. Fica pendente; erro só com consulta completa e ausência comprovada.
    return CBCF_ERROR_STATUSES.includes(cbcfStatusOf(status));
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
    const repeatNote = item.possibleDuplicateLatest === true ? " Esta é a ocorrência mais recente (pela data e hora do lançamento)."
      : item.possibleDuplicateLatest === false ? " Existe ocorrência mais recente; esta é a anterior." : " Não foi possível definir a mais recente (mesma data, sem hora).";
    const duplicateNote = (item.duplicateConflict
      ? " Há também chave/ID repetido com dados divergentes" +
        (Array.isArray(item.duplicateConflictFields) && item.duplicateConflictFields.length
          ? " nos campos: " + item.duplicateConflictFields.join(", ") : "") + "."
      : "")
      + (item.possibleDuplicate && item.duplicateOccurrence !== true ? " Existe outro lançamento do mesmo cliente, operação e plano em até 15 dias (protocolo diferente), marcado como venda duplicada; esta é a ocorrência auditada." + repeatNote : "")
      + (item.contractShowsMigration ? " No Thalles a operação consta como migração; como a linha já tinha um plano, é troca de plano/upgrade (não é divergência)." : "")
      + (item.planDiffersAccepted ? " Plano diferente entre as fontes" + (Array.isArray(item.planDiffersDetail) ? " (Datasys: " + (item.planDiffersDetail[0] || "não informado") + "; Thalles: " + (item.planDiffersDetail[1] || "não informado") + ")" : "") + "; não reprova a venda, mas o plano está errado em um dos sistemas: conferir a baixa." : "")
      + ((item.companionPackages || []).length ? " Vendido junto com " + item.companionPackages.length + " dependente(s), no mesmo protocolo do Thalles: contam na mesma venda." : "")
      + (item.lineDiffersDetail ? " Número da linha diferente entre as fontes (Datasys: " + item.lineDiffersDetail[0] + "; Thalles: " + item.lineDiffersDetail[1] + "), com o mesmo cliente, plano e data; vale a linha do pacote liberado: conferir o número na baixa do Datasys." : "")
      + (item.chipSwapEvidence === "thalles" ? " Venda feita com troca de chip: o pacote de troca de chip do Thalles, da mesma linha, comprova a venda." : "")
      + (item.chipSwapEvidence === "datasys" ? " Venda feita com troca de chip: o lançamento de troca de chip no Datasys, da mesma linha, conta como o lançamento da venda." : "");

    if (item.duplicateOccurrence === true) {
      return {
        reason: appendLineInfo("Venda duplicada: outro lançamento do mesmo cliente, operação, plano e aparelho em até 15 dias, com protocolo diferente, já é a ocorrência auditada" +
          (item.duplicateKeeperId ? " (venda " + item.duplicateKeeperId + ")" : "") + ". Esta ocorrência não conta como venda válida." + repeatNote),
        action: "Conferir no Datasys e baixar/cancelar o lançamento repetido. Se for venda legítima (outro aparelho ou outra linha), corrigir o lançamento."
      };
    }

    if (item.cnpjSale) {
      return {
        reason: appendLineInfo("Venda registrada para CNPJ. A loja informa que não vende para CNPJ; o registro não é tratado como venda normal de CPF (regra 2.17)." + duplicateNote),
        action: "Investigar o registro e aguardar a classificação da gerência (ignorado, pendente ou erro). Nada foi descartado."
      };
    }
    if (item.pendingCommercialRule === "cancelamento" || item.pendingCommercialRule === "reativacao") {
      const what = item.pendingCommercialRule === "cancelamento" ? "Cancelamento" : "Reativação";
      return {
        reason: appendLineInfo(what + " registrado na operação. A gerência ainda não definiu como " + (item.pendingCommercialRule === "cancelamento" ? "cancelamentos" : "reativações") +
          " entram na auditoria (regra 18): o registro fica pendente, sem aprovação nem erro." + duplicateNote),
        action: "Conferir a operação e aguardar a regra da gerência para " + (item.pendingCommercialRule === "cancelamento" ? "cancelamentos" : "reativações") + ". Nada foi descartado."
      };
    }
    const TRUNCATED_ACTION = "Baixar o relatório de pacotes do Thalles de novo e importar direto, sem abrir no Excel. Até lá, conferir o status do pacote na tela do Thalles.";
    if (item.auditPath === "datasys_only") {
      const kind = item.datasysOnlyReason === "aparelho_pre_diversos"
        ? "Aparelho pré-pago vendido na aba Diversos (regra 2.3)"
        : "Plano Express/Controle Fit (regra 2.2)";
      if (item.sharedOrderWithProduct) {
        return {
          reason: appendLineInfo(kind + ". O mesmo pedido tem outro produto auditado; a contagem do conjunto aguarda definição da gerência."),
          action: "Conferir o pedido e aguardar a regra de contagem de aparelho + acessório no mesmo pedido."
        };
      }
      return {
        reason: appendLineInfo(kind + ": lançada no Datasys e contada como venda. Thalles e CBCF não são exigidos; a falta deles não é erro." + duplicateNote),
        action: "Nenhuma ação pendente."
      };
    }

    if (item.thallesCancelled) {
      return {
        reason: appendLineInfo("Pacote cancelado no Thalles (status: " + (statuses || "cancelado") + "). Cancelamento não é erro: a regra de cancelamentos aguarda a gerência (regra 18)." + duplicateNote),
        action: "Conferir no Thalles o motivo do cancelamento e se houve novo pacote para a venda; aguardar a regra da gerência."
      };
    }

    if (errors.length) {
      const documentationMissing = errors.some(error => normalizeHeader(error).includes("documentacaonaoenviada"));
      return {
        reason: appendLineInfo(errors.join("; ") + duplicateNote),
        action: item.unmatchedConclusion === "sem_pacote_thalles"
          ? "Solicitar à loja o envio do pacote/documentação da venda no Thalles; se a venda não ocorreu, corrigir o lançamento no Datasys."
          : item.unmatchedConclusion === "nao_lancada_datasys"
          ? "Solicitar à loja o lançamento da venda no Datasys (ou justificar o pacote do Thalles sem venda) e reprocessar."
          : item.contractNotGenerated
          ? "Conferir com a loja por que o pacote não gerou o contrato da venda no Thalles e regularizar o envio; depois reprocessar a venda."
          : errors.some(error => /(status|pacote)black$/.test(normalizeHeader(error)))
          ? "O Thalles marcou o pacote como fraude (black). Conferir a venda com a loja e a gestão antes de qualquer reenvio."
          : documentationMissing
          ? "Solicitar à loja o envio da documentação no Thalles. Após o envio e a aprovação (status green), reprocessar a venda."
          : errors.some(error => normalizeHeader(error).includes("pacotereprovadonothalles"))
          ? "Conferir no Thalles o motivo da reprovação do pacote e regularizar a validação da venda."
          : "Corrigir a divergência indicada e conferir novamente os campos correspondentes nos relatórios de origem."
      };
    }

    const wrongPlan = checkStatus !== "contract_cancelled" ? linePlanCheck(item) : null;
    if (wrongPlan?.status === "different" && (item.cbcfRequired || wrongPlan.exempt)) {
      const missing = !wrongPlan.exempt && isFidelityNotCreatedStatus(checkStatus);
      return {
        reason: appendLineInfo("Plano lançado errado: a venda foi lançada como " + (soldPlans(item).join(" / ") || item.plan || (item.confirmPlan ? "Dependente/Express" : "outro plano")) + ", mas no CBCF a linha é " + wrongPlan.plan +
          (wrongPlan.proof ? " (no dia da venda já valia a fidelização " + wrongPlan.proof + ")" : " e não há mudança de plano depois da venda") + ". " +
          (wrongPlan.exempt ? "Nesse plano o produto não precisa de fidelização." : (missing ? "Além disso, o produto está sem fidelidade: " : "Fidelização do produto: ") + (checkLabel || "não confirmada")) + duplicateNote),
        action: "Cobrar do vendedor a correção do plano no Datasys e no Thalles" + (missing ? " e a criação da fidelização do produto no CBCF" : "") + ". Depois, importar os relatórios de novo."
      };
    }

    if (item.cbcfRequired && isFidelityNotCreatedStatus(checkStatus) && !item.productBundle) {
      const detail = checkLabel || "Nenhuma fidelização foi localizada para o contrato da venda.";
      const fiber = item.eligibleKind === "fibra" || item.fiberLine === true;
      const product = PRODUCT_KINDS.includes(item.eligibleKind) && {
        no_fidelity_rows: "Produto sem fidelidade — o contrato no CBCF não tem nenhuma fidelização",
        no_fidelity_in_window: "Produto sem fidelidade — nenhuma fidelização criada em até 15 dias da venda (dia da venda = dia 1)",
        fidelity_reason_incompatible: "Produto sem fidelidade — em até 15 dias da venda só há outra fidelização (ex.: a do plano), não a do " + (item.eligibleKind === "aparelho" ? "aparelho" : "acessório")
      }[checkStatus];
      const headline = product || (fiber && ["no_contract_found", "line_not_found"].includes(checkStatus) && "Fibra não localizada no CBCF — nenhum contrato de Fibra pelo CPF/CNPJ do cliente") || {
        no_contract_found: "Erro de fidelidade — sem contrato no CBCF depois da busca completa por GSM e CPF",
        no_fidelity_rows: "Erro de fidelidade — Fidelidade não criada no contrato da venda",
        no_fidelity_in_window: "Erro de fidelidade — Fidelidade não criada em até 15 dias da venda (dia da venda = dia 1)",
        fidelity_reason_incompatible: "Erro de fidelidade — em até 15 dias da venda só há fidelização de motivo incompatível (ex.: benefício/desconto), não a do produto vendido",
        line_not_found: "Linha não localizada no CBCF — nenhum contrato pelo GSM e nenhum cadastro pelo CPF/CNPJ"
      }[checkStatus] || "Erro de fidelidade — Fidelidade não criada";
      return {
        reason: appendLineInfo(headline + ". Consulta CBCF completa: " + detail + duplicateNote),
        action: ["no_contract_found", "line_not_found"].includes(checkStatus)
          ? "Conferir com a loja se a venda foi efetivada na TIM (nenhum contrato para " + (fiber ? "o CPF do cliente" : "o GSM e o CPF do cliente") + ") e solicitar a criação ou regularização da fidelização no CBCF. Repetir a consulta após a correção."
          : "Solicitar à loja/área responsável a criação ou regularização da fidelização no CBCF. Conferir GSM, CPF e contrato da venda e repetir a consulta após a correção."
      };
    }

    if (item.duplicateConflict) {
      return {
        reason: appendLineInfo("ID de pacote/chave repetido com dados divergentes; a associação automática foi bloqueada." + duplicateNote),
        action: "Comparar as linhas duplicadas nos arquivos originais e confirmar qual registro representa a venda correta, sem excluir evidências."
      };
    }

    if (item.packageOrderUndetermined) {
      return {
        reason: appendLineInfo("Há mais de um pacote do mesmo item no mesmo protocolo e não há data/hora para definir o mais recente; nenhum pacote foi descartado." + duplicateNote),
        action: "Conferir no Thalles qual pacote é o válido (o mais recente) e reprocessar."
      };
    }

    const transactionMatched = item.transactionMatched === true;
    if (!transactionMatched && item.unmatchedConclusion === "dependente_no_titular") {
      return {
        reason: appendLineInfo("Dependente vendido junto com o titular: a linha está lançada no Datasys e o pacote do plano Família do titular" + (item.holderPackageId ? " (" + item.holderPackageId + ")" : "") + ", do mesmo CPF e da mesma data (até 3 dias), está aprovado no Thalles." + duplicateNote),
        action: "Nenhuma ação pendente."
      };
    }
    if (!transactionMatched && item.thallesWaived === "fibra_sem_pacote") {
      const approved = isCbcfApprovalStatus(checkStatus);
      return {
        reason: appendLineInfo("Fibra sem pacote no Thalles: o Thalles é dispensado para Fibra e a venda é decidida pelo CBCF, consultado pelo CPF/CNPJ. " +
          (approved ? "Fidelização confirmada no CBCF" + (checkLabel ? ": " + checkLabel : "") + "." : "CBCF: " + (checkLabel || "aguardando consulta") + ".") + duplicateNote),
        action: approved ? "Nenhuma ação pendente." : "Executar a consulta CBCF da Fibra pelo CPF/CNPJ do cliente."
      };
    }
    if (!transactionMatched && item.unmatchedConclusion === "sem_pacote_produto_base") {
      return {
        reason: appendLineInfo((item.diversosWithoutPrepaid
          ? "Aparelho lançado na aba Diversos sem indicação de pré-pago (plano, operação ou grade de preços). A exceção da regra 2.3 vale só para aparelho pré-pago; sem essa evidência o aparelho segue a regra de aparelho e "
          : "Produto vendido na base (aparelho ou acessório TIM, sem operação de plano) ") +
          "sem pacote do mesmo GSM ou CPF/CNPJ no Thalles. A exigência do Thalles para produto da base aguarda confirmação da gerência (regra 2.13), por isso não é erro."),
        action: "Conferir se há pacote no Thalles para a venda e aguardar a definição da gerência sobre a exigência do Thalles para produtos da base."
      };
    }
    if (!transactionMatched && item.unmatchedConclusion === "fora_periodo_thalles") {
      const period = item.thallesPeriod || {};
      const br = iso => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "?";
      return {
        reason: appendLineInfo("Venda de " + br(item.saleDate) + " fora do período coberto pelo relatório Thalles importado (" +
          br(period.start) + " a " + br(period.end) + "). Não há pacote do mesmo GSM ou CPF/CNPJ nesse relatório, mas o pacote pode estar em outro período."),
        action: "Exportar o relatório de pacotes do Thalles cobrindo a data desta venda (mesmo período do Datasys) e reprocessar a auditoria."
      };
    }
    if (!transactionMatched && item.unmatchedConclusion === "pacote_vinculado_outra_venda") {
      return {
        reason: appendLineInfo("Nenhum pacote livre no Thalles para esta venda, mas o cliente tem pacote na mesma data (até 3 dias) já vinculado a outra venda do Datasys. Pode ser item lançado com protocolo próprio junto da venda principal ou lançamento repetido."),
        action: "Conferir no Datasys se esta venda faz parte da venda principal do cliente (mesmo atendimento) ou se foi lançada em duplicidade; se for uma venda separada, solicitar o pacote/documentação no Thalles."
      };
    }
    if (!transactionMatched && item.unmatchedConclusion === "nao_classificada_sem_pacote") {
      return {
        reason: appendLineInfo("Operação sem regra de auditoria definida (ex.: serviço digital) e sem pacote do mesmo GSM ou CPF/CNPJ no Thalles."),
        action: "Analisar manualmente se esta operação exige pacote no Thalles; se exigir, informar a regra para inclusão na auditoria."
      };
    }
    const unmatchedTexts = {
      pacote_candidato: ["Venda sem vínculo seguro com o Thalles. Há pacote do mesmo cliente, do mesmo tipo e até 15 dias que pode ser desta venda (" +
        (Array.isArray(item.pairCandidates) ? item.pairCandidates.map(info => (info.packageId || "linha " + info.sourceRow) + ", " + info.status).join("; ") : "") +
        "); ele não é contado como outra venda.", "Conferir protocolo/Siebel, GSM e CPF do pacote candidato e confirmar o vínculo manualmente."],
      pacote_nao_aprovado_sem_venda: ["Pacote do Thalles ainda não aprovado (status: " + (statuses || "não informado") + ") e sem venda no Datasys. A venda pode não ter sido concluída; não há erro comprovado.",
        "Conferir no Thalles a situação do pacote e se a venda foi concluída e lançada no Datasys."],
      pacote_cortado_arquivo: ["O pacote desta venda" + (item.truncatedPackageId ? " (" + item.truncatedPackageId + ")" : "") + " está no arquivo do Thalles, mas a linha veio cortada: o status, o plano e a data se perderam. Isso acontece quando o arquivo é aberto e salvo no Excel. Não é erro da venda.", TRUNCATED_ACTION],
      pacote_falha_tecnica_sem_venda: ["Pacote do Thalles com falha técnica (status: " + (statuses || "não informado") + ") e sem venda no Datasys. Falha técnica não é decisão comercial.",
        "Reprocessar o pacote no Thalles e conferir se a venda foi concluída."]
    };
    if (!transactionMatched && unmatchedTexts[item.unmatchedConclusion]) {
      const [reason, action] = unmatchedTexts[item.unmatchedConclusion];
      return { reason: appendLineInfo(reason + duplicateNote), action };
    }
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

    if (item.cbcfRequired && item.eligibleKind === "fibra" && !cbcfLookupIdentifier(item)) {
      return {
        reason: appendLineInfo("Venda de Fibra sem CPF/CNPJ válido. O contrato de Fibra é localizado no CBCF pelo CPF do cliente (regra 15); o telefone não comprova Fibra." + duplicateNote),
        action: "Completar o CPF do cliente na origem (Datasys ou Thalles) e reprocessar a consulta CBCF."
      };
    }
    if (item.cbcfRequired && item.eligibleKind !== "fibra" && (gsm.length < 10 || gsm.length > 13)) {
      return {
        reason: appendLineInfo("Venda vinculada, mas sem GSM válido para a consulta CBCF da linha." + duplicateNote),
        action: "Completar o GSM da venda na origem e reprocessar a consulta CBCF."
      };
    }
    if (item.greenConfirmed !== true && item.thallesTechnicalFailure) {
      return {
        reason: appendLineInfo("Pacote localizado com falha técnica no Thalles (status: " + (statuses || "não informado") + "). Falha técnica não é reprovação comercial." + duplicateNote),
        action: "Reprocessar ou conferir o pacote no Thalles; depois reprocessar a auditoria."
      };
    }
    if (item.greenConfirmed !== true && item.thallesTruncated) {
      return {
        reason: appendLineInfo("O pacote desta venda está no arquivo do Thalles, mas a linha veio cortada: o status, o plano e a data se perderam. Isso acontece quando o arquivo é aberto e salvo no Excel. Não é erro da venda." + duplicateNote),
        action: TRUNCATED_ACTION
      };
    }
    if (item.greenConfirmed !== true) {
      return {
        reason: appendLineInfo("Pacote localizado, mas não aprovado no Thalles (a existência do pacote não aprova a venda)." +
          (statuses ? " Status registrado: " + statuses + "." : " O status do Thalles está vazio ou não foi informado.") + duplicateNote),
        action: "Conferir a validação da venda no Thalles e identificar o motivo do status atual. Só considerar Liberado após confirmação explícita do status Green."
      };
    }

    if (item.documentNotSentGreen || item.documentationEvidence === "nao_enviada") {
      return {
        reason: appendLineInfo("Pacote aprovado (green), mas o registro de documentação mais recente no histórico do Thalles é de documentação não enviada. O status aprovado contradiz o histórico; sem documentação enviada o pacote não comprova a venda (regra 4)." + duplicateNote),
        action: "Conferir no Thalles se a documentação foi enviada depois do registro de não envio; se não foi, solicitar o envio à loja."
      };
    }
    if (item.documentationEvidence === "ambigua") {
      return {
        reason: appendLineInfo("O histórico do Thalles tem registros de documentação liberada e não enviada sem data/hora que permita saber qual vale." + duplicateNote),
        action: "Conferir no Thalles a situação atual da documentação do pacote."
      };
    }
    if (item.eligibleKind === "nao_classificada") {
      return {
        reason: appendLineInfo("Operação sem regra de auditoria definida; o vínculo existe, mas não há como aprovar ou reprovar automaticamente." + duplicateNote),
        action: "Analisar manualmente e informar a regra da operação para inclusão na auditoria."
      };
    }
    if (item.documentationMissing) {
      return {
        reason: appendLineInfo("Pacote aprovado (green), mas o número do contrato do Datasys (" + (item.expectedContractNumber || "não informado") +
          ") não consta no relatório Thalles" + (item.thallesContractDiffers ? "; o pacote traz outro número de contrato (o contrato foi gerado, mas não confere com o Datasys)." : ".") + duplicateNote),
        action: "Conferir no Thalles se a documentação do contrato foi enviada e se o número foi registrado no pacote."
      };
    }
    if (item.planNamingDiffers) {
      return {
        reason: appendLineInfo("Venda de dependente vinculada pelo protocolo, mas o nome do plano difere entre Datasys e Thalles. Diferença de nomenclatura não reprova sozinha (regra 2.1)." + duplicateNote),
        action: "Conferir se o plano do Thalles corresponde ao plano dependente lançado no Datasys."
      };
    }
    const ambiguity = item.documentationAmbiguous ? ["O Datasys traz mais de um número de contrato para a venda.", "Confirmar o contrato correto da venda na origem."]
      : item.cpfCnpjAmbiguous ? ["Mais de um CPF/CNPJ possível para a venda.", "Confirmar o CPF/CNPJ do cliente na origem."]
      : item.saleDateAmbiguous ? ["Mais de uma data possível para a venda.", "Confirmar a data correta da venda entre as fontes."]
      : item.contractAmbiguous ? ["Mais de um número de contrato entre as fontes.", "Confirmar o contrato exato da venda."] : null;
    if (ambiguity) return { reason: appendLineInfo(ambiguity[0] + duplicateNote), action: ambiguity[1] };

    if (item.cbcfRequired && !isCbcfApprovalStatus(checkStatus)) {
      const statusActions = {
        sale_contract_missing: "Obter o número do contrato e conferir se ele pertence ao GSM e à venda.",
        contract_not_matched: "Abrir no CBCF os contratos/contas do GSM, localizar o da venda (linha móvel ou Fibra) e conferir se a fidelização começou em até 15 dias da venda, com motivo compatível.",
        ambiguous_contract_match: "Revisar os contratos encontrados e identificar o contrato exato da venda.",
        contract_type_mismatch: "Conferir no CBCF o contrato do tipo da venda (Fibra ou linha móvel) e informar o número exato do contrato.",
        contract_not_found_in_client_pages: "Abrir no CBCF cada código de cliente listado para o GSM, localizar a conta da venda (Fibra ou linha móvel) e conferir se a fidelização começou em até 15 dias da venda, com motivo compatível.",
        sale_document_ambiguous: "Corrigir/confirmar o CPF ou CNPJ do cliente na origem antes da consulta.",
        sale_transaction_unmatched: "Resolver o vínculo Datasys/Thalles antes de avaliar a fidelização.",
        sale_date_missing: "Completar a data da venda no relatório de origem.",
        sale_date_ambiguous: "Confirmar a data correta da venda entre as fontes.",
        no_contract_found: "Consultar novamente o CBCF com GSM, CPF e contrato corretos; registrar se não houver contrato.",
        person_search_missing: "Completar o CPF/CNPJ do cliente na origem e repetir a consulta: sem contrato pelo GSM, a busca pelo CPF é obrigatória.",
        person_records_unlinked: "Abrir no CBCF os cadastros do CPF/CNPJ, localizar o contrato da venda (considerar número portado ou provisório) e conferir a fidelização.",
        fidelity_reason_unverified: "Conferir no CBCF se o motivo da fidelização corresponde ao produto/operação vendido.",
        fidelity_window_open: "Consultar o CBCF de novo depois do 15º dia contado a partir da data da venda.",
        search_result_unrecognized: "Repetir a consulta e conferir a tela do CBCF; a ausência só vale com mensagem explícita.",
        person_search_incomplete: "Repetir a busca pelo CPF/CNPJ no CBCF.",
        fidelity_active_on_sale_date: "Repetir a consulta CBCF: o resultado gravado usa a regra anterior (vigência na data da venda).",
        no_fidelity_on_sale_date: "Repetir a consulta CBCF: o resultado gravado usa a regra anterior (vigência na data da venda).",
        cbcf_lookup_error: "Repetir a consulta CBCF e verificar o erro de acesso/leitura.",
        fidelity_read_incomplete: "Abrir e conferir as abas de fidelizações correntes e terminadas no CBCF.",
        period_indeterminate: "Conferir no CBCF a data de início e o motivo de cada fidelização do contrato.",
        fidelity_cancelled: "Conferir no CBCF o cancelamento da fidelização e aguardar a regra da gerência para vendas canceladas (regra 18).",
        contract_cancelled: "Cobrar da loja o motivo da desativação da linha. Se a linha foi reativada ou trocada, corrigir a venda e consultar o CBCF de novo.",
        fiber_document_not_found: "Conferir no CBCF, pelo CPF/CNPJ, se a Fibra já foi cadastrada ou instalada; a consulta é repetida na próxima rodada."
      };
      const statusReasons = {
        sale_contract_missing: "Número do contrato ausente nos relatórios.",
        contract_not_matched: "Contrato da venda não localizado no CBCF (o número do relatório não aparece e não houve associação segura).",
        ambiguous_contract_match: "Mais de um contrato compatível; associação ambígua.",
        contract_type_mismatch: "O contrato associado é de outro tipo (Fibra × linha móvel).",
        contract_not_found_in_client_pages: "O CBCF listou várias contas do cliente e nenhuma pôde ser associada com segurança à venda.",
        sale_document_ambiguous: "CPF/CNPJ ambíguo nos dados da venda.",
        sale_transaction_unmatched: "Venda sem vínculo confirmado entre as fontes.",
        sale_date_missing: "Data da venda ausente.",
        sale_date_ambiguous: "Mais de uma data possível para a venda.",
        no_contract_found: "Nenhum contrato encontrado no CBCF.",
        person_search_missing: "Nenhum contrato pelo GSM e a busca obrigatória pelo CPF/CNPJ não foi feita.",
        person_records_unlinked: "O CPF/CNPJ tem cadastro no CBCF, mas nenhum contrato foi associado com segurança à venda.",
        fidelity_reason_unverified: "Há fidelização iniciada no prazo, mas o motivo não comprova o produto/operação vendido.",
        fidelity_window_open: "A janela de 15 dias para a fidelização ainda não terminou na data da consulta.",
        search_result_unrecognized: "O CBCF não exibiu mensagem explícita de ausência.",
        person_search_incomplete: "A busca pelo CPF/CNPJ não foi concluída.",
        fidelity_active_on_sale_date: "Resultado CBCF gravado por versão anterior (regra antiga); precisa de nova consulta.",
        no_fidelity_on_sale_date: "Resultado CBCF gravado por versão anterior (regra antiga); precisa de nova consulta.",
        cbcf_lookup_error: "Ocorreu erro durante a consulta CBCF.",
        fidelity_read_incomplete: "A leitura das abas de fidelização do CBCF não foi concluída.",
        period_indeterminate: "A data de início de alguma fidelização não foi reconhecida; não é possível confirmar a janela de 15 dias.",
        fidelity_cancelled: "A fidelização compatível foi criada no prazo e depois cancelada; a regra para cancelamentos ainda não foi definida pela gerência.",
        fiber_document_not_found: "A busca pelo CPF/CNPJ não encontrou contrato de Fibra. O cadastro pode demorar a aparecer, por isso a venda fica pendente e é consultada de novo (regra 8)."
      };
      const blocked = (!checkStatus || checkStatus === "pending") && {
        sem_identificador: "A venda não tem o identificador exigido para a consulta (GSM da linha ou CPF da Fibra).",
        data_invalida: "A data da venda não é válida para calcular a janela de 15 dias."
      }[item.cbcfBlockedReason];
      const reason = blocked || statusReasons[checkStatus] || checkLabel || "A consulta CBCF ainda não confirmou fidelização compatível iniciada em até 15 dias da venda.";
      const action = statusActions[checkStatus] || "Consultar o CBCF com operador autorizado e conferir contrato, GSM, CPF, data de início e motivo da fidelização.";
      // Linha desativada: pendente, com o problema escrito com todas as letras (decisão do responsável, 24/12/2026).
      if (checkStatus === "contract_cancelled") return { reason: appendLineInfo("PROBLEMA: linha desativada. " + (checkLabel || "A linha desta venda está desativada no CBCF") + ". A venda não é aprovada enquanto isso não for resolvido." + duplicateNote), action };
      return { reason: appendLineInfo("Validação CBCF pendente: " + reason + duplicateNote), action };
    }

    const linePlan = linePlanCheck(item);
    if (linePlan?.status === "recent") {
      return {
        reason: appendLineInfo("A venda foi lançada como " + (item.plan || "outro plano") + ", mas o CBCF ainda mostra a linha como " + linePlan.plan + ". O prazo de 15 dias está aberto e o CBCF pode atualizar." + duplicateNote),
        action: "Consultar o CBCF de novo depois do prazo. Se o plano continuar diferente, a venda vira erro."
      };
    }
    if (linePlan && item.confirmPlan && linePlan.status !== "confirmed") {
      const sold = item.plan || "Dependente/Express";
      if (linePlan.status === "changed") {
        return {
          reason: appendLineInfo("O cliente mudou de plano depois da venda: hoje a linha é " + linePlan.plan + ". A venda foi lançada como " + sold + ", e o plano do dia da venda não aparece nas fidelizações Terminadas do CBCF." + duplicateNote),
          action: "Conferir no CBCF, na aba Terminadas, qual era o plano da linha no dia da venda."
        };
      }
      return {
        reason: appendLineInfo((linePlan.status === "unknown" ? "O CBCF foi consultado, mas não deu para conferir o plano desta linha" : "A venda foi lançada como " + sold + " e falta o CBCF confirmar o plano da linha") +
          ". Se a linha for de outro plano, o produto precisa de fidelização." + duplicateNote),
        action: !cbcfLookupIdentifier(item) ? "Completar o GSM da venda na origem para conferir o plano no CBCF."
          : linePlan.status === "unknown" ? "Consultar de novo ou abrir a linha no CBCF e conferir o Plano Tarifário e a aba Terminadas." : "Rodar a consulta CBCF."
      };
    }

    if (item.docCenterStatus && normalizeHeader(item.docCenterStatus) !== "liberado") {
      return {
        reason: appendLineInfo("Vínculo comercial conferido, mas a documentação ainda não está liberada no Doc Center: " + item.docCenterStatus + "." + duplicateNote),
        action: "Revisar a documentação no Doc Center e concluir a validação documental."
      };
    }

    if (item.productBundle) {
      return {
        reason: appendLineInfo("Aparelho e acessório TIM no mesmo pedido. A gerência ainda não definiu se o conjunto é uma venda ou se há produto principal (regra 2.12); o registro conta uma vez e lista todos os produtos." + duplicateNote),
        action: "Aguardar a definição da gerência sobre a contagem de aparelho + acessório no mesmo pedido."
      };
    }

    if (item.documentationEvidence !== "enviada" && item.documentationPolicy !== "green_comprova") {
      return {
        reason: appendLineInfo("Pacote aprovado (green) e demais validações concluídas, mas o relatório do Thalles não registra o envio da documentação. O status aprovado sozinho não prova o envio (regra 4) e número de contrato vazio não prova o não envio." + duplicateNote),
        action: "Conferir no Thalles se a documentação foi enviada (registro \"Documento liberado\") ou exportar o relatório com o registro de documentação. Se a gerência decidir que o pacote aprovado basta como prova, aplicar essa decisão na auditoria."
      };
    }
    return {
      reason: appendLineInfo("Vínculo e validações concluídos com os dados disponíveis; status Liberado." +
        (linePlan?.status === "changed" ? " O cliente mudou de plano depois da venda; hoje a linha é " + linePlan.plan + "." : "") +
        (item.documentationEvidence === "enviada" ? " Documentação liberada registrada no histórico do Thalles."
          : item.documentationPolicy === "green_comprova" ? " Documentação aceita pelo pacote aprovado (green), conforme decisão da gerência aplicada nesta auditoria." : "") +
        (Array.isArray(item.supersededPackages) && item.supersededPackages.length ? " Pacote reenviado: vale o mais recente; " + item.supersededPackages.length + " anterior(es) preservado(s) como evidência." : "") +
        (item.planNamingNote ? " Plano dependente com nomenclatura diferente entre Datasys e Thalles; correspondência comprovada pelo protocolo e pelo GSM ou CPF/CNPJ (regra 2.1)." : "") +
        duplicateNote),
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

  return {
    buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, describeAuditResult,
    evaluateThallesDocumentation, groupPlanToConfirm, planKinds, linePlanCheck, linePlanText, isPlanLookup, isDeviceLookup, deviceFidelity, deviceFidelityText, deviceLookupMissing, deviceLookupNeeded, filterEligibleCbcfSales, isFiberLineProduct, filterNonAuditableOperations, filterNonAuditableAuditResults,
    filterChipSwapRows, filterStandaloneChipSwaps, filterChipSwapAuditResults, inferThallesStoreNames,
    isChipSwapOperation, isOwnershipTransferOperation, isEsimOperation, isPlanOnlyOperation, isNonAuditableOperation,
    isPortabilityOperation, isPrepaidPlanSale, isPrepaidToPostpaidMigration, previousPlanKind, operationByPreviousPlan, isExpressOrFitPlan, isDependentPlan,
    isPrepaidDiversosDevice, isDiversosDeviceRow, hasPrepaidEvidence, isWarrantyInsuranceSale, planOperationRequiresCbcf, cbcfLookupIdentifier,
    isPlanSaleOperation, isFidelityNotCreatedStatus, reinterpretCbcfCheck, fidelityReasonCompatible, requiredThallesDocumentType, requiresCbcfForSale, groupRequiresCbcf,
    isDeviceOrAccessorySale, isDeviceSale, isFiberSale, isNamedStore, isTimAccessorySale, isThirdPartyAccessorySale,
    itemCategory, isAccessoryCategory, operationKinds, scopeExclusionReason, SCOPE_REASON_LABELS, isReturnOrder,
    DATASYS_ONLY_SALE_REASONS, CBCF_APPROVAL_STATUSES, CBCF_ERROR_STATUSES, CBCF_FINAL_STATUSES, CBCF_LEGACY_STATUSES,
    CBCF_RETRY_STATUSES, isCbcfApprovalStatus, isCbcfFinalStatus, planFidelityDate, cbcfNeedsQuery, isDependentText,
    normalizeHeader, plainText, rawField, parseDateOnly, resolveSemanticHeader, planBaseKey, samePlanIgnoringVersion, plansCompatible, linkFamily
  };
});
