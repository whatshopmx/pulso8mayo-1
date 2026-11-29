# Evidencia de aceptación — `INT-02` (`pos`, `uber`, `rappi`, `didi`, `otros`)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `2d4a20a2eb02a26e963f554026b7bd22b2a5fd69`
- **Ticket:** `INT-02` y sus 5 hijos (`INT-02.pos`, `INT-02.uber`, `INT-02.rappi`, `INT-02.didi`, `INT-02.otros`) — `V1, V2, V3`.
- **Estado:** `aceptado` en entorno aislado (`V1, V2, V3`).

## Cambios implementados

- `lib/db/schema/channel-integrations.ts`, `drizzle/0180_int01_int02_channel_integrations.sql` (`channel_import_batches` + `channel_import_rows` con RLS `ENABLE`/`FORCE`), `lib/services/channel-import-service.ts`, `app/api/finance/channel-imports/route.ts`.
- Soporta importación, repetición idempotente, errores por fila (`PARTIAL_ERROR`), anulación (`VOIDED`) y corrección (`revision + 1`) conservando `fileName` y `fileHash` SHA-256 para las 5 fuentes.

## Verificación ejecutada

- V1 + V3 HTTP: `tests/unit/finance/puerta7-fin07-int-v1-v3.test.ts` — **PASS**.
- V2 Neon PostgreSQL real (`f73_<hex>` con `0180`): `tests/integration/puerta7-int-db.test.ts` — **PASS** en las 5 fuentes.
- ESLint: **PASS (0 errors)**.
