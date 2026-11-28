# Evidencia de aceptación — `INV-04` (Congelar costo y varianza del período)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `b7e0d771c922580f230ba55f29b681e122403be9` (+ cambios locales de `INV-04`)
- **Ticket:** `INV-04` — *Congelar costo y varianza del período* (`I / M`, depende de `INV-03`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

1. **Esquema y migración candidata (`lib/db/schema/inventory-period-snapshots.ts`, `drizzle/0171_inv04_inventory_period_snapshots.sql`):**
   - Tabla `inventory_period_snapshots` con `version` monotónica, `status` (`ACTIVE` | `SUPERSEDED`), índice único parcial para garantizar un solo snapshot `ACTIVE` por `(company_id, branch_id, period_start, period_end)`, RLS (`ENABLE` + `FORCE` + política multi-tenant) y `GRANT` condicional a `pulso_app`.
   - Congela totales en centavos (`usage_cost_cents`, `waste_cost_cents`, `adjustment_cost_cents`, `receiving_cost_cents`, `variance_cost_cents`, `waste_percent_bps`), `sources` (procedencia de movimientos, conteos `INV-03`, origen de valoración), `item_lines` (unidad y costo unitario congelados por ítem) y huella SHA-256 (`fingerprint`).
2. **Reglas puras y servicio transaccional (`lib/services/inventory-period-snapshot-rules.ts`, `lib/services/inventory-period-snapshot-service.ts`, `app/api/inventory/period-snapshots/route.ts`):**
   - `freezeInventoryPeriodSnapshot`: exige rol `>= GERENTE`, serializa con `pg_advisory_xact_lock`, bloquea con `409` si existe un conteo físico `COMPLETED` con `adjustmentsStatus = 'PENDING'` en el período (`INV-03`) o si el período ya tiene snapshot `ACTIVE`, congela snapshot `vN` y audita `AUD-02` atómicamente.
   - `reopenInventoryPeriodSnapshot`: exige rol `>= ADMIN` y motivo explícito (`10..500` caracteres); marca el snapshot vigente como `SUPERSEDED` conservando historia y audita `AUD-02`.
   - `getFrozenInventoryPeriodSnapshot` / `listInventoryPeriodSnapshotVersions`: leen exclusivamente `inventory_period_snapshots`; cambios posteriores en `inventory_items.last_cost` o `average_cost` nunca recalculan ni alteran lecturas históricas.

## Verificación ejecutada

| Tipo | Comando | Resultado |
|---|---|---|
| V1 Reglas puras | `node node_modules/vitest/vitest.mjs run --configLoader bundle --maxWorkers=1 --pool=threads tests/unit/inventory/inv04-period-snapshot.test.ts` | **PASS (3/3)** — validación de ventana, reglas de reapertura (`ADMIN` + motivo), cálculo determinista de unidades/fuentes/fallback/varianza/huella SHA-256. |
| V2 Neon PostgreSQL real (esquema efímero aislado `inv04_<hex>` con migración `0171`) | `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts tests/integration/inv04-period-snapshot-db.test.ts` | **PASS (1/1)** — bloqueo `409` con conteo `PENDING`, cierre `v1` + `AUD-02`, rechazo duplicado `409`, inmutabilidad histórica tras multiplicar x10 `last_cost`/`average_cost`, aislamiento multi-tenant, reapertura `GERENTE` `403` / motivo corto `400` / `ADMIN` → `SUPERSEDED`, y recierre `v2` conservando `v1`. |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/db/schema/inventory-period-snapshots.ts lib/services/inventory-period-snapshot-rules.ts lib/services/inventory-period-snapshot-service.ts app/api/inventory/period-snapshots/route.ts tests/unit/inventory/inv04-period-snapshot.test.ts tests/integration/inv04-period-snapshot-db.test.ts` | **PASS (0 errors)** |

## Límites explícitos

- La migración candidata `0171_inv04_inventory_period_snapshots.sql` se probó únicamente en esquema efímero aislado; no está aplicada a operativo (`OPS-03`).
- El cierre de filas de la matriz permanece reservado a `VAL-01` / `VAL-03`.
