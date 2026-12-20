# AF-37 — M09 People / Workforce (cierre M09): RBAC en alta y analítica de personal + alcance de sucursal en contratos (`09.10`, `09.11`, `09.12`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `606f7337`
- **Build aislado (`.worktrees/af04-validation`):** `O0C8eDVkSHH6dVQP8cNpR`

## Alcance (4 archivos)
1. `app/api/employees/create/route.ts` — Agrega verificación de rol base `hasPermission(role, 'users', 'create')` (`403` para `EMPLEADO`/`SUPERVISOR`/`READONLY` que `assertFunctionalPermission` no bloqueaba) y limpia `error: any`.
2. `app/api/employees/contracts/[id]/route.ts` — Aplica `resolveBranchScope` para `GERENTE` verificando `contract.branchId` (o `users.branchId` del titular dentro del tenant) antes de permitir editar `baseSalaryCents`/`effectiveSalaryCents` (`403` entre sucursales).
3. `app/api/analytics/employees/route.ts` — Agrega `EMPLOYEE_ANALYTICS_READ_ROLES` (`403` para `EMPLEADO`) y reemplaza `any[]` por `SQL[]`.
4. `tests/unit/labor/m09-closure-create-contract-analytics.test.ts` — Regresión TDD para los 3 endpoints (3 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-closure-create-contract-analytics.test.ts` -> 3 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** Regresión completa M09 (`m09-performance-rbac-idor.test.ts`, `m09-employee-subresources-scope.test.ts`, `m09-employee-ops-rbac-tenant.test.ts`, `m09-closure-create-contract-analytics.test.ts`) -> **17/17** pasan (`4` archivos).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 4 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `O0C8eDVkSHH6dVQP8cNpR`.

## Cierre de M09 y límites
- Con `AF-34`–`AF-37` quedan cerrados los frentes HTTP de desempeño, subrecursos de empleado, búsqueda, auditoría, documentos por vencer, ciclo de vida, alta, compensación de contratos y analítica de personal de M09.
- No acredita aceptación operativa ni sustituye `AF-05` ni las puertas `RC-10..RC-20`.
