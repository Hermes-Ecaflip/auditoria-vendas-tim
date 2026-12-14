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
  const valueByHeader = (row, name) => {
    const wanted = normalize(name);
    const key = Object.keys(row?.raw || {}).find(header => normalize(header) === wanted);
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

  // Remove duplicidades técnicas sem descartar linhas distintas do relatório Thalles.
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
      entries.sort((left, right) => {
        const leftOriginal = normalize(left.sourceSheet) === "original" ? 0 : 1;
        const rightOriginal = normalize(right.sourceSheet) === "original" ? 0 : 1;
        return leftOriginal - rightOriginal || Number(left.sourceRow || 0) - Number(right.sourceRow || 0);
      });
      canonical.push({ ...entries[0], duplicateConflict: conflictFields.length > 0, duplicateConflictFields: conflictFields });
      entries.slice(1).forEach(entry => duplicates.push({
        source: "Thales",
        sourceSheet: entry.sourceSheet || "",
        sourceRow: entry.sheetRow || entry.sourceRow || "",
        packageKey: key.startsWith("package:") ? key.slice(8) : "",
        conflictFields,
        reason: conflictFields.length
          ? "Mesmo ID de pacote com dados divergentes (" + conflictFields.join(", ") + "); aprovação automática bloqueada e linhas preservadas."
          : "Mesmo identificador de pacote em mais de uma linha/aba; linha original preservada.",
        original: entry
      }));
    }
    return { rows: canonical, duplicates };
  }

  return { deduplicateThallesRows, valueByHeader, packageKey, CONFLICT_FIELDS };
});
