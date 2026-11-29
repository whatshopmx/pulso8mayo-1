# Evidencia de aceptación — `FIN-03.a` (Completar imputación a centro de costo)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `81a33749acbd1987ac6528557d2b4d96ac3fb1e9`
- **Ticket:** `FIN-03.a` — *Completar imputación a centro de costo* (`I / M`, depende de `FIN-02.a`, verificación `V1, V2`).
- **Estado:** `aceptado` en entorno aislado (`V1, V2`).

## Cambios implementados

- Reglas y servicio: `lib/services/cost-center-imputation-rules.ts`, `lib/services/cost-center-imputation-service.ts` — conserva centro explícito validando empresa (`404`) y vigencia `active = true` (`409`), asigna categoría `UNASSIGNED` ("Sin imputar") cuando falta, y nunca infiere centro por nombre o cuenta bancaria (`inferred: false`).

## Verificación ejecutada

- V1: `tests/unit/finance/fin02a-fin03-checkpoint71.test.ts` — **PASS**.
- V2 Neon PostgreSQL real: `tests/integration/fin02a-fin03a-db.test.ts` — **PASS**.
- ESLint: **PASS (0 errors)**.
