(function(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditProducts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function() {
  "use strict";
  // Lista oficial da aba "ACESSÓRIOS REV" da tabela de preços fornecida pela Telecel.
  // Um produto só é considerado acessório TIM quando o Cod Produto consta aqui.
  const accessoryProductCodes = new Set(["4014927","4016500","4017131","4014444","4017142","4014958","4017062","4016330","4018060","4015270","4015688","4017260","4018025","4016358","4016341","4015273","4017944","4018027","4017250","4017581","4017638","4018207","4016351","4016004","4016005","4016006","4015729","4013975","4016254","4018410","4018040","4017939","4017938","4018041","4016340","4016494","4017140","4016959","4015506","4015637","4015591","4015592","4013141","4015880","4016971","4016096","4013617","4014261","4015696","4016533","4016531","4017404","4016537","4017785","4017780","4017339","4017398","4016523","4017661","4016484","4016483","4016310","4016311","4016544","4016406","4016403","4016367","4016410","4015498","4017807","4016014","4017808","4018204","4016400","4016502","4015538","4016434","4018270","4018205","4018208","4014960","4018057","4015580","4016307","4016308","4016180","4017353","4016511","4016960","4017129","4016309","4016958","4017128","4017326","4016298","4015924","4015922","4017419","4017414","4017759","4015728","4015883","4015882","4016401","4016405","4016413","4016414","4017227","4017223","4018151","4018129","4014008","4013980","4016356","4017692","4017240","4018211","4018214","4018043"]);
  const codeHeaders = new Set(["codproduto","codigoproduto","codigoitem","codigomaterial","sku","material","produtoid"]);
  const descriptionHeaders = new Set(["aparelho","descricaocomercial","descricaosap","descricao","descricao produto","produto","nomeproduto"].map(value => normalize(value)));

  function normalize(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  function digits(value) {
    return String(value ?? "").replace(/\D/g, "");
  }
  function rawField(raw, aliases) {
    if (!raw || typeof raw !== "object") return "";
    for (const [key, value] of Object.entries(raw)) {
      if (aliases.has(normalize(key)) && String(value ?? "").trim()) return String(value).trim();
    }
    return "";
  }
  function findAccessory(row) {
    const item = row || {};
    const raw = item.raw || {};
    const code = digits(item.productCode || item.codProduto || rawField(raw, codeHeaders));
    if (code && accessoryProductCodes.has(code)) return { code, match: "product_code" };
    const description = normalize(item.productDescription || rawField(raw, descriptionHeaders));
    if (!description || description.length < 16) return null;
    // A descrição só pode identificar acessório se formar o prefixo de um código
    // oficial; não se usa apenas "Tipo Produto = AC" ou "Grupo Estoque".
    const knownPrefixes = [
      "balancainteligentegeonav", "basedecarregamentosonydualsense",
      "caixadesomaiwaboomboxplus", "caixadesombtjbl", "caixadesomjbl",
      "caixajbl", "capacleargalaxy", "capa protecticcovergalaxy",
      "carregadorappleusbc", "controleps5dualsense", "controle sem fiops5dualsense",
      "controle sem fio xboxseries", "estabilizadordjiosmomobile",
      "filmeinstaxmini", "foneappleearpods", "fonecomfiogeonav",
      "fonejbltune", "fonesamsunggalaxybuds", "fonetwsgalaxybuds",
      "fonetwsjbl", "fonetwsmoto", "foneusbcjbl", "galaxybook4",
      "headphonebtjbl", "headsetjbl", "headsetrazer", "headsetsemfiosonypulse",
      "impressorainstaxminilink", "jogops5", "kitprotecao devia",
      "luminarianinteligentegeonav", "luminarianinteligente", "massageadorshiatsu",
      "microsoftxboxseriess", "oculosbtjbl", "positivovision", "ps5slim",
      "roboaspiradorwifi positivo", "samsunggalaxyfit", "samsunggalaxysmarttag",
      "samsungwatch", "sensordemovimentogeonav", "smartcamerafullhdgeonav",
      "tecladorazercynosa", "tvsamsung", "roteadorcpe5gzte"
    ].map(normalize);
    if (knownPrefixes.some(prefix => description.startsWith(prefix))) return { code: "", match: "official_description_family" };
    return null;
  }
  return {
    sourceSheet: "ACESSÓRIOS REV",
    productCount: accessoryProductCodes.size,
    accessoryProductCodes,
    findAccessory,
    isTimAccessory: row => Boolean(findAccessory(row))
  };
});
