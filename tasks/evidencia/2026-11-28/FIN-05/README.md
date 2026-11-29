# Evidencia de aceptación — `FIN-05` (Aceptar presupuestos y períodos)

- **Fecha:** 2026-11-28
- **Base Git (`HEAD`):** `ac3faa28e74955152e08011d1b8b1fd93db02006`
- **Ticket:** `FIN-05` — *Aceptar presupuestos y períodos* (`A / M`, depende de `FIN-02.a`, verificación `V2, V3`).
- **Estado:** `aceptado` en entorno aislado (`V2, V3`).

## Verificación ejecutada

- V3: `tests/unit/finance/checkpoint72-http-v3.test.ts` — confirma `EXPENSE_COMMITTING_STATUSES` excluye `REJECTED` y `computeBudgetStatus` calcula saldo disponible exacto.
- V2 Neon PostgreSQL real (`f72_<hex>`): `tests/integration/checkpoint72-db.test.ts` — alta en `branch_budgets`, consumo real excluyendo gastos `REJECTED`, cierre y reapertura versionada por empresa/período (`v1 → REOPENED → v2`).
- ESLint: **PASS (0 errors)**.
