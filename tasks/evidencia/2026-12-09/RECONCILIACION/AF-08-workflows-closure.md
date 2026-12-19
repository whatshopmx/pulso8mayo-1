# AF-08 y CP-AF-06 — Cierre Técnico de Workflows (`03.07`) y Checkpoint M03 (`03.01–03.07`)

- **Commit de código y pruebas:** `ff81ab9f` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `bCHUFKWBRTmO_MtHyWCkE`
- **Archivos tocados (5):**
  1. `app/api/workflows/schedules/[id]/toggle/route.ts`
  2. `app/api/workflows/schedules/stats/route.ts`
  3. `app/api/workflows/assignments/[id]/route.ts`
  4. `app/api/workflows/assignments/[id]/reassign/route.ts`
  5. `tests/unit/workflows/schedules-and-assignments-access.test.ts`

## Hallazgo y remediación (`AF-08` / `03.07`)

La auditoría de cierre del módulo M03 (`app/api/workflows/`) detectó que cuatro endpoints restantes de programaciones y asignaciones sólo validaban `session?.user`, sin RBAC, alcance por sucursal ni aislamiento entre empresas:
- `POST /api/workflows/schedules/[id]/toggle`: permitía a `EMPLEADO`/`READONLY`, `GERENTE` de otra sucursal y `OWNER_B` activar/desactivar cualquier programación (`200`).
- `GET /api/workflows/schedules/stats`: permitía consultar estadísticas de cualquier `branchId` ajeno (`200`).
- `GET /api/workflows/assignments/[id]`: permitía a cualquier usuario autenticado (incluido otro `EMPLEADO` o `OWNER_B`) leer asignaciones ajenas por ID (`200`).
- `POST /api/workflows/assignments/[id]/reassign`: permitía a cualquier usuario autenticado reasignar tareas ajenas, e incluso asignar tareas de Empresa A a un usuario de Empresa B (`200`).

### Cambios aplicados
- `POST /api/workflows/schedules/[id]/toggle`: `requireExecutionAccess('create')`, parseo JSON seguro (`400`), carga de programación (`404`), `assertBranchDestino(actor, existing.branchId)` y propagación de `ApiError`.
- `GET /api/workflows/schedules/stats`: `requireExecutionAccess('read')` y `assertBranchDestino(actor, branchId)`.
- `GET /api/workflows/assignments/[id]`: `requireExecutionAccess('read')`, carga (`404`), `assertExecutionInScope(actor, assignment.instance)` y restricción de `EMPLEADO` a sus propias asignaciones (`403`).
- `POST /api/workflows/assignments/[id]/reassign`: `requireExecutionAccess('create')`, parseo JSON seguro (`400`), carga (`404`), `assertExecutionInScope(actor, current.instance)`, `assertAssigneeAutorizado(actor, validated.data.newUserId)` y `actor.userId` como responsable de reasignación.

## Verificación (`AF-08` + Checkpoint `CP-AF-06`)

- **RED (`tests/unit/workflows/schedules-and-assignments-access.test.ts`):** 4 fallan / 0 pasan (reproducidos los 4 escapes `200` → `403`/`400`/`404`, incluyendo reasignación cruzada hacia `owner-b`).
- **GREEN focal (`tests/unit/workflows/schedules-and-assignments-access.test.ts`):** 4/4 pasan.
- **Regresión unitaria completa de workflows (`tests/unit/workflows/`):** 35/35 archivos, **279/279 pruebas pasan** (248 + 31 tras re-ejecución de 2 suites con error transitorio `EPERM` en caché Temp de Windows).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `bCHUFKWBRTmO_MtHyWCkE`.
- **Resumen CP-AF-06 (M03 `03.01–03.07`):**
  - `AF-06` (`03.01–03.03`, commit `c1249d03`, M03 2/2).
  - `AF-07` (`03.04–03.06`, commit `98783183`, M03 2/2, limpieza PostgreSQL `closed: true`).
  - `AF-08` (`03.07`, commit `ff81ab9f`, regresión workflows 279/279, Build `bCHUFKWBRTmO_MtHyWCkE`).

## Alcance y límites

Este cierre acredita la aceptación técnica en candidato aislado para M03 (`AF-06`, `AF-07`, `AF-08` y checkpoint `CP-AF-06`). No certifica aceptación operativa ni reemplaza `AF-09` (`04.01–04.03`) ni las puertas finales `RC-18`/`RC-19`.
