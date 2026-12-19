# AF-07 — Workflows: Programaciones, Ejecución y Pasos (`03.04`, `03.05`, `03.06`)

- **Commit de código y pruebas:** `98783183` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `0xJyhNUwHVbIo8crCtkbU`
- **Archivos tocados (5):**
  1. `lib/workflows/execution-access.ts`
  2. `app/api/workflows/schedules/route.ts`
  3. `app/api/workflows/schedules/[id]/route.ts`
  4. `tests/unit/workflows/schedules-access.test.ts`
  5. `tests/e2e/faltantes-m03.spec.ts`

## Hallazgo y remediación

La auditoría de `03.04`, `03.05` y `03.06` confirmó que `03.05` (`POST /api/workflows/execute`) y `03.06` (`PATCH /api/workflows/executions/[id]/steps/[stepId]`) ya contaban con `requireExecutionAccess`, `assertBranchDestino` y `assertAssigneeAutorizado`. En contraste, `03.04` (`GET`/`POST /api/workflows/schedules` y `GET`/`PATCH`/`DELETE /api/workflows/schedules/[id]`) sólo comprobaba `session?.user`, permitiendo:
- que `EMPLEADO` y `READONLY` crearan, modificaran y eliminaran programaciones (`201`/`200` en lugar de `403`);
- que `GERENTE` de otra sucursal listara, creara, editara o borrara programaciones de una sucursal ajena (`200` en lugar de `403`);
- fuga y mutación entre empresas (`OWNER_B` leyendo o eliminando programaciones de Empresa A, o programando plantillas ajenas).

### Cambios aplicados
- `lib/workflows/execution-access.ts`: se amplió `ExecutionAction` con `'delete'` para reusar `requireExecutionAccess` sin duplicar matriz RBAC.
- `app/api/workflows/schedules/route.ts`:
  - `GET`: `requireExecutionAccess('read')` + `assertBranchDestino(actor, branchId)` + propagación de `ApiError`.
  - `POST`: `requireExecutionAccess('create')` + parseo JSON seguro (`400`) + `assertBranchDestino(actor, branchId)` + verificación de pertenencia de `workflowTemplates` a `actor.companyId` (`404`) + `assertAssigneeAutorizado` cuando hay `assignedUserId` + `createdBy: actor.userId`.
- `app/api/workflows/schedules/[id]/route.ts`:
  - `GET`: `requireExecutionAccess('read')` + carga (`404`) + `assertBranchDestino(actor, schedule.branchId)`.
  - `PATCH`: `requireExecutionAccess('create')` (impide que `EMPLEADO` edite programaciones aprovechando `workflows:update` de pasos) + parseo JSON seguro + carga (`404`) + `assertBranchDestino` + `assertAssigneeAutorizado`.
  - `DELETE`: `requireExecutionAccess('delete')` + carga (`404`) + `assertBranchDestino`.
- `tests/e2e/faltantes-m03.spec.ts`: se añadieron aserciones negativas E2E para `03.04` (`EMPLEADO` `403` en `POST`, `GERENTE` de Sucursal B `403` en `GET`/`POST` sobre Sucursal A, `OWNER_B` rechazado en `GET`/`DELETE` de programación de Empresa A con oráculo SQL intacto).

## Verificación

- **RED (`tests/unit/workflows/schedules-access.test.ts`):** 3 fallan / 1 pasa (`OWNER_A` control pasa; `EMPLEADO`/`READONLY` 201→403, `GERENTE` A2 200→403 y `OWNER_B` 200→400/403/404 fallan).
- **GREEN (`tests/unit/workflows/schedules-access.test.ts`):** 4/4 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `0xJyhNUwHVbIo8crCtkbU`.
- **E2E Playwright M03 (`.worktrees/af04-validation`, `tests/e2e/faltantes-m03.spec.ts`):** 2/2 pasan en 1.5m.
- **Limpieza PostgreSQL desechable (`.worktrees/af04-validation/.tmp/sales-runtime-database-fixture.json`):** `closed: true`, `databaseCreated: false`, `roleCreated: false`.

## Alcance y límites

Este incremento cierra técnicamente `AF-07` (`03.04`, `03.05`, `03.06`) en candidato aislado. No certifica aceptación operativa ni reemplaza `CP-AF-06`, `AF-08` (`03.07`) ni las puertas finales `RC-18`/`RC-19`.
