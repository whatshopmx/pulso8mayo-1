# AF-28 — Equipos y mantenimiento (M08): RBAC de escritura en alta/edición/baja, mantenimiento y garantías (`08.01`, `08.02`, `08.03`)

- **Commit código/pruebas:** `da575d64` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `Ssd0MznquuNLE9wWi2X7Y`
- **Alcance (5 archivos):**
  1. `app/api/equipment/route.ts`
  2. `app/api/equipment/[id]/route.ts`
  3. `app/api/equipment/[id]/maintenance/route.ts`
  4. `app/api/equipment/[id]/warranty/route.ts`
  5. `tests/unit/equipment/m08-equipment-write-rbac.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/equipment/m08-equipment-write-rbac.test.ts` -> **4 fallan / 0 pasan**:
- `POST /api/equipment` permitía a `EMPLEADO` y `READONLY` crear equipos (`201`) y omitía `assertBranchOfCompany`.
- `PUT` y `DELETE /api/equipment/[id]` permitían a `EMPLEADO` y `READONLY` editar y dar de baja equipos (`200`).
- `POST` y `PUT /api/equipment/[id]/maintenance` permitían a `EMPLEADO` y `READONLY` programar y cerrar mantenimientos.
- `POST /api/equipment/[id]/warranty` permitía a `EMPLEADO` y `READONLY` registrar garantías (`201`).

## Cambios aplicados

- Se exige `EQUIPMENT_WRITE_ROLES` (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `GERENTE`, `SUPERVISOR`) en todos los handlers mutadores de las 4 rutas, rechazando `EMPLEADO` y `READONLY` con `403`.
- En `POST /api/equipment`, se añade `assertBranchOfCompany(tenant.id, branchId)` y se elimina `updateEquipmentSchema` sin usar.

## Verificación (GREEN)

- **Regresión unitaria completa (`tests/unit/equipment/`):** `10/10` pasan en 3 archivos.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=Ssd0MznquuNLE9wWi2X7Y`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
