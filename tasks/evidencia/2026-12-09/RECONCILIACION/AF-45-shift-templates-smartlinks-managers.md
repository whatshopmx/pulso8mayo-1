# AF-45 — Plantillas de turno, generación de Smart Links y gerentes de sucursal: RBAC, tenant y alcance

- **Rama:** `chore/consolidado-reconciliacion-20261210`
- **Commit código/pruebas:** `db43c098`
- **Build aislado (`.worktrees/af04-validation`):** `cCy5xQzPqGxwb1aqFC8fm`

## Alcance (5 archivos)
1. `app/api/shift-templates/route.ts` — Agrega `requireAuth`, `SHIFT_TEMPLATE_WRITE_ROLES` (`403` a `EMPLEADO`/`READONLY`), `resolveBranchScope` + `assertBranchOfCompany` en `GET`/`POST`/`DELETE`, y valida `companyId` en `DELETE` (corrige IDOR cross-tenant).
2. `app/api/shift-templates/generate/route.ts` — Agrega `SHIFT_GENERATE_ROLES`, exige `shiftTemplates.companyId === tenant.id` (`404` fuera del tenant), valida `resolveBranchScope` y verifica que todos los `userIds` pertenezcan a `tenant.id` antes de generar turnos masivos.
3. `app/api/smart-links/generate/route.ts` — Reemplaza autenticación plana por `requireExecutionAccess("update")`, valida existencia en `workflowInstances` (`404`) y ejecuta `assertExecutionInScope(actor, instance)` antes de emitir tokens de ejecución pública.
4. `app/api/branches/managers/route.ts` — Agrega `requireAuth`, `BRANCH_MANAGERS_READ_ROLES` (`403` para `EMPLEADO`), `resolveBranchScope` y `assertBranchOfCompany`.
5. `tests/unit/security/af45-shift-templates-smartlinks-managers.test.ts` — Regresión TDD para los 4 endpoints (4 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af45-shift-templates-smartlinks-managers.test.ts` -> 4 fallos / 0 pasan antes del endurecimiento.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/security/af45-shift-templates-smartlinks-managers.test.ts` -> **4/4** pasan (`1` archivo).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **Build + TypeScript (`.worktrees/af04-validation`):** `Compiled successfully`, TypeScript y 494 páginas generadas sin errores. `BUILD_ID`: `cCy5xQzPqGxwb1aqFC8fm`.

## Límites
- No sustituye `AF-05 / 01.06` (aceptación operativa) ni las puertas `RC-10..RC-20`.
