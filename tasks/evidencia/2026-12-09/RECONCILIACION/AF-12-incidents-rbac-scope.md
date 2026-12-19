# AF-12 y CP-AF-12 — Excepciones, Incidentes y Acciones Correctivas (`05.01`, `05.02`, `05.03`)

- **Commit de código y pruebas:** `661c92e6` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `D0Q6M9A1UwQL-wDPvQHjP`
- **Archivos tocados (5):**
  1. `app/api/incidents/route.ts`
  2. `app/api/incidents/[id]/route.ts`
  3. `app/api/incidents/[id]/remediate/route.ts`
  4. `app/api/incidents/[id]/escalate/route.ts`
  5. `tests/unit/incidents/incidents-rbac-scope.test.ts`

## Hallazgo y remediación

La auditoría de incidentes (`05.01–05.03`) detectó fugas de alcance por sucursal, escrituras entre empresas y ausencia de guardias RBAC en cuatro endpoints:
- `GET /api/incidents`: no aplicaba `incidentBranchScope`; un `GERENTE` de Sucursal A2 recibía todos los incidentes de la empresa y podía consultar `?branchId=branchA1`.
- `POST /api/incidents`: no validaba `incidents:create` (`READONLY` creaba incidentes con `201`) ni comprobaba que `branchId` perteneciera a `auth.tenantId` o al alcance del actor (permitía escritura cross-tenant desde `OWNER_B` y cross-branch desde `GERENTE` A2).
- `PATCH /api/incidents/[id]` (resolución), `POST /api/incidents/[id]/remediate` y `POST /api/incidents/[id]/escalate`: no validaban permisos RBAC (`READONLY` remediaba/resolvía/escalaba y `EMPLEADO` resolvía y escalaba incidentes sin permiso `incidents:resolve`/`incidents:update`).

### Cambios aplicados
- `app/api/incidents/route.ts`:
  - `GET`: impone `incidentBranchScope(auth.user.role, auth.branchId)` (acota a su sucursal, rechaza `?branchId=` ajeno con `403`, y falla cerrado en `NONE`).
  - `POST`: exige `hasPermission(..., 'incidents', 'create')` (`403` a `READONLY`), parseo JSON seguro (`400`), pertenencia de `branchId` a `auth.tenantId` (`404`) y alcance de sucursal (`403`).
- `app/api/incidents/[id]/route.ts`: `PATCH` exige `hasPermission(..., 'incidents', 'resolve')` (`403` a `READONLY` y `EMPLEADO`) y parseo JSON seguro (`400`).
- `app/api/incidents/[id]/remediate/route.ts`: `POST` exige `hasPermission(..., 'incidents', 'create')` (`403` a `READONLY`, manteniendo remediación habilitada para `EMPLEADO`–`OWNER`).
- `app/api/incidents/[id]/escalate/route.ts`: `POST` exige `hasPermission(..., 'incidents', 'update')` (`403` a `READONLY` y `EMPLEADO`).

## Verificación

- **RED (`tests/unit/incidents/incidents-rbac-scope.test.ts`):** 2 fallan / 1 pasa (`OWNER_A` control pasa; `GERENTE` A2 recibía incidentes de A1 y `READONLY` creaba incidentes con `201`).
- **GREEN (`tests/unit/incidents/incidents-rbac-scope.test.ts`):** 3/3 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `D0Q6M9A1UwQL-wDPvQHjP`.
- **Resumen CP-AF-12 (lote `AF-10`–`AF-12`):**
  - `AF-10` (`04.04–04.06`, commit `2b77da4e`, Build `1C6r9rr4mSwUY_liVeOtK`).
  - `AF-11` (`04.07–04.08`, commit `fd57bbc7`, documentos 5/5, Build `ROdF37iX4Ieq2W9QZhn6Q`).
  - `AF-12` (`05.01–05.03`, commit `661c92e6`, incidentes 3/3, Build `D0Q6M9A1UwQL-wDPvQHjP`).

## Alcance y límites

Este incremento cierra técnicamente `AF-12` (`05.01`, `05.02`, `05.03`) y el checkpoint `CP-AF-12` en candidato aislado. Los frentes de excepciones y remediación continúan en `AF-13`/`AF-14` (`05.04–05.09`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
