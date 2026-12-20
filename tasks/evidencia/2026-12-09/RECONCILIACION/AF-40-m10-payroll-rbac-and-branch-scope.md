# AF-40 — M10 Nómina: ABAC `payroll:read` (`SENSITIVE`) y propiedad de sucursal (`10.01`, `10.02`, `10.03`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `b0681c62`
- **Build aislado (`.worktrees/af04-validation`):** `w6hcogMsp_GBfZGvpLVJN`

## Alcance (4 archivos)
1. `app/api/payroll/route.ts` — Cambia `requirePermissionApi("reports", "read", { classification: "FINANCIAL" })` por `requirePermissionApi("payroll", "read", { classification: "SENSITIVE" })` para impedir que perfiles con `reports:read` sin permiso de nómina consulten corridas.
2. `app/api/payroll/export/route.ts` — Cambia `requirePermissionApi("reports", "read", ...)` por `requirePermissionApi("payroll", "read", { classification: "SENSITIVE", audit: { action: "EXPORT", req } })`.
3. `app/api/payroll/validate/route.ts` — Agrega `assertBranchOfCompany(ctx.userCompanyId, data.branchId)` cuando viene `branchId` (alineado con `payroll/run`).
4. `tests/unit/labor/m10-payroll-rbac-and-branch-scope.test.ts` — Regresión TDD para los 3 endpoints (3 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m10-payroll-rbac-and-branch-scope.test.ts` -> fallos esperados en todos los casos antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m10-payroll-rbac-and-branch-scope.test.ts tests/unit/payroll-payslips-api.test.ts` -> **10/10** pasan (`2` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 4 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `w6hcogMsp_GBfZGvpLVJN`.

## Límites
- Queda pendiente **AF-41** (cierre M10: `payroll/[id]/payslips` + contrato de `payroll-payslips-api.test.ts` + `assertBranchOfCompany` en `payroll/aguinaldo`), módulos M11+, `AF-05` y puertas `RC-10..RC-20`.
