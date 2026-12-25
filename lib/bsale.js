"use strict";
/*
 * Lector de Bsale — SOLO LECTURA. Este servicio jamás escribe en Bsale
 * (BSALE_WRITE queda en false como candado declarativo).
 *
 * Dos fuentes, mismo resultado normalizado:
 *  1. API en vivo, si BSALE_API_TOKEN está en el .env (header `access_token`,
 *     host https://api.bsale.io). El token se coloca server-side; la bóveda
 *     de Muse no es accesible desde el servidor.
 *  2. Snapshot JSON (data/bsale-snapshot.json) generado con el helper
 *     ~/workspace/custom-connectors/custom.bsale/bin/bsale_api.py — es la
 *     fuente de la corrida de simulación de la etapa 1.
 *
 * Quirks verificados de la API de Bsale (ver ~/AGENTS.md):
 *  - GET /v1/stocks.json?variantId=X IGNORA el filtro; el filtro officeid SÍ se respeta.
 *  - El `code` de la variante es el SKU; el `id` numérico es el ID real.
 *  - En stocks, variant.id llega como STRING.
 */
const fs = require("fs");
const path = require("path");
const { CFG } = require("./env");

async function bsaleGet(pathName) {
  const res = await fetch(`${CFG.bsaleHost}${pathName}`, {
    headers: { access_token: CFG.bsaleToken, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Bsale HTTP ${res.status} en ${pathName}`);
  return res.json();
}

async function bsalePaged(pathName, limit = 100) {
  const items = [];
  let offset = 0;
  for (;;) {
    const sep = pathName.includes("?") ? "&" : "?";
    const data = await bsaleGet(`${pathName}${sep}limit=${limit}&offset=${offset}`);
    const page = data.items || [];
    items.push(...page);
    const total = typeof data.count === "number" ? data.count : items.length;
    offset += page.length;
    if (!page.length || offset >= total) break;
  }
  return items;
}

async function loadRawLive() {
  const [products, variants, stocks, prices, brands] = await Promise.all([
    bsalePaged("/v1/products.json"),
    bsalePaged("/v1/variants.json"),
    bsalePaged(`/v1/stocks.json?officeid=${CFG.bsaleOfficeId}`),
    bsalePaged(`/v1/price_lists/${CFG.bsalePriceListId}/details.json`),
    bsalePaged("/v1/brands.json"),
  ]);
  return { products, variants, stocks, prices, brands, generated_at: new Date().toISOString(), source: "bsale-api-live" };
}

function loadRawSnapshot() {
  const p = path.join(__dirname, "..", CFG.snapshotPath);
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  return { ...raw, source: raw.source || "bsale-snapshot" };
}

function productIdOfVariant(v) {
  if (v.product && v.product.id !== undefined) return String(v.product.id);
  if (v.product && v.product.href) {
    const m = String(v.product.href).match(/products\/(\d+)\.json/);
    if (m) return m[1];
  }
  return null;
}

function normalize(raw) {
  const productsById = new Map();
  for (const p of raw.products || []) {
    productsById.set(String(p.id), {
      id: p.id,
      name: (p.name || "").trim(),
      description: p.description || "",
      brandId: p.brand && p.brand.id !== undefined ? String(p.brand.id) : null,
      state: p.state,
    });
  }
  const brandNameById = new Map();
  for (const b of raw.brands || []) brandNameById.set(String(b.id), (b.name || "").trim());

  const variantsByProduct = new Map();
  for (const v of raw.variants || []) {
    const pid = productIdOfVariant(v);
    if (!pid) continue;
    if (!variantsByProduct.has(pid)) variantsByProduct.set(pid, []);
    variantsByProduct.get(pid).push({
      id: v.id,
      sku: (v.code || "").trim(),
      barCode: (v.barCode || "").trim(),
      description: (v.description || "").trim(),
      state: v.state,
    });
  }

  const stockByVariantId = new Map();
  for (const s of raw.stocks || []) {
    const vid = s.variant && s.variant.id !== undefined ? String(s.variant.id) : null;
    if (!vid) continue;
    // Bsale expone quantity, quantityReserved y quantityAvailable:
    // a T1 va lo DISPONIBLE para venta.
    const rawQ = s.quantityAvailable !== undefined ? s.quantityAvailable : s.quantity;
    const q = typeof rawQ === "number" ? rawQ : Number(rawQ || 0);
    stockByVariantId.set(vid, (stockByVariantId.get(vid) || 0) + q);
  }

  const priceByVariantId = new Map();
  for (const d of raw.prices || []) {
    const vid = d.variant && d.variant.id !== undefined ? String(d.variant.id) : null;
    if (!vid) continue;
    // Bsale trae variantValue (neto) y variantValueWithTaxes (bruto, con IVA):
    // se guarda el bruto, que es el precio público final.
    const gross = typeof d.variantValueWithTaxes === "number" ? d.variantValueWithTaxes : Number(d.variantValueWithTaxes);
    const net = typeof d.variantValue === "number" ? d.variantValue : Number(d.variantValue);
    const val = Number.isFinite(gross) && gross > 0 ? gross : net;
    if (Number.isFinite(val)) priceByVariantId.set(vid, { gross: val, net: Number.isFinite(net) ? net : null });
  }

  return {
    productsById,
    variantsByProduct,
    stockByVariantId,
    priceByVariantId,
    brandNameById,
    generated_at: raw.generated_at || null,
    source: raw.source || "desconocida",
  };
}

async function getCatalog() {
  const raw = CFG.bsaleToken ? await loadRawLive() : loadRawSnapshot();
  return normalize(raw);
}

module.exports = { getCatalog, _normalize: normalize };
