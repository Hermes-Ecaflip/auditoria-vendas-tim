// THALLES: tratamento e deduplicação segura das linhas do relatório.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditThales = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
  const text = value => String(value ?? "").trim();
  // Os cabeçalhos se repetem em todas as linhas da planilha: cada um é normalizado uma vez só.
  const headerNames = new Map();
  const headerName = header => {
    let name = headerNames.get(header);
    if (name === undefined) {
      if (headerNames.size > 5000) headerNames.clear();
      headerNames.set(header, name = normalize(header));
    }
    return name;
  };
  const valueByHeader = (row, name) => {
    const wanted = headerName(name);
    const key = Object.keys(row?.raw || {}).find(header => headerName(header) === wanted);
    return key ? text(row.raw[key]) : "";
  };
  const packageKey = row => text(row?.saleId || valueByHeader(row, "ID do pacote")).toUpperCase();

  const CONFLICT_FIELDS = ["gsmKey", "transactionKey", "imeiKey", "iccidKey", "accessorySerialKey", "planKey",
    "operation", "modality", "contractKey", "cpfCnpjKey", "saleDateISO"];
  const comparable = (row, field) => {
    if (field === "contractKey") return text(row.contractKey || String(row.contract ?? "").replace(/\D/g, ""));
    if (field === "operation" || field === "modality") return normalize(row[field]);
    return text(row[field]).toUpperCase();
  };

  // Data e hora da linha (Data da Transação ou, sem ela, Data de Criação) em formato comparável
  // AAAAMMDDHHMMSS. Vazio quando não há data/hora reconhecível.
  function timestampOf(row) {
    for (const header of ["Data da Transação", "Data de Criação"]) {
      const value = row?.raw ? row.raw[Object.keys(row.raw).find(key => headerName(key) === headerName(header))] : undefined;
      if (value === undefined || value === null || value === "") continue;
      if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const pad = number => String(number).padStart(2, "0");
        return value.getFullYear() + pad(value.getMonth() + 1) + pad(value.getDate()) + pad(value.getHours()) + pad(value.getMinutes()) + pad(value.getSeconds());
      }
      const raw = text(value);
      let match = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (match) return match[3] + match[2].padStart(2, "0") + match[1].padStart(2, "0") + (match[4] || "0").padStart(2, "0") + (match[5] || "00") + (match[6] || "00");
      match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (match) return match[1] + match[2] + match[3] + (match[4] || "0").padStart(2, "0") + (match[5] || "00") + (match[6] || "00");
    }
    return "";
  }

  // Remove duplicidades técnicas sem descartar linhas distintas do relatório Thalles.
  // Regra 2.16: duplicidade comprovada (mesmo ID de pacote, sem divergência nos dados da venda) mantém a
  // linha mais recente (Data da Transação com hora) e preserva as demais como evidência. Sem data/hora
  // diferente, prevalece a aba Original e a ordem do relatório. Divergência bloqueia a aprovação automática.
  function deduplicateThallesRows(rows) {
    const groups = new Map();
    rows.forEach((row, index) => {
      const key = packageKey(row);
      const groupKey = key ? "package:" + key : "row:" + index;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(row);
    });
    const canonical = [];
    const duplicates = [];
    for (const [key, entries] of groups) {
      // Diferença em qualquer um destes campos bloqueia a aprovação automática do pacote.
      const conflictFields = CONFLICT_FIELDS
        .filter(field => new Set(entries.map(row => comparable(row, field)).filter(Boolean)).size > 1);
      const stamps = new Map(entries.map(row => [row, timestampOf(row)]));
      entries.sort((left, right) => {
        const leftStamp = stamps.get(left), rightStamp = stamps.get(right);
        if (!conflictFields.length && leftStamp && rightStamp && leftStamp !== rightStamp) return leftStamp < rightStamp ? 1 : -1;
        const leftOriginal = normalize(left.sourceSheet) === "original" ? 0 : 1;
        const rightOriginal = normalize(right.sourceSheet) === "original" ? 0 : 1;
        return leftOriginal - rightOriginal || Number(left.sourceRow || 0) - Number(right.sourceRow || 0);
      });
      const keptMostRecent = !conflictFields.length && entries.length > 1 && Boolean(stamps.get(entries[0])) &&
        entries.slice(1).some(entry => stamps.get(entry) && stamps.get(entry) !== stamps.get(entries[0]));
      canonical.push({ ...entries[0], duplicateConflict: conflictFields.length > 0, duplicateConflictFields: conflictFields });
      entries.slice(1).forEach(entry => duplicates.push({
        source: "Thales",
        sourceSheet: entry.sourceSheet || "",
        sourceRow: entry.sheetRow || entry.sourceRow || "",
        packageKey: key.startsWith("package:") ? key.slice(8) : "",
        conflictFields,
        reason: conflictFields.length
          ? "Mesmo ID de pacote com dados divergentes (" + conflictFields.join(", ") + "); aprovação automática bloqueada e linhas preservadas."
          : keptMostRecent
          ? "Mesmo identificador de pacote em mais de uma linha/aba; a linha mais recente foi mantida e esta foi preservada como evidência."
          : "Mesmo identificador de pacote em mais de uma linha/aba; linha original preservada.",
        keptMostRecent,
        original: entry
      }));
    }
    return { rows: canonical, duplicates };
  }

  return { deduplicateThallesRows, valueByHeader, packageKey, timestampOf, CONFLICT_FIELDS };
});
