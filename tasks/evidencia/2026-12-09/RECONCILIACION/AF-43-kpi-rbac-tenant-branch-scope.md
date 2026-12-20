# AF-43 — KPI & Gobernanza: RBAC, aislamiento cross-tenant y alcance de sucursal

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `9307fb98`
- **Build aislado (`.worktrees/af04-validation`):** `vovbF3eLu0AA6jyalOTPJ`

## Alcance (5 archivos)
1. `app/api/kpi/[id]/route.ts` — Agrega `KPI_WRITE_ROLES` (`SUPER_ADMIN | OWNER | ADMIN | GERENTE`, `403` para `EMPLEADO`/`SUPERVISOR`/`READONLY`) en `PUT`/`DELETE`, y valida pertenencia al tenant (`kpiService.getKpiById(id, user.companyId)` -> `404` si otro tenant) antes de `updateKpi`.
2. `app/api/kpi/alerts/[id]/route.ts` — Agrega `KPI_ALERT_WRITE_ROLES` (`SUPER_ADMIN | OWNER | ADMIN | GERENTE | SUPERVISOR`, `403` para `EMPLEADO`/`READONLY`) en `POST`/`PUT`, valida pertenencia al tenant vía join `kpiAlerts -> kpiDefinitions` (`eq(kpiDefinitions.companyId, user.companyId)`, `404` fuera del tenant) y valida `resolveBranchScope` cuando la alerta tiene `branchId`.
3. `app/api/kpi/alerts/route.ts` — Aplica `resolveBranchScope` + `assertBranchOfCompany` en `GET` (bloquea consultas de otra sucursal por `GERENTE`/`SUPERVISOR`).
4. `app/api/kpi/dashboard/route.ts` — Agrega `KPI_READ_ROLES` (`403` para `EMPLEADO`) y aplica `resolveBranchScope` + `assertBranchOfCompany` en `GET`.
5. `tests/unit/security/af43-kpi-rbac-tenant-branch-scope.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af43-kpi-rbac-tenant-branch-scope.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af43-kpi-rbac-tenant-branch-scope.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `vovbF3eLu0AA6jyalOTPJ`.

## Límites
- No acredita aceptación operativa ni sustituye `AF-05` ni las puertas `RC-10..RC-20`.
