# AF-41 — M10 Nómina (cierre M10): `payroll:read` (`SENSITIVE`) en recibos y propiedad de sucursal en aguinaldo (`10.04`, `10.05`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `ec0e8d99`
- **Build aislado (`.worktrees/af04-validation`):** `cwjbeppfFbEVlKGriHJpa`

## Alcance (4 archivos)
1. `app/api/payroll/[id]/payslips/route.ts` — Cambia `requirePermissionApi("reports", "read", { classification: "FINANCIAL" })` por `requirePermissionApi("payroll", "read", { classification: "SENSITIVE" })`, cerrando el último endpoint de nómina que aceptaba `reports:read` genérico.
2. `tests/unit/payroll-payslips-api.test.ts` — Actualiza la expectativa del contrato `OPS-02.nomina.B.3` al permiso `payroll:read` (`SENSITIVE`).
3. `app/api/payroll/aguinaldo/route.ts` — Agrega `assertBranchOfCompany(ctx.userCompanyId, branchId)` en `GET` (preview) y `POST` (ejecución) antes de invocar `previsualizarAguinaldo`/`executeAguinaldoRun`.
4. `tests/unit/labor/m10-aguinaldo-branch-scope.test.ts` — Regresión TDD para `GET` y `POST /api/payroll/aguinaldo` con sucursal ajena (2 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m10-aguinaldo-branch-scope.test.ts` -> 2 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** Regresión completa M10 (`m10-payroll-rbac-and-branch-scope.test.ts`, `m10-aguinaldo-branch-scope.test.ts`, `payroll-payslips-api.test.ts`) -> **12/12** pasan (`3` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 4 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `cwjbeppfFbEVlKGriHJpa`.

## Cierre de M10 y límites
- Con `AF-40`–`AF-41` todos los endpoints de `app/api/payroll/*` (`route`, `run`, `validate`, `export`, `[id]/payslips`, `aguinaldo`) operan bajo `payroll:*` (`SENSITIVE`) y validan propiedad de sucursal con `assertBranchOfCompany`.
- No acredita timbrado fiscal en vivo ni sustituye `AF-05` ni las puertas `RC-10..RC-20`.
