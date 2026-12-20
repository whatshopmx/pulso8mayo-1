# AF-13 — Excepciones: Alta Manual, Asignación y Sync (`05.04`, `05.05`, `05.06`)

- **Commit de código y pruebas:** `1336a34d` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `WF7MlCmQWnQNbeD1sx0hX`
- **Archivos tocados (5):**
  1. `lib/api/exception-access.ts`
  2. `app/api/exceptions/route.ts`
  3. `app/api/exceptions/sync/route.ts`
  4. `app/api/exceptions/[id]/assign/route.ts`
  5. `tests/unit/exceptions/exceptions-write-scope.test.ts`

## Hallazgo y remediación

La auditoría del módulo de excepciones (`05.04–05.06`) detectó fugas de alcance por sucursal y referencias cruzadas entre empresas en los endpoints de escritura, asignación y sincronización:
- `GET /api/exceptions`: ignoraba en silencio `?branchId=` ajeno en lugar de rechazarlo (`200`) y no validaba pertenencia a la empresa del `branchId` solicitado por roles corporativos.
- `POST /api/exceptions`: no validaba `branchId` ni `ownerId`; permitía a un `GERENTE` crear excepciones en otra sucursal o a nivel empresa (`branchId: null`), y permitía referenciar `branchId` u `ownerId` de otra empresa (`201`).
- `POST /api/exceptions/sync`: enviaba `body.branchId` directo a Inngest sin comprobar `exceptionBranchScope` ni pertenencia de la sucursal al tenant.
- `POST /api/exceptions/[id]/assign`: asignaba cualquier `ownerId` sin verificar que el usuario perteneciera a la misma empresa ni a la sucursal del actor.

### Cambios aplicados
- `lib/api/exception-access.ts`: se añadieron `assertExceptionBranchWritable` (pinnea roles de sucursal a su sucursal, rechaza otra sucursal o `NONE` con `403`, y valida `assertBranchOfCompany` para corporativos) y `assertExceptionOwnerInScope` (valida que `ownerId` sea un usuario activo de la empresa y dentro de la sucursal del actor).
- `app/api/exceptions/route.ts`: `GET` rechaza `?branchId=` fuera de alcance (`403`) y valida sucursal del tenant; `POST` usa parseo JSON seguro (`400`), `assertExceptionBranchWritable` y `assertExceptionOwnerInScope`.
- `app/api/exceptions/sync/route.ts`: aplica `assertExceptionBranchWritable` antes de despachar `exceptions/sync.requested` a Inngest.
- `app/api/exceptions/[id]/assign/route.ts`: aplica `assertExceptionOwnerInScope` antes de `ExceptionService.assign`.

## Verificación

- **RED (`tests/unit/exceptions/exceptions-write-scope.test.ts`):** 3 fallan / 0 pasan (`GERENTE` A2 obtenía `200` listando A1 y creaba excepciones con `branchId: null`, y `OWNER_A` creaba excepciones referenciando `branchB1` con `201`).
- **GREEN (`tests/unit/exceptions/exceptions-write-scope.test.ts`):** 3/3 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `WF7MlCmQWnQNbeD1sx0hX`.

## Alcance y límites

Este incremento cierra técnicamente `AF-13` (`05.04`, `05.05`, `05.06`) en candidato aislado. Los siguientes lotes de excepciones/acciones correctivas continúan en `AF-14` (`05.07–05.09`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
