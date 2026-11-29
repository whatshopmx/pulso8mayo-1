# Evidencia de aceptación — `FIN-04` (Completar solicitud de pago trazable)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `ac3faa28e74955152e08011d1b8b1fd93db02006`
- **Ticket:** `FIN-04` — *Completar solicitud de pago trazable* (`I / M`, depende de `BAN-04, APR-01`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Cambios implementados

- Esquema y migración candidata: `lib/db/schema/payment-requests.ts`, `drizzle/0179_fin04_payment_requests.sql` (`payment_requests` con unicidad `(company_id, obligation_type, obligation_id)`, check `paid + remaining = total`, estados independientes `approval_status`/`execution_status` y RLS `ENABLE`/`FORCE`).
- Servicio y API: `lib/services/payment-request-service.ts`, `app/api/finance/payment-requests/route.ts` — creación idempotente sin duplicar deuda, segregación `403`, ejecución parcial/total bloqueada antes de aprobar (`409`) y control de sobrepago (`409`).

## Verificación ejecutada

- V3 HTTP: `tests/unit/finance/checkpoint72-http-v3.test.ts` — **PASS**.
- V2 Neon PostgreSQL real (`f72_<hex>` con `0179`): `tests/integration/checkpoint72-db.test.ts` — **PASS**.
- ESLint: **PASS (0 errors)**.
