# Evidencia de aceptación — `FIN-02.b` (Leer P&L congelado)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `ac3faa28e74955152e08011d1b8b1fd93db02006`
- **Ticket:** `FIN-02.b` — *Leer P&L congelado* (`I / M`, depende de `FIN-02.a, FIN-03.b, INV-04, NOM-05, FIN-06.b`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Cambios implementados

- Servicio y API: `lib/services/frozen-pnl-service.ts`, `app/api/finance/pnl/frozen/route.ts` — congela valores, fuentes y costo laboral consistente con snapshot aprobado de nómina (`APPROVED_PAYROLL_SNAPSHOT`) en `financial_period_close_versions`, y lee exclusivamente la versión congelada sin recalcular ante mutaciones operativas posteriores.

## Verificación ejecutada

- V3 HTTP: `tests/unit/finance/checkpoint72-http-v3.test.ts` — **PASS**.
- V2 Neon PostgreSQL real (`f72_<hex>` con `0178`): `tests/integration/checkpoint72-db.test.ts` — **PASS** (inmutabilidad tras gasto tardío de $5,000 MXN y versionado `v1` vs `v2` tras reapertura).
- ESLint: **PASS (0 errors)**.
