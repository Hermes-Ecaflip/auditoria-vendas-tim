// RESUMO EM PDF: desenha uma página A4 com texto e retângulos, sem biblioteca externa e sem internet.
// Usa as fontes padrão do PDF (Helvetica), que todo leitor já tem.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditPdf = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const Engine = () => typeof globalThis !== "undefined" && globalThis.TelecelAuditEngine || require("./audit-engine.js");

  // Largura das letras (milésimos do tamanho da fonte), do espaço ao "~". Letra acentuada tem a largura da letra sem acento.
  const D = Array(10).fill(556);
  const REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...D, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
    722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, ...D, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
    722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  const SPECIAL = { "…": [0x85, 1000], "•": [0x95, 350], "–": [0x96, 556], "—": [0x97, 1000], "·": [0xb7, 278], "º": [0xba, 365], "ª": [0xaa, 370] };
  const clean = text => [...String(text ?? "").normalize("NFC")].map(char => SPECIAL[char] || /[\x20-\x7e\xa1-\xff]/.test(char) ? char : /\s/.test(char) ? " " : "?").join("");
  function widthOf(text, size, bold) {
    const table = bold ? BOLD : REGULAR;
    return [...clean(text)].reduce((sum, char) => sum + (SPECIAL[char]?.[1] || table[char.normalize("NFD").charCodeAt(0) - 32] || 556), 0) * size / 1000;
  }
  function fit(text, size, bold, max) {
    let value = clean(text);
    if (widthOf(value, size, bold) <= max) return value;
    while (value && widthOf(value + "…", size, bold) > max) value = value.slice(0, -1);
    return value.trimEnd() + "…";
  }
  const PAGE = { width: 595.28, height: 841.89 };
  const number = value => Number(value.toFixed(2)).toString();
  const color = hex => [1, 3, 5].map(at => number(parseInt(hex.slice(at, at + 2), 16) / 255)).join(" ");

  // Folha com origem no canto de cima, à esquerda (y cresce para baixo).
  function createPage() {
    const commands = [];
    return {
      rect(x, y, width, height, fill) { if (width > 0 && height > 0) commands.push(color(fill) + " rg " + [x, PAGE.height - y - height, width, height].map(number).join(" ") + " re f"); },
      text(value, x, y, { size = 9, bold = false, fill = "#20232b", align = "left", max = Infinity } = {}) {
        const shown = fit(value, size, bold, max), width = widthOf(shown, size, bold);
        const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
        const encoded = [...shown].map(char => { const byte = SPECIAL[char]?.[0] || char.charCodeAt(0); return byte > 126 || "()\\".includes(char) ? "\\" + byte.toString(8).padStart(3, "0") : char; }).join("");
        commands.push("BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + color(fill) + " rg " + number(left) + " " + number(PAGE.height - y) + " Td (" + encoded + ") Tj ET");
        return width;
      },
      // O arquivo inteiro como texto de um byte por letra.
      output(title) {
        const content = commands.join("\n"), info = [...clean(title)].map(char => "\\" + (SPECIAL[char]?.[0] || char.charCodeAt(0)).toString(8).padStart(3, "0")).join("");
        const objects = ["<< /Type /Catalog /Pages 2 0 R /Lang (pt-BR) >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PAGE.width + " " + PAGE.height + "] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
          "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
          ...["Helvetica", "Helvetica-Bold"].map(font => "<< /Type /Font /Subtype /Type1 /BaseFont /" + font + " /Encoding /WinAnsiEncoding >>"),
          "<< /Title (" + info + ") >>"];
        let file = "%PDF-1.4\n";
        const offsets = objects.map((object, index) => { const at = file.length; file += (index + 1) + " 0 obj\n" + object + "\nendobj\n"; return at; });
        const xref = file.length;
        return file + "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n" + offsets.map(at => String(at).padStart(10, "0") + " 00000 n \n").join("") +
          "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R /Info 7 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
      }
    };
  }

  const INK = "#20232b", MUTED = "#5d6572", LINE = "#dfe2e7", TRACK = "#f0f1f4", ORANGE = "#e94b14", RED = "#c83f42", GREEN = "#168454", AMBER = "#c47a12";
  const day = iso => iso ? iso.split("-").reverse().join("/") : "";
  const percent = item => Engine().safePercent(item.error, item.total); // mesma conta da tela
  // summary: Ranking.managementSummary; scope: texto do período; corrections: lista de { label, count }.
  function buildSummaryPdf({ summary, scope, generatedAt, corrections = [] }) {
    const page = createPage(), left = 40, right = PAGE.width - 40, width = right - left;
    const title = (text, x, y) => page.text(text, x, y, { size: 11, bold: true });
    page.text("GRUPO TELECEL", left, 50, { size: 10, bold: true, fill: ORANGE });
    page.text("Auditoria de Vendas TIM", left, 72, { size: 20, bold: true });
    page.text(scope, left, 88, { size: 9.5, fill: MUTED, max: width });
    page.text("Gerado em " + generatedAt, right, 50, { size: 8.5, fill: MUTED, align: "right" });
    page.rect(left, 98, width, 1, LINE);

    const share = value => summary.total ? Engine().safePercent(value, summary.total) + " das vendas" : "";
    const tiles = [["Vendas", summary.total, summary.from ? day(summary.from).slice(0, 5) + " a " + day(summary.to) : "", INK], ["Aprovadas", summary.released, share(summary.released), GREEN],
      ["Com erro", summary.error, share(summary.error), RED], ["Pendentes", summary.pending, share(summary.pending), AMBER]];
    tiles.forEach(([label, value, note, mark], index) => {
      const x = left + index * (width + 12) / 4;
      page.rect(x, 112, 3, 46, mark);
      page.text(label, x + 11, 121, { size: 9, fill: MUTED });
      page.text(String(value), x + 11, 143, { size: 21, bold: true });
      page.text(note, x + 11, 156, { size: 8, fill: MUTED });
    });

    // Vendas com erro por semana (colunas) e motivos mais comuns (barras).
    title("% de vendas com erro por semana", left, 188);
    const weeks = summary.weeks.slice(-6), base = 268, tall = 54, slot = 240 / Math.max(weeks.length, 4), top = Math.max(0.01, ...weeks.map(week => week.share));
    page.rect(left, base, 240, 0.8, LINE);
    weeks.forEach((week, index) => {
      const middle = left + slot * (index + 0.5), height = Math.max(week.share * tall / top, week.error ? 1.5 : 0);
      page.rect(middle - 11, base - height, 22, height, RED);
      page.text(percent(week), middle, base - height - 4, { size: 8.5, bold: true, align: "center" });
      page.text(day(week.start).slice(0, 5), middle, base + 11, { size: 8, fill: MUTED, align: "center" });
      page.text(week.total + (week.total === 1 ? " venda" : " vendas"), middle, base + 20, { size: 7, fill: MUTED, align: "center", max: slot - 2 });
    });
    if (!weeks.length) page.text("Sem datas de venda.", left, 215, { fill: MUTED });
    const column = left + 268, room = right - column;
    title("Erros mais comuns", column, 188);
    summary.reasons.slice(0, 5).forEach((reason, index) => {
      const y = 205 + index * 18;
      page.text(reason.text, column, y, { size: 8.5, max: room - 34 });
      page.text(String(reason.count), right, y, { size: 8.5, bold: true, align: "right" });
      page.rect(column, y + 3.5, room, 3, TRACK);
      page.rect(column, y + 3.5, room * reason.count / summary.reasons[0].count, 3, RED);
    });
    if (!summary.reasons.length) page.text("Nenhuma venda com erro.", column, 205, { fill: MUTED });

    // Uma loja só: a tabela de lojas não diz nada e o espaço vai para os vendedores.
    const single = summary.stores.length < 2;
    const table = (heading, lines, y, limit, person) => {
      const listed = lines.filter(line => line.error).slice(0, limit), more = lines.filter(line => line.error).length - listed.length;
      title(heading, left, y);
      // Nome de vendedor é comprido: a tabela de vendedores troca a barra por espaço para o nome.
      const at = { name: left, total: left + (person ? 286 : 232), error: left + (person ? 320 : 272), bar: left + 280, share: left + 354, reason: left + 364 };
      [["Nome", at.name, "left"], ["Vendas", at.total, "right"], ["Erros", at.error, "right"], ["% erro", at.share, "right"], ["Erro mais comum", at.reason, "left"]]
        .forEach(([text, x, align]) => page.text(text, x, y + 15, { size: 8, fill: MUTED, align }));
      page.rect(left, y + 19, width, 0.8, LINE);
      listed.forEach((line, index) => {
        const row = y + 31 + index * 15;
        page.text((index + 1) + ". " + line.name + (person && !single ? " · " + line.store : ""), at.name, row, { size: 8.5, max: person ? 254 : 200 });
        page.text(String(line.total), at.total, row, { size: 8.5, align: "right" });
        page.text(String(line.error) + (person && line.probable ? "*" : ""), at.error, row, { size: 8.5, bold: true, align: "right" });
        if (!person) page.rect(at.bar, row - 6, 46 * line.error / listed[0].error, 6, RED);
        page.text(percent(line), at.share, row, { size: 8.5, align: "right" });
        page.text(line.topReason, at.reason, row, { size: 8.5, max: right - at.reason });
        page.rect(left, row + 4, width, 0.4, TRACK);
      });
      const end = y + 31 + listed.length * 15;
      page.text(!listed.length ? "Nenhuma venda com erro." : more > 0 ? "E mais " + more + " com erro." : "", left, end, { size: 8, fill: MUTED });
      return end;
    };
    let y = 318;
    if (!single) y = table("Lojas com mais erros", summary.stores, y, 10, false) + 26;
    y = table("Vendedores com mais erros", summary.people, y, single ? 24 : 12, true);
    if (corrections.length) {
      page.text("Correção dos erros:", left, y + 24, { size: 9, bold: true });
      page.text(corrections.map(item => item.count + " " + item.label.toLowerCase()).join(" · "), left + 94, y + 24, { size: 9, max: width - 94 });
    }
    if (summary.probable) page.text("* Inclui vendas ainda sem lançamento no Datasys, com vendedor provável pela matrícula do Thalles. Confirme antes de cobrar.", left, 800, { size: 7.5, fill: MUTED, max: width });
    page.text("Pendente não é erro: falta informação ou consulta. Vendas recentes ainda podem mudar de situação.", left, 811, { size: 7.5, fill: MUTED, max: width });
    return page.output("Auditoria de Vendas TIM - " + scope);
  }

  return { buildSummaryPdf, widthOf, fit, PAGE };
});
