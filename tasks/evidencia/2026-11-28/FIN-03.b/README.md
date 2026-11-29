# Evidencia de aceptación — `FIN-03.b` (Reportar P&L por centro de costo)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `81a33749acbd1987ac6528557d2b4d96ac3fb1e9`
- **Ticket:** `FIN-03.b` — *Reportar P&L por centro de costo* (`I / M`, depende de `FIN-03.a`, verificación `V1, V3`).
- **Estado:** `aceptado` en entorno aislado (`V1, V3`).

## Cambios implementados

- Servicio y API: `lib/services/pnl-cost-center-service.ts`, `app/api/finance/pnl/cost-centers/route.ts` — cuadre exacto `SUM(centros) + sinImputar === sucursal` (`reconcilesWithBranch: true, discrepancyCents: 0`), conserva cobertura/procedencia/comisiones/caja chica de `BranchPnL` y no prorratea sin regla declarada (`prorationApplied: false, prorationRule: null`).

## Verificación ejecutada

- V1 + V3 HTTP: `tests/unit/finance/fin02a-fin03-checkpoint71.test.ts` — **PASS**.
- ESLint: **PASS (0 errors)**.
