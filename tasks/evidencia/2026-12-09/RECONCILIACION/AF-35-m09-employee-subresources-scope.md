# AF-35 — M09 People / Workforce: alcance de sucursal, tenant y RBAC salarial en subrecursos de empleado (`09.04`, `09.05`, `09.06`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `857168ec`
- **Build aislado (`.worktrees/af04-validation`):** `JTP-ojAEr-R0HbzKhCBA0`

## Alcance (5 archivos)
1. `app/api/employees/[id]/benefits/route.ts` — En `GET` y `POST` valida pertenencia del usuario objetivo al `companyId` del tenant (`404` si no existe) y aplica `resolveBranchScope` (`403` si `GERENTE`/`SUPERVISOR` consulta o registra prestaciones para otra sucursal); reemplaza lista de roles ad-hoc por `BENEFITS_WRITE_ROLES` tipado (`SUPER_ADMIN | OWNER | ADMIN | GERENTE`).
2. `app/api/employees/[id]/contracts/route.ts` — En `GET` exige `SALARY_VIEW_ROLES` (`SUPER_ADMIN | OWNER | ADMIN | GERENTE`) para consultar contratos/salarios de terceros (bloquea `SUPERVISOR`/`READONLY` que `assertFunctionalPermission` no filtraba), además de validar `users.companyId` y `resolveBranchScope`.
3. `app/api/employees/[id]/documents/route.ts` — En `GET` para terceros valida `users.companyId` y aplica `resolveBranchScope` (`403` entre sucursales, `404` fuera del tenant).
4. `app/api/employees/[id]/training/route.ts` — En `GET` y `POST` valida `users.companyId` y `resolveBranchScope`; reemplaza lista de roles ad-hoc por `TRAINING_WRITE_ROLES` tipado.
5. `tests/unit/labor/m09-employee-subresources-scope.test.ts` — Regresión TDD para los 4 endpoints (5 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-employee-subresources-scope.test.ts` -> 5 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-employee-subresources-scope.test.ts` -> **5/5** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `JTP-ojAEr-R0HbzKhCBA0`.

## Límites
- Cubre únicamente los subrecursos por `[id]` de empleados (`benefits`, `contracts`, `documents`, `training`). No acredita aceptación operativa ni los endpoints restantes de M09 (`search`, `audit`, `documents/expiring`, `lifecycle`, `analytics/employees`) ni `AF-05` / `RC-10..RC-20`.
