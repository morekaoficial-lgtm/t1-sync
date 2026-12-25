"use strict";
/* Carga simple de .env (sin dependencias), mismo patrón que los demás syncs. */
const fs = require("fs");
const path = require("path");

(function loadEnv() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i < 0) continue;
      const k = t.slice(0, i).trim();
      const v = t.slice(i + 1).trim();
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch (_) {
    /* sin .env: arranca igual, reportando «sin credenciales» */
  }
})();

const bool = (v, def = false) => {
  if (v === undefined || v === null || v === "") return def;
  return ["1", "true", "yes", "si"].includes(String(v).trim().toLowerCase());
};

const CFG = {
  host: process.env.HOST || "127.0.0.1",
  port: parseInt(process.env.PORT || "3180", 10),
  // --- T1 (API unificada, módulo Tienda) ---
  t1ApiKey: (process.env.T1_API_KEY || "").trim(),
  // Sandbox por defecto. Producción según doc oficial: https://integrations.dev.t1api.com
  // (confirmar en el dashboard al generar la llave de producción).
  t1ApiBase: (process.env.T1_API_BASE || "https://sandbox.t1api.com").replace(/\/+$/, ""),
  t1SellerId: process.env.T1_SELLER_ID ? Number(process.env.T1_SELLER_ID) : null,
  t1SellerName: process.env.T1_SELLER_NAME || "MOREKA SHOP",
  t1Live: bool(process.env.T1_LIVE, false),
  webhookSecret: (process.env.T1_WEBHOOK_SECRET || "").trim(),
  // --- Bsale (SOLO LECTURA en este servicio; BSALE_WRITE es candado declarativo) ---
  bsaleToken: (process.env.BSALE_API_TOKEN || "").trim(),
  bsaleHost: process.env.BSALE_API_HOST || "https://api.bsale.io",
  bsaleWrite: bool(process.env.BSALE_WRITE, false),
  bsaleOfficeId: parseInt(process.env.BSALE_OFFICE_ID || "2", 10), // 2 = Madero (fase 1)
  bsalePriceListId: parseInt(process.env.BSALE_PRICE_LIST_ID || "6", 10), // 6 = Público (PENDIENTE DE CONFIRMAR)
  priceValuesAreNet: bool(process.env.PRICE_VALUES_ARE_NET, true),
  ivaRate: parseFloat(process.env.IVA_RATE || "0.16"),
  snapshotPath: process.env.BSALE_SNAPSHOT || "data/bsale-snapshot.json",
};

const hasT1Credentials = () => CFG.t1ApiKey.length > 0;
const missingT1Credentials = () => (hasT1Credentials() ? [] : ["T1_API_KEY"]);

module.exports = { CFG, bool, hasT1Credentials, missingT1Credentials };
