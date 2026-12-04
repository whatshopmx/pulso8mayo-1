# CF-05.d — Recorrido de Compras (`COMPRAS` vs denegaciones `FINANZAS`/`RH` y separación crear/aprobar/pagar)

Fecha: 2026-12-04. Base: `73d963d4` (`chore/faltantes-acceptance`) + `app/api/inventory/purchase-orders/route.ts` + `app/api/inventory/purchase-orders/[id]/route.ts` + `tests/e2e/faltantes-compras-profile.spec.ts`.
Build verificado: Next.js `16.1.6` (Turbopack + TypeScript), `BUILD_ID: FXJreGOvNETRTujclCTO7` (**472/472 páginas**, exit 0).
Estado: **aceptado en recorrido integrado real (V2/V3)** sobre `/dashboard/inventory/purchase-orders` y `/api/inventory/purchase-orders` (`GET`, `POST`, `[id]` `GET`/`PATCH`). No declara cerradas las demás rutas de abastecimiento ni el padre `CF-05` (pendientes `CF-05.e/f/g`).

## Cambios de aplicación

1. **Separación de lectura y creación en `app/api/inventory/purchase-orders/route.ts`:**
   - Migrado a `requireTenantAuth()` (carga `functionalProfile` persistido desde `user_functional_profiles`, nunca desde cabeceras/cookies).
   - `GET`: exige `purchase-orders:read` cuando el `ADMIN` porta perfil funcional (`COMPRAS` y `FINANZAS` permitidos; `RH` rechazado `403`).
   - `POST`: exige `purchase-orders:create` (`COMPRAS` permitido; `FINANZAS` y `RH` rechazados `403` sin crear documentos).
2. **Separación crear / editar / aprobar en `app/api/inventory/purchase-orders/[id]/route.ts`:**
   - Migrado a `requireTenantAuth()`.
   - `PATCH { action: 'approve' | 'reject' }`: exige `purchase-orders:approve` (`FINANZAS` permitido; `COMPRAS` y `RH` rechazados `403`).
   - `PATCH { action: 'submit' | 'send' | 'close' | 'cancel' }` y edición de partidas/campos: exige `purchase-orders:submit` / `update` (`COMPRAS` permitido; `FINANZAS` y `RH` rechazados `403`).

## Recorrido integrado comprobado (Next producción + Chromium + Better Auth + Neon aislado)

| Caso E2E | Resultado | Oráculo y efectos |
|---|---|---|
| `COMPRAS` Empresa A (crear/consultar OC, sin aprobar ni pagar) | **PASS** (23.4 s) | Login real `/sign-in`; `POST /api/inventory/purchase-orders` → `201`; oráculo SQL `purchase_orders` = 1 (`status = 'DRAFT'`, `approved_by = null`); `/dashboard/inventory/purchase-orders` muestra la OC; `PATCH { action: 'approve' }` → `403` (estado intacto en SQL); `GET /api/budgets` → `403`. |
| `FINANZAS` y `RH` Empresa A (denegación cruzada) | **PASS** (6.4 s) | Incluso enviando cabeceras manipuladas `x-functional-profile: COMPRAS` y `x-user-role: OWNER`: `FINANZAS` recibe `403` en `POST` y `PATCH` de edición pero conserva `GET` (`200`); `RH` recibe `403` en `GET`, `POST` y `PATCH approve`; oráculo SQL confirma conteo `1` y estado `DRAFT` intacto. |
| `COMPRAS` Empresa B (aislamiento entre empresas) | **PASS** (14.2 s) | Login real en Empresa B; `GET /api/inventory/purchase-orders` devuelve `0` registros y `GET /api/inventory/purchase-orders/[id]` de Empresa A devuelve `404`. |

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| ESLint CF-05.d | `node node_modules/eslint/bin/eslint.js app/api/inventory/purchase-orders/route.ts app/api/inventory/purchase-orders/[id]/route.ts tests/e2e/faltantes-compras-profile.spec.ts` | exit 0 — **0 errores, 0 warnings** |
| Build de producción Next + TS | `$env:NODE_OPTIONS='--max-old-space-size=6144'; node node_modules/next/dist/bin/next build` | exit 0 — **472/472 páginas** (`BUILD_ID: FXJreGOvNETRTujclCTO7`) |
| E2E real Chromium (`CF-05.d`) | `node --use-system-ca node_modules/@playwright/test/cli.js test tests/e2e/faltantes-compras-profile.spec.ts --config playwright.faltantes.config.ts --project=chromium` | exit 0 — **3/3 PASS** (`1.3m`, Next `PID 12612` en `127.0.0.1:64094`) |
| Limpieza de proceso y BD | `Get-Process -Id 12612 -ErrorAction SilentlyContinue` + `database.close()` en `finally` | exit 0 — proceso ausente y base desechable eliminada |

## Límites

- Acredita el recorrido representativo de órdenes de compra (`/dashboard/inventory/purchase-orders` + `/api/inventory/purchase-orders` y `[id]`) con persistencia real en `user_functional_profiles` en entorno aislado.
- Las rutas restantes de abastecimiento (`/api/inventory/suppliers`, `/api/inventory/receiving`, `/api/inventory/invoices`, etc.) se inventarían y cubren en `CF-05.g`.
