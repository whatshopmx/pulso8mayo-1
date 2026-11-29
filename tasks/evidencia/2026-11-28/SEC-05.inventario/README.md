# SEC-05.inventario — Completar aislamiento de inventario

Fecha: 2026-11-28. Base: `abfa78e` + árbol local.

## Alcance y migración candidata

Complementa los lotes previos de inventario (`0105_rls_inventory_monitoring.sql`, `0106_rls_stock_counts.sql`, `0138_inv01b_recipe_reader.sql`, `0139_inv01b_application_scope.sql`, `0158_inv01b_executive_sources.sql`, `0171_inv04_inventory_period_snapshots.sql`, `0172_inv05_branch_inventory_par.sql`) con `drizzle/0181_sec05_nomina_inventario_rls.sql`:

- Completa DML (`SELECT, INSERT, UPDATE, DELETE`) y política `FOR ALL` fail-closed en `inventory_items` (`0138` solo cubría `SELECT`).
- Habilita RLS fail-closed + alcance opcional `app.current_branch_id` en `inventory_alerts`, `inventory_periods`, `storage_locations`, `inventory_audit_log`, `forecast_results`.
- Otorga DML completo condicional a `pulso_app` sobre `inventory_items`, `inventory_batches`, `inventory_movements`, `inventory_waste`, `inventory_alerts`, `inventory_periods`, `storage_locations`, `inventory_audit_log` y `forecast_results`.

## Verificación V2 y V3

- **V2 (Neon aislado `pulso_app` NOBYPASSRLS):** `tests/integration/sec05-rls-runtime-db.test.ts` — **3/3**, exit 0 (fail-closed sin contexto, aislamiento de 2 empresas en `inventory_items` con UPDATE permitido dentro del tenant, filtro de sucursal en `storage_locations` y rechazo `42501` en INSERT cruzado).
- **V3 (HTTP y alcance de sesión):** `tests/unit/security/sec05-http-scope-v3.test.ts` — **2/2**, exit 0 (`/api/inventory/par-configs` y `/api/inventory/period-snapshots` rechazan sin sesión e ignoran `companyId` ajeno en query).
- **ESLint:** exit 0, 0 errores.

## Límites

- Migración candidata `0181_sec05_nomina_inventario_rls.sql` verificada en entorno aislado; sin aplicación al entorno operativo (`OPS-03`).
