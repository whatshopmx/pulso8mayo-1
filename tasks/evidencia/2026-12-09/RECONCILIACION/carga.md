# RC-15 — Medición de carga concurrente (`CF-38` / `E1`–`E3`)

Fecha de ejecución: 2026-12-15 (`18:37:58Z`). Base: `7e8ce16a` (`RC-14` aprobado). Build Next: `BeDiD0fAo2PO_7d3q9VQB`.
Estado: **MEDIDO CON HALLAZGOS DE LATENCIA Y RATE-LIMIT (NO APROBADO EN LATENCIA; 100% LIMPIO EN 5xx, AISLAMIENTO RLS E INTEGRIDAD).** Conforme a [protocolo-val02.md](protocolo-val02.md), los umbrales aprobados **no se modifican** tras medir; los hallazgos abren correcciones pequeñas antes de repetir la medición a duración completa (3/5/5 min).

---

## 1. Configuración de la medición

- **Runner:** `scripts/cierre-carga.ts`
- **Comando:** `node --use-system-ca node_modules/tsx/dist/cli.mjs scripts/cierre-carga.ts --scales E1,E2,E3 --duration-sec 30`
- **Entorno:** Next producción local (`127.0.0.1`) arrancado con `DATABASE_URL` apuntando al rol mínimo **`NOBYPASSRLS`** (`RC-12`) sobre base desechable `0158 + 0200 + branches.legal_entity_id` en Neon aislado (`TEST_DATABASE_URL`, `us-east-2`). Proveedores externos deshabilitados.
- **Nota de duración:** Esta corrida midió 30 s por escala (1,048 peticiones concurrentes totales) como línea base diagnóstica antes de la corrida sostenida de 3/5/5 min.

---

## 2. Resultados crudos frente a umbrales congelados (`RC-14`)

| Escala | Sucursales (A+B) | VUs | Total reqs | Read `p50` / `p95` / `p99` (ms) | Umbral Read `p95` | Write `p50` / `p95` (ms) | Umbral Write `p95` | `5xx` | Otros status (`429`) | Fugas RLS | Sesiones huérfanas | Veredicto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **E1** | 3 + 2 | 12 | 297 | 1302 / **2218** / 2914 | `<= 500` | 36 / **1696** | `<= 1000` | **0 (0%)** | 21 | **0** | **0** | **NO PASA (latencia / 429)** |
| **E2** | 8 + 2 | 32 | 326 | 3465 / **4621** / 4942 | `<= 800` | 41 / **3174** | `<= 1500` | **0 (0%)** | 23 | **0** | **0** | **NO PASA (latencia / 429)** |
| **E3** | 15 + 2 | 60 | 425 | 5967 / **7571** / 7981 | `<= 1200` | 27 / **5386** | `<= 2500` | **0 (0%)** | 93 | **0** | **0** | **NO PASA (latencia / 429)** |

---

## 3. Diagnóstico de hallazgos reales

1. **Seguridad, estabilidad y aislamiento (EN VERDE):**
   - **0 errores 5xx**, **0 errores de red**, **0 fugas multi-tenant** entre Empresa A y Empresa B bajo 60 VUs concurrentes con rol `NOBYPASSRLS` y pool compartido.
   - **0 sesiones huérfanas** en PostgreSQL al finalizar cada escala; bases y roles desechables eliminados (`closed: true`).
2. **Hallazgo 1 — Escalado lineal de latencia por cola de pool + WAN RTT (`read p50`: 1.3 s → 3.5 s → 6.0 s):**
   - `lib/db/index.ts` crea el `Pool` sin especificar `max` (default `10` sockets en `@neondatabase/serverless`), generando cola 3x–6x con 32–60 VUs.
   - Cada `GET /api/branches` ejecuta ~5–6 round-trips SQL secuenciales (`getSession` + `loadPersistedFunctionalProfile` + `BEGIN` + `set_config` + `SELECT branches` + `COMMIT`) desde máquina local en México hacia Neon `us-east-2` (~100–120 ms/RTT).
   - **Acción pequeña sugerida:** configurar `max` explícito en `lib/db/index.ts` (p. ej. vía env `DB_POOL_MAX` con default conservador), evitar la consulta redundante `loadPersistedFunctionalProfile` cuando la tabla no existe o cachearla por sesión/request, y medir desde entorno co-localizado con Neon (o separar RTT WAN en la lectura).
3. **Hallazgo 2 — Rate limit de Better Auth (`429`) en `sign-in/email` (`unexpectedStatus`: 21 / 23 / 93):**
   - Todos los VUs comparten IP `127.0.0.1`, disparando el rate limiter de `authConfig.rateLimit` (comportamiento defensivo correcto en producción; `write p50` de ~30 ms refleja respuestas rápidas `429`). En el runner `RC-15` conviene separar el contador de `429` esperados de errores inesperados o distribuir la tasa de login dentro de la ventana operativa real (no 60 logins simultáneos desde una misma IP).

## 4. Verificaciones de higiene

- ESLint sobre `scripts/cierre-carga.ts`: **exit 0 — 0 errores**.
- `validate-faltantes.ts`: **exit 0 — 239 filas, 0 errores**.
- Limpieza de 3 bases/roles efímeros y 3 procesos Next (`PID 9620`, `13672`, `17552`) confirmada.
