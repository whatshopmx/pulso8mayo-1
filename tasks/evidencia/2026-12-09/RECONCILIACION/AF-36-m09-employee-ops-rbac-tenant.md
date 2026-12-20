# AF-36 — M09 People / Workforce: RBAC, alcance de sucursal y aislamiento cross-tenant en búsqueda, auditoría, documentos por vencer y ciclo de vida (`09.07`, `09.08`, `09.09`)

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `20dcad13`
- **Build aislado (`.worktrees/af04-validation`):** `ded3poCUW2bX_XGXUEtiA`

## Alcance (5 archivos)
1. `app/api/employees/search/route.ts` — Agrega `EMPLOYEE_SEARCH_ROLES` (`403` para `EMPLEADO` en `GET`/`POST`/`DELETE`), aplica `resolveBranchScope` en `GET`, corrige join faltante con `users u` en el query de departamentos, añade `companyId` en `DELETE` de `savedSearches` y elimina `any` / símbolos muertos.
2. `app/api/employees/audit/route.ts` — Agrega `EMPLOYEE_AUDIT_READ_ROLES` en `GET` (`403` para `EMPLEADO`/`SUPERVISOR`) y `EMPLOYEE_AUDIT_WRITE_ROLES` en `POST` (`403` para `EMPLEADO`/`SUPERVISOR`/`READONLY`), y verifica que `userId` pertenezca a `auth.tenantId` antes de insertar (`404` fuera del tenant).
3. `app/api/employees/documents/expiring/route.ts` — Agrega `EXPIRING_DOCS_READ_ROLES` en `GET` (`403` para `EMPLEADO`) y `EXPIRING_DOCS_DISPATCH_ROLES` en `POST` (`403` para `EMPLEADO`/`SUPERVISOR`/`READONLY` evitando envío masivo de recordatorios).
4. `app/api/employees/lifecycle/route.ts` — Acota `GET` de `EMPLEADO` a su propio `userId` (`403` al consultar otro empleado), agrega `LIFECYCLE_WRITE_ROLES` en `POST`/`PATCH`/`DELETE`, valida pertenencia de `userId` al tenant en `POST` y refuerza `eq(employeeOnboarding.companyId, auth.tenantId)` en `PATCH` y `DELETE` (corrige IDOR cross-tenant en pasos y cancelación de onboarding).
5. `tests/unit/labor/m09-employee-ops-rbac-tenant.test.ts` — Regresión TDD para los 4 endpoints (5 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-employee-ops-rbac-tenant.test.ts` -> 5 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/m09-employee-ops-rbac-tenant.test.ts` -> **5/5** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `ded3poCUW2bX_XGXUEtiA`.

## Límites
- Cubre búsqueda, auditoría, documentos por vencer y ciclo de vida de M09. Queda pendiente el cierre de M09 (**AF-37**: `employees/create`, `employees/contracts/[id]`, `analytics/employees`), módulos siguientes (M10+), `AF-05` y puertas `RC-10..RC-20`.
