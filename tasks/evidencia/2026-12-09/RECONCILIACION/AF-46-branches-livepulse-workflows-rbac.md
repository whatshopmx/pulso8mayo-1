# AF-46 — Empleados de sucursal, Live Pulse, Plantillas y Despachador de Workflows: RBAC, tenant y alcance

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `eec6a9cb`
- **Build aislado (`.worktrees/af04-validation`):** `fQ-1OAsbN3jNJZ29ZAYEX`

## Alcance (5 archivos)
1. `app/api/branches/[id]/employees/route.ts` — Agrega `requireAuth`, `BRANCH_EMPLOYEES_READ_ROLES` (`403` para `EMPLEADO`), `resolveBranchScope` y `assertBranchOfCompany(tenant.id, id)` (corrige IDOR cross-tenant donde se ignoraba `tenant.id`).
2. `app/api/group/live-pulse/route.ts` — Agrega `LIVE_PULSE_READ_ROLES` (`403` para `EMPLEADO`), rechaza consultas cross-branch en `BRANCH` scope (`403`) y valida `assertBranchOfCompany`.
3. `app/api/workflow-templates/route.ts` — Reemplaza `requireTenant()` plano por `requireTemplateAccess("create")` en `POST` y `requireTemplateAccess("read")` en `GET` (bloquea creación de plantillas por `EMPLEADO`/`READONLY`).
4. `app/api/workflow/route.ts` — Bloquea `READONLY` (`403`), exige `INCIDENT_WORKFLOW_ROLES` para flujos de incidentes, valida pertenencia al tenant de `incidentId` y `instanceId` vía `innerJoin(branches, ...)` (`eq(branches.companyId, auth.tenantId)` -> `404` fuera del tenant), valida `assertBranchOfCompany` en `handleClockInWorkflow` y elimina todos los `any`.
5. `tests/unit/security/af46-branches-livepulse-workflows-rbac.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af46-branches-livepulse-workflows-rbac.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af46-branches-livepulse-workflows-rbac.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `fQ-1OAsbN3jNJZ29ZAYEX`.

## Límites
- No sustituye `AF-05 / 01.06` (aceptación operativa) ni las puertas `RC-10..RC-20`.
