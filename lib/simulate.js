"use strict";
/*
 * Corrida de SIMULACIÓN (etapa 1): lee Bsale (snapshot o API en vivo, solo
 * lectura), mapea a payloads de T1, aplica el filtro de exclusión y GUARDA
 * los cuerpos que SE ENVIARÍAN en samples/. No llama a T1 ni escribe en Bsale.
 *
 * Prueba automática del filtro: al terminar, recorre TODOS los payloads
 * generados y falla la corrida si aparece un solo SKU de la lista de
 * exclusión de T1.
 */
const fs = require("fs");
const path = require("path");
const { CFG } = require("./env");
const bsale = require("./bsale");
const mapper = require("./mapper");

const SAMPLES_DIR = path.join(__dirname, "..", "samples");
const CHUNK = 1000; // máximo por request según la doc de bulk-json/create

function collectSkus(node, into) {
  if (Array.isArray(node)) return node.forEach((n) => collectSkus(n, into));
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "sku" && typeof v === "string") into.add(v);
      else collectSkus(v, into);
    }
  }
}

async function simulate() {
  const catalog = await bsale.getCatalog();
  const { results, totalActivos, exclusionSkus } = mapper.mapCatalog(catalog);

  const fase1 = results;
  const excluidos = fase1.filter((r) => r.excluded);
  const parciales = fase1.filter((r) => !r.excluded && r.partial);
  const salen = fase1.filter((r) => !r.excluded);
  const listos = salen.filter((r) => r.issues.criticos.length === 0);
  const conPendientes = salen.filter((r) => r.issues.criticos.length > 0);

  const motivos = {};
  for (const r of conPendientes) {
    for (const c of r.issues.criticos) {
      const key = c.split(":")[0];
      motivos[key] = (motivos[key] || 0) + 1;
    }
  }

  const variantesExcluidas = fase1.reduce((n, r) => n + (r.excludedVariants ? r.excludedVariants.length : 0), 0);
  const variantesQueSalen = salen.reduce((n, r) => n + r.kept.length, 0);

  // --- Cuerpos bulk-json/create (type products_sr_sn) que SE ENVIARÍAN ---
  fs.mkdirSync(SAMPLES_DIR, { recursive: true });
  for (const f of fs.readdirSync(SAMPLES_DIR)) {
    if (/^bulk-create-\d+\.json$/.test(f) || f === "reporte-simulacion.json" || f === "ejemplo-producto.json") {
      fs.unlinkSync(path.join(SAMPLES_DIR, f));
    }
  }
  const bodies = [];
  for (let i = 0; i < salen.length; i += CHUNK) {
    const chunk = salen.slice(i, i + CHUNK);
    const body = {
      sellerId: CFG.t1SellerId === null ? 0 : CFG.t1SellerId,
      type: "products_sr_sn",
      sessionId: `t1-sync-simulacion-${new Date().toISOString().slice(0, 10)}-${bodies.length + 1}`,
      products: chunk.map((r) => r.payload),
    };
    bodies.push(body);
    const name = `bulk-create-${String(bodies.length).padStart(3, "0")}.json`;
    fs.writeFileSync(path.join(SAMPLES_DIR, name), JSON.stringify(body, null, 1));
  }
  if (listos.length > 0) {
    fs.writeFileSync(path.join(SAMPLES_DIR, "ejemplo-producto.json"), JSON.stringify(listos[0].payload, null, 2));
  }

  // --- PRUEBA AUTOMÁTICA DEL FILTRO DE EXCLUSIÓN ---
  const skusEnPayloads = new Set();
  for (const b of bodies) collectSkus(b, skusEnPayloads);
  const fugas = [...skusEnPayloads].filter((s) => exclusionSkus.has(s));
  if (fugas.length > 0) {
    throw new Error(`FILTRO DE EXCLUSIÓN VIOLADO: SKUs excluidos en payloads: ${fugas.join(", ")}`);
  }

  const reporte = {
    generado: new Date().toISOString(),
    modo: "SIMULACION (sin llamadas a T1, sin escrituras en Bsale)",
    fuente_bsale: catalog.source,
    snapshot_generado: catalog.generated_at,
    config: {
      oficina_fase1: CFG.bsaleOfficeId,
      lista_precios_bsale: CFG.bsalePriceListId,
      precio_usado: "variantValueWithTaxes de Bsale (bruto, IVA incluido)",
      t1_live: CFG.t1Live,
      seller_id_configurado: CFG.t1SellerId !== null,
    },
    conteos: {
      productos_activos_bsale: totalActivos,
      productos_fase1_con_stock_oficina: fase1.length,
      productos_excluidos_por_filtro_t1: excluidos.length,
      variantes_excluidas_por_filtro_t1: variantesExcluidas,
      productos_parciales_alguna_variante_excluida: parciales.length,
      productos_que_saldrian: salen.length,
      variantes_que_saldrian: variantesQueSalen,
      productos_listos_sin_criticos: listos.length,
      productos_con_pendientes_criticos: conPendientes.length,
      motivos_criticos: motivos,
      archivos_bulk_generados: bodies.length,
    },
    prueba_filtro_exclusion: {
      skus_en_lista_exclusion: exclusionSkus.size,
      skus_excluidos_encontrados_en_payloads: fugas.length,
      resultado: fugas.length === 0 ? "PASA — ningún SKU excluido saldría hacia T1" : "FALLA",
    },
    excluidos_detalle: excluidos.map((r) => ({
      producto: r.product.name,
      skus: r.excludedVariants.map((v) => v.sku),
    })),
    pendientes_detalle_muestra: conPendientes.slice(0, 25).map((r) => ({
      producto: r.product.name,
      criticos: r.issues.criticos,
    })),
  };
  fs.writeFileSync(path.join(SAMPLES_DIR, "reporte-simulacion.json"), JSON.stringify(reporte, null, 2));
  return reporte;
}

if (require.main === module) {
  simulate()
    .then((r) => {
      console.log(JSON.stringify(r.conteos, null, 2));
      console.log(r.prueba_filtro_exclusion.resultado);
    })
    .catch((e) => {
      console.error("[t1-sync] simulación falló:", e.message);
      process.exit(1);
    });
}

module.exports = { simulate };
