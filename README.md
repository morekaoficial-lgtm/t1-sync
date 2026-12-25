# t1-sync

Integración directa de **Moreka Shop** con la **API unificada de T1** (módulo
Tienda) para publicar y sincronizar en **Sears (SR)** y **Sanborns (SN)**:

- Catálogo, stock y precios: **Bsale (oficina 2, Madero — fase 1) → T1/SR/SN**
- Pedidos: **T1 → Bsale** (etapa posterior; el cliente ya trae getOrder,
  prepareOrder y getShipments)

Documentación oficial seguida al pie: https://developer.dev.t1.com/docs/tienda
(texto completo en `llms-full.txt` del mismo portal).

## Estado: ETAPA 1 — construcción (canales «POR AUTORIZAR», sin API Key)

- El servicio escucha solo en `127.0.0.1:3180` (PM2: `t1-sync`).
- Sin `T1_API_KEY` en el `.env`, `/health` reporta «sin credenciales» y el
  cliente no hace llamadas.
- `T1_LIVE=false`: ninguna escritura sale hacia T1 (el cliente lanza
  `MODO_SIMULACION`). `BSALE_WRITE=false`: este servicio **nunca** escribe
  en Bsale; su lector es de solo lectura.
- La corrida de simulación (`npm run simulate` o `POST /simulate`) genera en
  `samples/` los cuerpos `bulk-json/create` que **se enviarían**, más
  `reporte-simulacion.json` con conteos y la **prueba automática del filtro
  de exclusión** (ningún SKU de `data/exclusion-t1.json` puede aparecer en
  los payloads; si aparece, la corrida falla).

## Reglas de negocio aplicadas en el mapeo

- Fase 1: productos activos de Bsale con stock > 0 en la oficina 2 (Madero).
- GTIN desde el `barCode` de la variante de Bsale; SKU = `code` de la variante.
- Clave SAT desde el mapeo corregido (`data/sat-map.json`, construido desde
  `~/workspace/codigos-sat/asignaciones.json`). **Nunca** el `tributaryCode`
  de Bsale (incorrecto en 1,691 variantes).
- Garantía: marca Moreka 1 año; otras/genéricas 30 días.
- Precio: lista de Bsale configurable (`BSALE_PRICE_LIST_ID`, default 6
  «Público», **pendiente de confirmar**); los valores de Bsale son netos y se
  convierten a precio con IVA.
- Exclusión T1: `data/exclusion-t1.json` (personajes sin licencia, JBL,
  lentes inteligentes, paralizador — reglas en
  `~/workspace/correccion-ip-marketplaces/reglas-sears-sanborns.md`).
- Nada se publica en esta etapa: `channel_status=false`, `publish=false`.

## Pendientes para encender (cuando T1 autorice los canales)

1. Eduardo genera la API Key en su dashboard de T1 (Desarrollo → sandbox;
   Producción → real) y la entrega por página segura → se coloca en `.env`.
2. Confirmar `T1_SELLER_ID` de la API unificada y la base de producción.
3. Prueba en sandbox con 1 producto (`/t1/ping` y create con `only_save`).
4. Mapear categorías T1 ↔ catálogo (el árbol se consulta con la llave).
5. Confirmar la lista de precios del canal y subir `T1_LIVE=true` por pasos:
   primero bulk con `only_save`, luego publicación SR/SN.
6. Imágenes y descripciones ricas: fuente Shopify (CDN pública) — Bsale no
   expone URLs de imagen; pesos/medidas viven en metacampos de Shopify.

## Rutas internas

| Ruta | Qué hace |
| --- | --- |
| `GET /health` | Estado, credenciales y banderas |
| `POST /webhooks` | Receptor de eventos T1 → `logs/webhooks.jsonl` |
| `POST /simulate` | Corrida de simulación (payloads a `samples/`) |
| `GET /simulate/last` | Último reporte de simulación |
| `GET /t1/ping` | Prueba de lectura contra la API (exige llave) |

Las credenciales viven en el `.env` del servidor (permisos 600), nunca en
el repo.
