# AF-22 — Días festivos y caja chica: RBAC y pertenencia de sucursal (`06.07`, `06.08`, `06.09`)

- **Commit código/pruebas:** `47f340b3` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `-XeNUxg_krWQVvt3LB-wq`
- **Alcance (5 archivos):**
  1. `app/api/holidays/route.ts`
  2. `app/api/holidays/sync-official/route.ts`
  3. `app/api/petty-cash/transactions/route.ts`
  4. `app/api/petty-cash/consolidado/route.ts`
  5. `tests/unit/labor/holidays-and-petty-cash-access.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/labor/holidays-and-petty-cash-access.test.ts` -> **4 fallan / 0 pasan**:
- `POST` y `DELETE /api/holidays` devolvían `201`/`200` para usuarios `EMPLEADO` y `READONLY` (solo validaban `requireTenant()` sin RBAC).
- `POST /api/holidays/sync-official` devolvía `200` para usuarios `EMPLEADO` y `READONLY`.
- `GET /api/petty-cash/transactions` y `GET /api/petty-cash/consolidado` usaban `withTenantAuth` sin RBAC (`EMPLEADO` recibía `200`) y no validaban pertenencia de sucursal con `assertBranchOfCompany`.

## Cambios aplicados

- **`/api/holidays` y `/api/holidays/sync-official`:** exige `requireAuth()` y `HOLIDAY_WRITE_ROLES` (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `GERENTE`) en `POST` y `DELETE`, rechazando `EMPLEADO`, `READONLY` y `SUPERVISOR` con `403`.
- **`/api/petty-cash/transactions` y `/api/petty-cash/consolidado`:** cambia a `withRoleAuth(PETTY_CASH_READ_ROLES, ...)` bloqueando `EMPLEADO` con `403` y valida `assertBranchOfCompany(auth.tenantId, scope.branchId)` cuando `scope.kind === "BRANCH"`.

## Verificación (GREEN)

- **Vitest:** `4/4` pasan en `tests/unit/labor/holidays-and-petty-cash-access.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=-XeNUxg_krWQVvt3LB-wq`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
