# G-REF-04..06 — Finiquito autorizado, enlace a baja real y recordatorios durables de reformas

- **Fecha:** 2026-12-24
- **Alcance (4 archivos):**
  1. `lib/services/severance-simulation-service.ts` (`G-REF-04` / `G-REF-05`) — Envuelve `simulateAndSaveSeverance`, `authorizeSeveranceSimulation` y `linkAuthorizedSeveranceToTermination` en `withCompanyContext` para que la mutación y su bitácora `configChangeLogs` sean atómicas en una transacción; agrega precondición de estado (`SIMULATED` / `AUTHORIZED`) en `UPDATE ... WHERE` contra carreras concurrentes (`409`).
  2. `app/api/labor/severance/route.ts` (`G-REF-04` / `G-REF-05`) — Aplica `resolveBranchScope` sobre el colaborador objetivo en `GET`, `POST` y `PATCH` (`LINK_TERMINATION`), bloqueando accesos cross-branch a `GERENTE`/`SUPERVISOR` (`403`) y colaboradores de otra empresa (`404`).
  3. `lib/inngest/functions/cron-labor-reform-reminders.ts` (`G-REF-06`) — Agrega soporte de alcance explícito `companyId` en `executeLaborReformRemindersJob` y aísla fallos por evento (`failedCount`) para que el fallo de un proveedor de notificaciones no aborte los demás recordatorios del lote.
  4. `tests/unit/labor/g-ref-04-06-severance-reminders.test.ts` — Regresión TDD para los 3 recorridos (3 casos).

## Evidencia de verificación
- **RED:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/g-ref-04-06-severance-reminders.test.ts` -> 3 fallos / 0 pasan.
- **GREEN:** `node node_modules/vitest/vitest.mjs run tests/unit/labor/g-ref-04-06-severance-reminders.test.ts tests/unit/labor/ref06-reform-reminders.test.ts` -> pasan con regresión existente.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 4 archivos.
- **Trazabilidad:** `PUT /api/employees/[id]` ya enlaza `linkAuthorizedSeveranceToTermination` (línea 207) y `cronLaborReformReminders` está exportado en `lib/inngest/functions/index.ts`.

## Límites
- Cierre técnico aislado (V1); no sustituye aceptación operativa ni piloto (`RC-18`/`RC-19`).
