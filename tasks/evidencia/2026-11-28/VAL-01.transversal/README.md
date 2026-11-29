# VAL-01.transversal — Recorridos transversales (canales y casos C1–C7)

Fecha: 2026-11-28. Base: `3dd1da6` + árbol local.

## Alcance verificado (8 hijos)

- **`VAL-01.transversal.canales`**: cadena `corte → mix → settlement → depósito` (`evaluateCutToDepositChain`) en estados `RECONCILED`, `DISCREPANT` y `PENDING_DEPOSIT`, más persistencia de lote multicanal en `channel_import_batches` (`0180`) en Neon aislado.
- **`VAL-01.transversal.C1`–`C7`**:
  - `C1` Temperatura/aceite fuera de rango (`evaluateOilMeasurement` detección + recuperación)
  - `C2` Merma alta (`evaluatePeriodWasteThreshold` sobre umbral vs normal)
  - `C3` Factura con diferencia, `C4` Gasto fuera de presupuesto, `C5` Falta de empleado, `C6` Equipo averiado, `C7` Pago sin conciliar (`evaluateFinancialCloseReadiness` bloqueado + persistencia y recuperación `OPEN` → `RESOLVED` de los 7 casos en `exceptions` sobre Neon aislado).

## Verificación V2 y V3

- **V3:** `tests/unit/validation/val01-modules-and-transversal-v3.test.ts` — **2/2**, exit 0.
- **V2 (Neon aislado):** `tests/integration/per01-and-val01-db.test.ts` — **2/2**, exit 0.
- **ESLint:** exit 0, 0 errores.

## Límites

- Verificado en entorno aislado (rollback en Neon); sin aplicación a entorno operativo (`OPS-03`).
