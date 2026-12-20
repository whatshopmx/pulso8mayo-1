# AF-14 — Acciones Correctivas y Confirmación Atómica de Remediación (`05.07`, `05.08`, `05.09`)

- **Commit de código y pruebas:** `e61d73fa` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `NcoKUBJF-8kjK4cAtHxk6`
- **Archivos tocados (3):**
  1. `app/api/compliance/nom-035/action-plan/[id]/route.ts`
  2. `app/api/remediation/actions/[id]/confirm/route.ts`
  3. `tests/unit/incidents/corrective-action-and-remediation-confirm.test.ts`

## Hallazgo y remediación

La auditoría de acciones correctivas y confirmación de remediación (`05.07–05.09`) detectó:
- `GET`/`PUT`/`DELETE /api/compliance/nom-035/action-plan/[id]`: carecía por completo de RBAC y alcance por sucursal; `EMPLEADO` y `READONLY` podían leer, editar y eliminar planes correctivos, y un `GERENTE` de Sucursal A2 podía mutar o borrar planes de Sucursal A1.
- `POST /api/remediation/actions/[id]/confirm`: ejecutaba 4 escrituras secuenciales fuera de transacción, aceptaba cualquier `providerId` sin verificar pertenencia al tenant (`service_providers.company_id`), y comprobaba `status = PENDING` fuera de transacción (riesgo de programaciones duplicadas ante concurrencia o fallo parcial).

### Cambios aplicados
- `app/api/compliance/nom-035/action-plan/[id]/route.ts`: exige `requireAuth()` + `requireTenant()`, `READ_ROLES`/`WRITE_ROLES`/`DELETE_ROLES` (`403` para `EMPLEADO`/`READONLY`/`SUPERVISOR` según verbo), `assertPlanBranchInScope` con `resolveBranchScope` (`403` ante otra sucursal o `NONE`), parseo JSON seguro (`400`) y `assertBranchOfCompany` si se modifica `branchId`.
- `app/api/remediation/actions/[id]/confirm/route.ts`: parseo JSON seguro (`400`), validación de `providerId` en `serviceProviders` perteneciente a `auth.tenantId` (`400` sin crear `workflowSchedules` huérfanos), y transacción `db.transaction` que reclama atómicamente `status = 'PENDING'` antes de crear el schedule, historial de cumplimiento y actualizar el incidente.

## Verificación

- **RED (`tests/unit/incidents/corrective-action-and-remediation-confirm.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` obtenía `200` en `GET`/`PUT`/`DELETE` del plan y `providerId` de Empresa B se aceptaba con `200`).
- **GREEN (`tests/unit/incidents/`):** 2/2 archivos, **5/5 pruebas pasan** (`AF-12` + `AF-14`).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 3 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `NcoKUBJF-8kjK4cAtHxk6`.

## Alcance y límites

Este incremento cierra técnicamente `AF-14` (`05.07`, `05.08`, `05.09`) en candidato aislado, completando el bloque base de incidentes, excepciones y acciones correctivas (`AF-12`–`AF-14`). Los casos transversales (`AF-15`–`AF-17` y `CP-AF-15`) continúan pendientes. No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
