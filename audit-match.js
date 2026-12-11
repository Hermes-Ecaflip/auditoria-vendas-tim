(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditMatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function buildFallbackMatches(datasys, thalles) {
    const indexByIdentity = rows => {
      const index = new Map();
      rows.forEach((row, rowIndex) => {
        if (!row.gsmKey || !row.cpfCnpjKey) return;
        const key = row.gsmKey + "|" + row.cpfCnpjKey;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ row, index: rowIndex });
      });
      return index;
    };
    const datasysByIdentity = indexByIdentity(datasys);
    const thallesByIdentity = indexByIdentity(thalles);
    const matches = new Map();
    for (const [key, datasysRows] of datasysByIdentity) {
      const thallesRows = thallesByIdentity.get(key) || [];
      if (datasysRows.length !== 1 || thallesRows.length !== 1) continue;
      const datasysRow = datasysRows[0], thallesRow = thallesRows[0];
      const leftTransaction = datasysRow.row.transactionKey || "";
      const rightTransaction = thallesRow.row.transactionKey || "";
      if (leftTransaction && rightTransaction && leftTransaction !== rightTransaction) continue;
      if (leftTransaction && leftTransaction === rightTransaction) continue;
      matches.set(datasysRow.index, thallesRow);
    }
    return matches;
  }

  function normalizeHeader(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function classifySerialIdentifier(value, itemType = "") {
    const digits = String(value ?? "").replace(/\D/g, "");
    if (!digits) return "unidentified";
    if (digits.startsWith("8955")) return "iccid";
    if (/acessorio|acessório|acessory/.test(normalizeHeader(itemType))) return "accessory_serial";
    if (normalizeHeader(itemType) === "aparelho" && digits.length >= 14 && digits.length <= 16) return "imei";
    return "unidentified";
  }

  function customerDocumentColumns(headers) {
    return headers.filter(header => {
      const key = normalizeHeader(header);
      if (/vendedor|consultor|operador|usuario/.test(key)) return false;
      return ["cpf", "cnpj", "cpfcnpj", "cpfcliente", "cnpjcliente", "documento", "documentodocliente", "numerodocumento"].includes(key)
        || key.startsWith("cpfcliente") || key.startsWith("cnpjcliente") || key.startsWith("documentodocliente");
    });
  }

  function customerDocumentValues(raw, headers) {
    const documents = [...new Set(headers.map(header => String(raw[header] ?? "").replace(/\D/g, ""))
      .filter(value => value.length === 11 || value.length === 14))];
    return { key: documents.length === 1 ? documents[0] : "", ambiguous: documents.length > 1 };
  }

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

  function filterEligibleCbcfSales(rows) {
    const candidates = rows.filter(row => {
      const gsm = String(row.gsm ?? "").replace(/\D/g, "");
      return gsm.length >= 10 && gsm.length <= 13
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


  function isChipSwapOperation(row) {
    const operation = normalizeHeader([row?.operation, row?.modality, row?.orderType].join(" "));
    return operation.includes("trocadechip") || operation.includes("trcchip");
  }

  function isQualifyingPlanDeviceOrAccessory(row) {
    const operation = normalizeHeader([row?.operation, row?.modality, row?.orderType].join(" "));
    const raw = row?.raw || {};
    const plan = normalizeHeader(row?.planKey || row?.plan || raw["Nome do Plano"] || raw["Plano Habilitação"] || raw["Plano Habilita"] || raw["Plano Antigo"] || "");
    const hasPlan = Boolean(plan && !["0", "nao", "naoaplicavel", "naoinformado", "naoinformada", "-"].includes(plan));
    const stock = normalizeHeader(raw["Grupo Estoque"] || raw["Grupo de Estoque"] || "");
    const productType = normalizeHeader(raw["Tipo Produto"] || raw["Tipo de Produto"] || "");
    const isDevice = stock.includes("aparelho") || productType === "ap" || row?.serialType === "imei" || Boolean(row?.imeiKey);
    const isAccessory = stock.includes("acessorio") || productType === "ac" || Boolean(row?.accessorySerialKey || row?.accessorySerial);
    const isPlanMigration = hasPlan && /(migr|trocadeplano|mudancadeplano|trcplano|upgrade)/.test(operation);
    return isPlanMigration || isDevice || isAccessory;
  }

  function filterStandaloneChipSwaps(datasysRows, thallesRows) {
    const datasys = Array.isArray(datasysRows) ? datasysRows : [];
    const thalles = Array.isArray(thallesRows) ? thallesRows : [];
    const allRows = [...datasys, ...thalles];
    const qualifiedTransactions = new Set(allRows
      .filter(isQualifyingPlanDeviceOrAccessory)
      .map(row => String(row?.transactionKey || "").trim())
      .filter(Boolean));
    const shouldIgnore = row => isChipSwapOperation(row) &&
      (!String(row?.transactionKey || "").trim() || !qualifiedTransactions.has(String(row.transactionKey).trim()));
    const ignoredDatasys = datasys.filter(shouldIgnore);
    const ignoredThalles = thalles.filter(shouldIgnore);
    return {
      datasys: datasys.filter(row => !shouldIgnore(row)),
      thalles: thalles.filter(row => !shouldIgnore(row)),
      ignoredDatasys,
      ignoredThalles,
      ignoredCount: ignoredDatasys.length + ignoredThalles.length
    };
  }

  return { buildFallbackMatches, classifySerialIdentifier, customerDocumentColumns, customerDocumentValues, filterEligibleCbcfSales, filterStandaloneChipSwaps, isChipSwapOperation, parseDateOnly };
});
