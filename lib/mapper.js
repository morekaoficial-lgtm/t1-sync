"use strict";
/*
 * Mapeo Bsale -> payload de la API unificada de T1 (módulo Tienda).
 * Reglas tomadas de ~/workspace/correccion-ip-marketplaces/reglas-sears-sanborns.md:
 *  - SKU único por variante; GTIN (Código Universal) desde el barCode de Bsale.
 *  - Clave SAT desde el mapeo CORREGIDO (data/sat-map.json, construido desde
 *    ~/workspace/codigos-sat/asignaciones.json). NUNCA el tributaryCode de Bsale.
 *  - Garantía: marca Moreka 1 año; otras/genéricas 30 días (≈1 mes en el payload).
 *  - Precio: lista configurable (BSALE_PRICE_LIST_ID, default 6 «Público»,
 *    PENDIENTE DE CONFIRMAR). Los valores de Bsale son NETOS: se aplica IVA.
 *  - Filtro de exclusión T1: ningún SKU de data/exclusion-t1.json puede salir.
 *  - Nada se publica: channel_status=false y publish=false en SR/SN.
 */
const fs = require("fs");
const path = require("path");
const { CFG } = require("./env");

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "..", rel), "utf8"));
}

function loadExclusionSkus() {
  const data = loadJson("data/exclusion-t1.json");
  return new Set((data.skus || []).map((s) => String(s).trim()));
}

function loadSatMap() {
  try {
    const data = loadJson("data/sat-map.json");
    return data.byName || {};
  } catch (_) {
    return {};
  }
}

const normName = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
const round2 = (n) => Math.round(n * 100) / 100;

function gtinType(code) {
  if (!/^\d+$/.test(code)) return null;
  if (code.length === 13) return "EAN";
  if (code.length === 12) return "UPC";
  if (code.length >= 8 && code.length <= 14) return "GTIN";
  return null;
}

/*
 * Marca: la API de Bsale NO resuelve marcas con la llave actual
 * (GET /v1/brands -> 404) y su campo brand por producto es inconsistente
 * (1,157 productos sin marca; ids mezclados). La marca se detecta del NOMBRE
 * del producto, que es donde el catálogo la trae de forma confiable.
 * Etapa 2: tomar el vendor desde Shopify.
 */
const KNOWN_BRANDS = [
  "Control Expert", "Rapid One", "Moreka", "Nebro", "Oneeka", "Genérica",
  "Buytiti", "G-Tide", "Stylos", "Kingston", "JBL", "Lasko", "Vortex",
  "Yisen", "Maxwear", "FOL",
];

function detectBrand(productName) {
  const n = (productName || "").toLowerCase();
  for (const b of KNOWN_BRANDS) {
    if (n.includes(b.toLowerCase())) return b;
  }
  return "";
}

function warrantyFor(brandName) {
  if ((brandName || "").trim().toLowerCase() === "moreka") {
    return [{ type: "seller", quantity: 12, measure: "months" }]; // Moreka: 1 año
  }
  return [{ type: "seller", quantity: 1, measure: "months" }]; // Otras/genéricas: 30 días
}

function priceFor(variantId, catalog) {
  // priceByVariantId guarda el precio BRUTO de Bsale (variantValueWithTaxes,
  // ya con IVA): es el precio público final que va a T1.
  const entry = catalog.priceByVariantId.get(String(variantId));
  if (!entry) return null;
  return round2(entry.gross);
}

/*
 * Mapea UN producto de Bsale (con sus variantes candidatas ya filtradas por
 * stock de la oficina) a { payload, issues } o a { excluded: true, ... }.
 */
function mapProduct(product, variants, catalog, satMap, exclusionSkus) {
  const brandName = catalog.brandNameById.get(product.brandId) || detectBrand(product.name);
  const sat = satMap[normName(product.name)] || null;

  const kept = [];
  const excludedHere = [];
  for (const v of variants) {
    if (exclusionSkus.has(v.sku)) excludedHere.push(v);
    else kept.push(v);
  }
  if (kept.length === 0) {
    return { excluded: true, excludedVariants: excludedHere, kept: [] };
  }

  const criticos = [];
  const avisos = [];
  if (!sat) criticos.push("sin_clave_sat_corregida");
  else if (sat.dudoso) avisos.push("clave_sat_marcada_dudosa_en_el_mapeo");
  if (!brandName) avisos.push("marca_no_detectada_en_nombre");
  if (!product.description) avisos.push("sin_descripcion_en_bsale");
  avisos.push("sin_imagenes_en_bsale"); // Bsale no expone URLs públicas; fuente etapa 2: Shopify
  avisos.push("sin_categoria_t1_mapeada"); // el árbol de categorías T1 se mapea con llave/sandbox
  avisos.push("sin_volumetria_en_bsale"); // pesos/medidas viven en metacampos de Shopify

  const t1Variants = [];
  const srVariants = [];
  const snVariants = [];
  kept.forEach((v, i) => {
    const matchId = i + 1;
    const qty = catalog.stockByVariantId.get(String(v.id)) || 0;
    const price = priceFor(v.id, catalog);
    const type = v.barCode ? gtinType(v.barCode) : null;
    if (!v.barCode || !type) criticos.push(`sin_gtin_valido:${v.sku}`);
    if (price === null || price <= 0) criticos.push(`sin_precio_lista_${CFG.bsalePriceListId}:${v.sku}`);

    const attrs = v.description ? { variante: v.description } : {};
    const identifier = type ? [{ type, code: v.barCode }] : [];
    const base = {
      sku: v.sku,
      variant_match_id: matchId,
      attributes: attrs,
      price: price === null ? 0 : price,
      identifier_codes: identifier,
    };
    t1Variants.push({
      ...base,
      inventory_locations: [{ available: qty, on_hand: qty, allocated: 0 }],
    });
    const srSn = { ...base, stock: qty };
    delete srSn.identifier_codes; // la variante SR/SN del doc no lista identifier_codes
    srVariants.push(srSn);
    snVariants.push({ ...srSn });
  });

  const warranty = warrantyFor(brandName);
  // invoice_info: solo sat_code + iva_included. La «nota» de asignaciones.json
  // es una nota interna de trabajo, NO la descripción oficial del SAT:
  // satcode_value se omite a propósito.
  const invoiceInfo = sat ? { sat_code: sat.clave, iva_included: true } : undefined;
  const firstSku = kept[0].sku;
  const seller = { id: CFG.t1SellerId === null ? 0 : CFG.t1SellerId, name: CFG.t1SellerName };
  const description = product.description || "";

  const channelBase = {
    name: product.name,
    description,
    sku: firstSku,
    brand: brandName || undefined,
    seller,
    warranty,
    variants: null, // se asigna por canal abajo
  };

  const saleChannels = {
    T1: {
      ...channelBase,
      status: "active",
      channel_status: false, // etapa 1: nada se activa/publica
      ...(invoiceInfo ? { invoice_info: invoiceInfo } : {}),
      variants: t1Variants,
    },
    SR: {
      ...channelBase,
      channel_status: false,
      publish: false,
      variants: srVariants,
    },
    SN: {
      ...channelBase,
      channel_status: false,
      publish: false,
      variants: snVariants,
    },
  };

  return {
    excluded: false,
    partial: excludedHere.length > 0,
    excludedVariants: excludedHere,
    kept,
    payload: { product: { sale_channels: saleChannels } },
    issues: { criticos, avisos },
  };
}

/*
 * Recorre el catálogo: fase 1 = productos activos con al menos una variante
 * con stock > 0 en la oficina configurada (default 2, Madero).
 */
function mapCatalog(catalog) {
  const satMap = loadSatMap();
  const exclusionSkus = loadExclusionSkus();
  const results = [];
  let activos = 0;

  for (const product of catalog.productsById.values()) {
    if (product.state !== 0) continue; // 0 = activo en Bsale
    activos++;
    const variants = (catalog.variantsByProduct.get(String(product.id)) || []).filter((v) => v.state === 0);
    const conStock = variants.filter((v) => (catalog.stockByVariantId.get(String(v.id)) || 0) > 0);
    if (conStock.length === 0) continue; // fuera de fase 1 (sin stock en la oficina)
    const r = mapProduct(product, conStock, catalog, satMap, exclusionSkus);
    results.push({ product, ...r });
  }
  return { results, totalActivos: activos, exclusionSkus };
}

module.exports = { mapCatalog, mapProduct, loadExclusionSkus, loadSatMap, normName };
