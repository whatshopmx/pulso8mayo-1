# Evidencia de aceptación — `INT-01` (Versionar mapeo de canal a receta/SKU)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `2d4a20a2eb02a26e963f554026b7bd22b2a5fd69`
- **Ticket:** `INT-01` (`I / M`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

- `lib/db/schema/channel-integrations.ts`, `drizzle/0180_int01_int02_channel_integrations.sql` (`channel_sku_mappings` con RLS `ENABLE`/`FORCE` y vigencia `effective_from..effective_until`), `lib/services/channel-mapping-service.ts`.

## Verificación ejecutada

- V2 Neon PostgreSQL real (`f73_<hex>` con `0180`): `tests/integration/puerta7-int-db.test.ts` — **PASS** (`v1` vs `v2` sin remapear consumos históricos y SKU ambiguo en `PENDING_AMBIGUOUS`).
- ESLint: **PASS (0 errors)**.
