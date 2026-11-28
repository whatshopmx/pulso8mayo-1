# Evidencia de aceptación — `INV-05` (Aceptar PAR/min-max y snapshots)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `b7e0d771c922580f230ba55f29b681e122403be9` (+ cambios locales de `INV-04` e `INV-05`)
- **Ticket:** `INV-05` — *Aceptar PAR/min-max y snapshots* (`A / M`, depende de `INV-03`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Cambios implementados

1. **Parámetros PAR / min-max por sucursal (`lib/db/schema/branch-inventory-par.ts`, `drizzle/0172_inv05_branch_inventory_par.sql`, `lib/services/branch-par-config-service.ts`):**
   - Tabla `branch_inventory_par_configs` con unicidad `(company_id, branch_id, item_id)`, checks (`min_level >= 0`, `max_level >= min_level`, `par_level >= min_level`, `lead_time_days >= 0`), RLS (`ENABLE` + `FORCE` + política multi-tenant) y `GRANT` condicional a `pulso_app`.
   - `upsertBranchParConfig` / `listBranchParConfigs`: verifican pertenencia de sucursal e insumo al tenant (`404` si ajenos) y auditan `AUD-02` atómicamente.
2. **Efecto en reporte y alcance multi-tenant (`lib/services/inventory-reports-service.ts`, `app/api/inventory/par-configs/route.ts`, `app/api/inventory/reports/par-level/route.ts`):**
   - `InventoryReportsService.getParLevelReport` lee `branch_inventory_par_configs` (con fallback seguro si `0172` no está aplicada), incluye ítems configurados con stock `0` (faltantes visibles como `BELOW_MIN`), aplica overrides por sucursal y expone `configSource: "BRANCH" | "ITEM_DEFAULT"`.
   - `GET/PUT /api/inventory/par-configs` exige permisos `inventory:read`/`update` y `enforceBranchScope`.
   - `GET /api/inventory/reports/par-level` verifica pertenencia de `scope.branchId` a `tenant.id` (`404` si es sucursal de otra empresa).

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V3 HTTP | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/inventory/inv05-par-http-v3.test.ts` | **PASS (3/3)** — lectura/captura PAR en sucursal propia, bloqueo `403` en otra sucursal o `READONLY`, validación `400` y aislamiento `404` en `/api/inventory/reports/par-level`. |
| V2 Neon PostgreSQL real (esquema efímero aislado `inv05_<hex>` con `0171` + `0172`) | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/inv05-par-and-snapshots-db.test.ts` | **PASS (1/1)** — parámetros independientes en Sucursal A vs B para el mismo insumo, aislamiento multi-tenant `404`, faltante con stock `0` visible como `BELOW_MIN`, cambio de parámetros con efecto inmediato en el reporte (`BELOW_MIN → OK`) + `AUD-02`, y snapshots congelados por alcance de sucursal. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/db/schema/branch-inventory-par.ts lib/services/branch-par-config-service.ts lib/services/inventory-reports-service.ts app/api/inventory/par-configs/route.ts app/api/inventory/reports/par-level/route.ts tests/unit/inventory/inv05-par-http-v3.test.ts tests/integration/inv05-par-and-snapshots-db.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- Las migraciones candidatas `0171` y `0172` se probaron únicamente en esquema efímero aislado; no están aplicadas a operativo (`OPS-03`).
- El cierre de filas de la matriz permanece reservado a `VAL-01` / `VAL-03`.
