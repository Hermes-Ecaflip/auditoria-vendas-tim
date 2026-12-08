(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { datasysFile: null, thallesFile: null, datasys: [], thalles: [], results: [], analyzed: false };
  const aliases = {
    gsm: ["gsm", "msisdn", "numerodagms", "numerogsm", "linha", "telefone", "numerodetelefone", "numerocelular", "celular", "numero"],
    phone: ["telefone", "numerodetelefone", "numerocelular", "celular", "fone"],
    imei: ["imei", "imeiaparelho", "serial", "serialnumber", "numerodeserie"],
    plan: ["plano", "nomeplano", "planocontratado", "pacote", "oferta"],
    seller: ["vendedor", "consultor", "nomedovendedor", "nomedoconsultor", "usuario", "operador"],
    store: ["loja", "filial", "unidade", "nomedaloja", "pontodevenda", "pdv"],
    customer: ["cliente", "nomecliente", "assinante", "nome", "titular"],
    operation: ["operacao", "tipooperacao", "tipodevenda", "servico", "produto", "descricao"],
    status: ["status", "situacao", "resultado", "andamento"]
  };
  const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const digits = value => String(value ?? "").replace(/\D/g, "");
  const clean = value => String(value ?? "").trim();
  const isIgnored = row => {
    const op = normalize(row.operation);
    return op.includes("trocadechip") || op.includes("chippag") || op.includes("chippre") || op.includes("prepagochip");
  };
  const getValue = (row, key) => clean(row[key]);
  const findColumn = (headers, kind) => {
    const normalized = headers.map(header => normalize(header));
    const choices = aliases[kind];
    for (const choice of choices) {
      const exact = normalized.findIndex(value => value === choice);
      if (exact >= 0) return headers[exact];
    }
    for (const choice of choices) {
      const partial = normalized.findIndex(value => value.includes(choice));
      if (partial >= 0) return headers[partial];
    }
    return null;
  };
  function convertSheet(matrix, source) {
    const rows = matrix.filter(row => Array.isArray(row) && row.some(cell => clean(cell) !== ""));
    if (rows.length < 2) throw new Error("O arquivo não contém linhas suficientes para leitura.");
    let headerIndex = 0, bestScore = -1;
    rows.slice(0, 12).forEach((row, index) => {
      const headerText = row.map(normalize);
      const score = ["gsm","telefone","imei","plano","vendedor","loja","cliente"].filter(key => headerText.some(cell => cell === key || cell.includes(key))).length;
      if (score > bestScore) { bestScore = score; headerIndex = index; }
    });
    const headers = rows[headerIndex].map((cell, index) => clean(cell) || "coluna_" + (index + 1));
    const columns = {};
    Object.keys(aliases).forEach(key => columns[key] = findColumn(headers, key));
    if (!columns.gsm) columns.gsm = columns.phone;
    const parsed = rows.slice(headerIndex + 1).map(values => {
      const raw = {};
      headers.forEach((header, index) => raw[header] = values[index] ?? "");
      const item = { raw, source };
      Object.keys(columns).forEach(key => item[key] = columns[key] ? clean(raw[columns[key]]) : "");
      item.gsmKey = digits(item.gsm);
      item.imeiKey = digits(item.imei);
      item.planKey = normalize(item.plan);
      return item;
    }).filter(item => Object.values(item.raw).some(value => clean(value) !== ""));
    const valid = parsed.filter(item => !isIgnored(item) && item.gsmKey);
    return { rows: valid, columns, totalRead: parsed.length, ignored: parsed.length - valid.length };
  }
  async function readFile(file) {
    if (!window.XLSX) throw new Error("A biblioteca de leitura do Excel não carregou. Atualize a página e tente novamente.");
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", raw: false, cellDates: false });
    const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
    return XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: "", raw: false, blankrows: false });
  }
  function updateFileLabel(input, labelId, card) {
    const file = input.files && input.files[0];
    $(labelId).textContent = file ? file.name : "Selecionar arquivo";
    $(card).classList.toggle("is-ready", Boolean(file));
    if (input.id === "datasys-file") state.datasysFile = file;
    if (input.id === "thalles-file") state.thallesFile = file;
    $("#analyze-files").disabled = !(state.datasysFile && state.thallesFile);
    state.analyzed = false;
    state.results = [];
    updateDashboard();
    $("#import-status").textContent = state.datasysFile && state.thallesFile ? "Os dois arquivos foram selecionados. Pronto para conferir." : "Selecione os dois relatórios para iniciar a conferência.";
  }
  $("#datasys-file")?.addEventListener("change", event => updateFileLabel(event.target, "#datasys-file-name", 'label[for="datasys-file"]'));
  $("#thalles-file")?.addEventListener("change", event => updateFileLabel(event.target, "#thalles-file-name", 'label[for="thalles-file"]'));

  function compareReports(datasys, thalles) {
    const thallesByGsm = new Map();
    thalles.forEach((row, index) => {
      if (!thallesByGsm.has(row.gsmKey)) thallesByGsm.set(row.gsmKey, []);
      thallesByGsm.get(row.gsmKey).push({ row, index, used: false });
    });
    const thallesByImei = new Map();
    thalles.forEach((row, index) => {
      if (row.imeiKey) thallesByImei.set(row.imeiKey, { row, index });
    });
    const usedThalles = new Set();
    const results = [];
    datasys.forEach((sale, index) => {
      const candidates = thallesByGsm.get(sale.gsmKey) || [];
      const matched = candidates.find(candidate => !candidate.used);
      let other = matched ? matched.row : null;
      let matchType = matched ? "GSM correspondente" : "";
      let errors = [];
      if (matched) {
        matched.used = true;
        usedThalles.add(matched.index);
        if (sale.phone && other.phone && digits(sale.phone) !== digits(other.phone)) errors.push("Telefone divergente");
        if ((sale.imeiKey || other.imeiKey) && sale.imeiKey !== other.imeiKey) errors.push("IMEI divergente ou ausente");
        if ((sale.planKey || other.planKey) && sale.planKey !== other.planKey) errors.push("Plano divergente ou ausente");
      } else if (sale.imeiKey && thallesByImei.has(sale.imeiKey)) {
        const found = thallesByImei.get(sale.imeiKey);
        other = found.row;
        usedThalles.add(found.index);
        errors.push("GSM divergente");
        if (sale.planKey && other.planKey && sale.planKey !== other.planKey) errors.push("Plano divergente");
        if (sale.imeiKey && other.imeiKey && sale.imeiKey !== other.imeiKey) errors.push("IMEI divergente");
      } else {
        errors.push("Venda não localizada no Thalles");
      }
      const cbcfRequired = Boolean(sale.imeiKey || sale.planKey);
      results.push({
        id: "d" + index, gsm: sale.gsm || "Não informado", customer: sale.customer || (other && other.customer) || "Cliente não identificado",
        seller: sale.seller || (other && other.seller) || "Não identificado", store: sale.store || (other && other.store) || "Não identificada",
        imei: sale.imei, plan: sale.plan, other, errors, matchType, cbcfRequired,
        greenConfirmed: Boolean(other && normalize(other.status).includes("green")),
        cbcf: cbcfRequired ? "pending" : "na", source: "Datasys"
      });
    });
    thalles.forEach((sale, index) => {
      if (!usedThalles.has(index)) results.push({
        id: "t" + index, gsm: sale.gsm || "Não informado", customer: sale.customer || "Cliente não identificado",
        seller: sale.seller || "Não identificado", store: sale.store || "Não identificada",
        imei: sale.imei, plan: sale.plan, other: null, errors: ["Venda sem baixa no Datasys"],
        matchType: "Registro exclusivo do Thalles", cbcfRequired: Boolean(sale.imeiKey || sale.planKey),
        greenConfirmed: normalize(sale.status).includes("green"),
        cbcf: sale.imeiKey || sale.planKey ? "pending" : "na", source: "Thalles"
      });
    });
    return results;
  }
  function updateMascot(working, message) {
    const bot = $("#cbc-bot");
    if (!bot) return;
    bot.classList.toggle("mascot-working", working);
    bot.classList.toggle("mascot-sleep", !working);
    bot.setAttribute("aria-label", working ? "Both está trabalhando na conferência" : "Both está descansando");
    const status = $("#bot-status");
    if (status) status.textContent = message || (working ? "TRABALHANDO..." : "DESCANSANDO");
  }
  function setMetric(id, value, note) {
    const node = $(id);
    if (node) node.textContent = value;
    const noteNode = $(id + "-note");
    if (noteNode && note) noteNode.textContent = note;
  }
  function renderIssues() {
    const counts = new Map();
    state.results.forEach(row => row.errors.forEach(error => counts.set(error, (counts.get(error) || 0) + 1)));
    const container = $("#issue-list");
    const entries = [...counts.entries()].sort((a,b) => b[1]-a[1]);
    $("#issue-count").textContent = state.results.reduce((sum,row)=>sum+row.errors.length,0) + " ocorrências";
    container.innerHTML = entries.length ? entries.map(([name,count]) => {
      const isError = !name.toLowerCase().includes("sem baixa");
      return '<div class="issue-dynamic"><span class="issue-symbol '+(isError?'red':'amber')+'">'+(isError?'!':'＋')+'</span><span><b>'+escapeHtml(name)+'</b><small>Encontrado no cruzamento dos relatórios</small></span><strong>'+count+'</strong></div>';
    }).join("") : '<div class="empty-state">Nenhuma divergência encontrada nos campos identificados.</div>';
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  }
  function resultState(row) {
    if (row.errors.length) return { label: "Divergente", className: "error", released: false };
    if (row.cbcf === "no") return { label: "Não fidelizado", className: "error", released: false };
    if (!row.greenConfirmed) return { label: "Aguardando Green", className: "pending", released: false };
    if (row.cbcfRequired && row.cbcf !== "yes") return { label: "Aguardando CBCF", className: "pending", released: false };
    return { label: "Liberada", className: "ok", released: true };
  }
  function renderRows() {
    const tbody = $("#sales-rows");
    if (!state.results.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Nenhuma venda encontrada para exibir.</td></tr>';
      return;
    }
    tbody.innerHTML = state.results.map(row => {
      const status = resultState(row);
      const cbcf = row.cbcfRequired
        ? '<select class="sales-cbcf" data-cbcf="'+row.id+'" aria-label="Resultado CBCF para '+escapeHtml(row.gsm)+'"><option value="pending" '+(row.cbcf==="pending"?'selected':'')+'>Pendente</option><option value="yes" '+(row.cbcf==="yes"?'selected':'')+'>Fidelizado</option><option value="no" '+(row.cbcf==="no"?'selected':'')+'>Não fidelizado</option></select>'
        : '<span class="status good">Não aplicável</span>';
      const check = row.errors.length ? row.errors.join(" · ") : (row.greenConfirmed ? "Green · " : "Status não Green · ") + row.matchType;
      return '<tr class="sale-row"><td><b>'+escapeHtml(row.customer)+'</b><small>'+escapeHtml(row.gsm)+'</small></td><td>'+escapeHtml(row.store)+'<small>'+escapeHtml(row.seller)+'</small></td><td><span class="status '+(row.errors.length?'bad':'good')+'">'+escapeHtml(check || "Conferido")+'</span></td><td>'+cbcf+'</td><td><span class="result-pill '+status.className+'">'+status.label+'</span></td></tr>';
    }).join("");
    tbody.querySelectorAll("[data-cbcf]").forEach(select => select.addEventListener("change", event => {
      const row = state.results.find(item => item.id === event.target.dataset.cbcf);
      if (row) row.cbcf = event.target.value;
      updateDashboard();
    }));
  }
  function updateDashboard() {
    const total = state.results.length;
    const errors = state.results.filter(row => row.errors.length || row.cbcf === "no").length;
    const released = state.results.filter(row => resultState(row).released).length;
    const pending = total - errors - released;
    const percent = value => total ? Math.round(value / total * 100) : 0;
    setMetric("#metric-total", String(total), state.analyzed ? "Registros após exclusões" : "Aguardando relatórios");
    setMetric("#metric-release", percent(released) + "%", released + " vendas liberadas");
    setMetric("#metric-errors", percent(errors) + "%", errors + " vendas com erro");
    setMetric("#metric-pending", String(pending), "Aguardando Green ou CBCF");
    const heroRate = $("#hero-release-rate");
    if (heroRate) heroRate.innerHTML = percent(released) + "<small>%</small>";
    const heroBar = $("#hero-release-bar");
    if (heroBar) heroBar.style.width = percent(released) + "%";
    if ($("#hero-total")) $("#hero-total").textContent = String(total);
    if ($("#hero-errors")) $("#hero-errors").textContent = percent(errors) + "%";
    const kpis = $(".dash-kpis");
    if (kpis) {
      const cards = kpis.querySelectorAll("article");
      const values = [total, released, errors, pending];
      const captions = ["registros importados", "liberadas após CBCF", "com divergência ou não fidelizadas", "aguardando conferência"];
      cards.forEach((card,index) => {
        const value = card.querySelector("b");
        const note = card.querySelector("span");
        if (value) value.textContent = (index === 0 || index === 3) ? String(values[index]) : percent(values[index]) + "%";
        if (note) note.textContent = values[index] + " " + captions[index];
      });
    }
    renderRows();
    renderIssues();
    const stateLabel = $("#table-state");
    if (stateLabel) stateLabel.textContent = state.analyzed ? "DADOS IMPORTADOS" : "AGUARDANDO ARQUIVOS";
    const count = $(".side-link[href='#ocorrencias'] b");
    if (count) count.textContent = String(errors);
    updateMascot(false, "DESCANSANDO");
  }
  async function analyze() {
    if (!state.datasysFile || !state.thallesFile) return;
    const button = $("#analyze-files");
    button.disabled = true;
    button.textContent = "Lendo relatórios...";
    $("#import-status").textContent = "Both está conferindo os relatórios...";
    updateMascot(true, "ANALISANDO...");
    try {
      const [datasysMatrix, thallesMatrix] = await Promise.all([readFile(state.datasysFile), readFile(state.thallesFile)]);
      const datasys = convertSheet(datasysMatrix, "Datasys");
      const thalles = convertSheet(thallesMatrix, "Thalles");
      if (!datasys.rows.length || !thalles.rows.length) throw new Error("Não encontrei linhas com GSM nos dois relatórios. Verifique os cabeçalhos e o conteúdo dos arquivos.");
      state.datasys = datasys.rows;
      state.thalles = thalles.rows;
      state.results = compareReports(datasys.rows, thalles.rows);
      state.analyzed = true;
      $("#import-status").textContent = "Conferência concluída. Datasys: " + datasys.rows.length + " vendas · Thalles: " + thalles.rows.length + " registros · " + (datasys.ignored + thalles.ignored) + " registros de chip ignorados.";
      $("#mapping-hint").textContent = "Colunas identificadas — Datasys: GSM " + (datasys.columns.gsm || "não identificado") + ", IMEI " + (datasys.columns.imei || "não identificado") + ", plano " + (datasys.columns.plan || "não identificado") + ". Thalles: GSM " + (thalles.columns.gsm || "não identificado") + ", IMEI " + (thalles.columns.imei || "não identificado") + ", plano " + (thalles.columns.plan || "não identificado") + ", status " + (thalles.columns.status || "não identificado") + ". A liberação só ocorre com status Green confirmado no Thalles e CBCF fidelizado quando houver plano ou aparelho. O cruzamento principal usa GSM; quando o GSM diverge, o IMEI permite reconhecer a mesma venda se estiver presente nos dois relatórios. Sem IMEI ou outro identificador comum, os registros são apontados como ausentes em cada relatório, pois não é seguro afirmar que pertencem à mesma venda.";
      updateDashboard();
    } catch (error) {
      $("#import-status").textContent = "Não foi possível concluir: " + error.message;
      updateMascot(false, "DESCANSANDO");
    } finally {
      button.disabled = false;
      button.innerHTML = 'Conferir vendas <span aria-hidden="true">↗</span>';
    }
  }
  $("#analyze-files")?.addEventListener("click", analyze);

  $("#export")?.addEventListener("click", () => {
    if (!state.results.length) {
      $("#import-status").textContent = "Importe os relatórios antes de exportar a auditoria.";
      return;
    }
    const rows = [["GSM","Cliente","Loja","Vendedor","Divergências","CBCF","Resultado"]];
    state.results.forEach(row => {
      const result = resultState(row);
      rows.push([row.gsm,row.customer,row.store,row.seller,row.errors.join(" | "),row.cbcfRequired?({yes:"Fidelizado",no:"Não fidelizado",pending:"Pendente"}[row.cbcf]):"Não aplicável",result.label]);
    });
    const csv = rows.map(row => row.map(value => '"' + String(value ?? "").replace(/"/g,'""') + '"').join(";")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type:"text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href=url; link.download="auditoria-vendas-telecel.csv"; document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  });

  const navLinks = document.querySelectorAll(".topnav a");
  const sections = [...document.querySelectorAll("main section[id]")];
  if ("IntersectionObserver" in window && navLinks.length) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) navLinks.forEach(link => link.classList.toggle("active", link.hash === "#" + entry.target.id));
    }), { rootMargin: "-25% 0px -65% 0px" });
    sections.forEach(section => observer.observe(section));
  }
  const today = $("#today-label");
  if (today) today.textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(new Date()).toLocaleUpperCase("pt-BR");
  updateDashboard();
})();