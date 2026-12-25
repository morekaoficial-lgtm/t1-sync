"use strict";
/*
 * t1-sync — integración directa con la API unificada de T1 (módulo Tienda)
 * para Moreka Shop: Bsale (oficina 2, Madero) -> T1 / Sears (SR) / Sanborns (SN).
 *
 * ETAPA 1 (construcción): canales Sears/Sanborns aún «POR AUTORIZAR» y sin
 * API Key. El servicio arranca en modo SIMULACIÓN (T1_LIVE=false): no llama
 * a T1 en producción ni escribe en Bsale. Solo escucha en 127.0.0.1:3180.
 * Sin dependencias externas (Node >= 18, fetch global).
 *
 * Rutas internas:
 *   GET  /health    -> estado, credenciales y banderas
 *   POST /webhooks  -> receptor de eventos de T1 (registra en logs/webhooks.jsonl)
 *   POST /simulate  -> corrida de simulación (payloads en samples/, sin enviar)
 *   GET  /simulate/last -> último reporte de simulación
 *   GET  /t1/ping   -> prueba de lectura contra la API (exige llave; sin llave lo dice)
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { CFG, hasT1Credentials, missingT1Credentials } = require("./lib/env");
const t1 = require("./lib/t1client");
const { simulate } = require("./lib/simulate");

const LOG_DIR = path.join(__dirname, "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const WEBHOOK_LOG = path.join(LOG_DIR, "webhooks.jsonl");

function send(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 10 * 1024 * 1024) { reject(new Error("body demasiado grande")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const ts = new Date().toISOString();

  if (req.method === "GET" && url.pathname === "/health") {
    return send(res, 200, {
      service: "t1-sync",
      status: "ok",
      stage: "etapa-1-construccion",
      credentials: hasT1Credentials() ? "configuradas" : "sin credenciales",
      missing: missingT1Credentials(),
      mode: CFG.t1Live ? "live" : "simulacion",
      flags: { T1_LIVE: CFG.t1Live, BSALE_WRITE: CFG.bsaleWrite },
      t1_api_base: CFG.t1ApiBase,
      bsale: {
        fuente: CFG.bsaleToken ? "api-en-vivo" : "snapshot",
        oficina_fase1: CFG.bsaleOfficeId,
        lista_precios: CFG.bsalePriceListId,
      },
      port: CFG.port,
      time: ts,
    });
  }

  if (req.method === "POST" && url.pathname === "/webhooks") {
    // La doc oficial no publica un esquema de firma para webhooks; si
    // T1_WEBHOOK_SECRET está configurado, se exige el header x-webhook-secret.
    if (CFG.webhookSecret && req.headers["x-webhook-secret"] !== CFG.webhookSecret) {
      return send(res, 401, { error: "unauthorized" });
    }
    const raw = await readBody(req).catch(() => "");
    let body = raw;
    try { body = JSON.parse(raw); } catch (_) { /* se guarda crudo */ }
    const entry = { ts, headers: { "content-type": req.headers["content-type"] || null }, body };
    fs.appendFile(WEBHOOK_LOG, JSON.stringify(entry) + "\n", () => {});
    console.log(`[t1-sync] webhook recibido y registrado ${ts}`);
    return send(res, 200, { received: true });
  }

  if (req.method === "POST" && url.pathname === "/simulate") {
    try {
      const reporte = await simulate();
      return send(res, 200, { ok: true, conteos: reporte.conteos, prueba_filtro: reporte.prueba_filtro_exclusion });
    } catch (e) {
      console.error("[t1-sync] /simulate falló:", e.message);
      return send(res, 500, { ok: false, error: e.message });
    }
  }

  if (req.method === "GET" && url.pathname === "/simulate/last") {
    try {
      const data = fs.readFileSync(path.join(__dirname, "samples", "reporte-simulacion.json"), "utf8");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(data);
    } catch (_) {
      return send(res, 404, { error: "sin_simulacion_previa" });
    }
  }

  if (req.method === "GET" && url.pathname === "/t1/ping") {
    // Lectura mínima contra la API (search con límite 1). Sin llave no se intenta.
    try {
      const data = await t1.searchProducts({ limit: 1 });
      return send(res, 200, { ok: true, base: CFG.t1ApiBase, respuesta: data });
    } catch (e) {
      return send(res, 200, { ok: false, code: e.code || "ERROR", detail: e.message });
    }
  }

  return send(res, 404, { error: "not_found", path: url.pathname });
});

server.listen(CFG.port, CFG.host, () => {
  console.log(`[t1-sync] escuchando en http://${CFG.host}:${CFG.port} (credenciales T1: ${hasT1Credentials() ? "configuradas" : "sin credenciales"}; modo: ${CFG.t1Live ? "live" : "simulación"})`);
});
