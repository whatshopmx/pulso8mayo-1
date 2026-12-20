# AF-29 — Equipos y mantenimiento (M08): proveedores, catálogo, próximos mantenimientos y órdenes de servicio (`08.04`, `08.05`, `08.06`)

- **Commit código/pruebas:** `88941065` (`chore/consolidado-reconciliacion-20261210`)
- **Build aislado (`.worktrees/af04-validation`):** `FGhCrhwqXlJ2DW4S7lW63`
- **Alcance (5 archivos):**
  1. `app/api/equipment/providers/route.ts`
  2. `app/api/equipment/catalog/route.ts`
  3. `app/api/equipment/maintenance/upcoming/route.ts`
  4. `app/api/service-orders/route.ts`
  5. `tests/unit/equipment/m08-providers-catalog-upcoming-service-orders.test.ts`

## Brechas reproducidas (RED)

Ejecución inicial `node node_modules/vitest/vitest.mjs run tests/unit/equipment/m08-providers-catalog-upcoming-service-orders.test.ts` -> **4 fallan / 0 pasan**:
- `POST /api/equipment/providers` y `POST /api/equipment/catalog` carecían de RBAC (`EMPLEADO` y `READONLY` creaban registros con `201`).
- `GET /api/equipment/maintenance/upcoming` no aplicaba `resolveEquipmentScope` ni filtraba por `equipmentMaintenanceHistory.companyId` (un rol de sucursal sin `branchId` asignado consultaba BD).
- `GET` y `POST /api/service-orders` no usaban `resolveBranchScope`/`enforceBranchScope` ni `assertBranchOfCompany` (un `GERENTE` podía crear órdenes en otra sucursal y un `ADMIN` podía consultar una sucursal ajena).

## Cambios aplicados

- **`/api/equipment/providers` y `/api/equipment/catalog`:** exige `EQUIPMENT_WRITE_ROLES` (`403` para `EMPLEADO`/`READONLY`) en `POST`.
- **`/api/equipment/maintenance/upcoming`:** aplica `resolveEquipmentScope` fail-closed (`NONE` -> `[]`) y acota `equipmentMaintenanceHistory` a `tenant.id` y `scope.branchId`.
- **`/api/service-orders`:** aplica `resolveBranchScope` + `assertBranchOfCompany` en `GET` y `enforceBranchScope` fail-closed (`403`) + `assertBranchOfCompany` en `POST`.

## Verificación (GREEN)

- **Regresión unitaria completa (`tests/unit/equipment/`):** `14/14` pasan en 4 archivos.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias.
- **TypeScript + Next.js build en candidato aislado (`.worktrees/af04-validation`):** exitoso (`BUILD_ID=FGhCrhwqXlJ2DW4S7lW63`).

## Límites

- Evidencia técnica de candidato aislado; no acredita aceptación operativa ni puertas RC-18/RC-19.
