# CF-05.c — Recorrido financiero completo (`FINANZAS` vs denegaciones `COMPRAS`/`RH`)

Fecha: 2026-12-02. Base: `73d963d4` (`chore/faltantes-acceptance`) + `lib/api/with-auth.ts` + `app/api/budgets/route.ts` + `tests/e2e/faltantes-finanzas-profile.spec.ts`.
Build verificado: Next.js `16.1.6` (Turbopack + TypeScript), `BUILD_ID: z0Yj7NccWAcSKetMIkSdW` (**472/472 páginas**, exit 0).
Estado: **aceptado en recorrido integrado real (V2/V3)** sobre `/dashboard/budgets` y `GET`/`PUT /api/budgets`. No declara cerradas las demás rutas financieras ni el padre `CF-05` (pendientes `CF-05.d/e/f/g`).

## Cambios de aplicación

1. **Carga de perfil persistido en `lib/api/with-auth.ts`:**
   - `loadPersistedFunctionalProfile(userId, companyId)` consulta directamente `user_functional_profiles` en PostgreSQL (nunca cabeceras, cookies ni payload del cliente) y adjunta `functionalProfile` en `requireTenantAuth()`.
   - Ante bases aún sin migrar (`42P01`), retorna `undefined` sin degradar a privilegios superiores.
2. **Separación funcional en `app/api/budgets/route.ts`:**
   - `GET /api/budgets`: usa `hasActorPermission({ role, functionalProfile }, "financial-summary", "read")`. Permite `FINANZAS` y rechaza `COMPRAS`/`RH` con `403` antes de consultar BD.
   - `PUT /api/budgets`: usa `hasFunctionalActorPermission({ role, functionalProfile }, "budgets", "update")` cuando el actor `ADMIN` porta perfil funcional, rechazando `COMPRAS`/`RH` y perfiles inválidos con `403` sin escribir en `branch_budgets`.

## Recorrido integrado comprobado (Next producción + Chromium + Better Auth + Neon aislado)

| Caso E2E | Resultado | Oráculo y efectos |
|---|---|---|
| `FINANZAS` Empresa A (UI + API + persistencia) | **PASS** (23.8 s) | Login real `/sign-in`; `/dashboard/budgets` muestra `Sucursal Norte A` y `Sucursal Sur A` (0 de Empresa B); `PUT /api/budgets` persiste `1_250_000` centavos (`$12,500.00`) verificado en SQL `branch_budgets` y visible tras `page.reload()`; filtro por sucursal devuelve solo `branchA2`; escritura cruzada a Empresa B rechazada `400` con `null` en SQL. |
| `COMPRAS` y `RH` Empresa A (denegación cruzada) | **PASS** (5.9 s) | Login real independiente; incluso enviando cabeceras manipuladas `x-functional-profile: FINANZAS` y `x-user-role: OWNER`, reciben `403` en `GET` (sin `rows`) y `403` en `PUT`; oráculo SQL confirma `branch_budgets.amount === 1_250_000` intacto. |
| `FINANZAS` Empresa B (aislamiento entre empresas) | **PASS** (3.4 s) | Login real en Empresa B; `GET /api/budgets` devuelve exclusivamente `Sucursal Unica B` sin fuga de Empresa A. |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Regresión unitaria budgets | `node node_modules/vitest/vitest.mjs run tests/unit/budgets/budgets-auth.test.ts --maxWorkers=1` | exit 0 — **9/9 PASS** |
| ESLint CF-05.c | `node node_modules/eslint/bin/eslint.js lib/api/with-auth.ts app/api/budgets/route.ts tests/e2e/faltantes-finanzas-profile.spec.ts` | exit 0 — **0 errores, 0 warnings** |
| Build de producción Next + TS | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | exit 0 — **472/472 páginas** (`BUILD_ID: z0Yj7NccWAcSKetMIkSdW`) |
| E2E real Chromium (`CF-05.c`) | `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-finanzas-profile.spec.ts --config playwright.faltantes.config.ts --project=chromium` | exit 0 — **3/3 PASS** (`57.6 s`, Next `PID 20684` en `127.0.0.1:58485`) |
| Limpieza de proceso y BD | `Get-Process -Id 20684 -ErrorAction SilentlyContinue` + `database.close()` en `finally` | exit 0 — proceso ausente y base desechable eliminada |

## Límites y rutas pendientes

- Este incremento acredita el recorrido representativo de presupuestos (`/dashboard/budgets` + `GET`/`PUT /api/budgets`) con persistencia real en `user_functional_profiles` en entorno aislado.
- Las rutas financieras adicionales (`/api/finance/bank-accounts`, `/api/finance/payment-requests`, `/api/expenses`, `/api/finance/pnl/*`, `/api/finance/treasury/*`) se inventarían y cubren en `CF-05.g` (y la migración formal de `user_functional_profiles` en el paquete operativo `CF-40`).
- **Checkpoint `CF-05.a/b/c`:** contrato puro (`9/9`), enforcement común (`5/5` + `16/16` RBAC / `182 passed`), build de producción (`472/472`) y primer recorrido financiero real (`3/3` E2E Chromium + Neon aislado) cerrados en verde.
