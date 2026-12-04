# CF-04 — Entorno E2E integrado (Next producción + Better Auth + Neon aislado)

Fecha: 2026-12-02. Base: `73d963d4` (`chore/faltantes-acceptance`) + `playwright.faltantes.config.ts`, `tests/support/faltantes-auth.ts`, `tests/support/faltantes-fixtures.ts`, `tests/e2e/faltantes-smoke.spec.ts`.
Build verificado: Next.js `16.1.6` (Turbopack + TypeScript), `BUILD_ID: PWbW1CYaxezEKnvljblb8` (**472/472 páginas**, exit 0).
Estado: **aceptado (V2/V3 de arnés integrado)**. Destraba `CF-05.c/d/e`, `CF-06`, `CF-07`, `CF-37` y `CF-39`; no acepta perfiles ni filas funcionales de la matriz por sí solo.

## Garantías comprobadas del arnés

1. **Aislamiento de configuración y credenciales:**
   - `playwright.faltantes.config.ts` no hereda `storageState`, cookies administrativas ni `PLAYWRIGHT_TEST_BASE_URL` del Playwright general (`storageState: { cookies: [], origins: [] }`, `workers: 1`, `retries: 0`).
   - `tests/support/faltantes-fixtures.ts` compara el host de `TEST_DATABASE_URL` contra `DATABASE_URL` (env y `.env*` locales) y aborta si coinciden, impidiendo escrituras en el endpoint operativo.
   - Limpia explícitamente variables externas (`*DATABASE_URL`, `R2_*`, `QSTASH_*`, `UPSTASH_*`, `WASENDER_*`, `WHAPI_*`, `RESEND_*`, `FISCALAPI_*`, `OPENAI_*`, `ANTHROPIC_*`, `INNGEST_*`) al arrancar el proceso hijo de Next.
2. **Fixtures idempotentes y limpieza verificada:**
   - Crea una base desechable en Neon aislado (`ep-cold-morning-bewqoz3o`, baseline `0158`) mediante `createSalesRuntimeDatabase`.
   - Siembra dos empresas independientes (`CF04 Tenant 0` con 2 sucursales y `CF04 Tenant 1` con 1 sucursal), dos usuarios y dos cuentas de credenciales ejecutando `seed()` dos veces consecutivas (`onConflictDoNothing`) y verificando conteos exactos (2 empresas, 3 sucursales, 2 usuarios, 2 cuentas).
   - En `finally` cierra el servidor Next (`PID 22052`) y destruye base y rol efímeros; comprobación posterior de procesos confirmó ausencia del PID `22052`.
3. **Recorrido real sin mocks de auth ni API interna:**
   - `smoke: login UI, tenant API, SQL session and logout use real services` (`5.8s`): `GET /api/branches` anónimo → `401`; login vía formulario `/sign-in` (Better Auth real); `GET /api/branches` autenticado → `200` con exactamente las 2 sucursales de Tenant 0; oráculo SQL `sessions` = `1`; `POST /api/auth/sign-out` → `200`; `GET /api/branches` post-logout → `401`; oráculo SQL `sessions` = `0`.
   - `smoke: second tenant authenticates independently without seeing the first` (`2.7s`): login independiente de Tenant 1 en navegador limpio; `GET /api/branches` devuelve exclusivamente su sucursal sin ver las de Tenant 0; sesión SQL `1 → 0` tras `sign-out`.

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| ESLint del arnés | `node node_modules/eslint/bin/eslint.js playwright.faltantes.config.ts tests/support/faltantes-auth.ts tests/support/faltantes-fixtures.ts tests/e2e/faltantes-smoke.spec.ts` | exit 0 — **0 errores, 0 warnings** |
| Build de producción Next + TS | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | exit 0 — **472/472 páginas** (`BUILD_ID: PWbW1CYaxezEKnvljblb8`) |
| Smoke E2E integrado | `node --use-system-ca node_modules/@playwright/test/cli.js test --config playwright.faltantes.config.ts --project chromium --grep smoke` | exit 0 — **2/2 PASS** (`46.4s`, Next `PID 22052` en `127.0.0.1:51448`) |
| Limpieza de proceso Next | `Get-Process -Id 22052 -ErrorAction SilentlyContinue` | exit 0 — proceso ausente |

*Nota de entorno:* tanto `next build` (descarga de fuentes Google `Geist`/`Geist Mono`) como el smoke de Playwright (conexión WebSocket a Neon aislado `ep-cold-morning-bewqoz3o`) requirieron salida de red autorizada fuera del sandbox; la primera ejecución dentro del sandbox falló por bloqueo de red sin modificar el arnés.

## Límites

- La autenticación del servidor usa el límite actual del esquema de prueba (`owner` sobre la base desechable), mientras el escritor de ventas recibe LOGIN restringido; la migración global del runtime operativo a `pulso_app` (`NOBYPASSRLS`) permanece en `CF-40`.
- Inngest se mantiene en blanco en el smoke base y se activará explícitamente en los recorridos que invoquen jobs durables (`CF-12`, `CF-15`, `CF-25`–`CF-31`).
- No acredita los 8 perfiles ni las 239 filas funcionales; habilita su ejecución integrada en `CF-05` en adelante.
