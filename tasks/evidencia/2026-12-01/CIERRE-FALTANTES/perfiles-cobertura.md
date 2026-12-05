# CF-05.g — Inventario de cobertura de rutas funcionales (Finanzas, Compras, RH)

Fecha: 2026-12-04. Base: `73d963d4` (`chore/faltantes-acceptance`) + `tests/unit/security/functional-route-coverage.test.ts`.
Estado: **CERRADO `[x]`** (2026-12-04: los 8 lotes hijos `CF-05.g1`–`CF-05.g8` verificados; **127/127 rutas funcionales cubiertas, 0 pendientes**). `CF-05` padre permanece abierto `[ ]` hasta ejecutar la aceptación con `OWNER` y `OPERACIONES`.

## Fotografía exacta del inventario (127 rutas API)

| Dominio | Total rutas | Explícitas (`CF-05.c/d/e`) | Con `requirePermissionApi` (ABAC) | Pendientes (heredan `ADMIN`) |
|---|---:|---:|---:|---:|
| **FINANZAS** (`finance/*`, `budgets`, `expenses/*`, `cost-centers`) | 82 | 28 | 54 | 0 |
| **COMPRAS** (`inventory/{purchase-orders,suppliers,receiving,invoices}/*`) | 14 | 14 | 0 | 0 |
| **RH / NÓMINA** (`employees/*`, `payroll/*`, `vacations/*`, `leave/*`, `overtime/*`, `labor/*`) | 31 | 25 | 6 | 0 |
| **TOTAL** | **127** | **67** | **60** | **0** |

## Rutas ya certificadas con E2E real (`CF-05.c/d/e`)

1. `app/api/budgets/route.ts` (`FINANZAS`)
2. `app/api/inventory/purchase-orders/route.ts` (`COMPRAS` / `FINANZAS` lectura)
3. `app/api/inventory/purchase-orders/[id]/route.ts` (`COMPRAS` crear/editar/enviar vs `FINANZAS` aprobar)
4. `app/api/employees/route.ts` (`RH`)
5. `app/api/employees/[id]/route.ts` (`RH` + autoservicio propio separado)

## Lotes hijos propuestos para cerrar CF-05.g (sin exceder 5 archivos por unidad de alto impacto)

- [x] **`CF-05.g1` — Conectar `loadPersistedFunctionalProfile` en `requirePermissionApi` (`lib/rbac/abac.ts`):** completado el 2026-12-04. `resolveServerFunctionalProfile` consulta `user_functional_profiles` en PostgreSQL para `ADMIN` sin `functionalProfile` en sesión en `requirePermissionApi`, `requireFunctionalPermissionApi` y `buildAccessContext` (validando formato UUID en `lib/api/with-auth.ts`). **Cubre las 47 rutas ABAC** (41 Finanzas + 6 Nómina): `COMPRAS` y `RH` quedan bloqueados (`403 functional-profile-financial-denied`) en todas las rutas ABAC `FINANCIAL`, y `FINANZAS`/`COMPRAS` quedan bloqueados (`403 functional-profile-sensitive-denied`) en rutas ABAC `SENSITIVE` (`/api/payroll/export`).
  - *Hallazgo registrado para seguimiento:* 3 rutas de nómina (`payroll/run`, `payroll/aguinaldo`, `payroll/validate`) conservan `classification: "FINANCIAL"` heredado de Sprint 2; deberán alinearse a `("payroll", ..., { classification: "SENSITIVE" })` dentro de `CF-05.g8` para permitir su ejecución directa con perfil `RH`.
  - *Verificación `CF-05.g1`:* `functional-profiles-enforcement.test.ts` (**6/6 PASS**), `tests/unit/executive/` (**15/15 PASS**), suite RBAC completa (**17/17 archivos, 189 passed | 1 todo**), ESLint (**0 errores, 0 warnings**) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g2` — Compras: proveedores y sugerencias/precios** (`suppliers/*`, `purchase-orders/price-check`, `purchase-orders/suggestions` — 7 rutas, completado el 2026-12-04): migradas a `requireTenantAuth()` + `hasFunctionalActorPermission`; `FINANZAS`/`RH` bloqueados `403` en todas las rutas de proveedores, `COMPRAS` bloqueado `403` en `DELETE` de proveedores, y `RH` bloqueado `403` en `price-check`/`suggestions`. Ratchet de Compras bajó de `12 → 5` pendientes (`9/14` explícitas).
  - *Verificación `CF-05.g2`:* `cf05g2-compras-suppliers-auth.test.ts` + `functional-route-coverage.test.ts` (**5/5 PASS**), ESLint (**0 errores**, 2 warnings preexistentes) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g3` — Compras: recepción y facturas CxP** (`inventory/receiving`, `inventory/invoices/*` — 5 rutas, completado el 2026-12-04): migradas a `requireTenantAuth()` + `hasFunctionalActorPermission`; `receiving` y asociación 3-way solo `COMPRAS`, `invoices/upload` solo `COMPRAS`, `GET invoices` para `COMPRAS`/`FINANZAS` (bloqueado `RH`), y `approve-exception` exclusivo de `FINANZAS` (`403` a `COMPRAS`/`RH`, SoD 3-Way Match). **Dominio COMPRAS al 100 % (`14/14` explícitas, `0` pendientes).**
  - *Verificación `CF-05.g3` (Checkpoint `CF-05.g1/g2/g3`):* `cf05g3-compras-receiving-invoices-auth.test.ts` + `functional-route-coverage.test.ts` (**5/5 PASS**), ESLint (**0 errores**, 1 warning preexistente) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g4` — Finanzas: gastos y aprobaciones de gasto** (`expenses/*` — 8 rutas, completado el 2026-12-04): guardias `hasFunctionalActorPermission` en `expenses`, `[id]/approve`, `[id]/pay` (`treasury:execute_payment`), `[id]/reschedule`, `approvals`, `budget-consumption` (`budgets:read`), `evidence` y `reject`. `FINANZAS` permitido; `COMPRAS`, `RH` e inválidos bloqueados `403`. Finanzas baja de `40 → 32` pendientes (`50/82` cubiertas entre explícitas y ABAC).
  - *Verificación `CF-05.g4`:* `cf05g4-finanzas-expenses-auth.test.ts` + `functional-route-coverage.test.ts` (**4/4 PASS**), ESLint (**0 errores, 0 warnings**) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g5` — Finanzas: pagos, centros de costo, P&L congelado/centros y períodos** (`payment-requests`, `cost-centers`, `pnl/cost-centers`, `pnl/frozen`, `periods` — 5 rutas, completado el 2026-12-04): guardias funcionales aplicados; `FINANZAS` permitido en las 5 rutas, `COMPRAS` limitado solo a `GET cost-centers` (`403` en el resto) y `RH`/inválidos bloqueados `403` en todas. Además `requireTenantAuth` (`lib/api/with-auth.ts`) limita la consulta `user_functional_profiles` a actores `ADMIN`. Finanzas baja de `32 → 27` pendientes (`55/82` cubiertas).
  - *Verificación `CF-05.g5`:* `cf05g5-finanzas-core-auth.test.ts` + `per01-eight-profiles-v3.test.ts` + `functional-route-coverage.test.ts` (**5/5 PASS**), ESLint (**0 errores, 0 warnings**) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g6` — Finanzas: contabilidad, comisiones, payees e indicadores** (14 rutas explícitas con `assertFunctionalPermission` en `lib/api/with-auth.ts` + 13 rutas `finance/accounting/*` ya cubiertas vía `journalPrincipal` -> `requirePermissionApi("accounting", action, { classification: "FINANCIAL" })`, completado el 2026-12-04): cubiertas `payees/*` (3), `expense-invoices/*` (3), `approvals/inbox`, `aggregator-settlements`, `cash-flow/assumptions`, `channel-imports`, `commission-rates`, `commissions`, `indicators` y `labor-cost`. `FINANZAS` permitido; `COMPRAS`, `RH`, perfil inválido y `null` reciben `403` en las 14 rutas. **Dominio FINANZAS al 100 % (`82/82`: `28` explícitas + `54` ABAC, `0` pendientes).**
  - *Verificación `CF-05.g6` (Checkpoint `CF-05.g4/g5/g6`):* `cf05g6-finanzas-remaining-auth.test.ts` + `functional-route-coverage.test.ts` (**4/4 PASS**), ESLint (**0 errores, 0 warnings**) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g7` — RH: expedientes secundarios** (`employees/{audit,create,lifecycle,search,documents/expiring,contracts/[id],[id]/benefits,[id]/contracts,[id]/documents,[id]/training}` — 10 rutas, completado el 2026-12-04): migradas a `requireTenantAuth`/`withTenantAuth` + `assertFunctionalPermission`; `RH` permitido en todas, `FINANZAS`/`COMPRAS`/inválidos/`null` bloqueados `403` en expedientes de terceros y listados corporativos, y autoservicio propio preservado en `GET employees/[id]/{benefits,contracts,documents,training}`. RH baja de `23 → 13` pendientes (`18/31` cubiertas entre explícitas y ABAC).
  - *Verificación `CF-05.g7`:* `cf05g7-rh-employees-auth.test.ts` + `functional-route-coverage.test.ts` (**4/4 PASS**), ESLint (**0 errores**) y `tsc --noEmit` global (**exit 0, 0 errores**).
- [x] **`CF-05.g8` — RH: vacaciones, permisos, horas extra, descansos y alineación de nómina `SENSITIVE`** (`vacations/*` (3), `leave/*` (3), `overtime/*` (3), `labor/*` (4) + `payroll/{run,aguinaldo,validate}` alineados a `("payroll", "read"|"create", { classification: "SENSITIVE" })`, completado el 2026-12-04): guardias funcionales aplicados en las 13 rutas (preservando autoservicio propio cuando `userId === auth.user.id`); `RH` permitido y `FINANZAS`/`COMPRAS`/inválidos/`null` bloqueados `403`. **Dominio RH/NÓMINA al 100 % (`31/31`: `25` explícitas + `6` ABAC, `0` pendientes) y cobertura global `127/127` (`0` pendientes en los 3 dominios).**
  - *Verificación `CF-05.g8` (Cierre `CF-05.g`):* `cf05g8-rh-labor-payroll-auth.test.ts` + `functional-route-coverage.test.ts` + `aguinaldo-api.test.ts` + `payroll-authorization.test.ts` + `leave-requests-route.test.ts` + `session-scope.test.ts` (**6/6 archivos, 49/49 PASS**), ESLint (**0 errores**) y `tsc --noEmit` global (**exit 0, 0 errores**).

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Guardia ratchet de cobertura | `node node_modules/vitest/vitest.mjs run tests/unit/security/functional-route-coverage.test.ts --maxWorkers=1` | Verificada en esta sesión (2/2 PASS) |
| ESLint | `node node_modules/eslint/bin/eslint.js tests/unit/security/functional-route-coverage.test.ts` | Verificada en esta sesión (0 errores, 0 warnings) |

## Límites

- Este documento y el test `functional-route-coverage.test.ts` establecen el inventario exacto y el mecanismo anti-regresión (ratchet) para impedir que nuevas rutas hereden `ADMIN` sin control.
- `CF-05.g` queda **cerrado `[x]`** con ratchet en cero pendientes (`FINANZAS=0`, `COMPRAS=0`, `RH=0`). `CF-05` padre permanece **abierto `[ ]`** hasta ejecutar la aceptación final con `OWNER` y `OPERACIONES`.
