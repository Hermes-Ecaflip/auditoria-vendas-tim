// CATÁLOGO DE PRODUTOS: separa acessórios TIM de produtos de terceiros.
(function(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TelecelAuditProducts = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function() {
  "use strict";
  // Códigos oficiais extraídos da aba "ACESSÓRIOS REV" da tabela de preços Telecel.
  const accessoryProductCodes = new Set(["4014927","4016500","4017131","4014444","4017142","4014958","4017062","4016330","4018060","4015270","4015688","4017260","4018025","4016358","4016341","4015273","4017944","4018027","4017250","4017581","4017638","4018207","4016351","4016004","4016005","4016006","4015729","4013975","4016254","4018410","4018040","4017939","4017938","4018041","4016340","4016494","4017140","4016959","4015506","4015637","4015591","4015592","4013141","4015880","4016971","4016096","4013617","4014261","4015696","4016533","4016531","4017404","4016537","4017785","4017780","4017339","4017398","4016523","4017661","4016484","4016483","4016310","4016311","4016544","4016406","4016403","4016367","4016410","4015498","4017807","4016014","4017808","4018204","4016400","4016502","4015538","4016434","4018270","4018205","4018208","4014960","4018057","4015580","4016307","4016308","4016180","4017353","4016511","4016960","4017129","4016309","4016958","4017128","4017326","4016298","4015924","4015922","4017419","4017414","4017759","4015728","4015883","4015882","4016401","4016405","4016413","4016414","4017227","4017223","4018151","4018129","4014008","4013980","4016356","4017692","4017240","4018211","4018214","4018043"]);
  const accessoryCommercialNames = ["BALANCA INTELIGENTE GEONAV","BASE DE CARREGAMENTO SONY DUALSENSE","CAIXA DE SOM AIWA BOOMBOX PLUS","CAIXA DE SOM BT JBL CHARGE 5","CAIXA DE SOM BT JBL CHARGE 6","CAIXA DE SOM BT JBL FLIP 6","CAIXA DE SOM BT JBL FLIP 7","CAIXA DE SOM BT JBL GO4","CAIXA DE SOM BT JBL GO5","CAIXA DE SOM JBL BOOMBOX 3","CAIXA DE SOM JBL BOOMBOX 4","CAIXA DE SOM JBL CLIP 5","CAIXA DE SOM JBL ENCORE 2 2MIC","CAIXA DE SOM JBL ENCORE ESSENTIAL","CAIXA DE SOM JBL ENCORE ESSENTIAL 2","CAIXA DE SOM JBL GO ESSENTIAL 2","CAIXA DE SOM JBL GRIP 16W","CAIXA DE SOM JBL XTREME 4","CAIXA JBL ENCORE ESSENTIAL 2","CAIXA JBL PARTYBOX 130 CLUB","CAPA CLEAR GALAXY S24","CAPA CLEAR GALAXY S24 PLUS","CAPA CLEAR GALAXY S24 ULTRA","CAPA PROTECTIC COVER GALAXY S23 FE","CARREGADOR APPLE USB-C 20W","CARREGADOR APPLE USB-C 20W 2024","CARREGADOR APPLE USB-C 40W","CONTROLE PS5 DUALSENSE 2026","CONTROLE SEM FIO PS5 DUALSENSE","CONTROLE SEM FIO PS5 DUALSENSE CHROMA INDIGO","CONTROLE SEM FIO XBOX SERIES","ESTABILIZADOR DJI OSMO MOBILE SE","FILME INSTAX MINI 10 FOTOS","FILME INSTAX MINI 20 FOTOS","FONE APPLE EARPODS","FONE APPLE EARPODS USBC","FONE APPLE EARPODS USBC 2024","FONE COM FIO GEONAV USB-C","FONE JBL TUNE 110","FONE JBL TUNE 125BT","FONE SAMSUNG GALAXY BUDS FE","FONE TWS GALAXY BUDS 3 2024","FONE TWS GALAXY BUDS 3 FE","FONE TWS GALAXY BUDS 3 PRO 2024","FONE TWS GALAXY BUDS 4","FONE TWS GALAXY BUDS 4 PRO","FONE TWS GALAXY BUDS CORE","FONE TWS GALAXY BUDS FE 2024","FONE TWS JBL SENSE LITE","FONE TWS JBL WAVE BEAM 2","FONE TWS JBL WAVE BUDS 2","FONE TWS MOTO BUDS","FONE TWS MOTO BUDS 65 2024","FONE TWS SAMSUNG GALAXY BUDS 3","FONE USB-C JBL 310C","GALAXY BOOK4 I3 8GB 256GB","HEADPHONE BT JBL TUNE 520","HEADPHONE BT JBL TUNE 530","HEADPHONE BT JBL TUNE 720","HEADPHONE BT JBL TUNE 730","HEADSET JBL QUANTUM 120","HEADSET RAZER BLACKSHARK V2","HEADSET SEM FIO SONY PULSE 3D","IMPRESSORA INSTAX MINI LINK 2","IMPRESSORA INSTAX MINI LINK 2 2024","JOGO PS5 GTA GRAND THEFT AUTO VI","KIT PROTECAO DEVIA IPHONE 18 PRO","KIT PROTECAO DEVIA IPHONE 18 PRO MAX","LUMINARIA INTELIGENTE GEONAV","MASSAGEADOR SHIATSU RELAXMEDIC","MICROSOFT XBOX SERIES S 512GB","OCULOS BT JBL SOUNDGEAR","POSITIVO VISION C15 4GB 128GB","PS5 SLIM DIGI ASTRO BOT E GT7 2025","PS5 SLIM DIGITAL 1TB 2 JOGOS","PS5 SLIM DIGITAL 1TB 2 JOGOS 2025","PS5 SLIM DIGITAL ASTRO BOT E GT7","PS5 SLIM DISK 1TB 2 JOGOS","PS5 SLIM DISK 1TB 2 JOGOS 2025","PS5 SLIM DISK ASTRO BOT E GT7","PS5 SLIM DISK ASTRO BOT E GT7 2025","ROBO ASPIRADOR WIFI POSITIVO","ROTEADOR CPE 5G ZTE G5TS","SAMSUNG GALAXY FIT3","SAMSUNG GALAXY FIT3 2025","SAMSUNG GALAXY SMARTTAG 2","SAMSUNG WATCH 7 BT 40MM","SAMSUNG WATCH 7 BT 44MM","SAMSUNG WATCH 8 BT 40MM","SAMSUNG WATCH 8 BT 44MM","SAMSUNG WATCH 9 BT 40MM","SAMSUNG WATCH 9 BT 44MM","SENSOR DE MOVIMENTO GEONAV","SMART CAMERA FULL HD GEONAV","SOUNDBAR SAMSUNG B SERIES HW-B400F","TECLADO RAZER CYNOSA LITE","TRACKER SAMSUNG GALAXY SMARTTAG 2","TV SAMSUNG 50 CRYSTAL UHD U8600F","TV SAMSUNG 50 MINI LED 4K UN50M75H","TV SAMSUNG 65 MINI LED 4K UN65M75H","TV SAMSUNG VISION AI 50 QLED 2025"];
  const codeHeaders = new Set(["codproduto","codigoproduto","codigoitem","codigomaterial","sku","material","produtoid"]);
  const descriptionHeaders = new Set(["aparelho","descricaocomercial","descricaosap","descricao","produtodescricao","produto","nomeproduto"]);

  // Normaliza descrições para comparar nomes de produtos sem depender de acentos ou pontuação.
  const normalizedCache = new Map();
  function normalize(value) {
    const key = String(value ?? "");
    let result = normalizedCache.get(key);
    if (result === undefined) {
      result = key.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (normalizedCache.size > 20000) normalizedCache.clear();
      normalizedCache.set(key, result);
    }
    return result;
  }
  // Mantém apenas dígitos em códigos e identificadores.
  function digits(value) {
    return String(value ?? "").replace(/\D/g, "");
  }
  // Procura um campo na linha original usando possíveis nomes de cabeçalho.
  function rawField(raw, aliases) {
    if (!raw || typeof raw !== "object") return "";
    for (const key of Object.keys(raw)) {
      if (!aliases.has(normalize(key))) continue;
      const value = String(raw[key] ?? "").trim();
      if (value) return value;
    }
    return "";
  }
  const normalizedNames = accessoryCommercialNames.map(normalize);
  // Compara o produto com o catálogo de acessórios TIM.
  function findAccessory(row) {
    const item = row || {};
    const raw = item.raw || {};
    const code = digits(item.productCode || item.codProduto || rawField(raw, codeHeaders));
    if (code && accessoryProductCodes.has(code)) return { code, match: "product_code" };
    const description = normalize(item.productDescription || rawField(raw, descriptionHeaders));
    if (!description || description.length < 18) return null;
    // A descrição só vale quando corresponde ao nome comercial oficial ou é um prefixo
    // suficientemente longo de um produto que consta na aba ACESSÓRIOS REV.
    const matches = normalizedNames.filter(name => name === description ||
      (description.length >= 22 && name.startsWith(description)) ||
      (name.length >= 22 && description.startsWith(name)));
    return matches.length ? { code: "", match: "official_product_description" } : null;
  }
  return {
    sourceSheet: "ACESSÓRIOS REV",
    productCount: accessoryProductCodes.size,
    accessoryProductCodes,
    accessoryCommercialNames,
    findAccessory,
    isTimAccessory: row => Boolean(findAccessory(row))
  };
});
