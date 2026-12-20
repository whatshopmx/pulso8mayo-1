# AF-16 — Casos Transversales: Aprobaciones, RBAC y Segregación de Funciones (`05.C4`, `05.C5`, `05.C6`)

- **Commit de código y pruebas:** `a5843d63` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `bQYWtWfOUnaO56zCYaqK9`
- **Archivos tocados (2):**
  1. `app/api/approvals/route.ts`
  2. `tests/unit/approvals/shift-approvals-access-sod.test.ts`

## Hallazgo y remediación

La auditoría transversal de aprobaciones (`05.C4–05.C6`) detectó que `app/api/approvals/route.ts` (solicitudes de horas extra, cambios de turno y permisos) carecía por completo de RBAC, segregación de funciones (SoD), alcance por sucursal y guardia de estado `PENDING`:
- `PATCH /api/approvals?id=`: permitía que `EMPLEADO` o `GERENTE` autoaprobaran sus propias solicitudes (`200`), que un `GERENTE` decidiera solicitudes de otra sucursal (`200`), y que una solicitud ya resuelta se sobrescribiera repetidamente (`200`).
- `GET /api/approvals`: IDOR permitiendo a `EMPLEADO` listar aprobaciones de sucursal o de compañeros (`?branchId=`, `?userId=`), y a `GERENTE` consultar otra sucursal.
- `POST /api/approvals` y `DELETE /api/approvals`: permitían mutaciones de `READONLY` y no validaban pertenencia de `branchId` ni `requestedFor` al tenant/sucursal.

### Cambios aplicados
- `app/api/approvals/route.ts`:
  - `GET`: exige `APPROVER_ROLES` (`SUPER_ADMIN`/`OWNER`/`ADMIN`/`GERENTE`/`SUPERVISOR`) y alcance de sucursal/usuario para consultas de sucursal o terceros (`403`/`404`).
  - `POST`: bloquea `READONLY` (`403`), parseo JSON seguro (`400`), valida `requestedFor` y acota `branchId` con `assertBranchInActorScope` (`assertBranchOfCompany` + `resolveBranchScope`).
  - `PATCH`: exige `APPROVER_ROLES`, parseo JSON seguro (`400`), verifica existencia en tenant (`404`), impone **SoD** (`requestedBy !== actor && requestedFor !== actor`, `403`), valida alcance por sucursal (`403`) y exige estado `PENDING` (`409` en doble decisión).
  - `DELETE`: bloquea `READONLY` (`403`).

## Verificación

- **RED (`tests/unit/approvals/shift-approvals-access-sod.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` leía aprobaciones de sucursal con `200` y `GERENTE` autoaprobaba su propia solicitud con `200`).
- **GREEN (`tests/unit/approvals/shift-approvals-access-sod.test.ts`):** 2/2 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en ambos archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `bQYWtWfOUnaO56zCYaqK9`.

## Alcance y límites

Este incremento cierra técnicamente `AF-16` (`05.C4`, `05.C5`, `05.C6`) en candidato aislado. El cierre de casos transversales continúa en `AF-17` (`05.C7`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
