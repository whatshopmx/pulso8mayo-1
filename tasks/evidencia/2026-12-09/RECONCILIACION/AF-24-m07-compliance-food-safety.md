# AF-24 / CP-AF-24 — Food Safety, calidad y cumplimiento (M07): aislamiento multi-tenant, RBAC y alcance por sucursal (`07.01`, `07.02`, `07.03`)

- **Commit código/pruebas:** `ff9e0f41` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `zBsaqcTQMblM98pDBDoUs`
- **Alcance (5 archivos):**
  1. `app/api/analytics/labor-compliance/route.ts`
  2. `app/api/analytics/compliance/trends/route.ts`
  3. `app/api/compliance-services/route.ts`
  4. `app/api/analytics/temperature-monitoring/route.ts`
  5. `tests/unit/compliance/m07-compliance-and-food-safety-scope.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/compliance/m07-compliance-and-food-safety-scope.test.ts` -> **4 fallan / 0 pasan**:
- `GET /api/analytics/labor-compliance` obtenía `tenant.id` pero nunca lo aplicaba a `shiftSessions` ni `plannedShifts` (fuga global cross-tenant), carecía de RBAC (`EMPLEADO` recibía `200`) y no aplicaba `resolveBranchScope` ni `assertBranchOfCompany`.
- `GET /api/analytics/compliance/trends` carecía de RBAC y `resolveBranchScope`, aceptaba `branchId` arbitrario, incluía un fallback peligroso a `firstCompany` para sesiones sin `companyId`, y consultaba deadlines/alertas/breakdown con `branchIds` en lugar de `filterBranchIds`.
- `GET` y `POST /api/compliance-services` carecían de RBAC (`EMPLEADO`/`READONLY` podían consultar/crear servicios NOM-251) y de `resolveBranchScope`/`enforceBranchScope`/`assertBranchOfCompany`.
- `GET /api/analytics/temperature-monitoring` carecía de RBAC (`EMPLEADO` recibía `200`).

## Cambios aplicados

- **`labor-compliance`:** exige `COMPLIANCE_READ_ROLES`, `resolveBranchScope`, `assertBranchOfCompany` y acotación estricta por `tenant.id` en `shiftSessions` (`inArray`) y `plannedShifts` (`eq(plannedShifts.companyId, tenant.id)`).
- **`compliance/trends`:** exige `COMPLIANCE_READ_ROLES`, elimina el fallback a `firstCompany`, aplica `resolveBranchScope` y acota todas las consultas (tendencias, scorecards, deadlines, alertas, breakdown) a `filterBranchIds`.
- **`compliance-services`:** exige `COMPLIANCE_READ_ROLES` en `GET`, `COMPLIANCE_WRITE_ROLES` en `POST`, y `resolveBranchScope`/`enforceBranchScope` + `assertBranchOfCompany`.
- **`temperature-monitoring`:** exige `COMPLIANCE_READ_ROLES` y `resolveBranchScope` fail-closed.
- Se limpiaron 16 advertencias preexistentes de ESLint (`no-explicit-any` / `no-unused-vars`) en los 3 archivos de analítica.

## Verificación (GREEN)

- **Vitest:** `4/4` pasan en `tests/unit/compliance/m07-compliance-and-food-safety-scope.test.ts`.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=zBsaqcTQMblM98pDBDoUs`).

## Checkpoint CP-AF-24 (AF-22, AF-23, AF-24)

- **AF-22 (`47f340b3`):** festivos y caja chica, 4/4 unitarias, build `-XeNUxg_krWQVvt3LB-wq`.
- **AF-23 (`20ec5c21`):** cierre M06 (recordatorios de descansos, salida de emergencia, despacho de notificaciones), 4/4 unitarias, build `jsrT4dGxLK0uUoMy2a3ap`.
- **AF-24 (`ff9e0f41`):** M07 compliance y temperatura, 4/4 unitarias, build `zBsaqcTQMblM98pDBDoUs`.
- **Límites:** evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
