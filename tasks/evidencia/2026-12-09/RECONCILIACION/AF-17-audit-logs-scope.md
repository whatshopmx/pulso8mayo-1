# AF-17 — Cierre Transversal de Auditoría Operativa (`05.C7`)

- **Commit de código y pruebas:** `d857c6a4` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `0dl1ws8m485cbnJCHdfTJ`
- **Archivos tocados (3):**
  1. `app/api/audit/logs/route.ts`
  2. `app/api/audit/filters/route.ts`
  3. `tests/unit/audit/audit-logs-and-filters-scope.test.ts`

## Hallazgo y remediación

La auditoría transversal de cierre (`05.C7`) detectó que los endpoints de consulta de auditoría operativa carecían de RBAC y alcance por sucursal:
- `GET /api/audit/logs`: permitía a `EMPLEADO` leer el historial completo de workflows e incidentes de toda la empresa (`200`), y a un `GERENTE` de Sucursal A2 recibir los logs de Sucursal A1 o solicitar `?branchId=branchA1` (`200`).
- `GET /api/audit/filters`: permitía a `EMPLEADO` volcar la lista completa de usuarios y sucursales de la empresa (`200`), y a `GERENTE` A2 ver usuarios y sucursales ajenas.

### Cambios aplicados
- `app/api/audit/logs/route.ts`: exige `AUDIT_READ_ROLES` (`SUPER_ADMIN`/`OWNER`/`ADMIN`/`GERENTE`/`SUPERVISOR`/`READONLY`, bloqueando `EMPLEADO` con `403`), aplica `resolveBranchScope` (acota a `GERENTE`/`SUPERVISOR` a su sucursal, rechaza `?branchId=` ajeno con `403` y devuelve `[]` en `NONE`), valida `assertBranchOfCompany` para corporativos (`404` ante sucursal de otra empresa) y propaga `isApiError`.
- `app/api/audit/filters/route.ts`: exige `AUDIT_READ_ROLES` (`403` a `EMPLEADO`), aplica `resolveBranchScope` sobre usuarios (excluyendo `deletedAt`) y sucursales, y devuelve listas vacías en `NONE`.

## Verificación

- **RED (`tests/unit/audit/audit-logs-and-filters-scope.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` obtenía `200` y `GERENTE` A2 recibía registros de Sucursal A1).
- **GREEN (`tests/unit/audit/audit-logs-and-filters-scope.test.ts`):** 2/2 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 3 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `0dl1ws8m485cbnJCHdfTJ`.

## Alcance y límites

Este incremento cierra técnicamente `AF-17` (`05.C7`) y con ello todo el bloque de excepciones, incidentes, acciones correctivas y casos transversales (`AF-12`–`AF-17`) en candidato aislado. El siguiente frente continúa en `AF-18` (`02.01–02.03` — Centro de Control del Grupo). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
