"use strict";
/*
 * Cliente de la API unificada de T1 — módulo Tienda.
 * Documentación oficial: https://developer.dev.t1.com/docs/tienda
 * (texto completo: https://developer.dev.t1.com/llms-full.txt)
 *
 * Autenticación: header `X-Api-Key: t1-…` en cada petición. Sin login ni sesión.
 * Base sandbox: https://sandbox.t1api.com  (rutas /t1-store/…)
 * Base producción: configurable por T1_API_BASE (la doc oficial de Ambientes cita
 * https://integrations.dev.t1api.com para Tienda; se confirma en el dashboard
 * al generar la llave de producción).
 *
 * Candados de la etapa 1:
 *  - Sin T1_API_KEY, todo método lanza { code: "SIN_CREDENCIALES" }.
 *  - Los métodos de ESCRITURA exigen además T1_LIVE=true; si no, lanzan
 *    { code: "MODO_SIMULACION" } sin tocar la red.
 */
const { CFG, hasT1Credentials } = require("./env");

function err(code, message, extra) {
  const e = new Error(message);
  e.code = code;
  if (extra) Object.assign(e, extra);
  return e;
}

function assertCredentials() {
  if (!hasT1Credentials()) {
    throw err("SIN_CREDENCIALES", "Falta T1_API_KEY en el .env (la genera Eduardo en su dashboard de T1).");
  }
}

function assertWritable() {
  assertCredentials();
  if (!CFG.t1Live) {
    throw err("MODO_SIMULACION", "T1_LIVE=false: escritura bloqueada. La corrida de simulación genera los payloads sin enviarlos.");
  }
}

async function request(method, pathName, body) {
  assertCredentials();
  const url = `${CFG.t1ApiBase}${pathName}`;
  const res = await fetch(url, {
    method,
    headers: {
      "X-Api-Key": CFG.t1ApiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
  if (!res.ok) {
    throw err("T1_HTTP_" + res.status, `T1 respondió HTTP ${res.status} en ${method} ${pathName}`, { status: res.status, data });
  }
  return data;
}

/* ---------------- Productos ---------------- */

// POST /t1-store/products/create — crea productos en lote (síncrono).
// body: { sellerId, only_save?, products: [{ product: { sale_channels: { T1, SR?, SN? } } }] }
async function createProducts(body) {
  assertWritable();
  return request("POST", "/t1-store/products/create", body);
}

// POST /t1-store/products/update — actualiza productos existentes.
// OJO (doc): id_t1 y unique_id van DENTRO de cada canal (sale_channels.T1.id_t1…),
// no a nivel producto.
async function updateProducts(body) {
  assertWritable();
  return request("POST", "/t1-store/products/update", body);
}

// POST /t1-store/products/bulk-json/create — carga masiva asíncrona (máx. 1,000).
// body: { sellerId, type: "products" | "products_sr_sn", products: [...], sessionId? }
// Devuelve id_control; el término se notifica por webhook si se envió sessionId.
async function bulkCreate(body) {
  assertWritable();
  return request("POST", "/t1-store/products/bulk-json/create", body);
}

// POST /t1-store/products/bulk-json/update — mismo formato que create (UPSERT asíncrono).
async function bulkUpdate(body) {
  assertWritable();
  return request("POST", "/t1-store/products/bulk-json/update", body);
}

// POST /t1-store/products/search — búsqueda/listado (lectura).
async function searchProducts(body) {
  return request("POST", "/t1-store/products/search", body || {});
}

// POST /t1-store/products/advanced-search — búsqueda avanzada (lectura).
async function advancedSearchProducts(body) {
  return request("POST", "/t1-store/products/advanced-search", body || {});
}

// POST /t1-store/products/updateInventory — inventario por canal.
// Al actualizar el canal T1, `available` se propaga solo como `stock` a SR y SN.
// inventory[]: { marketplace: "T1"|"SR"|"SN", unique_id, id_t1, location_id?, variants: [...] }
async function updateInventory(body) {
  assertWritable();
  return request("POST", "/t1-store/products/updateInventory", body);
}

// POST /t1-store/products/updatePrice — precios por canal.
// Productos y variantes se referencian por unique_id numérico (NO por SKU).
// Canal T1 admite price, list_price y product_cost; SR/SN solo price.
async function updatePrice(body) {
  assertWritable();
  return request("POST", "/t1-store/products/updatePrice", body);
}

/* ---------------- Pedidos ---------------- */

// GET /t1-store/orders/{order_id} — detalle completo (lectura).
async function getOrder(orderId) {
  return request("GET", `/t1-store/orders/${encodeURIComponent(orderId)}`);
}

// PUT /t1-store/orders/{order_id} — actualizar campos del pedido.
async function updateOrder(orderId, body) {
  assertWritable();
  return request("PUT", `/t1-store/orders/${encodeURIComponent(orderId)}`, body);
}

// POST /t1-store/orders/{order_id}/prepare — preparar productos y opcionalmente
// asignar guía: { line_items: [{ id, quantity }], location_id?, tracking_number(s)?,
// tracking_company?, tracking_url?, shipping_method?, notify_customer?, ... }
async function prepareOrder(orderId, body) {
  assertWritable();
  return request("POST", `/t1-store/orders/${encodeURIComponent(orderId)}/prepare`, body);
}

// GET /t1-store/orders/{order_id}/shipments — envíos del pedido (lectura).
async function getShipments(orderId, query) {
  const qs = query ? "?" + new URLSearchParams(query).toString() : "";
  return request("GET", `/t1-store/orders/${encodeURIComponent(orderId)}/shipments${qs}`);
}

module.exports = {
  createProducts,
  updateProducts,
  bulkCreate,
  bulkUpdate,
  searchProducts,
  advancedSearchProducts,
  updateInventory,
  updatePrice,
  getOrder,
  updateOrder,
  prepareOrder,
  getShipments,
  // utilidades para health/tests
  _assertCredentials: assertCredentials,
  _assertWritable: assertWritable,
};
