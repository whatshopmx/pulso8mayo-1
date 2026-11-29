# Evidencia de aceptación — `FIN-02.a` (Fijar contrato de cierre financiero)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `81a33749acbd1987ac6528557d2b4d96ac3fb1e9`
- **Ticket:** `FIN-02.a` — *Fijar contrato de cierre financiero* (`I / M`, depende de `P0-03, AUD-02`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

- Esquema y migración candidata: `lib/db/schema/financial-period-closes.ts`, `drizzle/0178_fin02a_financial_period_closes.sql` (`financial_period_close_versions` con estados `DRAFT`/`CLOSED`/`REOPENED`, `provisionality` `FIRM`/`PROVISIONAL`, índice único parcial `CLOSED` y RLS `ENABLE`/`FORCE`).
- Reglas y servicio: `lib/services/financial-close-contract-rules.ts`, `lib/services/financial-close-contract-service.ts` (separa bloqueos de provisionalidad, doble cierre idempotente sin duplicar, reapertura `>= ADMIN` con motivo `10..500` chars y auditoría `AUD-02` atómica).

## Verificación ejecutada

- V1: `tests/unit/finance/fin02a-fin03-checkpoint71.test.ts` — **PASS**.
- V2 Neon PostgreSQL real (`f71_<hex>` con `0178`): `tests/integration/fin02a-fin03a-db.test.ts` — **PASS**.
- ESLint: **PASS (0 errors)**.
