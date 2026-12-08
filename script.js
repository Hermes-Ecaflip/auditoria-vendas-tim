(() => {
  const exportButton = document.querySelector("#export");
  if (exportButton) {
    exportButton.addEventListener("click", () => {
      const rows = [
        ["Cliente", "GSM", "Loja", "Vendedor", "Validação", "CBCF", "Resultado"],
        ["Mariana Costa", "61 99364-4768", "Planaltina", "Roberta Lima", "GSM divergente", "Não consultado", "Divergente"],
        ["João Pedro", "61 99876-5432", "JK Shopping", "Lucas Martins", "Green - dados conferidos", "Aguardando", "Pendente"],
        ["Ana Clara", "61 99123-4567", "Corumbá", "Camila Souza", "IMEI divergente", "Aparelho fidelizado", "Divergente"]
      ];
      const csv = rows.map(row => row.map(value => '"' + String(value).replace(/"/g, '""') + '"').join(";")).join("\r\n");
      const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "telecel-auditoria-demonstracao.csv";
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    });
  }

  const navLinks = document.querySelectorAll(".topnav a");
  const sections = [...document.querySelectorAll("main section[id]")];
  if ("IntersectionObserver" in window && navLinks.length) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          navLinks.forEach(link => link.classList.toggle("active", link.hash === "#" + entry.target.id));
        }
      });
    }, { rootMargin: "-25% 0px -65% 0px" });
    sections.forEach(section => observer.observe(section));
  }
})();
